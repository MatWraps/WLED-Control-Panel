// Matrix tab (device sheet): pictures & GIFs, WLED's 2D effects, the panel's own matrix effects, and picture packs.
// Pictures are turned into GIFs right here in the browser (fit to at most 128 px), so any PNG, JPG, WebP or GIF works.
// Each picture can run natively (saved on the controller, played by WLED's Image effect) or be streamed by the panel.
(() => {
  const P = () => window.PanelApp;
  const $ = s => document.querySelector(s);
  const el = (...a) => P().el(...a);
  const toast = (m, e) => P().toast(m, e);
  async function api(path, opts = {}) {
    const res = await fetch('api/' + path, { method: opts.method || 'GET', headers: opts.body ? { 'Content-Type': 'application/json' } : undefined, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }
  const kb = b => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');

  const MODES = {
    auto: ['Auto', 'Pictures run on the controller when it can, otherwise the panel streams them.'],
    native: ['⚡ On the controller', 'The picture is saved on the controller and plays by itself, even with the panel closed. Light on WiFi. Needs WLED 0.15+ on an ESP32.'],
    stream: ['📡 Streamed', 'The panel plays the picture and sends every pixel over WiFi. Works on any WLED matrix, but the panel has to stay on.'],
  };
  const FITS = { fill: 'Fill (crop the edges)', fit: 'Whole picture (black bars)', stretch: 'Stretch to fit' };
  const M = {
    devId: null, d: null, sub: localStorage.getItem('wledpanel.mxSub') || 'pictures',
    mode: localStorage.getItem('wledpanel.mxMode') || 'auto', fit: localStorage.getItem('wledpanel.mxFit') || 'fill',
    speed: 1, intensity: 0.5, fxOpts: {}, lib: [], fx: [], fx2d: null, cat: null, files: undefined, timer: null, busy: false,
  };

  // ---------- picture -> GIF (in the browser) ----------
  const MAX = 128;
  function shrink(w, h) { const k = Math.min(1, MAX / Math.max(w, h)); return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))]; }
  async function toGif(blob) {
    const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
    if (head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46) { // GIF: keep the animation
      const g = window.PanelGif.decode(new Uint8Array(await blob.arrayBuffer()));
      const [w, h] = shrink(g.w, g.h);
      const frames = g.frames.slice(0, 300).map(f => ({ rgb: window.PanelGif.resample({ w: g.w, h: g.h, data: f.rgba, ch: 4 }, w, h, 'stretch'), ms: f.ms }));
      return { bytes: window.PanelGif.encode(w, h, frames), w, h, frames: frames.length };
    }
    const bmp = await createImageBitmap(blob);
    const [w, h] = shrink(bmp.width, bmp.height);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d'); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(bmp, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data, rgb = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) { const a = d[i * 4 + 3] / 255; rgb[i * 3] = d[i * 4] * a; rgb[i * 3 + 1] = d[i * 4 + 1] * a; rgb[i * 3 + 2] = d[i * 4 + 2] * a; }
    return { bytes: window.PanelGif.encode(w, h, [{ rgb, ms: 1000 }]), w, h, frames: 1 };
  }
  async function addPicture(blob, name, source = 'upload') {
    const g = await toGif(blob);
    const res = await fetch('api/media', { method: 'POST', headers: { 'Content-Type': 'image/gif', 'X-Name': encodeURIComponent(name || 'Picture'), 'X-Source': source }, body: g.bytes });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  // ---------- data ----------
  async function loadLib() { M.lib = await api('media').catch(() => []); }
  async function loadDevice() {
    M.d = await api('matrix/' + M.devId);
    if (M.d.playing?.speed) M.speed = M.d.playing.speed;
  }
  async function loadFiles() { M.files = M.d?.native?.ok ? (await api(`matrix/${M.devId}/files`).catch(() => ({ files: null }))).files : null; }

  async function open(devId) {
    if (M.devId !== devId) Object.assign(M, { devId, d: null, fx2d: null, files: undefined });
    render();
    try { await Promise.all([loadDevice(), loadLib(), M.fx.length ? null : api('matrix/effects').then(x => { M.fx = x; })]); }
    catch (e) { M.d = { error: e.message }; }
    render();
    if (M.d?.isMatrix && M.files === undefined) { await loadFiles(); render(); }
    startPreview();
  }

  // ---------- playing ----------
  const colors = () => {
    const seg = P().S.cur?.full?.state?.seg?.[0];
    const c = (seg?.col || []).filter(x => x && x[0] + x[1] + x[2] > 0).map(x => x.slice(0, 3));
    return c.length ? c : [[255, 40, 40], [40, 200, 60], [255, 255, 255]];
  };
  async function play(body) {
    if (M.busy) return;
    M.busy = true; render();
    try {
      const st = await api(`matrix/${M.devId}/play`, { method: 'POST', body: { mode: M.mode, fit: M.fit, speed: M.speed, ...body } });
      M.d.playing = st;
      toast(`${st.name}: ${st.run === 'native' ? '⚡ playing on the controller' : '📡 streamed from the panel'}`);
      if (st.whyStream) toast(st.whyStream);
      if (st.run === 'native') loadFiles().then(render);
    } catch (e) { toast(e.message, true); }
    M.busy = false; render(); P().refreshDrive?.();
  }
  async function stop() {
    await api(`matrix/${M.devId}/stop`, { method: 'POST', body: {} }).catch(() => {});
    M.d.playing = null; render(); P().refreshDrive?.();
  }
  let adjTimer;
  function adjust(body) { clearTimeout(adjTimer); adjTimer = setTimeout(() => api(`matrix/${M.devId}/adjust`, { method: 'POST', body }).then(st => { M.d.playing = st; }).catch(() => {}), 150); }

  // ---------- live preview ----------
  function startPreview() {
    clearInterval(M.timer);
    M.timer = setInterval(() => {
      const cv = $('#mxPreview');
      if (!cv || !cv.isConnected || $('#tab-matrix')?.classList.contains('hidden')) return;
      const f = P().Live.frames.get(M.devId), w = f?.w || M.d?.w, h = f?.h || M.d?.h;
      if (!w || !h) return;
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      const ctx = cv.getContext('2d'), img = ctx.createImageData(w, h);
      if (f) for (let i = 0; i < w * h && i * 3 + 2 < f.rgb.length; i++) { img.data[i * 4] = f.rgb[i * 3]; img.data[i * 4 + 1] = f.rgb[i * 3 + 1]; img.data[i * 4 + 2] = f.rgb[i * 3 + 2]; img.data[i * 4 + 3] = 255; }
      ctx.putImageData(img, 0, 0);
    }, 100);
  }

  // ---------- rendering ----------
  function render() {
    const box = $('#mxBox');
    if (!box) return;
    if (!M.d) return box.replaceChildren(el('p', { class: 'hint' }, 'Reading the matrix...'));
    if (M.d.error) return box.replaceChildren(el('p', { class: 'hint' }, `Couldn't read the controller (${M.d.error}).`));
    if (!M.d.isMatrix) return box.replaceChildren(setupHelp());
    box.replaceChildren(head(), subTabs(), body());
  }

  function setupHelp() {
    const dev = P().S.devices.find(x => x.id === M.devId);
    return el('div', { class: 'mx-empty' },
      el('h3', {}, 'This controller isn\'t set up as a matrix yet'),
      el('p', { class: 'hint' }, 'Pictures, GIFs and 2D effects need WLED to know the grid. In WLED open Config > 2D Configuration, pick "2D Matrix", enter the panel\'s width and height and where the first LED is, then Save. Come back here and the Matrix tab fills in.'),
      dev ? el('a', { class: 'btn ghost', href: `http://${dev.ip.replace(/^https?:\/\//, '')}/settings/2D`, target: '_blank', rel: 'noopener' }, 'Open 2D setup in WLED') : null);
  }

  function head() {
    const pl = M.d.playing;
    const now = pl
      ? el('div', { class: 'mx-now ' + pl.run },
        el('b', {}, pl.run === 'native' ? '⚡ On the controller' : pl.held ? '🎬 Paused: another app is playing' : '📡 Streamed'),
        ` · ${pl.kind === 'fx' ? 'Effect' : 'Picture'} "${pl.name}"`,
        pl.run === 'native' ? el('small', {}, ' Saved on the controller and playing by itself. It keeps going with the panel closed.') : el('small', {}, pl.kind === 'fx' ? ` ${pl.leds} pixels, ${pl.fps} times a second. Keep the panel running.` : ` ${pl.leds} pixels per GIF frame. Keep the panel running.`),
        pl.whyStream ? el('small', { class: 'mx-why' }, ' ' + pl.whyStream) : null,
        el('button', { class: 'btn ghost xs', onclick: stop, title: pl.run === 'native' ? 'Take the picture off: the matrix goes back to a plain color' : 'Stop streaming: the matrix goes back to its own effect' }, pl.run === 'native' ? '✕ Take it off' : '■ Stop'))
      : el('div', { class: 'mx-now idle' }, el('b', {}, 'Nothing from the panel is playing.'), el('small', {}, ' Pick a picture or an effect below.'));
    const speed = el('input', { type: 'range', min: '0.25', max: '3', step: '0.05', value: String(M.speed), title: 'Speed' });
    speed.addEventListener('input', () => { M.speed = Number(speed.value); spd.textContent = M.speed.toFixed(2) + '×'; if (M.d.playing) adjust({ speed: M.speed }); });
    const spd = el('span', { class: 'val mx-val' }, M.speed.toFixed(2) + '×');
    const modes = el('div', { class: 'seg-toggle mx-mode', title: MODES[M.mode][1] }, ...Object.entries(MODES).map(([k, [label]]) => el('button', {
      class: M.mode === k ? 'active' : '', onclick: () => { M.mode = k; localStorage.setItem('wledpanel.mxMode', k); render(); } }, label)));
    const nat = M.d.native;
    return el('div', { class: 'mx-head' },
      el('canvas', { id: 'mxPreview', class: 'mx-preview', width: M.d.w, height: M.d.h, style: `aspect-ratio:${M.d.w}/${M.d.h}`, title: 'Live view of the matrix' }),
      el('div', { class: 'mx-side' },
        el('div', { class: 'mx-size' }, `${M.d.w} × ${M.d.h} matrix`, M.d.seg && (M.d.seg.w !== M.d.w || M.d.seg.h !== M.d.h) ? ` · pictures go to segment ${M.d.seg.id} (${M.d.seg.w} × ${M.d.seg.h})` : ''),
        now,
        el('div', { class: 'row compact' }, el('span', { class: 'lbl' }, 'Pictures run'), modes),
        el('div', { class: 'hint mx-modehint' + (M.mode === 'native' && !nat.ok ? ' warn' : '') }, M.mode !== 'stream' && !nat.ok ? nat.why : MODES[M.mode][1]),
        el('div', { class: 'row compact' }, el('span', { class: 'lbl' }, 'Speed'), speed, spd)));
  }

  const SUBS = { pictures: '🖼 Pictures & GIFs', fx2d: '✨ 2D effects', fx: '🎆 Panel effects', more: '⬇ Get more' };
  function subTabs() {
    return el('div', { class: 'mx-subs chips' }, ...Object.entries(SUBS).map(([k, l]) => el('button', { class: M.sub === k ? 'active' : '', onclick: () => { M.sub = k; localStorage.setItem('wledpanel.mxSub', k); render(); if (k === 'fx2d' && !M.fx2d) loadFx2d(); if (k === 'more' && !M.cat) loadCatalog(); } }, l)));
  }
  function body() {
    if (M.sub === 'fx2d') { if (!M.fx2d) loadFx2d(); return fx2dView(); }
    if (M.sub === 'fx') return fxView();
    if (M.sub === 'more') { if (!M.cat) loadCatalog(); return moreView(); }
    return picturesView();
  }

  // Pictures & GIFs
  function picturesView() {
    const file = el('input', { type: 'file', accept: 'image/*,.gif', multiple: true, class: 'hidden' });
    file.addEventListener('change', async () => {
      for (const f of file.files) {
        toast(`Adding ${f.name}...`);
        try { await addPicture(f, f.name); } catch (e) { toast(`${f.name}: ${e.message}`, true); }
      }
      await loadLib(); render();
    });
    const fit = el('select', { title: 'How a picture that isn\'t the matrix\'s shape is fitted' }, ...Object.entries(FITS).map(([k, l]) => el('option', { value: k }, l)));
    fit.value = M.fit;
    fit.addEventListener('change', () => { M.fit = fit.value; localStorage.setItem('wledpanel.mxFit', M.fit); });
    const tiles = M.lib.map(m => {
      const playing = M.d.playing?.mediaId === m.id;
      return el('div', { class: 'mx-tile' + (playing ? ' playing' : ''), title: `${m.name} · ${m.w}×${m.h}${m.frames > 1 ? ` · ${m.frames} frames` : ''} · click to play` },
        el('button', { class: 'mx-pic', onclick: () => play({ kind: 'media', mediaId: m.id }), disabled: M.busy || null },
          el('img', { src: `api/media/${m.id}.gif`, alt: m.name, loading: 'lazy' })),
        el('div', { class: 'mx-tile-foot' },
          el('span', { class: 'mx-name' }, m.name, m.frames > 1 ? el('i', { class: 'mx-anim', title: 'Animated' }, ' ●') : null),
          el('button', { class: 'mx-menu', title: 'Rename', onclick: async () => {
            const input = el('input', { type: 'text', value: m.name, maxlength: 40 });
            if (!(await P().dialog('Rename picture', [input], 'Save'))) return;
            await api('media/' + m.id, { method: 'PATCH', body: { name: input.value } }).catch(e => toast(e.message, true)); await loadLib(); render();
          } }, '✎'),
          el('a', { class: 'mx-menu', title: 'Download GIF', href: `api/media/${m.id}.gif`, download: m.name + '.gif' }, '⤓'),
          el('button', { class: 'mx-menu', title: 'Delete from the panel', onclick: async () => {
            if (!(await P().dialog('Delete picture', [el('p', {}, `Delete "${m.name}" from the panel's library? A copy already saved on a controller stays there.`)], 'Delete'))) return;
            await api('media/' + m.id, { method: 'DELETE' }).catch(() => {}); await loadLib(); render();
          } }, '🗑')));
    });
    return el('div', { class: 'mx-pane' },
      el('div', { class: 'row wrap' },
        el('button', { class: 'btn primary', onclick: () => file.click() }, '⬆ Upload picture or GIF'), file,
        el('button', { class: 'btn ghost', onclick: fromLink }, '🔗 From a link'),
        el('span', { class: 'lbl', style: 'min-width:auto' }, 'Fit'), fit),
      M.lib.length
        ? el('div', { class: 'mx-grid' }, ...tiles)
        : el('div', { class: 'mx-empty' }, el('p', {}, 'No pictures yet. Upload a PNG, JPG or GIF (animated GIFs play), or add a free picture pack.'),
          el('button', { class: 'btn ghost', onclick: () => { M.sub = 'more'; render(); loadCatalog(); } }, '⬇ Browse picture packs')),
      el('p', { class: 'hint' }, 'Tip: small pixel-art pictures look best. Big photos are shrunk to the matrix, so bold shapes and bright colors on black read better than detail.'),
      controllerFiles());
  }

  async function fromLink() {
    const input = el('input', { type: 'url', placeholder: 'https://.../picture.gif', autocomplete: 'off' });
    setTimeout(() => input.focus(), 50);
    if (!(await P().dialog('Add a picture from a link', [el('p', { class: 'hint' }, 'Paste the address of a picture or GIF (right-click the picture > Copy image address). Only use pictures you are allowed to.'), input], 'Add'))) return;
    const url = input.value.trim(); if (!url) return;
    try {
      const r = await fetch('api/media/fetch?url=' + encodeURIComponent(url));
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
      const name = decodeURIComponent(r.headers.get('X-Name') || 'Picture');
      await addPicture(await r.blob(), name, 'link');
      toast(`Added ${name}`); await loadLib(); render();
    } catch (e) { toast(e.message, true); }
  }

  function controllerFiles() {
    if (!M.d.native.ok) return null;
    const fsb = M.d.fs;
    const bar = fsb ? el('div', { class: 'mx-fs', title: `${kb(fsb.used)} of ${kb(fsb.total)} used` }, el('i', { style: `width:${Math.min(100, (fsb.used / fsb.total) * 100).toFixed(0)}%` })) : null;
    const rows = M.files === undefined ? [el('div', { class: 'hint' }, 'Reading...')]
      : M.files === null ? [el('div', { class: 'hint' }, 'This WLED version can\'t list its files here.')]
        : !M.files.length ? [el('div', { class: 'hint' }, 'No GIFs saved on the controller yet. Playing a picture "On the controller" saves one.')]
          : M.files.map(f => el('div', { class: 'mx-file' + (M.d.playing?.file === f.name ? ' playing' : '') },
            el('span', {}, f.name), el('small', {}, kb(f.size)),
            el('button', { class: 'btn ghost xs', onclick: async () => { try { M.d.playing = await api(`matrix/${M.devId}/play-file`, { method: 'POST', body: { name: f.name, speed: M.speed } }); render(); P().refreshDrive?.(); } catch (e) { toast(e.message, true); } } }, '▶'),
            el('button', { class: 'btn ghost xs', title: 'Delete from the controller', onclick: async () => {
              try { await api(`matrix/${M.devId}/files`, { method: 'DELETE', body: { name: f.name } }); await loadDevice(); await loadFiles(); render(); } catch (e) { toast(e.message, true); }
            } }, '🗑')));
    return el('details', { class: 'mx-files' }, el('summary', {}, `On the controller${M.files?.length ? ` (${M.files.length})` : ''}`, fsb ? el('small', {}, ` · ${kb(fsb.free)} free`) : null),
      bar, ...rows,
      el('p', { class: 'hint' }, 'These play by themselves with WLED\'s Image effect. Only one segment per controller can show a GIF at a time. WLED shows the playing file\'s name as the segment name.'));
  }

  // WLED's 2D effects
  async function loadFx2d() {
    M.fx2d = { loading: true };
    try { M.fx2d = await api(`matrix/${M.devId}/effects2d`); } catch (e) { M.fx2d = { error: e.message }; }
    if (M.sub === 'fx2d') render();
  }
  function fx2dView() {
    const x = M.fx2d;
    if (!x || x.loading) return el('p', { class: 'hint' }, 'Reading the controller\'s 2D effects...');
    if (x.error) return el('p', { class: 'hint' }, `Couldn't read them (${x.error}). `, el('button', { class: 'btn ghost xs', onclick: loadFx2d }, 'Try again'));
    const cats = {};
    for (const e of x.effects) (cats[e.cat] ||= []).push(e);
    const cur = P().S.cur?.full?.state?.seg?.[0]?.fx;
    return el('div', { class: 'mx-pane' },
      el('p', { class: 'hint' }, `${x.effects.length} 2D effects built into this controller. They run on the controller itself (⚡ native), using your colors and palette from the other tabs; Speed and Intensity are on the Effects tab.`),
      ...Object.entries(cats).map(([cat, list]) => el('div', { class: 'mx-cat' }, el('div', { class: 'fxs-title' }, cat),
        el('div', { class: 'chips mx-fx2d' }, ...list.map(e => el('button', { class: cur === e.i ? 'active' : '', title: e.desc || e.name, onclick: async () => {
          if (M.d.playing?.run === 'stream') await stop();
          M.d.playing = null;
          P().send(P().segPatch({ fx: e.i, fxName: e.name })); toast(e.name + (e.desc ? ': ' + e.desc : ''));
          setTimeout(render, 600);
        } }, e.name, e.desc ? el('small', {}, e.desc) : null))))));
  }

  // The panel's own matrix effects
  function fxView() {
    const intensity = el('input', { type: 'range', min: '0', max: '1', step: '0.01', value: String(M.intensity) });
    intensity.addEventListener('input', () => { M.intensity = Number(intensity.value); if (M.d.playing?.kind === 'fx') adjust({ params: { intensity: M.intensity } }); });
    const cards = M.fx.map(f => {
      const playing = M.d.playing?.kind === 'fx' && M.d.playing.fx === f.id;
      const opts = Object.entries(f.options || {}).map(([k, o]) => {
        const val = M.fxOpts[f.id]?.[k] ?? o.def;
        const set = v => { (M.fxOpts[f.id] ||= {})[k] = v; if (playing) adjust({ params: { [k]: v } }); };
        if (o.type === 'bool') { const cb = el('input', { type: 'checkbox' }); cb.checked = !!val; cb.addEventListener('change', () => set(cb.checked)); return el('label', { class: 'chk' }, cb, ' ' + o.label); }
        const sel = el('select', {}, ...Object.entries(o.choices || {}).map(([v, l]) => el('option', { value: v }, l))); sel.value = val; sel.addEventListener('change', () => set(sel.value));
        return el('label', { class: 'chk' }, o.label + ' ', sel);
      });
      let pic = null;
      if (f.needsMedia) {
        pic = el('select', {}, ...(M.lib.length ? M.lib.map(m => el('option', { value: m.id }, m.name)) : [el('option', { value: '' }, 'Add a picture first')]));
        pic.value = M.fxOpts[f.id]?.mediaId || M.lib[0]?.id || '';
        pic.addEventListener('change', () => { (M.fxOpts[f.id] ||= {}).mediaId = pic.value; });
      }
      const params = () => ({ ...(M.fxOpts[f.id] || {}), mediaId: pic?.value || undefined, colors: colors(), intensity: M.intensity });
      return el('div', { class: 'mx-fxcard' + (playing ? ' playing' : '') },
        el('b', {}, f.name), el('p', { class: 'hint' }, f.desc),
        opts.length || pic ? el('div', { class: 'row wrap compact' }, ...opts, pic ? el('label', { class: 'chk' }, 'Picture ', pic) : null) : null,
        el('div', { class: 'row wrap compact' },
          el('button', { class: 'btn ' + (playing ? 'ghost' : 'primary') + ' xs', disabled: M.busy || null, onclick: () => (playing ? stop() : play({ kind: 'fx', fx: f.id, params: params() })) }, playing ? '■ Stop' : '▶ Play (streamed)'),
          f.bake ? el('button', { class: 'btn ghost xs', title: 'Record 6 seconds into a GIF in your library. A GIF can then run on the controller by itself.', onclick: async () => {
            try { const m = await api('media/bake', { method: 'POST', body: { deviceId: M.devId, fx: f.id, params: { ...params(), speed: M.speed }, seconds: 6, w: M.d.seg?.w || M.d.w, h: M.d.seg?.h || M.d.h } }); toast(`Saved "${m.name}" to Pictures. Play it from there to run it on the controller.`); await loadLib(); render(); }
            catch (e) { toast(e.message, true); }
          } }, '💾 Save as GIF') : el('span', { class: 'hint' }, f.live ? 'Live only (it changes with the time)' : '')));
    });
    return el('div', { class: 'mx-pane' },
      el('p', { class: 'hint' }, 'Drawn by the panel at your matrix\'s exact size and streamed to it, so the panel has to stay on. They use the 3 colors from the Color tab. "Save as GIF" records one so it can run on the controller by itself.'),
      el('div', { class: 'row compact' }, el('span', { class: 'lbl' }, 'Amount'), intensity),
      el('div', { class: 'mx-fxgrid' }, ...cards));
  }

  // Picture packs and sharing
  async function loadCatalog(refresh = false) {
    M.cat = { loading: true };
    if (M.sub === 'more') render();
    try { M.cat = await api('media/catalog' + (refresh ? '?refresh=1' : '')); } catch (e) { M.cat = { error: e.message }; }
    if (M.sub === 'more') render();
  }
  function moreView() {
    const c = M.cat;
    if (!c || c.loading) return el('p', { class: 'hint' }, 'Loading picture packs...');
    if (c.error) return el('p', { class: 'hint' }, `Couldn't load packs (${c.error}).`);
    const imp = el('input', { type: 'file', accept: '.json,application/json', class: 'hidden' });
    imp.addEventListener('change', async () => {
      const f = imp.files[0]; if (!f) return;
      try { const r = await api('media/import', { method: 'POST', body: JSON.parse(await f.text()) }); toast(`Added ${r.added.length} picture${r.added.length === 1 ? '' : 's'}${r.errors.length ? `, ${r.errors.length} skipped` : ''}`); await loadLib(); loadCatalog(); }
      catch (e) { toast(e.message.startsWith('Unexpected') ? 'That file isn\'t a picture pack' : e.message, true); }
    });
    const addPack = async (body, label) => {
      try { const r = await api('media/catalog/add', { method: 'POST', body }); toast(`${label}: added ${r.added.length}${r.errors.length ? `, ${r.errors.length} failed` : ''}`); await loadLib(); await loadCatalog(); }
      catch (e) { toast(e.message, true); }
    };
    const packs = c.packs.map(p => el('div', { class: 'mx-pack' },
      el('div', { class: 'mx-pack-head' }, el('b', {}, p.name, p.isNew ? el('span', { class: 'mx-new' }, ' new') : null), el('small', { class: 'hint' }, ` ${p.items.length} pictures`),
        p.added === p.items.length ? el('span', { class: 'mx-added' }, '✓ In your library')
          : el('button', { class: 'btn primary xs', onclick: () => addPack({ packId: p.id }, p.name) }, p.added ? `Add the other ${p.items.length - p.added}` : 'Add all')),
      el('p', { class: 'hint' }, p.desc, p.license ? ` (${p.license})` : ''),
      el('div', { class: 'mx-pack-items' }, ...p.items.map(it => el('button', { class: 'mx-pack-item' + (it.added ? ' added' : ''), title: it.added ? `${it.name} (in your library)` : `Add ${it.name}`, onclick: () => (it.added ? null : addPack({ refs: [it.ref] }, it.name)) },
        el('img', { src: 'api/media/catalog/gif?ref=' + encodeURIComponent(it.ref), alt: it.name, loading: 'lazy' }), el('small', {}, it.name))))));
    const urlIn = el('input', { type: 'url', value: c.catalogUrl, style: 'flex:1;min-width:240px' });
    return el('div', { class: 'mx-pane' },
      el('div', { class: 'row wrap' },
        el('span', { class: 'hint', style: 'flex:1' }, c.online ? '✓ Showing the packs that came with the panel plus the latest ones online.' : `Showing the packs that came with the panel (${c.onlineError || 'online catalog not reachable'}).`),
        el('button', { class: 'btn ghost xs', onclick: () => loadCatalog(true) }, '↻ Check for new packs')),
      ...packs,
      el('h3', {}, 'Share and import'),
      el('div', { class: 'row wrap' },
        el('a', { class: 'btn ghost', href: 'api/media/export', download: 'wled-panel-pictures.json', title: 'One file with every picture in your library' }, '⤓ Save my pictures as a pack file'),
        el('button', { class: 'btn ghost', onclick: () => imp.click() }, '⬆ Import a pack file'), imp),
      el('p', { class: 'hint' }, 'More pictures: search the web for "pixel art GIF 32x32" (or your matrix size) and use "🔗 From a link" or download and upload it. Only use pictures you are allowed to. To publish a pack for everyone, add it to the media folder of the WLED Control Panel project on GitHub.'),
      el('details', {}, el('summary', {}, 'Online catalog address'),
        el('div', { class: 'row wrap' }, urlIn,
          el('button', { class: 'btn ghost xs', onclick: async () => { try { await api('media/catalog/url', { method: 'PUT', body: { url: urlIn.value.trim() } }); loadCatalog(true); } catch (e) { toast(e.message, true); } } }, 'Use'),
          el('button', { class: 'btn ghost xs', onclick: async () => { await api('media/catalog/url', { method: 'PUT', body: { url: '' } }); loadCatalog(true); } }, 'Default')),
        el('p', { class: 'hint' }, 'A link to an index.json in the same layout as the panel\'s media folder. Leave it on the default unless someone shares a community catalog with you.')));
  }

  // ---------- sidebar entry: "Matrix & GIFs" ----------
  async function go() {
    let r;
    try { r = await api('matrix'); } catch (e) { return toast(e.message, true); }
    const list = r.devices;
    const openOn = async id => { await P().openSheet('device', id); P().showTab('matrix'); };
    if (list.length === 1) return openOn(list[0].id);
    if (!list.length) {
      return P().dialog('No matrix found', [el('p', {}, 'None of your controllers is set up as a 2D matrix in WLED yet.'),
        el('p', { class: 'hint' }, 'On the controller that drives your panel, open WLED > Config > 2D Configuration, choose "2D Matrix", enter its width and height, and save. Then open it here and use its Matrix tab.')], 'OK');
    }
    const pick = el('div', { class: 'checklist' }, ...list.map(d => el('button', { class: 'btn ghost', style: 'display:block;width:100%;text-align:left;margin:4px 0', onclick: () => { $('#dlg').close(); openOn(d.id); } }, `${d.name} · ${d.w} × ${d.h}${d.offline ? ' (offline)' : ''}`)));
    P().dialog('Which matrix?', [pick], 'Cancel');
  }

  window.PanelMatrix = { open, render, go, toGif, addPicture, state: M };
})();
