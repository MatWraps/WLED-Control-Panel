// Settings page: the panel's own options in one place (look and feel, backups, remote access, updates,
// help) and the "Advanced options" switch. With it off (new installs), the menu and screens show only the
// everyday basics; power tools are marked with class "adv" and hidden by CSS (body.simple .adv).
// Hiding never stops anything: scenes, schedules and shows that use a hidden tool keep running.
(() => {
  const $ = s => document.querySelector(s);
  const KEY = 'wledpanel.advanced'; // last known value, so the page doesn't flicker while it loads
  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null) continue;
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k in n) n[k] = v;
      else n.setAttribute(k, v);
    }
    n.append(...kids.flat().filter(x => x != null && x !== false));
    return n;
  }
  const toast = (m, e) => window.PanelApp?.toast?.(m, e);

  let advanced = (() => { try { return localStorage.getItem(KEY) !== '0'; } catch { return true; } })();
  function apply() {
    document.body.classList.toggle('simple', !advanced);
    const sw = $('#setAdvanced'); if (sw) sw.checked = advanced;
    try { localStorage.setItem(KEY, advanced ? '1' : '0'); } catch {}
  }
  async function load() {
    try { const r = await fetch('api/ui'); if (r.ok) { advanced = (await r.json()).advanced !== false; apply(); } } catch {}
  }
  async function setAdvanced(on) {
    advanced = !!on; apply();
    try {
      const r = await fetch('api/ui', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ advanced }) });
      if (!r.ok) throw new Error();
      toast(advanced ? 'Advanced options are on. The extra tools are in the menu.' : 'Advanced options are off. Hidden tools keep working in your scenes and schedules.');
    } catch { toast('Could not save that setting', true); }
  }

  const go = key => () => window.PanelNav?.go(key, { from: 'settings' });
  function link(ic, label, why, onclick, cls) {
    return el('button', { type: 'button', class: 'set-link' + (cls ? ' ' + cls : ''), onclick },
      el('span', { class: 'set-ic' }, ic), el('span', {}, el('b', {}, label), el('small', {}, why)), el('span', { class: 'set-go' }, '›'));
  }
  function render() {
    $('#setLinks').replaceChildren(
      link('🛟', 'Backups', 'Save every controller\'s settings and roll back a bad change', go('backup')),
      link('🔒', 'Remote access and password', 'Use the panel safely when you are away from home', go('remote')),
      link('⬆', 'Updates', 'Get the newest version of the panel', go('updates')),
      link('🔗', 'Home Assistant', 'Use your lights in automations and with voice', go('ha')),
      link('📈', 'Health', 'WiFi, memory and power of every controller', go('perf'), 'adv'),
    );
    $('#setHelp').replaceChildren(
      link('🧭', 'Setup guide', 'Find, name and place your lights, step by step', go('setup')),
      link('❓', 'What\'s what', 'What each part of the panel is for', () => { close(); window.PanelTips?.open(); }),
      link('🩺', 'Troubleshoot', 'What\'s wrong and what to try', go('fix')),
      link('💡', 'Show tips again', 'The short help bubbles come back as you go', () => { window.PanelTips?.reset(); close(); toast('Tips will show again as you go.'); }),
    );
    fetch('api/update').then(r => r.json()).then(u => { if (u?.current) $('#setVersion').textContent = window.I18N ? I18N.t('WLED Panel version {0}', u.current) : `WLED Panel version ${u.current}`; }).catch(() => {});
  }

  function open(focus) {
    window.PanelTheme?.fill?.();
    render(); apply();
    const v = $('#settingsView');
    v.classList.remove('hidden');
    v.scrollTop = 0;
    if (focus === 'advanced') {
      const c = $('#setAdvCard');
      c.classList.remove('flash'); void c.offsetWidth; c.classList.add('flash');
    } else if (focus === 'look') {
      $('#themeSel')?.closest('.set-card')?.scrollIntoView({ block: 'start' });
    }
  }
  function close() { $('#settingsView')?.classList.add('hidden'); }

  // Your own translation (lib/langs.js): download a complete file, import it back, or drop it.
  const T = (s, ...v) => (window.I18N ? I18N.t(s, ...v) : s.replace(/\{(\d+)\}/g, (a, n) => v[n] ?? a));
  const curLang = () => window.I18N?.lang || 'en';
  async function transInfo() {
    const list = (await window.I18N?.languages?.()) || [];
    const l = list.find(x => x.code === curLang());
    $('#transDel')?.classList.toggle('hidden', !l?.own);
    const info = $('#transInfo'); if (!info) return;
    info.textContent = curLang() === 'en'
      ? T('The panel is in English now. Download gives an empty file to start a new language.')
      : l?.own ? T('{0}: using your own translation.', l.name) : T('{0}: using the built-in translation.', l?.name || curLang());
  }
  function transInit() {
    $('#setTrans')?.addEventListener('toggle', transInfo);
    $('#transGet')?.addEventListener('click', () => {
      const a = document.createElement('a');
      a.href = 'api/lang/' + (curLang() === 'en' ? 'new' : encodeURIComponent(curLang()));
      a.download = ''; document.body.appendChild(a); a.click(); a.remove();
    });
    $('#transPut')?.addEventListener('click', () => $('#transFile').click());
    $('#transFile')?.addEventListener('change', async e => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      let file;
      try { file = JSON.parse(await f.text()); } catch { return toast(T('That file is not a language file (it could not be read as JSON)'), true); }
      const code = file?._meta?.code && file._meta.code !== 'xx' ? file._meta.code : curLang();
      try {
        const r = await fetch('api/lang/' + encodeURIComponent(code), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(file) });
        const out = await r.json();
        if (!r.ok) throw new Error(out.error || 'failed');
        toast(T('Saved: {0} of {1} lines translated', out.translated, out.total));
        setTimeout(() => window.I18N?.set ? I18N.set(out.code) : location.reload(), 900);
      } catch (err) { toast(T('Could not import: {0}', err.message), true); }
    });
    $('#transDel')?.addEventListener('click', async () => {
      if (!confirm(T('Remove your own translation and use the built-in one? Download it first if you want to keep it.'))) return;
      try { const r = await fetch('api/lang/' + encodeURIComponent(curLang()), { method: 'DELETE' }); if (!r.ok) throw new Error(); location.reload(); } catch { toast('Could not save that setting', true); }
    });
  }

  function init() {
    apply();
    transInit();
    load();
    $('#setAdvanced')?.addEventListener('change', e => setAdvanced(e.target.checked));
    $('#settingsClose')?.addEventListener('click', () => { close(); window.PanelNav?.go('home'); });
    addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#settingsView').classList.contains('hidden') && !document.querySelector('dialog[open]')) close(); });
  }
  window.PanelSettings = { open, close, get advanced() { return advanced; }, setAdvanced };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
