// Help tips: short bubbles that explain what a part of the panel is for, shown the first
// time that part is on screen. Users can hide them for good and bring them back from "?".
// Stored per browser in localStorage, so each person (phone, PC) learns at their own pace.
(() => {
  const KEY = 'wledPanelTips';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  let st = Object.assign({ off: false, seen: [] }, load());
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };

  // Each tip: id, target selector, scope selector that must be visible, title, text.
  // Order matters: the first unseen tip whose target is visible is shown.
  const TIPS = [
    { id: 'welcome', target: '.brand h1', scope: '#home', title: 'Welcome to WLED Panel',
      text: 'A few tips like this one will explain what each part is for, the first time you see it. Hide them any time, and bring them back with the ? button.' },
    { id: 'nav', target: '#sideNav, #bottomNav', scope: '#home', title: 'The menu, sorted by goal',
      text: 'Light it up is for everyday use. Design is for whole-house shows and only needs setting up once. Automate runs things on a timer. Setup and care is for when something needs fixing, and for Settings.' },
    { id: 'quick', target: '#allOn', scope: '#home', title: 'Everyday control',
      text: 'Turn everything on or off and set overall brightness here. Most days this row is all you need.' },
    { id: 'cards', target: '#devices .card, #groups .card', scope: '#home', title: 'Tap a card for more',
      text: 'Tap any controller or group to pick colors, effects and palettes for just that one. The switch on the card turns it on or off.' },
    { id: 'scenes', target: '#sceneRow', scope: '#home', title: 'Scenes: your looks, one tap',
      text: 'A scene remembers a look: theme colors, a whole-house show, or exactly what your lights show now. Tap one to turn it on. Press ☆ Save what\'s on to add one, and Schedules can turn any scene on at sunset.' },
    { id: 'themes', target: '#btnThemes', scope: '#home', title: 'Themes: ideas to start from',
      text: 'One tap tries a holiday, season, party or team look on everything. Like it? Press ☆ on the theme to keep it as a scene.' },
    { id: 'select', target: '#btnSelect', scope: '#home', title: 'Select vs. groups',
      text: 'Select is for a quick one-off ("just these three"). If you control the same set often, make it a group instead.' },
    { id: 'pcaudio', target: '[data-nav="music"]', scope: '#home', title: 'Music mode',
      text: 'Lights move to music. Use this when your controllers have no microphone: this computer listens and sends the beat to them.' },
    { id: 'layout', target: '[data-nav="house"]', scope: '#home', title: 'My house: set up once',
      text: 'Place your lights on a 3D model of your house. You only need it for Big show, Create and Map lights, which treat the whole house as one picture.' },
    { id: 'sched', target: '[data-nav="sched"]', scope: '#home', title: 'Schedules',
      text: 'Turn a scene on at sunset and the lights off at bedtime, without the panel open in a browser.' },
    { id: 'settings', target: '#sideNav [data-nav="settings"]', scope: '#home', title: 'Settings',
      text: 'Language, look, backups, remote access and updates live here. Want Big show, Create, mapping and the other power tools? Turn on Advanced options in Settings.' },
    { id: 'add', target: '#btnAddMenu', scope: '#home', title: 'Adding things',
      text: 'Find new controllers, add one by IP address if a scan misses it, or make a group here.' },

    { id: 'sheet', target: '#tabs', scope: '#sheet', title: 'Pick a look, step by step',
      text: 'Color sets the main colors. Effects makes them move. Palettes swaps the color set an effect uses. Themes are ready-made combos of all three. Happy with it? ☆ Save as scene keeps it for one tap later.' },
    { id: 'segs', target: '#tabSegBtn:not(.hidden)', scope: '#sheet', title: 'Segments',
      text: 'Split one strip into parts that each have their own look, for example the roofline peak in red and the sides in green.' },
    { id: 'grouptab', target: '#tabGroupBtn:not(.hidden)', scope: '#sheet', title: 'Group settings',
      text: 'Sync makes every controller in the group run effects in step. Audio sync shares one microphone with the whole group.' },

    { id: 'lv', target: '#layoutCanvas', scope: '#layoutView', title: 'Your house in 3D',
      text: 'Drag your lights from the list onto the yard. Rough is fine: positions only need to be close for shows to look right.' },
    { id: 'lvshow', target: '#lvShow', scope: '#layoutView', title: 'Big show vs. effects',
      text: 'A normal effect runs on each controller by itself. Big show paints one effect across the whole house, so a wave really rolls from one end to the other.' },
    { id: 'lvcreate', target: '#sideNav [data-nav="create"]', scope: '#layoutView', title: 'Create and Map lights',
      text: 'Create lets you paint your own animations. Map lights uses your phone camera to place every LED exactly, if dragging is not precise enough.' },
    { id: 'lvviews', target: '#lv3d', scope: '#layoutView', title: 'Camera buttons',
      text: '3D, Top, Front and Photo only change how you look at the yard. The View menu can save an angle as your default.' },
    { id: 'lvfold', target: '.layout-side .lfold', scope: '#layoutView', title: 'Only open what you need',
      text: 'The panel on the side is folded into sections. Open one when you need it; the rest stays out of the way. The list of your lights is below.' },

    { id: 'tools', target: '#tabSched:not(.hidden) .sched-title h2', scope: '#schedView', title: 'Set and forget',
      text: 'Schedules run on the panel computer, so keep it on. Start from one of the ready-made templates below.' },
  ];

  const visible = (n) => {
    if (!n || !n.getClientRects().length || getComputedStyle(n).visibility === 'hidden') return false;
    const r = n.getBoundingClientRect();
    return r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight;
  };
  const firstVisible = (sel) => [...document.querySelectorAll(sel)].find(visible);

  let bubble = null, current = null;

  function close(markSeen = true) {
    if (current && markSeen && !st.seen.includes(current.id)) { st.seen.push(current.id); save(); }
    bubble?.remove(); bubble = null; current = null;
  }

  function place(t, target) {
    const r = target.getBoundingClientRect(), b = bubble.getBoundingClientRect();
    const vw = innerWidth, gap = 12;
    const bn = document.getElementById('bottomNav'), vh = innerHeight - (bn && bn.getClientRects().length ? bn.offsetHeight : 0);
    if (r.height > vh * 0.5 && r.right + gap + b.width < vw) {
      bubble.style.top = Math.max(8, Math.min(vh - b.height - 8, r.top + 120)) + 'px'; bubble.style.left = (r.right + gap) + 'px';
      bubble.dataset.arrow = ''; return;
    }
    let top = r.bottom + gap, arrow = 'up';
    if (top + b.height > vh - 8) { top = r.top - b.height - gap; arrow = 'down'; }
    if (top < 8) { top = Math.min(vh - b.height - 8, Math.max(8, r.top + 8)); arrow = ''; }
    let left = Math.min(vw - b.width - 8, Math.max(8, r.left + r.width / 2 - b.width / 2));
    bubble.style.top = top + 'px'; bubble.style.left = left + 'px';
    bubble.dataset.arrow = arrow;
    bubble.style.setProperty('--ax', Math.max(16, Math.min(b.width - 16, r.left + r.width / 2 - left)) + 'px');
  }

  function show(t, target) {
    current = t;
    const remaining = TIPS.filter(x => !st.seen.includes(x.id)).length;
    bubble = document.createElement('div');
    bubble.className = 'tip-bubble';
    bubble.setAttribute('role', 'dialog');
    bubble.innerHTML = `<b></b><p></p><div class="tip-row"><span class="tip-count"></span>
      <button class="btn ghost xs tip-off">Hide all tips</button><button class="btn primary xs tip-ok">Got it</button></div>`;
    bubble.querySelector('b').textContent = '💡 ' + t.title;
    bubble.querySelector('p').textContent = t.text;
    bubble.querySelector('.tip-count').textContent = remaining > 1 ? `${remaining - 1} more tip${remaining > 2 ? 's' : ''}` : 'Last tip';
    bubble.querySelector('.tip-ok').onclick = (e) => { e.stopPropagation(); close(); setTimeout(tick, 250); };
    bubble.querySelector('.tip-off').onclick = (e) => { e.stopPropagation(); st.off = true; save(); close(); toastMsg('Tips are off. Press ? at the top to turn them back on.'); };
    document.body.appendChild(bubble);
    target.classList.add('tip-glow'); setTimeout(() => target.classList.remove('tip-glow'), 2400);
    place(t, target);
  }

  function tick() {
    if (st.off) { if (bubble) close(false); return; }
    if (current) {
      const tg = firstVisible(current.target), sc = firstVisible(current.scope);
      // Hide (without marking seen) if the user moved on to another view.
      if (!tg || !sc || topView() !== current.scope) close(false); else place(current, tg);
      return;
    }
    if (document.querySelector('dialog[open]')) return;
    const view = topView();
    for (const t of TIPS) {
      if (st.seen.includes(t.id) || t.scope !== view) continue;
      const tg = firstVisible(t.target);
      if (tg) { show(t, tg); return; }
    }
  }

  // The view on top decides which tips are eligible, so home tips don't pop over a dialog.
  function topView() {
    for (const s of ['#schedView', '#layoutView', '#sheet']) if (visible(document.querySelector(s))) return s;
    return '#home';
  }

  function toastMsg(m) { (window.toast || window.Panel?.toast || console.log)(m); }

  // "?" help: what each part is for, a shortcut to it, and the tips switch.
  const GUIDE = [
    ['Light it up', [
      ['🏠', 'Home', 'Everyday on/off and brightness, and your favourite scenes. Tap a card for colors and effects.', 'home'],
      ['✨', 'Scenes', 'Your saved looks. Turn one on with a tap or from a schedule.', 'scenes'],
      ['🎨', 'Themes', 'Holiday, season and team looks to try, then ☆ to keep as a scene.', 'themes'],
      ['♫', 'Music', 'Lights react to music this computer hears or plays.', 'music'],
    ]],
    ['Design (optional)', [
      ['🧰', 'More tools', 'Turn on Advanced options in Settings for whole-house shows, pictures and mapping.', 'tools', 'simple'],
      ['🏡', 'My house', 'Place lights on a 3D yard. Needed for the three below.', 'house', 'adv'],
      ['▶', 'Big show', 'One effect across the whole house as one picture.', 'show', 'adv'],
      ['🖌', 'Create', 'Paint your own animations, then ☆ to keep them as scenes.', 'create', 'adv'],
      ['📷', 'Map lights', 'Film the house to place every LED exactly.', 'map', 'adv'],
    ]],
    ['Automate', [
      ['⏰', 'Schedules', 'A scene at sunset, lights off at bedtime.', 'sched'],
      ['🔗', 'Home Assistant', 'Start shows and themes from HA automations and voice.', 'ha'],
    ]],
    ['Setup and care', [
      ['🧭', 'Setup guide', 'Find, name and place your lights, step by step.', 'setup'],
      ['📡', 'Scan / Add IP', 'Find controllers, or add one by address.', 'scan'],
      ['👥', 'New group', 'Control several controllers as one, every day.', '#btnGroup'],
      ['📈', 'Health', 'WiFi, memory and power when something acts up.', 'perf', 'adv'],
      ['⚙', 'Settings', 'Look and feel, backups, remote access, updates and Advanced options.', 'settings'],
    ]],
  ];

  function openGuide() {
    close(false);
    let dlg = document.getElementById('helpDlg');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'helpDlg'; dlg.className = 'wide-dlg help-dlg';
      document.body.appendChild(dlg);
      dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    }
    dlg.innerHTML = `<h3>What's what</h3><p class="hint">Most days you only need Home and your Scenes. Everything else is there when you want more.</p>
      <div class="help-grid"></div>
      <div class="help-tips"><label class="chk"><input type="checkbox" id="helpTipsOn"> Show tips</label>
      <button class="btn ghost xs" id="helpReset">Show all tips again</button><span class="grow"></span>
      <button class="btn primary" id="helpDone">Done</button></div>`;
    const grid = dlg.querySelector('.help-grid');
    for (const [sec, items] of GUIDE) {
      const box = document.createElement('div');
      box.innerHTML = `<div class="help-sec"></div>`;
      box.firstChild.textContent = sec;
      for (const [ic, name, why, go, when] of items) {
        const row = document.createElement('button');
        row.className = 'help-item' + (when === 'adv' ? ' adv' : when === 'simple' ? ' simple-only' : ''); row.type = 'button';
        row.innerHTML = `<span class="help-ic"></span><span><b></b><small></small></span>`;
        row.querySelector('.help-ic').textContent = ic;
        row.querySelector('b').textContent = name;
        row.querySelector('small').textContent = why;
        row.onclick = () => { dlg.close(); goTo(go); };
        box.appendChild(row);
      }
      grid.appendChild(box);
    }
    const on = dlg.querySelector('#helpTipsOn');
    on.checked = !st.off;
    on.onchange = () => { st.off = !on.checked; save(); };
    dlg.querySelector('#helpReset').onclick = () => { st = { off: false, seen: [] }; save(); on.checked = true; dlg.close(); toastMsg('Tips will show again as you go.'); setTimeout(tick, 300); };
    dlg.querySelector('#helpDone').onclick = () => dlg.close();
    dlg.showModal();
  }

  async function goTo(go) {
    if (typeof go === 'string' && window.PanelNav && /^[a-z]+$/.test(go)) return window.PanelNav.go(go);
    if (!go) { for (const s of ['#schedClose', '#layoutClose', '#sheetClose']) { const b = document.querySelector(s); if (visible(b)) b.click(); } return; }
    const steps = Array.isArray(go) ? go : [go];
    for (const s of steps) {
      const b = document.querySelector(s);
      if (b) b.click();
      await new Promise(r => setTimeout(r, 350));
    }
  }

  function init() {
    const bar = document.querySelector('.top-actions');
    if (bar && !document.getElementById('btnHelp')) {
      const b = document.createElement('button');
      b.id = 'btnHelp'; b.className = 'btn ghost help-btn'; b.title = 'What each part is for, and help tips';
      b.setAttribute('aria-label', 'Help'); b.textContent = '?';
      b.onclick = openGuide;
      bar.appendChild(b);
    }
    setInterval(tick, 700);
    addEventListener('resize', () => current && tick());
    setTimeout(tick, 1200);
  }
  window.PanelTips = { open: openGuide, reset() { st = { off: false, seen: [] }; save(); }, get state() { return st; }, TIPS };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
