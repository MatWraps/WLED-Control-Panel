// Tools view: Schedules (schedule.js), Performance, Troubleshoot and Backups.
(() => {
  const $ = s => document.querySelector(s);
  const toast = (m, e) => window.PanelApp.toast(m, e);
  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k in n) n[k] = v;
      else n.setAttribute(k, v);
    }
    n.append(...kids.flat().filter(x => x != null && x !== false));
    return n;
  }
  async function api(path, method = 'GET', body) {
    const r = await fetch('api/' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Request failed');
    return j;
  }
  const T = { tab: 'sched', perfTimer: null };

  // ---------- view + tabs ----------
  function open(tab = 'sched') {
    $('#schedView').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    setTab(tab);
  }
  function close(toSettings = false) {
    $('#schedView').classList.add('hidden');
    document.body.style.overflow = '';
    window.PanelSchedule?.hide(); clearInterval(T.perfTimer);
    window.PanelNav?.toolsClosed(toSettings);
  }
  function setTab(tab) {
    T.tab = tab;
    document.querySelectorAll('#toolsTabs button').forEach(b => b.classList.toggle('active', b.dataset.v === tab));
    $('#tabSched').classList.toggle('hidden', tab !== 'sched');
    $('#tabPerf').classList.toggle('hidden', tab !== 'perf');
    $('#tabFix').classList.toggle('hidden', tab !== 'fix');
    $('#tabBackup').classList.toggle('hidden', tab !== 'backup');
    $('#tabRemote').classList.toggle('hidden', tab !== 'remote');
    $('#tabHa').classList.toggle('hidden', tab !== 'ha');
    $('#schedClock').classList.toggle('hidden', tab !== 'sched');
    if (tab === 'sched') window.PanelSchedule.show(); else window.PanelSchedule.hide();
    clearInterval(T.perfTimer);
    if (tab === 'perf') { loadPerf(true); T.perfTimer = setInterval(() => loadPerf(false), 3000); }
    if (tab === 'fix') { loadFix(true); T.perfTimer = setInterval(() => loadFix(false), 10000); }
    if (tab === 'backup') loadBackups();
    if (tab === 'remote') loadRemote();
    if (tab === 'ha') loadHa();
  }

  // ---------- Performance ----------
  const LEVEL = { ok: ['Healthy', 'ok'], warn: ['Needs attention', 'warn'], crit: ['Problem', 'crit'], unknown: ['Checking...', ''] };
  const fmtUp = s => { if (s == null) return '—'; const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60); return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`; };
  function spark(values, { max, warnBelow, color = '#4f8cff' } = {}) {
    const c = el('canvas', { class: 'spark', width: 240, height: 44 });
    const v = values.filter(x => x != null);
    if (v.length < 2) return c;
    const ctx = c.getContext('2d'), W = 240, H = 44;
    const hi = max ?? Math.max(...v) * 1.1, lo = 0;
    const y = x => H - 3 - ((x - lo) / Math.max(1e-9, hi - lo)) * (H - 6);
    if (warnBelow != null) { ctx.fillStyle = 'rgba(255,170,60,.10)'; ctx.fillRect(0, y(warnBelow), W, H - y(warnBelow)); }
    ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.beginPath();
    let started = false;
    values.forEach((x, i) => {
      const px = (i / Math.max(1, values.length - 1)) * W;
      if (x == null) { started = false; return; }
      if (!started) { ctx.moveTo(px, y(x)); started = true; } else ctx.lineTo(px, y(x));
    });
    ctx.stroke();
    return c;
  }
  function tile(label, value, sub, extra, level) {
    return el('div', { class: 'ptile' + (level ? ' ' + level : '') }, el('small', {}, label), el('b', {}, value), sub && el('span', { class: 'hint' }, sub), extra);
  }
  function bar(frac, level) { return el('div', { class: 'pbar' + (level ? ' ' + level : '') }, el('i', { style: `width:${Math.max(2, Math.min(100, frac * 100))}%` })); }
  function perfCard(d) {
    const L = d.last || {}, [lvlText, lvlCls] = LEVEL[d.level] || LEVEL.unknown;
    const small = /8266/.test(d.info?.arch || '');
    const heapTotal = small ? 80 * 1024 : 320 * 1024;
    const wl = re => (d.warnings.find(w => re.test(w.text)) || {}).level;
    const offline = L.offline;
    return el('div', { class: `card perf-card ${lvlCls}` },
      el('div', { class: 'perf-head' }, el('b', {}, d.name), el('span', { class: `badge lvl-${lvlCls}` }, lvlText),
        el('span', { class: 'hint' }, [d.info?.arch, d.info?.ver && 'WLED ' + d.info.ver, d.ip].filter(Boolean).join(' · '))),
      d.warnings.length ? el('ul', { class: 'perf-warn' }, ...d.warnings.map(w => el('li', { class: w.level }, el('b', {}, w.text), w.tip && el('span', {}, ' ' + w.tip)))) : null,
      offline ? null : el('div', { class: 'ptiles' },
        tile('Free memory', L.heap != null ? `${Math.round(L.heap / 1024)} KB` : '—', L.maxalloc != null ? `largest block ${Math.round(L.maxalloc / 1024)} KB${L.psram ? ` · PSRAM ${Math.round(L.psram / 1024)} KB` : ''}` : '',
          [bar(L.heap / heapTotal, wl(/memory/i)), spark(d.history.heap, { warnBelow: small ? 12000 : 24000, color: '#7cc4ff' })], wl(/memory/i)),
        d.fpsMode === 'off' ? tile('Frame rate', 'Off', 'the light is off, so WLED draws no frames', spark(d.history.fps, { max: (d.targetFps || 42) * 1.15, color: '#9be38a' })) :
        d.fpsMode === 'still' ? tile('Frame rate', 'Still', `showing a solid color: WLED only redraws when something changes (${Math.round(L.fps ?? 0)} FPS is normal)`, spark(d.history.fps, { max: (d.targetFps || 42) * 1.15, color: '#9be38a' })) :
        tile('Frame rate', L.fps != null ? `${Math.round(d.avgFps ?? L.fps)} / ${d.targetFps || 42} FPS` : '—', L.live ? 'streaming from the panel or another source' : `${L.leds} LEDs`,
          [bar((d.avgFps ?? L.fps) / (d.targetFps || 42), wl(/Frame rate/)), spark(d.history.fps, { max: (d.targetFps || 42) * 1.15, warnBelow: (d.targetFps || 42) * 0.7, color: '#9be38a' })], wl(/Frame rate/)),
        tile('WiFi', L.signal != null ? `${L.signal}%` : '—', L.rssi != null ? `${L.rssi} dBm · channel ${L.channel ?? '?'}` : '',
          [bar((L.signal || 0) / 100, wl(/WiFi/)), spark(d.history.signal, { max: 100, warnBelow: 50, color: '#f2c94c' })], wl(/WiFi/)),
        tile('Power', L.maxpwr ? `${(L.pwr / 1000).toFixed(2)} A` : (L.pwr ? `${(L.pwr / 1000).toFixed(2)} A` : 'not measured'), L.maxpwr ? `limit ${(L.maxpwr / 1000).toFixed(1)} A (estimated by WLED)` : 'turn on the current limiter in WLED to see this',
          L.maxpwr ? bar(L.pwr / L.maxpwr, wl(/power limit/)) : null, wl(/power limit/)),
        tile('Up for', fmtUp(L.uptime), d.reboots.length ? `${d.reboots.length} restart(s) seen, last ${new Date(d.reboots[0].at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'no restarts seen', null, wl(/Restarted/)),
        tile('Storage', L.fst ? `${Math.round((L.fsu / L.fst) * 100)}%` : '—', L.fst ? `${L.fsu} of ${L.fst} KB (presets, palettes)` : '', L.fst ? bar(L.fsu / L.fst, wl(/Storage/)) : null, wl(/Storage/))));
  }
  async function loadPerf(refresh) {
    try {
      const st = await api('performance' + (refresh ? '?refresh=1' : ''));
      const s = st.summary;
      $('#perfSummary').textContent = `${s.ok} healthy${s.warn ? ` · ${s.warn} need attention` : ''}${s.crit ? ` · ${s.crit} with problems` : ''}`;
      $('#perfList').replaceChildren(...(st.devices.length ? st.devices.map(perfCard) : [el('p', { class: 'hint' }, 'No controllers yet.')]));
      setDot(s);
    } catch (e) { if (refresh) toast(e.message, true); }
  }
  function setDot(s) {
    const dot = $('#perfDot');
    dot.classList.toggle('hidden', !s.crit && !s.warn);
    dot.className = 'dot' + (s.crit ? ' crit' : s.warn ? ' warn' : ' hidden');
    $('#btnPerf').title = s.crit || s.warn ? `${s.crit + s.warn} controller(s) need a look` : 'All controllers healthy';
  }
  // A small dot on the Health button when something needs a look.
  const bgCheck = () => api('performance?bg=1').then(st => setDot(st.summary)).catch(() => {});

  // ---------- Troubleshoot ----------
  // Findings come from lib/diagnose.js; the bug-report text from lib/report.js (English, no addresses).
  const FIX_ICON = { crit: '⛔', warn: '⚠️', info: 'ℹ️' };
  const FIX_ACTION = {
    scan: ['📡 Find controllers', () => { close(); document.querySelector('#btnScan')?.click(); }],
    sched: ['⏰ Open Schedules', () => setTab('sched')],
    perf: ['📈 Open Health', () => setTab('perf')],
  };
  function fixCard(f) {
    const act = FIX_ACTION[f.action];
    return el('div', { class: `card fix-card ${f.level}` },
      el('div', { class: 'perf-head' }, el('span', {}, FIX_ICON[f.level] || ''), el('b', {}, f.title),
        f.subject && el('span', { class: 'badge' }, (f.area === 'schedule' ? '⏰ ' : '💡 ') + f.subject)),
      f.why && el('p', {}, f.why),
      f.steps.length ? el('div', { class: 'hint' }, 'Try this:') : null,
      f.steps.length ? el('ol', {}, ...f.steps.map(t => el('li', {}, t))) : null,
      act && el('div', { class: 'fix-act' }, el('button', { class: 'btn ghost', onclick: act[1] }, act[0])));
  }
  let fixKey = '';
  async function loadFix(refresh) {
    try {
      const r = await api('troubleshoot' + (refresh ? '?refresh=1' : ''));
      const c = r.counts;
      $('#fixSummary').textContent = r.findings.length ? `${c.crit} problem(s) · ${c.warn} warning(s)` : '';
      const key = JSON.stringify(r.findings);
      if (key !== fixKey || refresh) { // don't redraw (and lose the scroll spot) when nothing changed
        fixKey = key;
        $('#fixList').replaceChildren(...(r.findings.length ? r.findings.map(fixCard)
          : [el('div', { class: 'card sched-card fix-ok' }, el('b', {}, '✅ Everything looks fine'),
            el('span', { class: 'hint' }, c.controllers ? `No problems found with your ${c.controllers} controller(s) and ${c.schedules} schedule(s).` : 'Add a controller first: run Find controllers, or use the Setup guide.'),
            c.checking ? el('div', { class: 'hint' }, `Still checking ${c.checking} controller(s)...`) : null)]));
      }
      if (refresh || $('#fixText').value === '') loadReport();
    } catch (e) { if (refresh) toast(e.message, true); }
  }
  async function loadReport() {
    try {
      const { text, issue } = await api('troubleshoot/report' + ($('#fixNames').checked ? '?names=1' : ''));
      $('#fixText').value = text;
      $('#fixIssue').href = issue; // a new GitHub issue, with the report filled in when it fits in a link
      return text;
    } catch (e) { toast(e.message, true); return ''; }
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* not a secure page (plain http on the LAN): fall back */ }
    const ta = $('#fixText');
    ta.closest('details').open = true;
    ta.focus(); ta.select();
    try { return document.execCommand('copy'); } catch { return false; }
  }

  // ---------- Backups ----------
  const REASON = { manual: 'Manual', daily: 'Daily (automatic)', 'before-rename': 'Automatic: before a rename', 'before-audio': 'Automatic: before audio sync change', 'before-restore': 'Automatic: before a restore' };
  let dlgEl;
  function dialog(title, body, okText, onOk) {
    dlgEl?.remove();
    dlgEl = el('dialog', { class: 'wide-dlg' }, el('form', { method: 'dialog' }, el('h3', {}, title), body,
      el('div', { class: 'dlg-actions' }, el('button', { class: 'btn ghost', value: 'cancel' }, okText ? 'Cancel' : 'Close'), okText && el('button', { class: 'btn primary', value: 'ok' }, okText))));
    document.body.append(dlgEl);
    dlgEl.addEventListener('close', () => { if (dlgEl.returnValue === 'ok' && onOk) onOk(); });
    dlgEl.showModal();
  }
  function restoreDlg(m) {
    const devs = m.devices.filter(d => d.ok).map(d => ({ d, c: el('input', { type: 'checkbox', checked: true }) }));
    const part = (label, on, hint) => { const c = el('input', { type: 'checkbox', checked: on }); return { c, row: el('label', { class: 'chk block' }, c, ' ', el('b', {}, label), hint && el('span', { class: 'hint' }, ' ' + hint)) }; };
    const pState = part('What it was showing', true, 'colors, effects, brightness, segments');
    const pPre = part('Saved presets and playlists', true, 'on the controller');
    const pCfg = part('All settings', false, 'WiFi, LED outputs, sync, usermods, time. The controller restarts.');
    const pPanel = part('Panel setup', false, 'groups, layout, your effects, presets, playlists, schedules, names');
    if (!m.panel) pPanel.row.classList.add('hidden');
    dialog(`Restore backup from ${new Date(m.at).toLocaleString()}`, el('div', {},
      el('p', { class: 'hint' }, 'First the panel backs up how things are right now, so you can undo this restore too.'),
      el('div', { class: 'field' }, 'Restore these', pState.row, pPre.row, pCfg.row, pPanel.row),
      devs.length ? el('div', { class: 'field' }, 'On these controllers', ...devs.map(x => el('label', { class: 'chk block' }, x.c, ' ' + x.d.name))) : null,
    ), 'Restore', async () => {
      const parts = [pState.c.checked && 'state', pPre.c.checked && 'presets', pCfg.c.checked && 'cfg'].filter(Boolean);
      const deviceIds = devs.filter(x => x.c.checked).map(x => x.d.id);
      if (!parts.length && !pPanel.c.checked) return toast('Nothing picked to restore', true);
      try {
        toast('Restoring...');
        const r = await api(`backups/${m.id}/restore`, 'POST', { parts, deviceIds, panel: pPanel.c.checked });
        const errs = r.results.flatMap(x => x.errors.map(e => `${x.name}: ${e}`));
        const reb = r.results.filter(x => x.rebooting).length;
        toast(errs.length ? `Restored with problems: ${errs.join('; ')}` : `Restored${reb ? `. ${reb} controller(s) are restarting (about 10 seconds)` : ''}.${r.panelRestored ? ' Panel setup restored; reloading...' : ''}`, !!errs.length);
        if (r.panelRestored) setTimeout(() => location.reload(), 1500);
        loadBackups();
        window.PanelApp.refreshStates?.();
      } catch (e) { toast(e.message, true); }
    });
  }
  async function compareDlg(m) {
    const devs = m.devices.filter(d => d.ok);
    if (!devs.length) return toast('No controllers in this backup', true);
    const sel = el('select', {}, ...devs.map(d => el('option', { value: d.id }, d.name)));
    const out = el('div', { class: 'cmp' }, el('p', { class: 'hint' }, 'Loading...'));
    const fmt = v => (v === undefined ? '(none)' : typeof v === 'string' ? `"${v}"` : JSON.stringify(v));
    const show = async () => {
      out.replaceChildren(el('p', { class: 'hint' }, 'Reading the controller...'));
      try {
        const c = await api(`backups/${m.id}/compare?device=${encodeURIComponent(sel.value)}`);
        const list = (title, rows) => [el('h4', {}, title), rows.length ? el('ul', {}, ...rows) : el('p', { class: 'hint' }, 'No changes.')];
        out.replaceChildren(
          ...list('Settings', c.settings.map(x => el('li', {}, el('code', {}, x.path), ': ', el('s', {}, fmt(x.was)), ' → ', el('b', {}, fmt(x.now))))),
          ...list('Presets', [...c.presets.added.map(n => el('li', {}, '+ added ', el('b', {}, n))), ...c.presets.removed.map(n => el('li', {}, '− removed ', el('b', {}, n))), ...c.presets.changed.map(n => el('li', {}, '~ changed ', el('b', {}, n)))]),
          ...list('What it is showing', c.look.slice(0, 30).map(x => el('li', {}, el('code', {}, x.path), ': ', el('s', {}, fmt(x.was)), ' → ', el('b', {}, fmt(x.now))))),
        );
      } catch (e) { out.replaceChildren(el('p', { class: 'hint' }, e.message)); }
    };
    sel.onchange = show;
    dialog('What changed since this backup', el('div', {}, el('label', { class: 'field' }, 'Controller', sel), out), null);
    show();
  }
  async function loadBackups() {
    let list;
    try { list = await api('backups'); } catch (e) { return toast(e.message, true); }
    $('#bkList').replaceChildren(...(list.length ? list.map(m => {
      const ok = m.devices.filter(d => d.ok).length, bad = m.devices.filter(d => !d.ok);
      return el('div', { class: 'card sched-card bk-row' + (m.auto ? ' auto' : '') },
        el('div', { class: 'sched-main' },
          el('b', {}, m.label || new Date(m.at).toLocaleString()),
          el('div', { class: 'hint' }, `${new Date(m.at).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · ${m.imported ? 'Imported' : REASON[m.reason] || m.reason}${m.keep ? ' · kept' : ''}`),
          el('div', { class: 'hint' }, `${ok} controller(s)${m.panel ? ' + panel setup' : ''}${bad.length ? ` · couldn't reach ${bad.map(d => d.name).join(', ')}` : ''}: ${m.devices.filter(d => d.ok).map(d => d.name).join(', ')}`)),
        el('div', { class: 'lib-btns' },
          el('button', { class: 'btn primary xs', onclick: () => restoreDlg(m) }, '↺ Restore'),
          el('button', { class: 'btn ghost xs', onclick: () => compareDlg(m) }, '⇄ What changed'),
          el('button', { class: 'btn ghost xs', title: m.auto ? 'Keep it (automatic backups are trimmed to the newest 40)' : 'Rename', onclick: async () => {
            const label = prompt('Name this backup', m.label || ''); if (label == null) return;
            await api('backups/' + m.id, 'PATCH', { label, keep: true }); loadBackups();
          } }, m.auto && !m.keep ? '☆ Keep' : '✎'),
          el('a', { class: 'btn ghost xs', href: `api/backups/${m.id}/download`, download: '' }, '⬇'),
          el('button', { class: 'btn danger xs', onclick: async () => { if (!confirm('Delete this backup?')) return; await api('backups/' + m.id, 'DELETE'); loadBackups(); } }, '🗑')));
    }) : [el('p', { class: 'hint' }, 'No backups yet. Press + Back up now before you start changing things.')]));
  }

  // ---------- Remote access ----------
  async function loadRemote() {
    let st;
    try { st = await api('security'); } catch (e) { return toast(e.message, true); }
    const ts = st.addresses.find(a => a.tailscale);
    const lan = st.addresses.filter(a => !a.tailscale);
    const user = el('input', { type: 'text', class: 'search', value: st.user || 'admin', autocomplete: 'username' });
    const pw = el('input', { type: 'password', class: 'search', placeholder: st.enabled ? 'Leave empty to keep the current one' : 'At least 8 characters', autocomplete: 'new-password' });
    const mode = el('select', {}, el('option', { value: 'remote' }, 'Only when away from home (recommended)'), el('option', { value: 'always' }, 'Always, even at home'));
    mode.value = st.mode || 'remote';
    const save = async enabled => {
      try {
        await api('security', 'PUT', enabled ? { enabled: true, user: user.value, password: pw.value || undefined, mode: mode.value } : { enabled: false });
        toast(enabled ? 'Password saved. Your browser will ask for it when you connect from outside.' : 'Password turned off');
        loadRemote();
      } catch (e) { toast(e.message, true); }
    };
    const step = (n, title, ...body) => el('li', {}, el('b', {}, title), el('div', { class: 'hint' }, ...body));
    $('#remoteBody').replaceChildren(
      el('div', { class: 'card sched-card' },
        el('h3', {}, '1. Reach the panel securely with Tailscale (free)'),
        el('p', { class: 'hint' }, 'Tailscale makes a private, encrypted link between your phone and this computer, with nothing opened to the internet. Please don\'t forward a port on your router to the panel or to your WLED controllers: they have no protection of their own.'),
        el('ol', { class: 'steps' },
          step(1, 'Install Tailscale on this computer', 'tailscale.com/download, then sign in.'),
          step(2, 'Install the Tailscale app on your phone', 'Sign in with the same account.'),
          step(3, 'Open the panel from your phone, anywhere', ts ? el('span', {}, 'Use ', el('code', {}, `http://${ts.address}:${st.port}`), ' (this computer\'s Tailscale address).') : 'Use this computer\'s Tailscale address with port ' + st.port + '. It shows here once Tailscale is running.'),
          step(4, 'Optional: give it a name', 'Turn on MagicDNS in the Tailscale admin page, then use http://<computer-name>:' + st.port + '.')),
        el('p', { class: 'hint' }, ts ? `✓ Tailscale is running on this computer (${ts.address}).` : 'Tailscale was not found on this computer yet.', lan.length ? ` At home, the panel is at ${lan.map(a => `http://${a.address}:${st.port}`).join(' or ')}.` : ''),
        el('p', { class: 'hint' }, 'Using Home Assistant later? The add-on version will work through Home Assistant\'s own remote access instead.')),
      el('div', { class: 'card sched-card' },
        el('h3', {}, '2. Add a password ' + (st.enabled ? '✓ on' : '(off)')),
        el('p', { class: 'hint' }, 'Anyone who can reach the panel can control your lights, so set a password before using it from outside. With the recommended setting, devices on your home WiFi still open it without a password.'),
        st.fromEnv ? el('p', { class: 'hint' }, 'The password is set on the server with WLED_PANEL_PASSWORD.') : el('div', {},
          el('label', { class: 'field' }, 'User name', user),
          el('label', { class: 'field' }, st.enabled ? 'New password' : 'Password', pw),
          el('label', { class: 'field' }, 'Ask for it', mode),
          el('div', { class: 'lrow' }, el('button', { class: 'btn primary', onclick: () => save(true) }, st.enabled ? 'Save' : 'Turn on password'), st.enabled && el('button', { class: 'btn ghost', onclick: () => { if (confirm('Turn the password off?')) save(false); } }, 'Turn off'))),
        el('p', { class: 'hint' }, `You are connected from ${st.you.ip} (${st.you.local ? 'home network' : 'outside your home network'}).`)),
    );
  }

  // ---------- Home Assistant (MQTT discovery, see lib/hass.js) ----------
  async function loadHa(again = 0) {
    let st;
    try { st = await api('homeassistant'); } catch (e) { return toast(e.message, true); }
    if (T.tab !== 'ha') return;
    const on = st.status === 'connected';
    const where = st.using ? `${st.using.host}:${st.using.port}` : '';
    const line = on ? `✓ Connected to the MQTT broker at ${where}. ${st.entities} entities are in Home Assistant under the device "WLED Panel".`
      : st.status === 'connecting' ? `Connecting to ${where || 'the broker'}...${st.error ? ' ' + st.error + '.' : ''}`
      : st.status === 'error' ? `Not connected: ${st.error}.` : 'Off.';
    const save = async body => {
      try { await api('homeassistant', 'PUT', body); toast(body.enabled === false ? 'Home Assistant link turned off' : 'Saved. Connecting...'); }
      catch (e) { return toast(e.message, true); }
      loadHa(); setTimeout(() => loadHa(), 2500);
    };
    const B = st.broker;
    const host = el('input', { type: 'text', class: 'search', value: B.host, placeholder: 'homeassistant.local or 192.168.1.10' });
    const port = el('input', { type: 'number', class: 'search', value: B.port || '', placeholder: '1883' });
    const user = el('input', { type: 'text', class: 'search', value: B.username, autocomplete: 'off' });
    const pw = el('input', { type: 'password', class: 'search', placeholder: B.hasPassword ? 'Leave empty to keep the saved one' : '', autocomplete: 'new-password' });
    const tlsBox = el('input', { type: 'checkbox', checked: B.tls });
    const code = t => el('pre', { class: 'code' }, t);
    $('#haBody').replaceChildren(
      el('div', { class: 'card sched-card' },
        el('h3', {}, 'Connection ' + (on ? '✓ on' : st.enabled ? '' : '(off)')),
        el('p', { class: 'hint' }, 'The panel shows up in Home Assistant as a device with scenes, lights and sensors, through MQTT. Home Assistant automations, dashboards and voice assistants can then turn on your scenes and themes, and switch your groups.'),
        el('p', { class: st.error && !on ? 'hint warn' : 'hint' }, line),
        st.addon ? el('div', {},
          el('p', { class: 'hint' }, 'Running as a Home Assistant add-on: the panel uses Home Assistant\'s own MQTT broker automatically. If you don\'t have one yet, install the Mosquitto broker add-on (Settings > Add-ons > Add-on store), then add the MQTT integration when Home Assistant offers it.'),
          el('div', { class: 'lrow' }, st.enabled ? el('button', { class: 'btn ghost', onclick: () => save({ enabled: false }) }, 'Turn off') : el('button', { class: 'btn primary', onclick: () => save({ enabled: true }) }, 'Turn on')))
        : st.fromEnv ? el('p', { class: 'hint' }, 'The broker is set on the server with MQTT_URL.')
        : el('div', {},
          el('p', { class: 'hint' }, 'Enter your MQTT broker. With the Mosquitto add-on that is your Home Assistant address, port 1883, and a Home Assistant user name and password (or a user made for MQTT).'),
          el('label', { class: 'field' }, 'Broker address', host),
          el('label', { class: 'field' }, 'Port', port),
          el('label', { class: 'field' }, 'User name', user),
          el('label', { class: 'field' }, 'Password', pw),
          el('label', { class: 'field' }, el('span', {}, tlsBox, ' Use TLS (usually port 8883)')),
          el('div', { class: 'lrow' },
            el('button', { class: 'btn primary', onclick: () => save({ enabled: true, host: host.value, port: port.value, username: user.value, password: pw.value || undefined, tls: tlsBox.checked }) }, st.enabled ? 'Save and reconnect' : 'Connect'),
            st.enabled && el('button', { class: 'btn ghost', onclick: () => save({ enabled: false }) }, 'Turn off'))),
        on && el('div', { class: 'lrow' }, el('button', { class: 'btn ghost xs', title: 'Send every entity to Home Assistant again', onclick: async () => { await api('homeassistant/republish', 'POST'); toast('Sent to Home Assistant again'); } }, '⟳ Send again'))),
      el('div', { class: 'card sched-card' },
        el('h3', {}, 'What you get in Home Assistant'),
        el('ul', { class: 'steps' },
          el('li', {}, el('b', {}, 'A scene for each of your scenes'), el('div', { class: 'hint' }, st.looks.length ? st.looks.map(l => l.name).join(', ') : 'Save a scene (☆ anywhere in the panel) and it appears here.')),
          el('li', {}, el('b', {}, 'Scene and Theme pickers'), el('div', { class: 'hint' }, 'Pick a scene or a holiday/season theme from one list. Picking None stops what\'s playing.')),
          el('li', {}, el('b', {}, 'A light for each group, plus All lights'), el('div', { class: 'hint' }, 'On/off, brightness and color. The themes are in its effect list.')),
          el('li', {}, el('b', {}, 'Switches'), el('div', { class: 'hint' }, 'Turn each schedule on or off (handy while you\'re away), and Give way to other apps.')),
          el('li', {}, el('b', {}, 'Status'), el('div', { class: 'hint' }, 'Now playing, Driving (native / streamed), Controllers online, Giving way. Plus Stop show and Find controllers buttons.')))),
      el('div', { class: 'card sched-card' },
        el('h3', {}, 'Examples'),
        el('p', { class: 'hint' }, 'Voice: "Hey Google, activate Candy cane" or "Hey Google, turn on Porch" once the entities are exposed to your assistant (Settings > Voice assistants > Expose).'),
        el('p', { class: 'hint' }, 'A Big show at sunset (Settings > Automations, Edit in YAML):'),
        code('triggers:\n  - trigger: sun\n    event: sunset\nactions:\n  - action: scene.turn_on\n    target:\n      entity_id: scene.wled_panel_candy_cane'),
        el('p', { class: 'hint' }, 'A theme on game day (any team works by name, even ones not in the list):'),
        code(`actions:\n  - action: mqtt.publish\n    data:\n      topic: ${st.topic}/theme/set\n      payload: Kansas City Chiefs`)),
    );
    if (st.status === 'connecting' && again < 5) setTimeout(() => loadHa(again + 1), 3000);
  }

  function init() {
    $('#btnSched').addEventListener('click', () => open('sched'));
    $('#btnPerf').addEventListener('click', () => open('perf'));
    $('#btnBackup').addEventListener('click', () => open('backup'));
    $('#schedClose').addEventListener('click', () => close(true));
    document.querySelectorAll('#toolsTabs button').forEach(b => b.addEventListener('click', () => setTab(b.dataset.v)));
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#schedView').classList.contains('hidden') && !document.querySelector('dialog[open]')) close(true); });
    $('#perfRefresh').addEventListener('click', () => loadPerf(true));
    $('#perfFix').addEventListener('click', () => setTab('fix'));
    $('#fixRefresh').addEventListener('click', () => loadFix(true));
    $('#fixNames').addEventListener('change', loadReport);
    $('#fixCopy').addEventListener('click', async () => {
      const text = await loadReport();
      if (!text) return;
      if (await copyText(text)) toast('Copied. Paste it into your bug report.');
      else toast('Couldn\'t copy by itself: select the text below and copy it.', true);
    });
    $('#fixIssue').addEventListener('click', () => { copyText($('#fixText').value).catch(() => {}); });
    $('#bkNew').addEventListener('click', async () => {
      const label = prompt('Name this backup (optional)', `Before changes ${new Date().toLocaleDateString()}`);
      if (label === null) return;
      $('#bkNew').disabled = true; $('#bkNew').textContent = 'Backing up...';
      try { const m = await api('backups', 'POST', { label }); const bad = m.devices.filter(d => !d.ok); toast(`Backed up ${m.devices.length - bad.length} controller(s) and the panel.${bad.length ? ` Couldn't reach ${bad.map(d => d.name).join(', ')}.` : ''}`, !!bad.length); }
      catch (e) { toast(e.message, true); }
      $('#bkNew').disabled = false; $('#bkNew').textContent = '+ Back up now';
      loadBackups();
    });
    $('#bkImport').addEventListener('click', () => $('#bkFile').click());
    $('#bkFile').addEventListener('change', async () => {
      const f = $('#bkFile').files[0]; if (!f) return;
      try { await api('backups/import', 'POST', JSON.parse(await f.text())); toast('Backup imported'); loadBackups(); }
      catch (e) { toast(e.message.includes('JSON') ? 'That file is not valid JSON' : e.message, true); }
      $('#bkFile').value = '';
    });
    bgCheck(); setInterval(bgCheck, 60000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.PanelTools = { open, close };
})();
