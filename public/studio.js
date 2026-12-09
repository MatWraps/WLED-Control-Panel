// 🎨 Create: paint individual LEDs on the layout, build multi-frame animations, save them, and manage
// presets, playlists and sharing (export/import). Lives inside the Layout view and uses its camera and LEDs.
(() => {
  const $ = s => document.querySelector(s);
  const toast = (m, e) => window.PanelApp.toast(m, e);
  const LY = () => window.PanelLayout;
  const L = () => LY()._L;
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
  const hex = c => '#' + c.map(x => Math.round(x).toString(16).padStart(2, '0')).join('');
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  async function api(path, method = 'GET', body) {
    const r = await fetch('api/' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Request failed');
    return j;
  }
  function download(name, obj) {
    const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' })), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'wled';

  const SWATCHES = [[255, 0, 0], [0, 200, 0], [255, 255, 255], [255, 180, 90], [0, 60, 255], [255, 110, 0], [140, 0, 255], [255, 60, 160], [0, 220, 220], [255, 220, 0]];
  const blankFx = () => ({ id: null, name: 'My effect', bg: [0, 0, 0], frames: [{ dur: 1, fade: 0, px: {} }] });
  const ST = {
    open: false, tab: 'paint', fx: blankFx(), frame: 0, color: [255, 0, 0], color2: [0, 200, 0], tool: 'brush', size: 10,
    playing: false, playStart: 0, speed: 1, onLights: false, dirty: false, undo: [], lib: { effects: [], presets: [], playlists: [] },
  };
  const cur = () => ST.fx.frames[ST.frame];

  // ---------- animation timing (same rules as the server) ----------
  function timeColor(key, t) {
    const F = ST.fx.frames, total = F.reduce((a, f) => a + f.dur, 0) || 1;
    let tt = ((t % total) + total) % total, i = 0, acc = 0;
    for (; i < F.length; i++) { if (tt < acc + F[i].dur) break; acc += F[i].dur; }
    i = Math.min(i, F.length - 1);
    const f = F[i], c = f.px[key] || ST.fx.bg, into = tt - acc;
    if (f.fade > 0 && into < f.fade && F.length > 1) {
      const p = F[(i - 1 + F.length) % F.length].px[key] || ST.fx.bg, k = into / f.fade;
      return [p[0] + (c[0] - p[0]) * k, p[1] + (c[1] - p[1]) * k, p[2] + (c[2] - p[2]) * k].map(Math.round);
    }
    return c;
  }

  // ---------- painting on the layout canvas ----------
  const allLeds = () => (L().proj || []).filter(p => p.it).flatMap(pr => pr.pp.filter(p => p.key).map(p => ({ ...p, it: pr.it })));
  function nearest(sx, sy, max = 14) {
    let best = null, bd = max;
    for (const p of allLeds()) { const d = Math.hypot(p.x - sx, p.y - sy); if (d < bd) { bd = d; best = p; } }
    return best;
  }
  const paint = {
    on: false, hover: null, last: null,
    color(key) {
      if (ST.playing) return timeColor(key, ((performance.now() - ST.playStart) / 1000) * ST.speed);
      return cur().px[key] || ST.fx.bg;
    },
    stroke(sx, sy, first) {
      if (first) { pushUndo(); if (ST.playing) togglePlay(false); }
      const f = cur();
      if (ST.tool === 'pick') { const p = nearest(sx, sy); if (p) { ST.color = (f.px[p.key] || ST.fx.bg).slice(); setTool('brush'); renderPaint(); } return; }
      if (ST.tool === 'fill') {
        if (!first) return;
        const p = nearest(sx, sy);
        if (!p) return;
        for (const q of allLeds()) if (q.it.id === p.it.id) f.px[q.key] = ST.color.slice();
        return changed();
      }
      // Brush/eraser: walk from the last point so quick drags leave no gaps.
      const from = first || !paint.last ? { sx, sy } : paint.last;
      const steps = Math.max(1, Math.ceil(Math.hypot(sx - from.sx, sy - from.sy) / Math.max(2, ST.size / 2)));
      const leds = allLeds(), r = Math.max(5, ST.size);
      for (let s = 1; s <= steps; s++) {
        const x = from.sx + ((sx - from.sx) * s) / steps, y = from.sy + ((sy - from.sy) * s) / steps;
        for (const p of leds) if (Math.hypot(p.x - x, p.y - y) <= r) { if (ST.tool === 'erase') delete f.px[p.key]; else f.px[p.key] = ST.color.slice(); }
      }
      paint.last = { sx, sy };
      changed(true);
    },
    end() { paint.last = null; renderFrames(); },
    overlay(ctx) {
      const h = paint.hover;
      if (!h || ST.tool === 'fill' || ST.tool === 'pick') return;
      ctx.strokeStyle = ST.tool === 'erase' ? 'rgba(255,255,255,.7)' : hex(ST.color);
      ctx.lineWidth = 1.5; ctx.setLineDash(ST.tool === 'erase' ? [3, 3] : []);
      ctx.beginPath(); ctx.arc(h.sx, h.sy, Math.max(5, ST.size), 0, 7); ctx.stroke(); ctx.setLineDash([]);
    },
  };

  function pushUndo() { ST.undo.push({ frame: ST.frame, frames: JSON.stringify(ST.fx.frames) }); if (ST.undo.length > 60) ST.undo.shift(); }
  function undo() {
    const u = ST.undo.pop();
    if (!u) return toast('Nothing to undo');
    ST.fx.frames = JSON.parse(u.frames); ST.frame = Math.min(u.frame, ST.fx.frames.length - 1);
    changed(); renderPaint();
  }
  let pushTimer;
  function changed(quiet) {
    ST.dirty = true;
    $('#stuState').textContent = ST.fx.id ? 'Unsaved changes' : 'Draft';
    if (!quiet) renderFrames();
    if (ST.onLights) { clearTimeout(pushTimer); pushTimer = setTimeout(pushToLights, 200); }
  }

  // ---------- on the real lights ----------
  // While editing, the lights show the frame being painted; while playing, the whole animation.
  const draft = () => (ST.playing ? { name: ST.fx.name, bg: ST.fx.bg, frames: ST.fx.frames } : { name: ST.fx.name, bg: ST.fx.bg, frames: [{ ...cur(), fade: 0 }] });
  async function pushToLights(startNew) {
    try {
      if (startNew) { await LY().save(); await api('show/start', 'POST', { source: 'custom', custom: draft(), speed: ST.speed, brightness: 0.85 }); }
      else await api('show/update', 'POST', { source: 'custom', custom: draft(), speed: ST.speed });
      LY().refreshShow?.();
    } catch (e) {
      if (!startNew && /No show is running/.test(e.message)) return pushToLights(true);
      ST.onLights = false; renderPaint(); toast(e.message, true);
    }
  }
  async function setOnLights(on) {
    ST.onLights = on;
    if (on) await pushToLights(true);
    else { try { await api('show/stop', 'POST', {}); LY().refreshShow?.(); } catch { /* fine */ } }
    renderPaint();
  }
  function togglePlay(force) {
    ST.playing = force ?? !ST.playing;
    ST.playStart = performance.now();
    if (ST.onLights) pushToLights();
    renderPaint();
  }

  // ---------- quick builders ----------
  function ordered() { // LEDs grouped by prop, in strand order; screen x for sweeps
    const leds = allLeds();
    const xs = leds.map(p => p.x), minX = Math.min(...xs), maxX = Math.max(...xs);
    return leds.map((p, i) => ({ key: p.key, i, u: (p.x - minX) / Math.max(1, maxX - minX) }));
  }
  const BUILDERS = {
    chase: { name: 'Chase (every 4th LED moves along)', make(A, B, leds) { const n = 4; return Array.from({ length: n }, (_, f) => ({ dur: 0.15, fade: 0, px: Object.fromEntries(leds.filter(l => l.i % n === f).map(l => [l.key, A])) })); } },
    alternate: { name: 'Alternate two colors', make(A, B, leds) { return [0, 1].map(f => ({ dur: 1, fade: 0.4, px: Object.fromEntries(leds.map(l => [l.key, (l.i + f) % 2 ? B : A])) })); } },
    twinkle: { name: 'Twinkle (random sparkles)', make(A, B, leds) { return Array.from({ length: 8 }, () => ({ dur: 0.45, fade: 0.3, px: Object.fromEntries(leds.filter(() => Math.random() < 0.18).map(l => [l.key, Math.random() < 0.5 ? A : B])) })); } },
    wipe: { name: 'Wipe left to right', make(A, B, leds) { const n = 12; return [...Array.from({ length: n }, (_, f) => ({ dur: 0.12, fade: 0, px: Object.fromEntries(leds.map(l => [l.key, l.u <= (f + 1) / n ? A : B])) })), { dur: 1, fade: 0, px: Object.fromEntries(leds.map(l => [l.key, A])) }]; } },
    solid: { name: 'Fill everything with color 1', make(A, B, leds) { return [{ dur: 1, fade: 0, px: Object.fromEntries(leds.map(l => [l.key, A])) }]; } },
  };

  // ---------- Paint tab ----------
  function setTool(t) { ST.tool = t; }
  function renderFrames() {
    const box = $('#stuFrames');
    if (!box) return;
    box.replaceChildren(...ST.fx.frames.map((f, i) => el('button', {
      class: 'frame-chip' + (i === ST.frame ? ' active' : ''), title: `${Object.keys(f.px).length} LEDs painted`,
      onclick: () => { ST.frame = i; if (ST.playing) togglePlay(false); else if (ST.onLights) pushToLights(); renderPaint(); },
    }, el('b', {}, String(i + 1)), el('small', {}, `${f.dur}s`))));
    const f = cur();
    $('#stuCount').textContent = `${Object.keys(f.px).length} LEDs painted in frame ${ST.frame + 1} of ${ST.fx.frames.length}. Total ${ST.fx.frames.reduce((a, x) => a + x.dur, 0).toFixed(2)} s per loop.`;
  }
  function renderPaint() {
    const P = $('#stuPaint');
    const f = cur();
    const tool = (id, label, title) => el('button', { class: 'btn ghost xs' + (ST.tool === id ? ' primary' : ''), title, onclick: () => { setTool(id); renderPaint(); } }, label);
    const color = el('input', { type: 'color', value: hex(ST.color), oninput: e => { ST.color = rgb(e.target.value); } });
    const color2 = el('input', { type: 'color', value: hex(ST.color2), title: 'Second color for the quick starts', oninput: e => { ST.color2 = rgb(e.target.value); } });
    const bg = el('input', { type: 'color', value: hex(ST.fx.bg), title: 'Color of LEDs you have not painted', oninput: e => { ST.fx.bg = rgb(e.target.value); changed(true); } });
    const num = (val, step, min, on, title) => el('input', { class: 'num', type: 'number', step, min, value: val, title, onchange: e => on(Math.max(min, Number(e.target.value) || min)) });
    const builder = el('select', {}, el('option', { value: '' }, 'Quick start...'), ...Object.entries(BUILDERS).map(([k, b]) => el('option', { value: k }, b.name)));
    builder.onchange = () => {
      const b = BUILDERS[builder.value];
      builder.value = '';
      if (!b) return;
      const leds = ordered();
      if (!leds.length) return toast('No LEDs visible. Show some props first.', true);
      pushUndo();
      ST.fx.frames = b.make(ST.color.slice(), ST.color2.slice(), leds);
      ST.frame = 0; changed(); togglePlay(true);
    };
    P.replaceChildren(
      el('p', { class: 'hint' }, 'Click or drag over LEDs to paint them. Right-drag turns the view, Ctrl+drag moves it, the wheel zooms. Each frame is a picture; frames play in order and loop.'),
      el('div', { class: 'lrow' }, el('span', {}, 'Tool'), tool('brush', '🖌 Brush', 'Paint LEDs under the brush'), tool('erase', '⌫ Eraser', 'Back to the background color'), tool('fill', '🪣 Fill prop', 'Click a prop to paint all of it'), tool('pick', '💧 Pick', 'Pick a color from an LED')),
      el('div', { class: 'lrow' }, el('span', {}, 'Color'), color, ...SWATCHES.map(c => el('button', { class: 'swatch', style: `background:${hex(c)}`, title: hex(c), onclick: () => { ST.color = c.slice(); color.value = hex(c); if (ST.tool !== 'brush' && ST.tool !== 'fill') setTool('brush'); renderPaint(); } }))),
      el('div', { class: 'lrow' }, el('span', {}, 'Brush size'), el('input', { type: 'range', min: 4, max: 60, value: ST.size, oninput: e => { ST.size = Number(e.target.value); } }), el('label', { class: 'chk', title: 'Unpainted LEDs' }, 'Background ', bg)),
      el('div', { class: 'lrow' }, el('span', {}, 'Frames'), el('div', { id: 'stuFrames', class: 'frames' })),
      el('div', { class: 'lrow' },
        el('button', { class: 'btn ghost xs', title: 'Add a blank frame after this one', onclick: () => { pushUndo(); ST.fx.frames.splice(ST.frame + 1, 0, { dur: f.dur, fade: 0, px: {} }); ST.frame++; changed(); renderPaint(); } }, '+ Blank'),
        el('button', { class: 'btn ghost xs', title: 'Copy this frame', onclick: () => { pushUndo(); ST.fx.frames.splice(ST.frame + 1, 0, JSON.parse(JSON.stringify(f))); ST.frame++; changed(); renderPaint(); } }, '⧉ Copy'),
        el('button', { class: 'btn ghost xs', title: 'Move earlier', onclick: () => { if (ST.frame < 1) return; pushUndo(); const F = ST.fx.frames; [F[ST.frame - 1], F[ST.frame]] = [F[ST.frame], F[ST.frame - 1]]; ST.frame--; changed(); renderPaint(); } }, '◀'),
        el('button', { class: 'btn ghost xs', title: 'Move later', onclick: () => { const F = ST.fx.frames; if (ST.frame >= F.length - 1) return; pushUndo(); [F[ST.frame + 1], F[ST.frame]] = [F[ST.frame], F[ST.frame + 1]]; ST.frame++; changed(); renderPaint(); } }, '▶'),
        el('button', { class: 'btn ghost xs', title: 'Clear this frame', onclick: () => { pushUndo(); f.px = {}; changed(); } }, 'Clear'),
        el('button', { class: 'btn danger xs', title: 'Delete this frame', onclick: () => { if (ST.fx.frames.length < 2) { f.px = {}; return changed(); } pushUndo(); ST.fx.frames.splice(ST.frame, 1); ST.frame = Math.max(0, ST.frame - 1); changed(); renderPaint(); } }, '✕'),
        el('button', { class: 'btn ghost xs', title: 'Undo (Ctrl+Z)', onclick: undo }, '↶ Undo')),
      el('div', { class: 'lrow' }, el('span', {}, 'This frame'), 'Show for', num(f.dur, 0.05, 0.05, x => { f.dur = x; changed(); }, 'Seconds this frame stays up'), 's, fade in', num(f.fade, 0.05, 0, x => { f.fade = x; changed(); }, 'Seconds to crossfade from the frame before'), 's'),
      el('div', { id: 'stuCount', class: 'hint' }),
      el('div', { class: 'lrow' }, el('span', {}, 'Quick start (replaces the frames; uses color 1 and color 2)'), builder, color2),
      el('div', { class: 'lrow' }, el('span', {}, `Speed ${ST.speed.toFixed(2)}x`), el('input', { type: 'range', min: 0.1, max: 4, step: 0.05, value: ST.speed, oninput: e => { ST.speed = Number(e.target.value); e.target.parentNode.firstChild.textContent = `Speed ${ST.speed.toFixed(2)}x`; if (ST.playing) { ST.playStart = performance.now(); } if (ST.onLights) { clearTimeout(pushTimer); pushTimer = setTimeout(pushToLights, 200); } } })),
      el('div', { class: 'lrow' },
        el('button', { class: 'btn ' + (ST.playing ? 'primary' : 'ghost'), onclick: () => togglePlay() }, ST.playing ? '⏸ Pause' : '▶ Play'),
        el('label', { class: 'chk', title: 'Send what you see to the real lights as you paint' }, el('input', { type: 'checkbox', checked: ST.onLights, onchange: e => setOnLights(e.target.checked) }), ' Show on my lights')),
      el('div', { class: 'lrow' }, el('span', {}, 'Name'), el('input', { type: 'text', class: 'search', value: ST.fx.name, maxLength: 60, oninput: e => { ST.fx.name = e.target.value; ST.dirty = true; } })),
      el('div', { class: 'lrow' },
        el('button', { class: 'btn primary', onclick: () => saveFx(false) }, ST.fx.id ? 'Save' : 'Save effect'),
        ST.fx.id && el('button', { class: 'btn ghost', onclick: () => saveFx(true) }, 'Save as new'),
        el('button', { class: 'btn ghost', onclick: () => { if (ST.dirty && !confirm('Start over? Unsaved changes are lost.')) return; ST.fx = blankFx(); ST.frame = 0; ST.undo = []; ST.dirty = false; $('#stuState').textContent = 'Draft'; togglePlay(false); } }, 'New')),
    );
    renderFrames();
  }
  async function saveFx(asNew) {
    const body = { name: ST.fx.name || 'My effect', bg: ST.fx.bg, frames: ST.fx.frames };
    try {
      const saved = ST.fx.id && !asNew ? await api('studio/effects/' + ST.fx.id, 'PUT', body) : await api('studio/effects', 'POST', body);
      ST.fx.id = saved.id; ST.dirty = false;
      $('#stuState').textContent = 'Saved';
      toast(`Saved "${saved.name}". Play it from Big show > My effects, or make a preset in Library.`);
      await refreshLibrary(); renderPaint();
    } catch (e) { toast(e.message, true); }
  }

  // ---------- Library tab ----------
  async function refreshLibrary() {
    try { ST.lib = await api('studio'); if (!ST.fxNames) ST.fxNames = (await api('show')).effects; } catch { /* offline */ }
    if (ST.tab === 'library') renderLibrary();
  }
  const describe = o => {
    if (!o) return '';
    const fx = o.source === 'custom' ? (ST.lib.effects.find(e => e.id === o.customId)?.name || 'your effect') : o.source === 'master' ? 'follow a master' : (ST.fxNames?.[o.effect] || o.effect);
    return `${fx} · speed ${Number(o.speed ?? 1).toFixed(2)}x${o.source === 'builtin' ? ` · intensity ${Math.round((o.intensity ?? 0.5) * 100)}%` : ''}`;
  };
  async function play(opts) { try { await LY().save(); await api('show/start', 'POST', opts); LY().refreshShow?.(); toast('Playing on your lights'); } catch (e) { toast(e.message, true); } }
  async function share(what, name) { try { download(`${slug(name)}.wledpanel.json`, await api('studio/export', 'POST', what)); } catch (e) { toast(e.message, true); } }
  async function del(kind, id, name) { if (!confirm(`Delete "${name}"?`)) return; await api(`studio/${kind}/${id}`, 'DELETE'); await refreshLibrary(); }

  function renderLibrary() {
    const B = $('#stuLibrary'), { effects, presets, playlists } = ST.lib;
    const row = (title, sub, ...btns) => el('div', { class: 'lib-row' }, el('div', { class: 'lib-name' }, el('b', {}, title), sub && el('small', {}, sub)), el('div', { class: 'lib-btns' }, ...btns));
    const b = (label, title, on, cls = 'ghost') => el('button', { class: `btn ${cls} xs`, title, onclick: on }, label);
    const file = el('input', { type: 'file', accept: '.json,application/json', class: 'hidden' });
    file.onchange = async () => {
      const f = file.files[0]; if (!f) return;
      try {
        const r = await api('studio/import', 'POST', JSON.parse(await f.text()));
        toast(`Imported ${r.effects.length} effect(s), ${r.presets.length} preset(s), ${r.playlists.length} playlist(s).${r.remapped ? ' Drawings were fitted to your layout by position.' : ''}`);
        await refreshLibrary();
      } catch (e) { toast(e.message.includes('JSON') ? 'That file is not valid JSON' : e.message, true); }
      file.value = '';
    };
    const presetOpts = () => presets.map(p => el('option', { value: p.id }, p.name));
    B.replaceChildren(...[
      el('h4', {}, 'My effects'),
      effects.length ? null : el('p', { class: 'hint' }, 'Nothing yet. Paint one in the Paint tab and press Save.'),
      ...effects.map(e => row(e.name, `${e.frames.length} frame(s)${e.imported ? ' · imported' : ''}`,
        b('▶', 'Play on the lights', () => play({ source: 'custom', customId: e.id, speed: 1, brightness: 0.85 }), 'primary'),
        b('✎', 'Edit', () => { ST.fx = JSON.parse(JSON.stringify(e)); ST.frame = 0; ST.undo = []; ST.dirty = false; setTab('paint'); $('#stuState').textContent = 'Saved'; togglePlay(false); }),
        b('☆', 'Make a preset from it', async () => { const name = prompt('Preset name', e.name); if (!name) return; await api('studio/presets', 'POST', { name, opts: { source: 'custom', customId: e.id, speed: 1, brightness: 0.85 } }); refreshLibrary(); }),
        b('⇪', 'Export to share', () => share({ effects: [e.id] }, e.name)),
        b('🗑', 'Delete', () => del('effects', e.id, e.name), 'danger'))),
      el('h4', {}, 'Presets'),
      el('p', { class: 'hint' }, 'A preset remembers an effect with its colors, speed and intensity. Save one from the Big show panel (☆ Save preset) or from one of your effects (☆).'),
      ...presets.map(p => row(p.name, describe(p.opts),
        b('▶', 'Play on the lights', () => play(p.opts), 'primary'),
        b('✎', 'Open in Big show to tweak', () => { LY().openShow(); setTimeout(() => LY().applyShowOpts(p.opts), 300); }),
        b('⇪', 'Export to share', () => share({ presets: [p.id] }, p.name)),
        b('🗑', 'Delete', () => del('presets', p.id, p.name), 'danger'))),
      el('h4', {}, 'Playlists'),
      el('p', { class: 'hint' }, 'Run presets one after another for set times. Loop it all night, or shuffle.'),
      ...playlists.map(pl => {
        const save = async () => { await api('studio/playlists/' + pl.id, 'PUT', pl); };
        return el('div', { class: 'lib-pl' },
          row(pl.name, `${pl.entries.length} step(s) · ${Math.round(pl.entries.reduce((a, x) => a + x.dur, 0) / 60 * 10) / 10} min${pl.loop ? ' · loops' : ''}${pl.shuffle ? ' · shuffle' : ''}`,
            b('▶', 'Play', async () => { try { await LY().save(); await api('show/playlist', 'POST', { playlistId: pl.id }); LY().refreshShow?.(); toast(`Playing "${pl.name}"`); } catch (e) { toast(e.message, true); } }, 'primary'),
            b('⇪', 'Export to share', () => share({ playlists: [pl.id] }, pl.name)),
            b('🗑', 'Delete', () => del('playlists', pl.id, pl.name), 'danger')),
          ...pl.entries.map((en, i) => el('div', { class: 'lrow pl-step' },
            el('select', { onchange: async e => { en.presetId = e.target.value; await save(); } }, ...presetOpts().map(o => { o.selected = o.value === en.presetId; return o; })),
            el('input', { class: 'num', type: 'number', min: 2, value: en.dur, title: 'Seconds', onchange: async e => { en.dur = Math.max(2, Number(e.target.value) || 30); await save(); refreshLibrary(); } }), 's',
            b('✕', 'Remove step', async () => { pl.entries.splice(i, 1); await save(); refreshLibrary(); }))),
          el('div', { class: 'lrow' },
            presets.length ? b('+ Step', 'Add a preset to this playlist', async () => { pl.entries.push({ presetId: presets[0].id, dur: 60 }); await save(); refreshLibrary(); }) : el('span', { class: 'hint' }, 'Save a preset first.'),
            el('label', { class: 'chk' }, el('input', { type: 'checkbox', checked: pl.loop, onchange: async e => { pl.loop = e.target.checked; await save(); } }), ' Loop'),
            el('label', { class: 'chk' }, el('input', { type: 'checkbox', checked: pl.shuffle, onchange: async e => { pl.shuffle = e.target.checked; await save(); } }), ' Shuffle')));
      }),
      b('+ New playlist', 'Create a playlist', async () => {
        const name = prompt('Playlist name', 'Evening show'); if (!name) return;
        await api('studio/playlists', 'POST', { name, entries: presets.slice(0, 3).map(p => ({ presetId: p.id, dur: 120 })), loop: true });
        refreshLibrary();
      }),
      el('h4', {}, 'Share'),
      el('p', { class: 'hint' }, 'Export saves a .json file you can send to a friend or keep as a backup. Imported drawings are fitted onto your own layout by where the LEDs sit.'),
      el('div', { class: 'lrow' }, b('⇪ Export everything', 'Download all effects, presets and playlists', () => share({ all: true }, 'wled-panel-library')), b('⇩ Import a file', 'Load a shared .json file', () => file.click()), file),
    ].flat().filter(Boolean));
  }

  // ---------- open / close ----------
  function setTab(t) {
    ST.tab = t;
    document.querySelectorAll('#stuTabs button').forEach(x => x.classList.toggle('active', x.dataset.v === t));
    $('#stuPaint').classList.toggle('hidden', t !== 'paint');
    $('#stuLibrary').classList.toggle('hidden', t !== 'library');
    paint.on = ST.open && t === 'paint';
    if (t === 'library') refreshLibrary(); else renderPaint();
  }
  function open() {
    ST.open = true;
    L().paint = paint;
    L().sel = null;
    $('#studioPanel').classList.remove('hidden');
    $('#showPanel').classList.add('hidden');
    $('#lvStudio').classList.add('primary');
    setTab(ST.tab);
    if (!ST.lib.effects.length) refreshLibrary();
  }
  function close() {
    ST.open = false; paint.on = false; paint.hover = null;
    if (ST.playing) ST.playing = false;
    $('#studioPanel').classList.add('hidden');
    $('#lvStudio').classList.remove('primary');
  }
  function init() {
    $('#lvStudio').addEventListener('click', () => (ST.open ? close() : open()));
    $('#stuHide').addEventListener('click', close);
    $('#lvShow').addEventListener('click', () => ST.open && close());
    $('#layoutClose').addEventListener('click', close);
    document.querySelectorAll('#stuTabs button').forEach(x => x.addEventListener('click', () => setTab(x.dataset.v)));
    document.addEventListener('keydown', e => {
      if (!paint.on || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); undo(); }
      if (e.key === 'b') { setTool('brush'); renderPaint(); }
      if (e.key === 'e') { setTool('erase'); renderPaint(); }
      if (e.key === ' ') { e.preventDefault(); togglePlay(); }
    });
    window.addEventListener('beforeunload', e => { if (ST.dirty) { e.preventDefault(); e.returnValue = ''; } });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

  window.PanelStudio = { open, close, refreshLibrary, _ST: ST, timeColor };
})();
