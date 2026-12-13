// Main navigation (v1.1): a sidebar grouped by what you want to do, with a one-line "why"
// under every item. On phones it becomes a bottom bar plus a "More" drawer.
// It drives the existing views through their own buttons, so every feature keeps working
// the same way it did before; only how you get there changed.
(() => {
  const $ = s => document.querySelector(s);
  const visible = n => !!n && n.getClientRects().length > 0;
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const click = s => $(s)?.click();

  const SECTIONS = [
    ['Light it up', [
      ['home', '🏠', 'Home', 'On/off, brightness, colors'],
      ['scenes', '✨', 'Scenes', 'Your saved looks, one tap'],
      ['themes', '🎨', 'Themes', 'Holiday and team ideas to try'],
      ['music', '♫', 'Music', 'Lights react to sound'],
    ]],
    // The 5th entry says when an item shows: 'adv' only with Advanced options on (Settings),
    // 'simple' only with it off. Hidden items keep working (a scene can still run a Big show).
    ['Design', [
      ['tools', '🧰', 'More tools', 'Whole-house shows, pictures, mapping', 'simple'],
      ['house', '🏡', 'My house', 'Place lights in 3D (set up once)', 'adv'],
      ['show', '▶', 'Big show', 'One effect across the house', 'adv'],
      ['create', '🖌', 'Create', 'Paint your own effects', 'adv'],
      ['matrix', '🖼', 'Matrix & GIFs', 'Pictures, GIFs and 2D effects', 'adv'],
      ['map', '📷', 'Map lights', 'Use a camera to place LEDs', 'adv'],
    ]],
    ['Automate', [
      ['sched', '⏰', 'Schedules', 'On at sunset, off at bedtime'],
      ['ha', '🔗', 'Home Assistant', 'Automations and voice', 'adv'],
    ]],
    ['Setup & care', [
      ['setup', '🧭', 'Setup guide', 'Find, name and place lights'],
      ['scan', '📡', 'Find controllers', 'Scan the network for WLED'],
      ['perf', '📈', 'Health', 'WiFi, memory and power', 'adv'],
      ['fix', '🩺', 'Troubleshoot', 'What\'s wrong and what to try'],
      ['settings', '⚙', 'Settings', 'Look, backups, updates, advanced'],
    ]],
  ];
  // Pages reached from Settings rather than the menu still get a title.
  const TITLES = Object.assign({ backup: 'Backups', remote: 'Remote access', updates: 'Updates' },
    Object.fromEntries(SECTIONS.flatMap(([, items]) => items.map(([k, , t]) => [k, t]))));
  const BOTTOM = ['home', 'scenes', 'themes', 'sched'];

  const layoutOpen = () => visible($('#layoutView'));
  const toolsOpen = () => visible($('#schedView'));
  const sheetOpen = () => visible($('#sheet'));
  const scenesOpen = () => visible($('#scenesView'));
  const settingsOpen = () => visible($('#settingsView'));

  // A tools page opened from Settings (Backups, Remote access...) sends its back arrow to Settings, not Home.
  let backTo = null, leaving = false;
  function toolsClosed(back) {
    const from = backTo; backTo = null;
    // Only the back arrow and Escape go back. Deferred so the Escape press that closed the tools page does not also close Settings.
    if (back && from === 'settings' && !leaving) setTimeout(() => { window.PanelSettings?.open(); refresh(); }, 0);
  }
  async function closeOverlays({ keepLayout = false } = {}) {
    leaving = true;
    try {
      if (sheetOpen()) click('#sheetClose');
      if (toolsOpen()) click('#schedClose');
      if (scenesOpen()) window.PanelScenes?.close();
      if (settingsOpen()) window.PanelSettings?.close();
      if (!keepLayout && layoutOpen()) click('#layoutClose');
      document.querySelectorAll('dialog[open]').forEach(d => { if (d.id !== 'helpDlg') d.close?.(); });
    } finally { leaving = false; }
  }
  async function ensureLayout() {
    await closeOverlays({ keepLayout: true });
    if (!layoutOpen()) {
      click('#btnLayout');
      for (let i = 0; i < 40 && !layoutOpen(); i++) await wait(100);
    }
  }
  async function openTools(tab) {
    await closeOverlays();
    click('#btnSched');
    await wait(30);
    click(`#toolsTabs button[data-v="${tab}"]`);
  }

  const ACTIONS = {
    home: () => closeOverlays(),
    scenes: async () => { await closeOverlays(); window.PanelScenes?.open(); },
    setup: async () => { await closeOverlays(); window.PanelSetup?.open(); },
    themes: async () => { await closeOverlays(); click('#btnThemes'); },
    music: async () => { await closeOverlays(); click('#btnPcAudio'); },
    house: async () => {
      await ensureLayout();
      if (!$('#showPanel').classList.contains('hidden')) $('#showPanel').classList.add('hidden');
      if (!$('#studioPanel').classList.contains('hidden')) click('#stuHide');
    },
    show: async () => { await ensureLayout(); if ($('#showPanel').classList.contains('hidden')) click('#lvShow'); },
    create: async () => { await ensureLayout(); if ($('#studioPanel').classList.contains('hidden')) click('#lvStudio'); },
    map: async () => { await ensureLayout(); click('#lvMap'); },
    matrix: async () => { await closeOverlays(); await window.PanelMatrix?.go(); },
    sched: () => openTools('sched'),
    perf: () => openTools('perf'),
    fix: () => openTools('fix'),
    backup: () => openTools('backup'),
    remote: () => openTools('remote'),
    ha: () => openTools('ha'),
    scan: async () => { await closeOverlays(); click('#btnScan'); },
    updates: async () => { await closeOverlays(); window.PanelUpdates?.open(); },
    settings: async () => { await closeOverlays(); window.PanelSettings?.open(); },
    tools: async () => { await closeOverlays(); window.PanelSettings?.open('advanced'); },
  };

  function current() {
    if (scenesOpen()) return 'scenes';
    if (settingsOpen()) return 'settings';
    if (sheetOpen() && !$('#tab-matrix')?.classList.contains('hidden')) return 'matrix';
    if (toolsOpen()) return $('#toolsTabs button.active')?.dataset.v || 'sched';
    if (layoutOpen()) {
      if (!$('#studioPanel').classList.contains('hidden')) return 'create';
      if (!$('#showPanel').classList.contains('hidden')) return 'show';
      return 'house';
    }
    return 'home';
  }

  function item(key, ic, label, why, when) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'nav-item' + (when === 'adv' ? ' adv' : when === 'simple' ? ' simple-only' : ''); b.dataset.nav = key;
    b.innerHTML = '<span class="nav-ic"></span><span class="nav-txt"><b></b><small></small></span>';
    b.querySelector('.nav-ic').textContent = ic;
    b.querySelector('b').textContent = label;
    b.querySelector('small').textContent = why;
    b.title = why;
    b.onclick = async () => { document.body.classList.remove('nav-drawer'); await ACTIONS[key](); refresh(); };
    return b;
  }

  let side, bottom, title;
  function build() {
    document.body.classList.add('with-nav');
    side = document.createElement('nav');
    side.id = 'sideNav'; side.className = 'side-nav'; side.setAttribute('aria-label', 'Main');
    const head = document.createElement('div'); head.className = 'side-head';
    side.append(head);
    for (const [sec, items] of SECTIONS) {
      const h = document.createElement('div'); h.className = 'nav-sec'; h.textContent = sec;
      side.append(h, ...items.map(x => item(...x)));
    }
    const foot = document.createElement('div'); foot.className = 'side-foot';
    side.append(foot);
    document.body.append(side);

    // Phone bottom bar
    bottom = document.createElement('nav');
    bottom.id = 'bottomNav'; bottom.className = 'bottom-nav'; bottom.setAttribute('aria-label', 'Main');
    for (const k of BOTTOM) {
      const def = SECTIONS.flatMap(s => s[1]).find(x => x[0] === k);
      const b = document.createElement('button'); b.type = 'button'; b.dataset.nav = k;
      b.innerHTML = '<span></span><small></small>';
      b.firstChild.textContent = def[1]; b.lastChild.textContent = def[2];
      b.onclick = async () => { document.body.classList.remove('nav-drawer'); await ACTIONS[k](); refresh(); };
      bottom.append(b);
    }
    const more = document.createElement('button'); more.type = 'button'; more.dataset.nav = 'more';
    more.innerHTML = '<span>☰</span><small>More</small>';
    more.onclick = () => document.body.classList.toggle('nav-drawer');
    bottom.append(more);
    document.body.append(bottom);
    const scrim = document.createElement('div'); scrim.className = 'nav-scrim';
    scrim.onclick = () => document.body.classList.remove('nav-drawer');
    document.body.append(scrim);

    // Header: page title on the left; Scan / Add IP / New group folded into one "+ Add" menu.
    const top = $('.top'), actions = $('.top-actions');
    title = document.createElement('h2'); title.className = 'page-title'; title.textContent = 'Home';
    top.prepend(title);
    const wrap = document.createElement('div'); wrap.className = 'menu-wrap';
    const addBtn = document.createElement('button'); addBtn.className = 'btn primary'; addBtn.id = 'btnAddMenu';
    addBtn.textContent = '+ Add ▾'; addBtn.title = 'Add controllers or make a group';
    const menu = document.createElement('div'); menu.className = 'pop-menu right hidden';
    const entry = (id, label, why) => {
      const src = $(id); if (!src) return null;
      src.classList.add('hidden'); // keep the original (it owns the click handler), hide it from the bar
      const b = document.createElement('button'); b.className = 'pop-item'; b.type = 'button';
      b.innerHTML = '<b></b><small></small>'; b.firstChild.textContent = label; b.lastChild.textContent = why;
      b.onclick = () => { menu.classList.add('hidden'); src.click(); };
      return b;
    };
    menu.append(...[
      entry('#btnScan', 'Find controllers', 'Scan the network for WLED'),
      entry('#btnAdd', 'Add by IP address', 'When a scan misses one (other subnet, VPN)'),
      entry('#btnGroup', 'New group', 'Control several controllers as one, every day'),
    ].filter(Boolean));
    addBtn.onclick = e => { e.stopPropagation(); menu.classList.toggle('hidden'); };
    document.addEventListener('click', e => { if (!wrap.contains(e.target)) menu.classList.add('hidden'); });
    wrap.append(addBtn, menu);
    actions.prepend(wrap);
    for (const id of ['#btnLayout', '#btnSched', '#btnPerf', '#btnBackup', '#btnPcAudio']) $(id)?.classList.add('nav-moved');

    // Keep the Health warning dot visible in the sidebar too.
    const dot = $('#perfDot');
    if (dot) { const d2 = document.createElement('span'); d2.className = 'dot hidden'; d2.id = 'navPerfDot'; side.querySelector('[data-nav="perf"] b').append(d2); }

    placeBrand();
    matchMedia('(max-width: 899px)').addEventListener('change', placeBrand);
  }

  // The logo and theme pill live at the top of the sidebar on wide screens, in the header on phones.
  function placeBrand() {
    const brand = $('.brand'); if (!brand) return;
    const wide = !matchMedia('(max-width: 899px)').matches;
    if (wide && brand.parentElement !== side.firstChild) side.firstChild.append(brand);
    if (!wide && brand.parentElement !== $('.top')) $('.top').prepend(brand);
    title.classList.toggle('hidden', !wide);
  }

  function refresh() {
    const cur = current();
    document.querySelectorAll('[data-nav]').forEach(b => b.classList.toggle('active', b.dataset.nav === cur));
    const inBottom = BOTTOM.includes(cur);
    bottom.querySelector('[data-nav="more"]').classList.toggle('active', !inBottom);
    title.textContent = TITLES[cur] || 'Home';
    document.body.classList.toggle('nav-sheet', sheetOpen());
    const pd = $('#perfDot'), nd = $('#navPerfDot');
    if (pd && nd) { nd.className = pd.className; nd.classList.toggle('hidden', pd.classList.contains('hidden')); }
    const running = /■/.test($('#lvShow')?.textContent || '');
    side.querySelector('[data-nav="show"]').classList.toggle('running', running);
  }

  // Click (or tap) outside a popup to close it, like pressing Cancel. The press has to start and end
  // outside, so dragging a slider or selecting text out of a popup never closes it by accident.
  function closeOnBackdrop() {
    let downOut = null;
    const outside = (dlg, e) => {
      if (!dlg || e.target !== dlg) return false; // clicks on the backdrop land on the <dialog> itself
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    document.addEventListener('pointerdown', e => {
      const dlg = e.target.closest?.('dialog[open]');
      downOut = outside(dlg, e) ? dlg : null;
      // The device/group sheet is a full-screen panel: tapping the dimmed area around it goes back.
      if (e.target.id === 'sheet') downOut = e.target;
    }, true);
    document.addEventListener('click', e => {
      const target = downOut; downOut = null;
      if (!target) return;
      if (target.id === 'sheet') { if (e.target === target) $('#sheetClose')?.click(); return; }
      if (!outside(target, e)) return;
      const ev = new Event('cancel', { cancelable: true });
      target.dispatchEvent(ev);
      if (!ev.defaultPrevented && target.open) target.close('cancel');
    }, true);
  }

  function init() {
    closeOnBackdrop();
    build();
    refresh();
    setInterval(refresh, 500);
    addEventListener('keydown', e => { if (e.key === 'Escape') document.body.classList.remove('nav-drawer'); });
  }
  window.PanelNav = {
    go: (k, { from } = {}) => ACTIONS[k]?.().then(() => { backTo = from === 'settings' && toolsOpen() ? 'settings' : null; refresh(); }),
    current,
    toolsClosed,
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
