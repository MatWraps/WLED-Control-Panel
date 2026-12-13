// First-run setup guide: find controllers, name them, pick a first scene (optionally on at sunset), then place them
// on the house. Opens by itself the first time (until finished or skipped) and from Setup & care > Setup guide.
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
  const STEPS = ['Find', 'Name', 'First scene', 'My house'];
  const W = { step: 0, dlg: null, devices: [], names: {}, writeNames: true, pick: null, sunset: true, scanning: false };

  const BASICS = [
    { id: 'warm', name: 'Warm white', icon: '💡', hex: ['#ffa03c'], seg: { col: [[255, 160, 60], [0, 0, 0], [0, 0, 0]], fxName: ['Solid'], palName: 'Colors Only' } },
    { id: 'rainbow', name: 'Rainbow', icon: '🌈', hex: ['#ff0000', '#ffcc00', '#00cc44', '#0066ff', '#9900ff'], seg: { col: [[255, 0, 0], [0, 255, 0], [0, 0, 255]], fxName: ['Rainbow', 'Colorloop'], palName: 'Default', sx: 100 } },
  ];

  function frame(body, { back, next, nextLabel = 'Next', skip } = {}) {
    W.dlg.querySelector('.su-body').replaceChildren(...[].concat(body));
    W.dlg.querySelector('.su-steps').replaceChildren(...STEPS.map((s, i) => el('span', { class: i === W.step ? 'on' : i < W.step ? 'done' : '' }, `${i < W.step ? '✓' : i + 1} ${s}`)));
    W.dlg.querySelector('.su-foot').replaceChildren(...[
      back ? el('button', { type: 'button', class: 'btn ghost', onclick: back }, '‹ Back') : el('span'),
      el('span', { class: 'grow' }),
      skip ? el('button', { type: 'button', class: 'btn ghost', onclick: skip }, 'Skip this step') : null,
      next ? el('button', { type: 'button', class: 'btn primary', onclick: next }, nextLabel) : null].filter(Boolean));
  }
  const go = n => { W.step = n; [find, name, scene, house][n](); };

  // ---------- 1. find ----------
  async function loadDevices() { W.devices = await api('devices').catch(() => []); }
  async function scan() {
    W.scanning = true; find();
    try { await api('scan', 'POST', { wait: true }); } catch (e) { toast(e.message, true); }
    W.scanning = false; await loadDevices(); find();
    (window.PanelApp.loadAll || window.PanelApp.refreshStates)?.();
  }
  function find() {
    const ip = el('input', { type: 'text', placeholder: '192.168.1.50 or wled-roof.local', class: 'search' });
    const add = async () => {
      if (!ip.value.trim()) return;
      try { await api('devices', 'POST', { ip: ip.value.trim() }); toast('Added'); await loadDevices(); find(); } catch (e) { toast(e.message, true); }
    };
    frame([
      el('h3', {}, '📡 Find your controllers'),
      el('p', {}, 'The panel looks for WLED controllers on your network. Make sure they are powered on and on the same WiFi as this computer.'),
      W.scanning ? el('p', { class: 'su-busy' }, '⏳ Looking… this takes up to 15 seconds.')
        : el('div', { class: 'su-list' }, W.devices.length ? W.devices.map(d => el('div', { class: 'su-dev' }, '⌁ ', el('b', {}, d.name), el('small', {}, ` ${d.ip} · ${d.ledCount ?? '?'} LEDs`)))
          : el('p', { class: 'hint' }, 'None found yet.')),
      el('div', { class: 'lrow' }, el('button', { type: 'button', class: 'btn ghost', disabled: W.scanning, onclick: scan }, W.devices.length ? '↻ Look again' : '🔎 Look for controllers')),
      el('p', { class: 'hint' }, 'Missing one? It may be on another part of your network (a guest WiFi, a VPN). Type its address:'),
      el('div', { class: 'lrow' }, ip, el('button', { type: 'button', class: 'btn ghost', onclick: add }, 'Add')),
    ], { next: W.devices.length ? () => go(1) : null, skip: W.devices.length ? null : () => go(1) });
  }

  // ---------- 2. name ----------
  async function flash(d) {
    try {
      const before = await api(`devices/${d.id}/state`);
      await api(`devices/${d.id}/state`, 'POST', { on: true, bri: 255, seg: { fxName: ['Blink'], sx: 230, col: [[255, 255, 255], [0, 0, 0], [0, 0, 0]] } });
      setTimeout(() => api(`devices/${d.id}/state`, 'POST', { on: before.on, bri: before.bri, seg: (before.seg || []).map(({ lc, cln, ...s }) => s) }).catch(() => {}), 3000);
    } catch (e) { toast(e.message, true); }
  }
  function name() {
    const write = el('input', { type: 'checkbox', checked: W.writeNames, onchange: e => { W.writeNames = e.target.checked; } });
    frame([
      el('h3', {}, '✎ Name them'),
      el('p', {}, 'Give each controller a name you will recognise, like "Roofline" or "Mega tree". Not sure which is which? Press 💡 and that one blinks for a few seconds.'),
      el('div', { class: 'su-list' }, W.devices.map(d => el('div', { class: 'su-dev' },
        el('input', { type: 'text', class: 'search', maxLength: 32, value: W.names[d.id] ?? d.name, oninput: e => { W.names[d.id] = e.target.value; } }),
        el('small', {}, ` ${d.ip}`),
        el('button', { type: 'button', class: 'btn ghost xs', title: 'Blink this controller', onclick: () => flash(d) }, '💡 Blink')))),
      el('label', { class: 'chk' }, write, ' Also save the names on the controllers (so WLED\'s own app shows them too)'),
    ], {
      back: () => go(0),
      next: async () => {
        for (const d of W.devices) {
          const n = (W.names[d.id] || '').trim();
          if (n && n !== d.name) { try { await api('devices/' + d.id, 'PATCH', { name: n, writeToDevice: W.writeNames }); } catch (e) { toast(`${d.name}: ${e.message}`, true); } }
        }
        await loadDevices(); (window.PanelApp.loadAll || window.PanelApp.refreshStates)?.();
        go(2);
      },
    });
  }

  // ---------- 3. first scene ----------
  async function scene() {
    let ideas = [];
    try {
      const C = await window.PanelThemes.catalog();
      // In-season holidays first (the one coming up soonest leads), then seasons: 3 + 2 + 1 ideas.
      const cats = C.cats.filter(c => c.inSeason && c.group !== 'sports').sort((a, b) => (a.group === 'holidays' ? 0 : 1) - (b.group === 'holidays' ? 0 : 1) || (b.daysAway ?? -999) - (a.daysAway ?? -999));
      for (const [i, c] of cats.slice(0, 3).entries()) for (const t of (C.byCat[c.id] || []).slice(0, 3 - i)) {
        const lk = C.looks[t.looks[0]];
        ideas.push({ id: t.id, name: t.name, icon: c.icon, hex: t.hex, themeId: t.id, lookId: t.looks[0], seg: window.PanelThemes.segFor(t, { id: t.looks[0], ...lk }), lookName: lk.name });
      }
    } catch { /* themes offline: basics only */ }
    ideas = ideas.slice(0, 6).concat(BASICS);
    const sunset = el('input', { type: 'checkbox', checked: W.sunset, onchange: e => { W.sunset = e.target.checked; } });
    const tiles = el('div', { class: 'tl-tiles su-tiles' });
    const renderTiles = () => tiles.replaceChildren(...ideas.map(x => el('button', { type: 'button', class: 'tl-tile' + (W.pick?.id === x.id ? ' now' : ''), onclick: async () => {
      W.pick = x; renderTiles();
      try { await api('bulk/state', 'POST', { ids: 'all', state: { on: true, seg: x.seg } }); (window.PanelApp.loadAll || window.PanelApp.refreshStates)?.(); } catch (e) { toast(e.message, true); }
    } }, el('span', { class: 'tl-icon' }, x.icon), el('span', { class: 'tl-name' }, x.name), el('span', { class: 'tl-sub' }, x.lookName || ''), el('span', { class: 'tl-bar', style: `background:linear-gradient(90deg,${x.hex.join(',')})` }))));
    renderTiles();
    frame([
      el('h3', {}, '✨ Pick a first scene'),
      el('p', {}, 'Tap one to see it on your lights. The one you pick is saved as a scene, so it is one tap from Home from now on. You can make more any time.'),
      tiles,
      el('label', { class: 'chk' }, sunset, ' Turn it on at sunset and off at 11 PM, every day'),
    ], {
      back: () => go(1), skip: () => go(3), nextLabel: 'Save and continue',
      next: async () => {
        if (!W.pick) return toast('Tap a scene first, or skip this step', true);
        try {
          const x = W.pick;
          const s = await api('scenes', 'POST', { name: x.name, icon: x.icon, colors: x.hex, targets: { all: true }, favorite: true, look: { kind: 'look', seg: x.seg, themeId: x.themeId, lookId: x.lookId } });
          if (W.sunset) await addSchedule(s);
          window.PanelScenes?.load();
          go(3);
        } catch (e) { toast(e.message, true); }
      },
    });
  }
  async function addSchedule(s) {
    let st = await api('schedules');
    if (!st.location) { try { await api('schedules/location-from-device', 'POST', {}); st = await api('schedules'); } catch { /* none set */ } }
    const start = st.location ? { type: 'sunset', offset: 0 } : { type: 'time', time: '17:30' };
    await api('schedules', 'POST', { name: `${s.name} in the evening`, start, end: { type: 'time', time: '23:00' }, days: [0, 1, 2, 3, 4, 5, 6], action: { type: 'scene', sceneId: s.id }, targets: { scene: true } });
    toast(st.location ? 'Scheduled: on at sunset, off at 11 PM' : 'Scheduled for 5:30 PM to 11 PM. Set your location in Schedules to switch it to sunset.');
  }

  // ---------- 4. house ----------
  function house() {
    frame([
      el('h3', {}, '🏡 Put your lights on your house'),
      el('p', {}, 'Last step, and you can do it later: in My house you place each controller where it really is (a photo of your house helps). That unlocks whole-house shows, where one picture moves across everything, and painting your own effects.'),
      el('p', { class: 'hint' }, 'Everything else already works: Home for on/off and colors, Scenes for your saved looks, Schedules for sunset timers.'),
      window.PanelSettings && !window.PanelSettings.advanced
        ? el('p', { class: 'hint' }, 'Opening My house turns on Advanced options, so My house and the other design tools show in the menu. You can turn them off again in Settings.') : null,
    ], {
      back: () => go(2),
      skip: async () => { await finish(); },
      next: async () => {
        await finish();
        if (window.PanelSettings && !window.PanelSettings.advanced) await window.PanelSettings.setAdvanced(true);
        window.PanelNav?.go('house');
      }, nextLabel: 'Open My house',
    });
    W.dlg.querySelector('.su-foot .btn.ghost:not(:first-child)').textContent = 'Finish for now';
  }

  async function finish() {
    try { await api('setup', 'PUT', { done: true }); } catch { /* offline */ }
    W.dlg?.close();
    window.PanelApp.loadAll?.(); window.PanelScenes?.load();
    toast('All set. Your scenes are on Home.');
  }

  async function open() {
    W.dlg?.remove();
    W.step = 0; W.pick = null; W.names = {};
    await loadDevices();
    W.dlg = el('dialog', { class: 'wide-dlg su-dlg' },
      el('div', { class: 'map-head' }, el('h3', {}, '🧭 Setup guide'), el('span', { class: 'grow' }),
        el('button', { type: 'button', class: 'btn ghost xs', title: 'Close. You can open it again from Setup & care > Setup guide.', onclick: async () => { await api('setup', 'PUT', { done: true }).catch(() => {}); W.dlg.close(); } }, '✕')),
      el('div', { class: 'su-steps' }), el('div', { class: 'su-body' }), el('div', { class: 'su-foot' }));
    W.dlg.addEventListener('cancel', () => api('setup', 'PUT', { done: true }).catch(() => {}));
    W.dlg.addEventListener('close', () => W.dlg.remove());
    document.body.append(W.dlg);
    W.dlg.showModal();
    if (W.devices.length) find(); else scan();
  }

  async function init() {
    try { const st = await api('setup'); if (!st.done) setTimeout(open, 400); } catch { /* offline */ }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.PanelSetup = { open };
})();
