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
  function themeCard(t, C, apply) {
    let last = { id: t.looks[0], ...C.looks[t.looks[0]] }; // ☆ saves the look you tried last
    const icon = C.catById?.[t.cat]?.icon;
    return el('div', { class: 'scene tl-card' },
      el('div', { class: 'title' }, el('span', {}, t.name),
        el('button', { class: 'sn-star', title: 'Save as a scene (the look you tried last), so it is one tap from Home and Schedules', onclick: () => window.PanelScenes?.saveTheme({ ...t, icon }, last, saveTargets) }, '☆')),
      el('div', { class: 'bar', style: bar(t.hex) }),
      el('div', { class: 'fx' },
        ...t.looks.map(k => el('button', { onclick: () => { last = { id: k, ...C.looks[k] }; apply(t, last); } }, C.looks[k].name)),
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
      el('div', { class: 'fx' }, ...C.byCat.nfl[0].looks.map(k => el('button', { onclick: () => apply(make(), { id: k, ...C.looks[k] }) }, C.looks[k].name)),
        el('button', { class: 'tl-house', onclick: () => wholeHouse(make()) }, '🏠 Whole house')));
  }

  let pop;
  function openCategory(catId, apply) {
    const C = CAT, cat = C.catById[catId], list = C.byCat[catId] || [];
    const sports = cat.group === 'sports';
    const grid = el('div', { class: 'scenes tl-grid' });
    const fill = q => {
      const ql = (q || '').toLowerCase();
      const shown = list.filter(t => !ql || t.name.toLowerCase().includes(ql));
      grid.replaceChildren(...shown.map(t => themeCard(t, C, apply)), ...(sports && !ql ? [ownColors(C, apply, catId)] : []));
      if (!shown.length) grid.append(el('p', { class: 'hint' }, 'No team by that name.'));
    };
    const search = sports ? el('input', { type: 'search', class: 'search', placeholder: `Find your ${cat.name} team`, oninput: e => fill(e.target.value) }) : null;
    pop?.remove();
    pop = el('dialog', { class: 'wide-dlg tl-pop' },
      el('div', { class: 'map-head' }, el('h3', {}, `${cat.icon} ${cat.name}`), el('button', { class: 'btn ghost xs', onclick: () => pop.close() }, '✕')),
      el('p', { class: 'hint' }, (sports ? 'Tap a look to put the team colors on. 🏠 Whole house plays it across every prop in your Layout.' : 'Tap a look to try it. 🏠 Whole house plays the colors across every prop in your Layout as one picture.') + ' Like it? Press ☆ to keep it as a scene.'),
      search, grid);
    pop.addEventListener('close', () => pop.remove());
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
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
    await render(box, applyAll, { targets: { all: true } });
  }
  async function applyAll(t, look) {
    const seg = { col: t.colors.slice(0, 3), fxName: look.fx, palName: look.pal || 'Colors Only', sx: look.sx, ix: look.ix };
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

  window.PanelThemes = { setTargets: t => { saveTargets = t || { all: true }; }, render, openForAll, openCategory, catalog, fillSelect, segFor: (t, look) => ({ col: t.colors.slice(0, 3), fxName: look.fx, palName: look.pal || 'Colors Only', sx: look.sx, ix: look.ix }) };
})();
