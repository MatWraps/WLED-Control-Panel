// Ready-to-go themes browser: category tiles (Christmas, Halloween, Winter, Party, NFL...) that pop up their themes,
// each with one-tap looks. Used in a controller/group sheet (applies there) and from the main page (applies to
// everything). A theme can also run as a whole-house Big show using the Layout.
(() => {
  const toast = (m, e) => window.PanelApp.toast(m, e);
  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') n.className = v;
      else if (k === 'style') n.style.cssText = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k in n) n[k] = v;
      else n.setAttribute(k, v);
    }
    n.append(...kids.flat().filter(x => x != null && x !== false));
    return n;
  }
  let CAT = null, loading = null;
  async function catalog() {
    if (CAT) return CAT;
    loading ||= fetch('api/suggestions/palettes').then(r => r.json()).then(s => {
      const c = s.catalog;
      c.byCat = {};
      for (const t of c.themes) (c.byCat[t.cat] ||= []).push(t);
      c.catById = Object.fromEntries(c.cats.map(x => [x.id, x]));
      CAT = c; return c;
    }).finally(() => { loading = null; });
    return loading;
  }
  const segFor = (t, look) => window.LookSeg.segFor(t, look);
  const bar = hex => `background:linear-gradient(90deg, ${hex.map((h, i) => `${h} ${(i / hex.length) * 100}%, ${h} ${((i + 1) / hex.length) * 100}%`).join(',')})`;
  const whenText = c => (c.inSeason ? (c.daysAway > 0 ? `In ${c.daysAway} days` : 'Now') : c.daysAway != null && c.daysAway <= 60 ? `In ${c.daysAway} days` : '');

  // Whole-house: the panel's Big show across every prop in the Layout, in the theme's colors.
  async function wholeHouse(t) {
    try {
      const r = await fetch('api/show/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source: 'builtin', effect: t.show || 'palette-wave', palette: t.colors, paletteId: t.id, speed: 1, intensity: 0.5, scale: 1, brightness: 0.85 }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Could not start');
      if (window.PanelResults) window.PanelResults.showStarted(j, `Whole-house show: ${t.name}`); else toast(`Whole-house show: ${t.name}`);
      window.PanelLayout?.refreshShow?.().catch(() => {});
    } catch (e) { toast(e.message === 'Place your props in the Layout first' ? 'Whole-house shows use your Layout. Place your props there first.' : e.message, true); }
  }

  // targets: which lights a saved scene goes to (the controller/group the browser was opened from, or everything).
  let saveTargets = { all: true };
  // Options in the category pop-up, kept per browser: preview before sending, and a direction for every look.
  const PREF = { preview: localStorage.getItem('wledpanel.previewFirst') === '1', dir: localStorage.getItem('wledpanel.lookDir') || '' };
  const pick = (C, k) => ({ id: k, ...C.looks[k], ...(PREF.dir ? { dir: PREF.dir } : {}) });
  const PUCK_TIP = 'Made for permanent / soffit puck lights (works on any lights)';
  function lookButton(t, C, k, onPick) {
    const L = C.looks[k];
    return el('button', { class: L.isNew ? 'new' : '', title: L.puckOnly ? PUCK_TIP : '', onclick: () => onPick(pick(C, k)) }, (L.puckOnly ? '🔘 ' : '') + L.name);
  }
  // Which controllers a preview draws: the ones the looks would go to.
  function targetDevices() {
    const A = window.PanelApp, all = A.lightDevices();
    if (saveTargets.all) return all;
    const ids = new Set(saveTargets.devices || []);
    for (const g of saveTargets.groups || []) for (const m of A.S.groups.find(x => x.id === g)?.members || []) ids.add(m);
    return all.filter(d => ids.has(d.id));
  }
  // Show it on My house (and as strips) first; "Send to lights" then does what tapping the look normally does.
  async function preview({ segOf, title, onSend, sendLabel }) {
    const devs = targetDevices();
    if (!devs.length) return toast('Add a controller first', true);
    const dialogs = [...document.querySelectorAll('dialog[open]')];
    for (const d of dialogs) { d.dataset.keep = '1'; d.close(); }
    const layoutOpen = !document.querySelector('#layoutView')?.classList.contains('hidden');
    if (!layoutOpen) { try { await window.PanelLayout?.open(); } catch { /* no layout yet: the strips still show it */ } }
    const back = () => {
      if (!layoutOpen) window.PanelLayout?.close();
      for (const d of dialogs) { delete d.dataset.keep; if (d.isConnected) d.showModal(); }
    };
    window.LookPreview.start({ devices: devs, segOf, title, sendLabel, onBack: back, onSend: () => { back(); onSend(); } });
  }
  const previewLook = (t, look, apply) => {
    const seg = segFor(t, look);
    return preview({ segOf: () => seg, title: () => `${t.name} · ${look.name}`, onSend: () => apply(t, look) });
  };

  function themeCard(t, C, apply) {
    let last = pick(C, t.looks[0]); // ☆ saves the look you tried last
    const icon = C.catById?.[t.cat]?.icon;
    const onPick = look => { last = look; if (PREF.preview) previewLook(t, look, apply); else apply(t, look); };
    return el('div', { class: 'scene tl-card' },
      el('div', { class: 'title' }, el('span', {}, t.name, t.isNew ? el('span', { class: 'tl-new' }, 'New') : null),
        el('button', { class: 'sn-star', title: 'Save as a scene (the look you tried last), so it is one tap from Home and Schedules', onclick: () => window.PanelScenes?.saveTheme({ ...t, icon }, last, saveTargets) }, '☆')),
      el('div', { class: 'bar', style: bar(t.hex) }),
      el('div', { class: 'fx' },
        ...t.looks.map(k => lookButton(t, C, k, onPick)),
        el('button', { class: 'tl-house', title: 'Run it across the whole house as one picture (Big show, uses your Layout)', onclick: () => wholeHouse(t) }, '🏠 Whole house')));
  }

  // Your own team (or school) colors, for teams not in the list.
  function ownColors(C, apply, league) {
    const P = JSON.parse(localStorage.getItem('wledpanel.myteam') || '{}');
    const inputs = (P.hex || ['#0033a0', '#ffc000', '#ffffff']).map(h => el('input', { type: 'color', value: h }));
    const name = el('input', { type: 'text', class: 'search', placeholder: 'Team name (optional)', value: P.name || '' });
    const make = () => {
      const hex = inputs.map(i => i.value);
      localStorage.setItem('wledpanel.myteam', JSON.stringify({ hex, name: name.value }));
      const rgb = hex.map(h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)));
      return { id: 'my-team', cat: league, name: name.value || 'My team', hex, colors: rgb, looks: C.byCat.nfl[0].looks, show: 'diagonal-stripes', team: true };
    };
    return el('div', { class: 'scene tl-card tl-own' },
      el('div', { class: 'title' }, el('span', {}, 'Your own team colors'), el('button', { class: 'sn-star', title: 'Save as a scene', onclick: () => window.PanelScenes?.saveTheme(make(), { id: C.byCat.nfl[0].looks[0], ...C.looks[C.byCat.nfl[0].looks[0]] }, saveTargets) }, '☆')),
      el('div', { class: 'tl-colors' }, inputs, name),
      el('div', { class: 'fx' }, ...C.byCat.nfl[0].looks.map(k => lookButton(null, C, k, look => (PREF.preview ? previewLook(make(), look, apply) : apply(make(), look)))),
        el('button', { class: 'tl-house', onclick: () => wholeHouse(make()) }, '🏠 Whole house')));
  }

  // Preview first + direction, at the top of a category.
  function lookOptions() {
    const chk = el('input', { type: 'checkbox', checked: PREF.preview, onchange: e => { PREF.preview = e.target.checked; localStorage.setItem('wledpanel.previewFirst', PREF.preview ? '1' : '0'); } });
    const dir = el('select', { onchange: e => { PREF.dir = e.target.value; localStorage.setItem('wledpanel.lookDir', PREF.dir); } },
      el('option', { value: '' }, "Each look's own direction"), el('option', { value: 'ltr' }, '→ Left to right'), el('option', { value: 'rtl' }, '← Right to left'), el('option', { value: 'out' }, '↔ From the middle out'));
    dir.value = PREF.dir;
    return el('div', { class: 'tl-opts' },
      el('label', { class: 'chk', title: 'Tapping a look shows it on My house first. Nothing changes on your lights until you press Send to lights.' }, chk, ' 👁 Preview on my house first'),
      el('label', { class: 'tl-dir', title: 'Which way moving looks run. Left to right means the way the lights are wired (or set up in Segments).' }, 'Direction ', dir));
  }

  // A ready-made night: one scene that changes look every few minutes, so a schedule can run it all evening.
  function nightCard(n, C) {
    const steps = n.steps.map(([tid, lid]) => ({ t: C.themes.find(x => x.id === tid), look: pick(C, lid) })).filter(s => s.t && s.look.name);
    const hex = [...new Set(steps.flatMap(s => s.t.hex))].slice(0, 6);
    const asSteps = () => steps.map(s => ({ name: `${s.t.name} · ${s.look.name}`, seg: segFor(s.t, s.look), dur: n.minutes * 60 }));
    const saveAndPlay = async () => {
      const s = await window.PanelScenes?.saveDraft({ name: n.name, icon: n.icon, colors: hex, targets: saveTargets, look: { kind: 'playlist', steps: asSteps(), loop: true, shuffle: false } });
      if (s) await window.PanelScenes.activate(s);
    };
    const PREVIEW_STEP = 6; // seconds per look in the preview
    return el('div', { class: 'scene tl-card tl-night' },
      el('div', { class: 'title' }, el('span', {}, `🔁 ${n.name}`, el('span', { class: 'tl-new' }, 'New'))),
      el('div', { class: 'bar', style: bar(hex) }),
      el('p', { class: 'hint' }, `Changes look every ${n.minutes} minutes, all evening: ${steps.map(s => s.look.name).join(', ')}. Save it, then pick it in Schedules to run it every night.`),
      el('div', { class: 'fx' },
        el('button', { title: 'Each look plays for a few seconds', onclick: () => preview({
          segOf: t => { const s = steps[Math.floor(t / PREVIEW_STEP) % steps.length]; return segFor(s.t, s.look); },
          title: t => { const s = steps[Math.floor(t / PREVIEW_STEP) % steps.length]; return `${n.name}: ${s.t.name} · ${s.look.name}`; },
          onSend: saveAndPlay, sendLabel: '☆ Save & play',
        }) }, '👁 Preview'),
        el('button', { class: 'tl-house', onclick: saveAndPlay }, '☆ Save & play')));
  }

  let pop;
  function openCategory(catId, apply) {
    const C = CAT, cat = C.catById[catId], list = C.byCat[catId] || [];
    const sports = cat.group === 'sports';
    const grid = el('div', { class: 'scenes tl-grid' });
    const fill = q => {
      const ql = (q || '').toLowerCase();
      const shown = list.filter(t => !ql || t.name.toLowerCase().includes(ql));
      grid.replaceChildren(...(ql ? [] : (C.nights || []).filter(n => n.cat === catId).map(n => nightCard(n, C))), ...shown.map(t => themeCard(t, C, apply)), ...(sports && !ql ? [ownColors(C, apply, catId)] : []));
      if (!shown.length) grid.append(el('p', { class: 'hint' }, 'No team by that name.'));
    };
    const search = sports ? el('input', { type: 'search', class: 'search', placeholder: `Find your ${cat.name} team`, oninput: e => fill(e.target.value) }) : null;
    pop?.remove();
    pop = el('dialog', { class: 'wide-dlg tl-pop' },
      el('div', { class: 'map-head' }, el('h3', {}, `${cat.icon} ${cat.name}`), el('button', { class: 'btn ghost xs', onclick: () => pop.close() }, '✕')),
      el('p', { class: 'hint' }, (sports ? 'Tap a look to put the team colors on. 🏠 Whole house plays it across every prop in your Layout.' : 'Tap a look to try it. 🏠 Whole house plays the colors across every prop in your Layout as one picture.') + ' Like it? Press ☆ to keep it as a scene.'),
      lookOptions(), search, grid);
    pop.addEventListener('close', () => { if (!pop.dataset.keep) pop.remove(); });
    document.body.append(pop);
    fill('');
    pop.showModal();
    search?.focus();
  }

  function tile(c, C, apply, big) {
    const first = C.byCat[c.id]?.[0];
    const when = whenText(c);
    return el('button', { class: 'tl-tile' + (big ? ' big' : '') + (c.inSeason ? ' now' : ''), onclick: () => openCategory(c.id, apply) },
      el('span', { class: 'tl-icon' }, c.icon),
      el('span', { class: 'tl-name' }, c.name),
      el('span', { class: 'tl-sub' }, when || `${c.count} ${c.group === 'sports' ? 'teams' : c.count === 1 ? 'theme' : 'themes'}`),
      first ? el('span', { class: 'tl-bar', style: bar(first.hex) }) : null);
  }

  // Render the browser into a container. apply(theme, look) does the actual change.
  async function render(box, apply, { targets } = {}) {
    saveTargets = targets || { all: true };
    let C;
    try { C = await catalog(); } catch (e) { box.replaceChildren(el('p', { class: 'hint' }, 'Could not load themes: ' + e.message)); return; }
    const results = el('div', { class: 'scenes tl-grid hidden' });
    const groups = el('div', { class: 'tl-groups' });
    const search = el('input', {
      type: 'search', class: 'search', placeholder: 'Search themes and teams (e.g. candy cane, Packers, birthday)', oninput: e => {
        const q = e.target.value.trim().toLowerCase();
        results.classList.toggle('hidden', !q); groups.classList.toggle('hidden', !!q);
        if (!q) return;
        const hits = C.themes.filter(t => t.name.toLowerCase().includes(q) || C.catById[t.cat].name.toLowerCase().includes(q)).slice(0, 40);
        results.replaceChildren(...hits.map(t => themeCard({ ...t, name: t.team ? t.name : `${C.catById[t.cat].icon} ${t.name}` }, C, apply)));
        if (!hits.length) results.append(el('p', { class: 'hint' }, 'Nothing found.'));
      },
    });
    const now = C.cats.filter(c => c.inSeason).sort((a, b) => (a.daysAway ?? 99) - (b.daysAway ?? 99));
    const soon = C.cats.filter(c => !c.inSeason && c.daysAway != null && c.daysAway <= 45 && c.group === 'holidays');
    groups.append(...[
      now.length ? el('div', {}, el('h3', {}, 'Right now'), el('div', { class: 'tl-tiles' }, now.map(c => tile(c, C, apply, true)), soon.map(c => tile(c, C, apply)))) : null,
      ...C.groups.map(g => el('div', {}, el('h3', {}, g.name), el('div', { class: 'tl-tiles' }, C.cats.filter(c => c.group === g.id).map(c => tile(c, C, apply)))))].filter(Boolean));
    box.replaceChildren(search, results, groups);
  }

  // From the main page: a pop-up browser that applies to every controller.
  async function openForAll() {
    const box = el('div', { class: 'tl-box' });
    const dlg = el('dialog', { class: 'wide-dlg tl-pop tl-all' },
      el('div', { class: 'map-head' }, el('h3', {}, '🎨 Themes for everything'), el('button', { class: 'btn ghost xs', onclick: () => dlg.close() }, '✕')),
      el('p', { class: 'hint' }, 'Pick a category, then a look. It goes to all your controllers. Press ☆ on a theme to keep it as a scene.'), box);
    dlg.addEventListener('close', () => { if (!dlg.dataset.keep) dlg.remove(); });
    document.body.append(dlg);
    dlg.showModal();
    await render(box, applyAll, { targets: { all: true } });
  }
  async function applyAll(t, look) {
    const seg = segFor(t, look);
    try {
      const r = await fetch('api/bulk/state', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: 'all', state: { on: true, seg } }) });
      if (!r.ok) throw new Error((await r.json()).error || 'Failed');
      toast(`${t.name}: ${look.name} on everything`);
      window.PanelApp.refreshStates?.();
    } catch (e) { toast(e.message, true); }
  }

  // Fill a <select> with every theme, grouped by category (in-season categories first). Returns id -> theme.
  async function fillSelect(sel, selected) {
    const C = await catalog();
    const order = [...C.cats].sort((a, b) => (b.inSeason ? 1 : 0) - (a.inSeason ? 1 : 0));
    sel.replaceChildren(...order.map(c => {
      const g = document.createElement('optgroup');
      g.label = `${c.icon} ${c.name}${c.inSeason ? ' (in season)' : ''}`;
      for (const t of C.byCat[c.id] || []) g.append(new Option(t.name, t.id));
      return g;
    }));
    const map = Object.fromEntries(C.themes.map(t => [t.id, t]));
    if (selected && map[selected]) sel.value = selected;
    return map;
  }

  window.PanelThemes = { setTargets: t => { saveTargets = t || { all: true }; }, render, openForAll, openCategory, catalog, fillSelect, segFor, preview };
})();
