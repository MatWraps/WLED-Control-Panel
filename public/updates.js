// In-app updates: a banner when a new version is out, and an "Updates" window (Setup & care)
// with what's new and a one-click update for the installed app. Talks to /api/update (lib/updater.js).
(() => {
  const $ = s => document.querySelector(s);
  const { el, toast } = window.PanelApp || {};
  const call = async (p = '', opts = {}) => {
    const r = await fetch('api/update' + p, { method: opts.method || 'GET', headers: opts.body ? { 'Content-Type': 'application/json' } : undefined, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    return d;
  };
  let st = null, dlg = null, body = null, polling = null;

  const ago = t => {
    if (!t) return 'never';
    const m = Math.round((Date.now() - t) / 60e3);
    return m < 1 ? 'just now' : m < 60 ? `${m} minute${m === 1 ? '' : 's'} ago` : m < 1440 ? `${Math.round(m / 60)} hour${m < 90 ? '' : 's'} ago` : `${Math.round(m / 1440)} day${m < 2880 ? '' : 's'} ago`;
  };
  const day = iso => { try { return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); } catch { return ''; } };
  const link = (href, text) => el('a', { href, target: '_blank', rel: 'noopener' }, text);

  // Release notes are Markdown. Show headings, bullets and paragraphs as plain text (no HTML from the web).
  function notes(md) {
    const box = el('div', { class: 'upd-notes' });
    let list = null;
    for (const raw of String(md || '').split(/\r?\n/)) {
      const line = raw.replace(/\*\*|__|`/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trimEnd();
      const h = /^#{1,6}\s+(.*)/.exec(line), li = /^\s*[-*+]\s+(.*)/.exec(line);
      if (li) { if (!list) box.append(list = el('ul')); list.append(el('li', {}, li[1])); continue; }
      list = null;
      if (h) box.append(el('h4', {}, h[1]));
      else if (line.trim()) box.append(el('p', {}, line.trim()));
    }
    if (!box.childNodes.length) box.append(el('p', { class: 'hint' }, 'No notes for this release.'));
    return box;
  }

  function howTo(s) {
    const k = s.install.kind, v = s.latest?.version;
    if (s.install.canApply) {
      const why = {
        windows: 'The panel downloads the installer, checks it, and runs it. Windows asks for permission on the computer that runs the panel: click Yes there (on an account that is not an administrator, an administrator types their password). If no box pops up, look for a flashing shield icon on the taskbar. The panel stops for about a minute and comes back by itself.',
        mac: 'The panel downloads the new version, checks it, swaps it in for the old one, and starts again. It is gone for about half a minute.',
        linux: s.install.service ? 'The panel downloads the new version, checks it, swaps it in, and its background service starts it again within a few seconds.' : 'The panel downloads the new version, checks it, swaps it in, and starts again.',
      }[k] || '';
      return [el('p', { class: 'hint' }, why + ' Your settings, layout and backups stay as they are.')];
    }
    if (k === 'ha-addon') return [
      el('p', {}, 'Update it in Home Assistant: Settings › Add-ons › WLED Control Panel › Update.'),
      el('p', { class: 'hint' }, 'Home Assistant can take a few hours to notice a new version. To look now, open the Add-on store, tap ⋮ and choose Check for updates.'),
      el('p', {}, link(`https://my.home-assistant.io/redirect/supervisor_addon/?addon=${encodeURIComponent(s.install.haSlug)}`, 'Open the add-on in Home Assistant')),
    ];
    if (k === 'docker') return [
      el('p', {}, 'This panel runs in Docker. Get the new code, rebuild the image and start it again. Your settings stay in the data volume.'),
      el('pre', { class: 'upd-cmd' }, 'git pull\ndocker build -t wled-panel .\ndocker rm -f wled-panel\ndocker run -d --name wled-panel --network host -v wled-panel-data:/data wled-panel'),
    ];
    if (k === 'git') return [
      el('p', {}, 'This panel runs from a copy of the code. Get the new version, then restart the panel:'),
      el('pre', { class: 'upd-cmd' }, 'git pull\nnpm install'),
    ];
    const dl = el('p', {}, link(s.latest?.url || s.releasesPage, v ? `Download ${v} from GitHub` : 'Open the downloads on GitHub'));
    if (['windows', 'mac', 'linux'].includes(k)) return [el('p', { class: 'hint' }, s.install.why || ''), dl];
    return [el('p', {}, 'Download the new version and replace this copy (keep your data folder).'), dl];
  }

  function jobLine(j) {
    const v = j.version ? ` ${j.version}` : '';
    if (j.state === 'downloading') return `Downloading${v}… ${j.progress ? j.progress + '%' : ''}`;
    if (j.state === 'verifying') return 'Checking the download…';
    if (j.state === 'installing') return `Installing${v}…`;
    if (j.state === 'restarting' && st?.install.kind === 'windows') return j.slow
      ? 'Still waiting for Windows. On the panel computer, look for a flashing shield icon on the taskbar and click it, then click Yes. If you cannot find it, download the installer below and run it yourself.'
      : 'The installer is running. If Windows asks for permission on the panel computer, click Yes. This page reloads when the panel is back.';
    if (j.state === 'restarting') return 'Restarting into the new version. This page reloads when it is back…';
    if (j.state === 'error') return `The update did not finish: ${j.error}`;
    return '';
  }

  function render() {
    if (!body || !st) return;
    const s = st, busy = ['downloading', 'verifying', 'installing', 'restarting'].includes(s.job.state);
    const kids = [];
    if (s.available) {
      kids.push(el('p', { class: 'upd-head' }, el('b', {}, `Version ${s.latest.version} is available.`), ` You have ${s.current}.`, s.latest.publishedAt ? el('span', { class: 'hint' }, ` Released ${day(s.latest.publishedAt)}.`) : null));
      kids.push(el('h4', { class: 'upd-sub' }, "What's new"), notes(s.latest.notes), el('p', { class: 'hint' }, link(s.latest.url, 'Full release notes on GitHub')));
      kids.push(...howTo(s));
    } else if (s.latest) {
      kids.push(el('p', { class: 'upd-head' }, el('b', {}, `You have the newest version (${s.current}).`)));
    } else {
      kids.push(el('p', { class: 'upd-head' }, `You have version ${s.current}.`));
    }
    if (s.error) kids.push(el('p', { class: 'hint warn' }, s.error));
    const line = jobLine(s.job);
    if (line) kids.push(el('p', { class: 'upd-job' + (s.job.state === 'error' ? ' warn' : '') }, line));
    if (s.job.state === 'downloading' && s.job.progress) kids.push(el('div', { class: 'upd-bar' }, el('i', { style: `width:${s.job.progress}%` })));
    if (s.job.download && (s.job.state === 'error' || s.job.slow)) {
      kids.push(el('p', {}, link(s.job.download, `Download the ${s.job.version || 'new'} installer`), el('span', { class: 'hint' }, ' Run it on the panel computer. Your settings, layout and backups stay as they are.')));
    }

    const auto = el('input', { type: 'checkbox' }); auto.checked = s.autoCheck;
    auto.onchange = async () => { st = await call('', { method: 'PUT', body: { autoCheck: auto.checked } }).catch(e => (toast(e.message, true), st)); };
    kids.push(el('label', { class: 'upd-auto' }, auto, ' Check for new versions by itself (twice a day)'));
    kids.push(el('p', { class: 'hint' }, `Last checked ${ago(s.checkedAt || s.errorAt)}.`));

    const acts = el('div', { class: 'dlg-actions' });
    acts.append(el('button', { type: 'button', class: 'btn ghost', onclick: () => dlg.close() }, 'Close'));
    acts.append(el('button', { type: 'button', class: 'btn ghost', disabled: busy, onclick: checkNow }, 'Check now'));
    if (s.available && s.install.canApply) acts.append(el('button', { type: 'button', class: 'btn primary', disabled: busy, onclick: applyNow }, busy ? 'Updating…' : `Update to ${s.latest.version}`));
    body.replaceChildren(el('h3', {}, 'Updates'), ...kids, acts);
  }

  async function checkNow() {
    body?.querySelectorAll('button').forEach(b => (b.disabled = true));
    try { st = await call('/check', { method: 'POST' }); } catch (e) { toast(e.message, true); }
    render(); banner();
  }

  async function applyNow() {
    try { st = await call('/apply', { method: 'POST' }); } catch (e) { toast(e.message, true); return; }
    render(); watch();
  }

  // Follow the update: show progress while the panel is up, then wait for the new version to answer.
  function watch() {
    clearInterval(polling);
    const from = st.current, started = Date.now();
    polling = setInterval(async () => {
      try {
        const h = await (await fetch('api/health', { cache: 'no-store' })).json();
        if (h.version && h.version !== from) { clearInterval(polling); location.reload(); return; }
        const s = await call('');
        st = s; render();
        if (s.job.state === 'error' || s.job.state === 'idle') clearInterval(polling);
      } catch { // the panel is restarting
        if (st) { st.job = { state: 'restarting', version: st.job.version }; render(); }
      }
      if (Date.now() - started > 6 * 60e3 && st?.job.state !== 'error') {
        clearInterval(polling);
        if (st) { st.job = { state: 'error', error: 'The panel has not come back yet. Open it again from its icon, or check its log.' }; render(); }
      }
    }, 1500);
  }

  function open() {
    if (!dlg) {
      dlg = el('dialog', { id: 'updDlg', class: 'wide-dlg' });
      body = el('div');
      dlg.append(body);
      document.body.append(dlg);
    }
    if (!st) body.replaceChildren(el('h3', {}, 'Updates'), el('p', { class: 'hint' }, 'Looking for a new version…'));
    else render();
    dlg.showModal();
    // Look again when the window opens, unless the last look was in the last few minutes.
    if (!st || !st.checkedAt || Date.now() - st.checkedAt > 5 * 60e3) checkNow(); else render();
  }

  // Banner under the header (and a dot on the Settings item in the sidebar) when a version is out that was not dismissed.
  function banner() {
    const show = !!(st && st.available && st.skipped !== st.latest.version);
    const dot = document.querySelector('[data-nav="settings"] b .dot');
    if (dot) dot.classList.toggle('hidden', !(st && st.available));
    let b = $('#updBar');
    if (!show) { b?.remove(); return; }
    if (!b) {
      b = el('div', { id: 'updBar', class: 'scanbar upd-bar-top' });
      ($('#scanBar') || $('.top')).after(b);
    }
    b.replaceChildren(
      el('span', {}, `WLED Control Panel ${st.latest.version} is available.`),
      el('button', { type: 'button', class: 'btn primary small', onclick: open }, st.install.canApply ? 'See what’s new and update' : 'See what’s new'),
      el('button', { type: 'button', class: 'btn ghost small', title: 'Hide until the next version', onclick: async () => { st = await call('', { method: 'PUT', body: { skip: st.latest.version } }).catch(() => st); st.skipped = st.latest?.version; banner(); } }, 'Not now'),
    );
  }

  async function init() {
    const navItem = document.querySelector('[data-nav="settings"] b');
    if (navItem && !navItem.querySelector('.dot')) navItem.append(el('span', { class: 'dot upd hidden' }));
    try { st = await call(''); } catch { return; }
    if (['downloading', 'verifying', 'installing', 'restarting'].includes(st.job.state)) watch();
    banner();
    if (st.autoCheck && !st.checkedAt && !st.error) setTimeout(async () => { try { st = await call(''); banner(); } catch { /* offline */ } }, 75e3);
    // The server checks on its own; pick up what it found every so often.
    setInterval(async () => { try { st = await call(''); banner(); } catch { /* offline */ } }, 30 * 60e3);
  }

  window.PanelUpdates = { open };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else setTimeout(init, 0);
})();
