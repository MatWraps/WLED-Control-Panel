// Scenes: saved looks you turn on with one tap. Home shows your favourites, the Scenes page lists them all, and
// Themes, Big show, Create and every controller/group sheet can save what they show as a scene. Schedules turn
// scenes on. Whether a scene runs on the controllers themselves or is streamed is worked out by the panel.
(() => {
  const $ = s => document.querySelector(s);
  const toast = (m, e) => window.PanelApp.toast(m, e);
  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null) continue;
      if (k === 'class') n.className = v;
      else if (k === 'style') n.style.cssText = v;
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
  const SN = { scenes: [], active: null, playlist: null, showFx: null, timer: null, loaded: false };
  const KIND = {
    look: ['🎨', 'Colors & effect', 'Every controller runs a WLED effect in your colors'],
    show: ['🏠', 'Whole-house show', 'One picture across your house (uses My house)'],
    snapshot: ['📸', "What's on now", 'Each controller exactly as it was when you saved it'],
    wledPreset: ['💾', 'WLED preset', 'A preset saved on the controllers themselves'],
    playlist: ['🔁', 'Playlist', 'Other scenes one after another'],
    off: ['⏻', 'Off', 'Turn the lights off'],
  };
  const ICONS = ['✨', '🎄', '🎃', '❄️', '🇺🇸', '🎉', '💡', '🌙', '🔥', '🌈', '❤️', '🏈', '⚽', '🎂', '🕯', '🌊', '🍀', '🐰', '⭐', '🏠'];
  const hexToRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const rgbToHex = c => '#' + c.slice(0, 3).map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
  const bar = hex => (hex?.length ? `background:linear-gradient(90deg, ${hex.map((h, i) => `${h} ${(i / hex.length) * 100}%, ${h} ${((i + 1) / hex.length) * 100}%`).join(',')})` : 'background:linear-gradient(90deg,#3a4256,#59627a)');

  async function load() {
    try { Object.assign(SN, await api('scenes')); SN.loaded = true; } catch { /* offline */ }
    if (!SN.showFx && SN.scenes.some(x => x.look.kind === 'show')) { try { SN.showFx = (await api('show')).effects; } catch { /* offline */ } }
    renderHome();
    if (isOpen()) renderPage();
    return SN.scenes;
  }

  // ---------- describing a scene ----------
  function targetText(t) {
    const S = window.PanelApp.S;
    if (!t || t.all) return 'All controllers';
    const lights = S.devices.filter(d => d.role !== 'sound');
    if (!(t.groups || []).length && lights.length > 1 && lights.every(d => (t.devices || []).includes(d.id))) return 'All controllers';
    const names = [...(t.groups || []).map(id => S.groups.find(g => g.id === id)?.name), ...(t.devices || []).map(id => S.devices.find(d => d.id === id)?.name)].filter(Boolean);
    return names.length ? names.join(', ') : 'No controllers';
  }
  function runsText(s) {
    const r = s.runs || {};
    if (r.run === 'stream') return el('span', { class: 'drv streamed', title: (r.why || 'The panel draws every pixel and streams it') + '. The panel has to stay on while it plays.' }, '📡 Streamed');
    if (r.run === 'mixed') return el('span', { class: 'drv mixed', title: 'Some steps run on the controllers, some are streamed' }, '🔀 Mixed');
    return el('span', { class: 'drv native', title: 'The controllers run it themselves: light on WiFi, and it keeps going if the panel is off' }, '⚡ On the controllers');
  }
  function lookText(s) {
    const L = s.look;
    if (L.kind === 'playlist') return `${L.steps.length} scene${L.steps.length === 1 ? '' : 's'}, ${Math.round(L.steps.reduce((a, x) => a + x.dur, 0) / 6) / 10} min${L.loop ? ', loops' : ''}${L.shuffle ? ', shuffled' : ''}`;
    if (L.kind === 'wledPreset') return s.wled ? (s.wled.edited ? 'From the WLED app (changed here)' : 'Saved in the WLED app') + (L.psBy ? '' : ` as preset ${L.ps}`) : `WLED preset ${L.ps}`;
    if (L.kind === 'snapshot') return `${Object.keys(L.states).length} controller${Object.keys(L.states).length === 1 ? '' : 's'} as saved`;
    if (L.kind === 'show') { const o = L.opts || {}; return o.source === 'custom' ? 'Your Create effect' : o.source === 'master' ? 'Follows a master controller' : (SN.showFx?.[o.effect] || 'Big show'); }
    if (L.kind === 'look') return [].concat(L.seg?.fxName || [])[0] || 'Colors';
    return KIND[L.kind][1];
  }

  // ---------- turning scenes on ----------
  async function activate(s) {
    try {
      const r = await api(`scenes/${s.id}/activate`, 'POST', {});
      const okText = `${s.icon || '✨'} ${s.name}` + (r.waiting ? ` · ${r.waiting} waiting for another app` : '') + (r.run === 'stream' && r.whyStream ? ' · streamed' : '');
      if (window.PanelResults) window.PanelResults.sceneOn(s, r, okText); else toast(okText, !!r.failed);
      await load();
      window.PanelApp.refreshStates?.();
      window.PanelLayout?.refreshShow?.().catch(() => {});
    } catch (e) { toast(e.message === 'Place your props in the Layout first' ? 'This scene is a whole-house show. Place your lights in My house first.' : e.message, true); }
  }
  async function stopPlaylist() { await api('scenes/stop', 'POST', {}); await load(); }

  // ---------- Home: favourite scenes as one-tap chips ----------
  // Presets read from the controllers aren't starred, so on Home they'd be invisible. Until one is starred, a chip says they're there.
  const wledWaiting = () => { const w = SN.scenes.filter(x => x.wled); return w.length && !w.some(x => x.favorite) ? w.length : 0; };
  function renderHome() {
    const box = $('#sceneRow');
    if (!box) return;
    const favs = SN.scenes.filter(s => s.favorite);
    const act = SN.active?.id;
    box.replaceChildren(...[
      el('span', { class: 'qlabel' }, 'Scenes:'),
      ...favs.map(s => el('button', { class: 'scene-chip' + (act === s.id ? ' on' : ''), title: `${lookText(s)} · ${targetText(s.targets)}`, onclick: () => activate(s) },
        el('i', { style: bar(s.colors) }), (s.icon || '✨') + ' ', el('b', {}, s.name))),
      SN.playlist ? el('button', { class: 'scene-chip stop', title: `Now: ${SN.playlist.current?.name || ''}`, onclick: stopPlaylist }, '■ Stop ', el('b', {}, SN.playlist.name)) : null,
      el('button', { class: 'qchip', title: 'Save what your lights show right now as a scene', onclick: () => saveWhatsOn({ all: true }) }, '☆ Save what\'s on'),
      wledWaiting() ? el('button', { class: 'qchip', title: 'Presets saved in the WLED app. Star one to put it here.', onclick: () => window.PanelNav?.go('scenes') }, `💾 ${wledWaiting()} WLED preset(s) ›`) : null,
      el('button', { class: 'qchip', onclick: () => window.PanelNav?.go('scenes') }, favs.length ? 'All scenes ›' : 'Scenes ›')].filter(Boolean));
  }

  // ---------- Scenes page ----------
  const isOpen = () => !$('#scenesView').classList.contains('hidden');
  function open() {
    $('#scenesView').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    renderPage(); load();
    clearInterval(SN.timer);
    SN.timer = setInterval(() => { if (SN.playlist) load(); }, 5000);
  }
  function close() {
    $('#scenesView').classList.add('hidden');
    document.body.style.overflow = '';
    clearInterval(SN.timer);
  }
  function card(s) {
    const on = SN.active?.id === s.id;
    return el('div', { class: 'scene sn-card' + (on ? ' on' : '') },
      el('div', { class: 'title' }, el('span', {}, (s.icon || '✨') + ' ' + s.name),
        el('button', { class: 'sn-star' + (s.favorite ? ' fav' : ''), title: s.favorite ? 'On Home (tap to remove)' : 'Show on Home', onclick: async () => { await api('scenes/' + s.id, 'PUT', { ...s, favorite: !s.favorite }); load(); } }, s.favorite ? '★' : '☆')),
      el('div', { class: 'bar', style: bar(s.colors) }),
      el('div', { class: 'when' }, `${KIND[s.look.kind][0]} ${lookText(s)} · ${targetText(s.targets)}`),
      el('div', { class: 'sn-row' }, runsText(s), on ? el('span', { class: 'badge on' }, '● On now') : null),
      el('div', { class: 'fx' },
        el('button', { class: 'sn-go', onclick: () => activate(s) }, '▶ Turn on'),
        el('button', { onclick: () => edit(s) }, '✎ Edit'),
        s.look.kind === 'off' ? null : el('button', { title: 'Turn this scene\'s lights off', onclick: async () => { try { await api(`scenes/${s.id}/off`, 'POST', {}); toast('Off'); load(); window.PanelApp.refreshStates?.(); } catch (e) { toast(e.message, true); } } }, '⏻ Off'),
        el('button', { title: 'Delete', onclick: async () => { if (!confirm(`Delete the scene "${s.name}"? Schedules that use it stop doing anything.`)) return; await api('scenes/' + s.id, 'DELETE'); load(); } }, '🗑')));
  }
  function renderPage() {
    const P = SN.playlist;
    $('#scenesBody').replaceChildren(...[
      el('p', { class: 'hint' }, 'A scene is a look you can turn on with one tap: theme colors, a whole-house show, or exactly what your lights show right now. Starred scenes sit on Home, and Schedules can turn any scene on at sunset. The panel works out by itself whether a scene can run on the controllers (⚡, light on WiFi) or has to be streamed (📡).'),
      P ? el('div', { class: 'card sched-card sn-playing' }, el('b', {}, `🔁 ${P.name}`), el('span', {}, ` · now: ${P.current?.name || '…'} · ${P.remaining}s left${P.error ? ' · ' + P.error : ''}`), el('span', { class: 'grow' }),
        el('button', { class: 'btn ghost xs', onclick: async () => { Object.assign(SN, await api('scenes/skip', 'POST', {})); renderPage(); } }, 'Next ⏭'),
        el('button', { class: 'btn ghost xs', onclick: stopPlaylist }, '■ Stop')) : null,
      mine().length ? el('div', { class: 'scenes sn-grid' }, mine().map(card))
        : el('div', { class: 'card sched-card' }, el('h3', {}, 'No scenes yet'),
          el('p', { class: 'hint' }, 'Three easy ways to make one:'),
          el('ol', { class: 'steps' },
            el('li', {}, 'Set your lights up the way you like (on Home, or in a controller\'s Color and Effects tabs) and press ', el('b', {}, '☆ Save what\'s on'), '.'),
            el('li', {}, 'Open ', el('b', {}, '🎨 Themes'), ', tap a look to try it and press ', el('b', {}, '☆'), ' on the theme.'),
            el('li', {}, 'In ', el('b', {}, 'Big show'), ', press ', el('b', {}, '☆ Save as scene'), '.'))),
      el('div', { class: 'sched-title sn-wled-head' }, el('h3', {}, '💾 From your controllers'), el('span', { class: 'grow' }),
        el('button', { class: 'btn ghost xs', title: 'Read the presets saved on every controller again', onclick: syncWled }, '↻ Refresh from WLED')),
      el('p', { class: 'hint' }, 'Presets and playlists you saved in the WLED app, read from each controller when the panel finds it (and every 30 minutes). A preset with the same name on several controllers is one scene for all of them. Star one to put it on Home; delete one you don\'t want and it stays gone.'),
      wledProblems(),
      fromWled().length ? el('div', { class: 'scenes sn-grid' }, fromWled().map(card)) : el('p', { class: 'hint' }, 'None found yet. Presets saved on a controller in the WLED app show up here. Saved one just now? Press ↻ Refresh from WLED.'),
      SN.wled?.hidden ? el('p', { class: 'hint' }, `${SN.wled.hidden} preset(s) you deleted here are kept hidden. `,
        el('button', { class: 'btn ghost xs', onclick: unhideWled }, 'Bring them back')) : null,
    ].filter(Boolean));
  }

  // Controllers whose presets couldn't be read on the last check: say which and why, instead of just "none found".
  const WHY = {
    offline: 'didn\'t answer. Is it switched on and on the WiFi?',
    busy: 'was too busy to answer. Try again in a moment.',
    damaged: 'has a damaged presets file. Open its WLED app, check Presets, and save one preset again to rewrite the file.',
    http: 'wouldn\'t share its presets file.',
  };
  function wledProblems() {
    const bad = SN.wled?.failed || [];
    if (!bad.length) return null;
    return el('div', { class: 'card sched-card sn-wled-bad' },
      el('b', {}, `⚠ Couldn't read the presets on ${bad.length} controller(s)`),
      el('ul', { class: 'perf-warn' }, bad.map(x => el('li', { class: 'warn', title: x.error }, el('b', {}, x.name || x.id), ' ', WHY[x.code] || WHY.offline))),
      el('p', { class: 'hint' }, 'Scenes it already had are kept until it can be read again.'),
      el('button', { class: 'btn ghost xs', onclick: syncWled }, '↻ Try again'));
  }
  async function unhideWled() {
    try {
      const r = await api('scenes/wled-unhide', 'POST', {});
      Object.assign(SN, { scenes: r.scenes, active: r.active, playlist: r.playlist, wled: r.wled });
      toast(`Brought back ${r.added} preset(s)`);
      renderPage(); renderHome();
    } catch (e) { toast(e.message, true); }
  }

  const mine = () => SN.scenes.filter(x => !x.wled);
  const fromWled = () => SN.scenes.filter(x => x.wled);
  async function syncWled() {
    try {
      toast('Reading presets from your controllers…');
      const r = await api('scenes/sync-wled', 'POST', {});
      Object.assign(SN, { scenes: r.scenes, active: r.active, playlist: r.playlist, wled: r.wled });
      const bad = r.failed?.length || 0;
      if (bad) toast(`Couldn't read ${bad} controller(s). See Scenes for why.`, true);
      else toast(r.added || r.updated || r.removed ? `Checked ${r.controllers} controller(s): ${r.added} new, ${r.updated} changed, ${r.removed} removed` : `Checked ${r.controllers} controller(s): nothing new`);
      renderPage(); renderHome();
    } catch (e) { toast(e.message, true); }
  }

  // ---------- saving: a name, a star, done ----------
  // draft = { name, look, targets?, colors?, icon? }. Themes also offer "one picture across the house".
  async function saveDraft(draft, { theme } = {}) {
    const name = el('input', { type: 'text', value: draft.name || 'My scene', maxLength: 60, style: 'flex:1;min-width:0' });
    const icon = el('select', { style: 'width:76px;flex:none' }, ...[...new Set([draft.icon || ICONS[0], ...ICONS])].map(i => el('option', { value: i }, i)));
    icon.value = draft.icon || ICONS[0];
    const fav = el('input', { type: 'checkbox', checked: true });
    const house = theme ? el('input', { type: 'checkbox' }) : null;
    setTimeout(() => { name.focus(); name.select(); }, 50);
    const ok = await window.PanelApp.dialog('Save as a scene', [
      el('div', { class: 'field' }, 'Name', el('div', { class: 'sn-name' }, icon, name)),
      el('p', { class: 'hint' }, `${KIND[draft.look.kind][0]} ${KIND[draft.look.kind][2]}. Lights: ${draft.look.kind === 'snapshot' ? targetText({ devices: Object.keys(draft.look.states) }) : targetText(draft.targets)}.`),
      house ? el('label', { class: 'chk' }, house, ' Play it across the whole house as one picture (Big show)') : null,
      el('label', { class: 'chk' }, fav, ' Show it on Home'),
    ].filter(Boolean), 'Save');
    if (!ok) return null;
    let body = { ...draft, name: name.value.trim() || 'My scene', icon: icon.value, favorite: fav.checked };
    if (house?.checked) body.look = { kind: 'show', opts: { source: 'builtin', effect: theme.show || 'palette-wave', palette: theme.colors, paletteId: theme.id, speed: 1, intensity: 0.5, scale: 1, brightness: 0.85, mode: 'auto' } };
    try {
      const s = await api('scenes', 'POST', body);
      toast(`Saved "${s.name}"${s.favorite ? '. It\'s on Home now.' : ''}`);
      await load();
      return s;
    } catch (e) { toast(e.message, true); return null; }
  }
  async function saveWhatsOn(targets, name) {
    try { const d = await api('scenes/capture', 'POST', { targets, name }); return saveDraft(d); }
    catch (e) { toast(e.message, true); return null; }
  }
  // From a theme card: the look on the chosen lights (or the whole house as a Big show).
  function saveTheme(t, look, targets) {
    return saveDraft({ name: `${t.name}${look ? ' · ' + look.name : ''}`, colors: t.hex, targets, icon: t.icon, look: { kind: 'look', seg: window.PanelThemes.segFor(t, look), themeId: t.id, lookId: look.id } }, { theme: t });
  }

  // ---------- editor ----------
  async function edit(s) {
    const S = window.PanelApp.S;
    const isNew = !s;
    s = s ? JSON.parse(JSON.stringify(s)) : { name: 'My scene', icon: '✨', targets: { all: true }, favorite: true, look: { kind: 'look', seg: { col: [[255, 120, 20], [255, 0, 0], [0, 0, 0]], fxName: ['Solid'], sx: 128, ix: 128, palName: 'Colors Only' } } };
    let C = null; try { C = await window.PanelThemes.catalog(); } catch { /* offline */ }
    if (!SN.showFx) { try { SN.showFx = (await api('show')).effects; } catch { SN.showFx = {}; } }
    let kind = s.look.kind;
    const name = el('input', { type: 'text', value: s.name, maxLength: 60, style: 'flex:1;min-width:0' });
    const icon = el('select', { style: 'width:76px;flex:none' }, ...[...new Set([s.icon || '✨', ...ICONS])].map(i => el('option', { value: i }, i)));
    icon.value = s.icon || '✨';
    const kinds = el('div', { class: 'seg-toggle sn-kinds' }, ...Object.entries(KIND).map(([k, [ic, label, why]]) => el('button', { type: 'button', 'data-v': k, title: why, onclick: () => { kind = k; sync(); } }, `${ic} ${label}`)));

    // Colors shared by "Colors & effect" and "Whole-house show"
    const startCols = kind === 'show' ? (s.look.opts?.palette || []).map(rgbToHex) : (s.look.seg?.col || []).map(rgbToHex);
    while (startCols.length < 3) startCols.push(['#ff7814', '#ff0000', '#ffffff'][startCols.length]);
    const cols = startCols.slice(0, 3).map(h => el('input', { type: 'color', value: h }));
    const theme = el('select', {}, el('option', { value: '' }, 'Start from a theme…'));
    let themes = {};
    window.PanelThemes.fillSelect(theme).then(m => { themes = m; theme.prepend(el('option', { value: '' }, 'Start from a theme…')); theme.value = ''; }).catch(() => {});
    theme.onchange = () => {
      const t = themes[theme.value]; if (!t) return;
      t.hex.slice(0, 3).forEach((h, i) => { cols[i].value = h; });
      if (!name.value || name.value === 'My scene') name.value = t.name;
      if (C && t.looks?.[0]) fx.value = t.looks[0];
      if (t.show) showFx.value = t.show;
      s.look.themeId = t.id;
    };
    const colorRow = el('div', { class: 'field' }, 'Colors', el('div', { class: 'lrow' }, ...cols, theme));

    // Colors & effect
    const looks = C ? Object.entries(C.looks) : [];
    const fx = el('select', {}, ...looks.map(([k, l]) => el('option', { value: k }, l.name)));
    const curFx = [].concat(s.look.seg?.fxName || [])[0];
    const match = looks.find(([k, l]) => k === s.look.lookId) || looks.find(([, l]) => l.fx[0] === curFx);
    if (match) fx.value = match[0];
    const keepFx = curFx && !match ? el('option', { value: '__keep' }, `${curFx} (as saved)`) : null;
    if (keepFx) { fx.prepend(keepFx); fx.value = '__keep'; }
    const sx = el('input', { type: 'range', min: 0, max: 255, value: s.look.seg?.sx ?? 128 });
    const ix = el('input', { type: 'range', min: 0, max: 255, value: s.look.seg?.ix ?? 128 });
    const lookBox = el('div', {}, el('label', { class: 'field' }, 'Effect (WLED)', fx),
      el('div', { class: 'lrow' }, el('span', {}, 'Speed'), sx), el('div', { class: 'lrow' }, el('span', {}, 'Intensity'), ix));

    // Whole-house show
    const o = s.look.opts || { source: 'builtin', effect: 'palette-wave', speed: 1, intensity: 0.5, scale: 1, brightness: 0.85, mode: 'auto' };
    const showFx = el('select', {}, ...Object.entries(SN.showFx || {}).map(([k, n]) => el('option', { value: k }, n)));
    if (o.effect) showFx.value = o.effect;
    const spd = el('input', { type: 'range', min: 0.05, max: 4, step: 0.05, value: o.speed ?? 1 });
    const inten = el('input', { type: 'range', min: 0, max: 1, step: 0.01, value: o.intensity ?? 0.5 });
    const stream = el('input', { type: 'checkbox', checked: o.mode === 'stream' || !o.mode });
    const special = o.source === 'custom' || o.source === 'master';
    const showBox = el('div', {},
      special ? el('p', { class: 'hint' }, o.source === 'custom' ? '🖌 Plays one of your Create effects. Change the effect itself in Big show (button below).' : '👑 Copies a master controller\'s picture to the others. Change it in Big show.') : el('label', { class: 'field' }, 'Show effect', showFx),
      el('div', { class: 'lrow' }, el('span', {}, 'Speed'), spd), special ? null : el('div', { class: 'lrow' }, el('span', {}, 'Intensity'), inten),
      el('label', { class: 'chk' }, stream, ' Always stream it from the panel'),
      el('p', { class: 'hint' }, 'Leave this off and the panel decides: the controllers run it themselves whenever the effect allows (light on WiFi), otherwise it is streamed.'),
      el('div', { class: 'lrow' }, el('button', { type: 'button', class: 'btn ghost xs', onclick: () => { $('#snDlg').close(); window.PanelNav.go('show').then(() => setTimeout(() => window.PanelLayout?.applyShowOpts({ ...o, ...showOpts() }), 300)); } }, '▶ Open in Big show')));
    const showOpts = () => ({ ...o, ...(special ? {} : { effect: showFx.value, palette: cols.map(c => hexToRgb(c.value)), paletteId: s.look.themeId || o.paletteId, intensity: Number(inten.value) }), speed: Number(spd.value), mode: stream.checked ? 'stream' : 'auto' });

    // What's on now
    const snapInfo = el('p', { class: 'hint' });
    const fillSnap = () => {
      const ids = Object.keys(s.look.states || {});
      snapInfo.textContent = ids.length ? `Saved: ${ids.map(id => S.devices.find(d => d.id === id)?.name || 'a removed controller').join(', ')}.` : 'Nothing saved yet. Pick the lights below and press "Save what\'s on now".';
    };
    const snapBox = el('div', {}, snapInfo, el('button', { type: 'button', class: 'btn ghost xs', onclick: async () => {
      try {
        const d = await api('scenes/capture', 'POST', { targets: readTargets() });
        if (d.look.kind !== 'snapshot') { $('#snDlg').close(); toast('A Big show is running, so that show is what\'s on'); saveDraft(d); return; }
        s.look = { ...s.look, ...d.look }; s.colors = d.colors; fillSnap(); sync(); toast('Got it. Press Save to keep it.');
      } catch (e) { toast(e.message, true); }
    } }, '📸 Save what\'s on now'));

    // WLED preset
    const ps = el('input', { type: 'number', class: 'num', min: 1, max: 250, value: s.look.ps || 1 });
    const psBy = s.look.psBy;
    const psBox = el('div', {}, psBy
      ? el('p', { class: 'hint' }, 'Each controller runs its own copy: ' + Object.entries(psBy).map(([id, n]) => `${S.devices.find(d => d.id === id)?.name || 'a removed controller'} preset ${n}`).join(', ') + '.')
      : el('div', { class: 'lrow' }, el('span', {}, 'Preset number (as saved on each controller)'), ps));

    // Playlist
    const steps = (s.look.steps || []).map(x => ({ ...x }));
    const others = SN.scenes.filter(x => x.id !== s.id && x.look.kind !== 'playlist');
    const loop = el('input', { type: 'checkbox', checked: s.look.loop !== false });
    const shuffle = el('input', { type: 'checkbox', checked: !!s.look.shuffle });
    const stepList = el('div', {});
    const renderSteps = () => stepList.replaceChildren(...steps.map((st, i) => el('div', { class: 'lrow pl-step' },
      st.seg ? el('span', { class: 'pl-own', title: 'A look of its own (from a ready-made holiday night)' }, '✨ ' + st.name)
        : el('select', { onchange: e => { st.sceneId = e.target.value; } }, ...others.map(x => { const op = el('option', { value: x.id }, (x.icon || '') + ' ' + x.name); op.selected = x.id === st.sceneId; return op; })),
      el('input', { class: 'num', type: 'number', min: 2, value: st.dur, title: 'Seconds', onchange: e => { st.dur = Math.max(2, Number(e.target.value) || 60); } }), 's',
      el('button', { type: 'button', class: 'btn ghost xs', onclick: () => { steps.splice(i, 1); renderSteps(); } }, '✕'))),
    others.length ? el('button', { type: 'button', class: 'btn ghost xs', onclick: () => { steps.push({ sceneId: others[0].id, dur: 120 }); renderSteps(); } }, '+ Add a scene') : el('p', { class: 'hint' }, 'Save a few other scenes first.'));
    renderSteps();
    const plBox = el('div', {}, stepList, el('div', { class: 'lrow' }, el('label', { class: 'chk' }, loop, ' Loop'), el('label', { class: 'chk' }, shuffle, ' Shuffle')));

    // Which lights + brightness
    const t = s.targets || { all: true };
    const all = el('input', { type: 'checkbox', checked: !!t.all });
    const pickers = el('div', { class: 'pick-list' },
      ...S.groups.map(g => el('label', { class: 'chk' }, el('input', { type: 'checkbox', checked: (t.groups || []).includes(g.id), 'data-g': g.id }), ' ▦ ' + g.name)),
      ...S.devices.filter(d => d.role !== 'sound').map(d => el('label', { class: 'chk' }, el('input', { type: 'checkbox', checked: (t.devices || []).includes(d.id), 'data-d': d.id }), ' ⌁ ' + d.name)));
    const readTargets = () => (all.checked ? { all: true } : { groups: [...pickers.querySelectorAll('[data-g]:checked')].map(x => x.dataset.g), devices: [...pickers.querySelectorAll('[data-d]:checked')].map(x => x.dataset.d) });
    all.onchange = () => pickers.classList.toggle('hidden', all.checked);
    const lightsRow = el('div', { class: 'field' }, 'Which lights', el('label', { class: 'chk' }, all, ' All controllers'), pickers);
    const keepBri = el('input', { type: 'checkbox', checked: !s.bri });
    const bri = el('input', { type: 'range', min: 1, max: 100, value: Math.round((s.bri || 204) / 2.55) });
    const briRow = el('div', { class: 'lrow' }, el('label', { class: 'chk' }, keepBri, ' Keep each controller\'s brightness'), bri);
    keepBri.onchange = () => { bri.disabled = keepBri.checked; }; bri.disabled = keepBri.checked;
    const fav = el('input', { type: 'checkbox', checked: s.favorite !== false });
    const briField = el('div', { class: 'field' }, 'Brightness', briRow);

    function sync() {
      kinds.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.v === kind));
      colorRow.classList.toggle('hidden', !['look', 'show'].includes(kind) || (kind === 'show' && special));
      lookBox.classList.toggle('hidden', kind !== 'look');
      showBox.classList.toggle('hidden', kind !== 'show');
      snapBox.classList.toggle('hidden', kind !== 'snapshot');
      psBox.classList.toggle('hidden', kind !== 'wledPreset');
      plBox.classList.toggle('hidden', kind !== 'playlist');
      lightsRow.firstChild.textContent = kind === 'snapshot' ? 'Which lights to save' : 'Which lights';
      briField.classList.toggle('hidden', ['off', 'playlist'].includes(kind));
      pickers.classList.toggle('hidden', all.checked);
      fillSnap();
    }
    $('#snDlgTitle').textContent = isNew ? 'New scene' : 'Edit scene';
    $('#snDlgBody').replaceChildren(
      el('div', { class: 'field' }, 'Name', el('div', { class: 'sn-name' }, icon, name)),
      el('div', { class: 'field' }, 'What it shows', kinds),
      colorRow, lookBox, showBox, snapBox, psBox, plBox, lightsRow,
      briField,
      el('label', { class: 'chk' }, fav, ' Show it on Home'));
    sync();
    const dlg = $('#snDlg');
    dlg.returnValue = '';
    dlg.onclose = async () => {
      if (dlg.returnValue !== 'ok') return;
      const colors = cols.map(c => c.value);
      let look;
      if (kind === 'look') {
        const L = fx.value === '__keep' ? { fx: [].concat(s.look.seg.fxName), pal: s.look.seg.palName } : C?.looks[fx.value] || { fx: ['Solid'] };
        const keep = fx.value === '__keep', rgb = colors.map(hexToRgb);
        // A theme look keeps its color order, direction and puck version (public/lookseg.js); edited speed/intensity win.
        const base = keep ? { ...s.look.seg, col: rgb } : window.LookSeg.segFor({ colors: rgb }, L);
        look = { kind, themeId: s.look.themeId, lookId: keep ? undefined : fx.value, seg: { ...base, fxName: L.fx, palName: L.pal || 'Colors Only', sx: Number(sx.value), ix: Number(ix.value) } };
      } else if (kind === 'show') look = { kind, opts: showOpts() };
      else if (kind === 'snapshot') { if (!Object.keys(s.look.states || {}).length) return toast('Press "Save what\'s on now" first', true); look = { kind, states: s.look.states }; }
      else if (kind === 'wledPreset') look = psBy ? { kind, ps: s.look.ps, psBy } : { kind, ps: Number(ps.value) };
      else if (kind === 'playlist') { if (!steps.length) return toast('Add at least one scene to the playlist', true); look = { kind, steps, loop: loop.checked, shuffle: shuffle.checked }; }
      else look = { kind };
      const targets = readTargets();
      if (!targets.all && !targets.groups.length && !targets.devices.length && kind !== 'snapshot') return toast('Pick which lights', true);
      const body = { name: name.value.trim() || 'My scene', icon: icon.value, favorite: fav.checked, targets, bri: keepBri.checked ? null : Math.round(bri.value * 2.55), look,
        colors: ['look', 'show'].includes(kind) && !special ? colors : kind === 'snapshot' ? s.colors : s.colors };
      try {
        const saved = isNew ? await api('scenes', 'POST', body) : await api('scenes/' + s.id, 'PUT', body);
        toast(`Saved "${saved.name}"`);
        load();
      } catch (e) { toast(e.message, true); }
    };
    dlg.showModal();
  }

  function init() {
    $('#scenesClose').addEventListener('click', () => { close(); window.PanelNav?.go('home'); });
    $('#snNew').addEventListener('click', () => edit(null));
    $('#snSaveNow').addEventListener('click', () => saveWhatsOn({ all: true }));
    $('#snThemes').addEventListener('click', () => window.PanelThemes.openForAll());
    $('#sheetSaveScene')?.addEventListener('click', () => {
      const cur = window.PanelApp.S.cur; if (!cur) return;
      const name = $('#sheetName').value;
      saveWhatsOn(cur.type === 'device' ? { devices: [cur.id] } : { groups: [cur.id] }, name);
    });
    load();
    setInterval(() => { if (!document.hidden && !isOpen()) load(); }, 20000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.PanelScenes = { load, open, close, isOpen, edit, activate, saveDraft, saveWhatsOn, saveTheme, list: () => SN.scenes, _SN: SN };
})();
