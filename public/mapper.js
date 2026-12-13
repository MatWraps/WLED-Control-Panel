// Camera light mapper (UI). The panel flashes coded patterns on every LED; a camera watches from in front of the
// house; MapDecode works out where every LED is; the result becomes "Camera mapped" props in the Layout.
// Two ways to film: this device's camera live (needs https or localhost), or a video recorded with any phone's
// camera app and picked here afterwards (works over plain http on the home network).
(() => {
  const $ = s => document.querySelector(s);
  const toast = (m, e) => window.PanelApp.toast(m, e);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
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
  async function api(path, method = 'GET', body) {
    const r = await fetch('api/' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Request failed');
    return j;
  }
  const PREF = 'wledpanel.mapper';
  const prefs = () => JSON.parse(localStorage.getItem(PREF) || '{}');
  const savePrefs = p => localStorage.setItem(PREF, JSON.stringify({ ...prefs(), ...p }));
  const COLORS = ['#ff5a5a', '#4cc3ff', '#ffd24c', '#7dff7a', '#d77bff', '#ff9f43', '#55efc4', '#fd79a8'];

  const M = { dlg: null, sess: null, stream: null, result: null, cancel: false, body: null };

  // ---------- frames ----------
  // Pick a decode size: wide enough to tell LEDs apart, small enough to stay quick on a phone.
  function sizeFor(sw, sh, detail) {
    const target = detail === 'high' ? 1600 : detail === 'low' ? 800 : 1200;
    const s = Math.min(1, target / sw);
    return { w: Math.round(sw * s), h: Math.round(sh * s) };
  }
  function grab(src, w, h, cv) {
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(src, 0, 0, w, h);
    return window.MapDecode.toGray(ctx.getImageData(0, 0, w, h).data);
  }
  function snapshot(src, sw, sh) {
    const s = Math.min(1, 1600 / sw), cv = document.createElement('canvas');
    cv.width = Math.round(sw * s); cv.height = Math.round(sh * s);
    cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
    return cv;
  }
  const avg = (a, b) => { const o = new Uint8Array(a.length); for (let i = 0; i < a.length; i++) o[i] = (a[i] + b[i] + 1) >> 1; return o; };

  // ---------- dialog ----------
  function shell(title, ...kids) {
    M.dlg?.remove();
    M.body = el('div', { class: 'map-body' }, ...kids);
    M.dlg = el('dialog', { class: 'wide-dlg map-dlg' },
      el('div', { class: 'map-head' }, el('h3', {}, title), el('button', { class: 'btn ghost xs', onclick: () => close() }, '✕')),
      M.body);
    M.dlg.addEventListener('cancel', e => { e.preventDefault(); close(); });
    document.body.append(M.dlg);
    M.dlg.showModal();
  }
  function setBody(...kids) { M.body.replaceChildren(...kids.flat().filter(Boolean)); }
  // "1 Set up · 2 Film · 3 Check & save" at the top, so a first-timer always knows where they are.
  const STEPS = ['Set up', 'Film the lights', 'Check and save'];
  function steps(n) {
    return el('div', { class: 'map-stepper' }, STEPS.map((t, i) => el('span', { class: i === n ? 'on' : i < n ? 'done' : '' }, el('b', {}, i < n ? '✓' : String(i + 1)), t)));
  }
  // A short "why / what is this" line that opens on tap, for settings most people can leave alone.
  const why = (summary, text) => el('details', { class: 'map-why' }, el('summary', {}, 'ⓘ ' + summary), el('p', {}, text));
  async function close() {
    M.cancel = true;
    stopCamera();
    try { await api('mapper/stop', 'POST', {}); } catch { /* fine */ }
    M.dlg?.close(); M.dlg?.remove(); M.dlg = null;
  }
  function stopCamera() { M.stream?.getTracks().forEach(t => t.stop()); M.stream = null; }

  async function open() {
    const S = window.PanelApp.S, P = prefs();
    const devs = S.devices.filter(d => d.online !== false && d.role !== 'sound'); // sound sources have no lights to film
    const boxes = devs.map(d => { const c = el('input', { type: 'checkbox', checked: !P.skip?.includes(d.id) }); c.dataset.id = d.id; return el('label', { class: 'chk map-dev' }, c, ' ' + d.name); });
    const level = el('input', { type: 'range', min: 0.1, max: 1, step: 0.05, value: P.level || 0.5 });
    const liveOk = !!(window.isSecureContext && navigator.mediaDevices?.getUserMedia);
    const how = el('select', {},
      el('option', { value: 'live', disabled: !liveOk }, 'Use this device\'s camera now' + (liveOk ? '' : ' (needs https or the panel computer)')),
      el('option', { value: 'video' }, 'Record a video with my phone, then pick it here'));
    how.value = liveOk && P.how !== 'video' ? 'live' : 'video';
    const detail = el('select', {}, el('option', { value: 'low' }, 'Quick'), el('option', { value: 'normal' }, 'Normal'), el('option', { value: 'high' }, 'Fine (lots of LEDs close together)'));
    detail.value = P.detail || 'normal';
    // Camera choice as two cards instead of a dropdown, each saying when to use it.
    const card = (v, icon, title, text, disabled) => el('button', { type: 'button', class: 'map-choice' + (how.value === v ? ' on' : ''), disabled: !!disabled,
      onclick: e => { how.value = v; e.currentTarget.parentElement.querySelectorAll('.map-choice').forEach(c => c.classList.toggle('on', c === e.currentTarget)); } },
      el('span', { class: 'map-choice-ic' }, icon), el('span', {}, el('b', {}, title), el('small', {}, text)));
    const choices = el('div', { class: 'map-choices' },
      card('live', '🖥', 'Use this device\'s camera now', liveOk ? 'Easiest if this device can see the house (a laptop or tablet on a tripod at the window).' : 'Not available on this page: phones only allow it on secure (https) pages or on the panel computer itself.', !liveOk),
      card('video', '📱', 'Record a video with my phone', 'Works on any phone. Start the pattern here, film it with the normal camera app, then pick the video.'));
    shell('📷 Map your lights with a camera',
      steps(0),
      el('p', { class: 'map-lead' }, 'The panel flashes a quick series of patterns and the camera works out exactly where every LED is, so Big show and Create line up with your real house.'),
      why('Do I need this?', 'It is optional. Dragging lights around in My house is enough for most shows. Mapping helps when shapes are hard to drag into place: a mega tree, a wreath, windows with many bends, or lights strung by hand.'),
      el('div', { class: 'map-check' }, el('b', {}, 'Before you start'),
        el('ul', { class: 'map-tips' },
          el('li', {}, '🌙 Wait until dusk or dark. Turn off porch and street-facing lights if you can.'),
          el('li', {}, '📐 Stand back so the whole house fits in the picture.'),
          el('li', {}, '🧱 Keep the camera still: a tripod, or lean it on a car or fence.'),
          el('li', {}, '⏱ It takes about 20 seconds. Your lights go back to normal afterwards.'))),
      el('div', { class: 'field' }, 'Which lights to map', el('div', { class: 'map-devs' }, boxes),
        el('span', { class: 'hint' }, 'Untick anything the camera can\'t see from where you stand (the back yard, indoor lights). You can map those another time.')),
      el('div', { class: 'field' }, 'How will you film?', choices),
      el('details', { class: 'map-adv' }, el('summary', {}, 'Advanced settings (most people can skip these)'),
        el('div', { class: 'lrow' }, el('span', {}, 'Pattern brightness'), level),
        el('p', { class: 'hint' }, 'Turn it down if the camera picture looks washed out or the LEDs glow into each other; up if lights look faint.'),
        el('label', { class: 'field' }, 'Detail', detail),
        el('p', { class: 'hint' }, 'Fine reads closely spaced LEDs better (permanent lights, matrices) but needs a sharper, steadier picture.')),
      el('div', { class: 'dlg-actions' }, el('button', { class: 'btn ghost', onclick: () => close() }, 'Cancel'),
        el('button', { class: 'btn primary', onclick: async e => {
          const ids = boxes.map(b => b.firstChild).filter(c => c.checked).map(c => c.dataset.id);
          if (!ids.length) return toast('Pick at least one controller', true);
          savePrefs({ level: Number(level.value), how: how.value, detail: detail.value, skip: boxes.map(b => b.firstChild).filter(c => !c.checked).map(c => c.dataset.id) });
          e.target.disabled = true;
          try { M.sess = await api('mapper/start', 'POST', { deviceIds: ids, level: Number(level.value) }); }
          catch (err) { e.target.disabled = false; return toast(err.message, true); }
          M.cancel = false; M.detail = detail.value;
          how.value === 'live' ? liveStep() : videoStep();
        } }, 'Next')));
  }

  // ---------- live camera ----------
  async function liveStep() {
    const video = el('video', { autoplay: true, muted: true, playsInline: true, class: 'map-video' });
    const msg = el('p', { class: 'hint' }, 'All your lights are on now so you can line up the shot. Make sure every light is in the picture, hold still, then press Start. Don\'t move until it says done.');
    const prog = el('progress', { max: 1, value: 0, class: 'map-prog hidden' });
    const go = el('button', { class: 'btn primary', onclick: () => runLive(video, msg, prog, go) }, 'Start');
    setBody(steps(1), video, msg, prog, el('div', { class: 'dlg-actions' }, el('button', { class: 'btn ghost', onclick: () => close() }, 'Cancel'), go));
    try {
      M.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      video.srcObject = M.stream;
      await api('mapper/frame', 'POST', { frame: 1 }); // all on, to frame the shot
    } catch (e) { msg.textContent = e.name === 'NotAllowedError' ? 'Camera access was blocked.' : e.message; go.disabled = true; }
  }
  async function runLive(video, msg, prog, go) {
    go.disabled = true; prog.classList.remove('hidden');
    const sw = video.videoWidth, sh = video.videoHeight;
    if (!sw) { go.disabled = false; return toast('The camera is not ready yet', true); }
    const { w, h } = sizeFor(sw, sh, M.detail), cv = document.createElement('canvas');
    const n = M.sess.frames, frames = [];
    let photo = null;
    try {
      for (let i = 0; i < n; i++) {
        if (M.cancel) return;
        msg.textContent = i < 2 ? 'Measuring the dark and lit picture...' : `Pattern ${i - 1} of ${n - 2}... keep still`;
        await api('mapper/frame', 'POST', { frame: i });
        await sleep(i < 2 ? 900 : 450); // camera exposure + network
        const a = grab(video, w, h, cv); await sleep(70); const b = grab(video, w, h, cv);
        frames.push(avg(a, b));
        if (i === 1) photo = snapshot(video, sw, sh);
        prog.value = (i + 1) / n;
      }
    } catch (e) { go.disabled = false; return toast(e.message, true); }
    await api('mapper/frame', 'POST', { frame: 1 }).catch(() => {});
    stopCamera();
    finish({ w, h, frames, photo });
  }

  // ---------- recorded video ----------
  function videoStep() {
    const P = prefs();
    const lead = el('input', { type: 'number', class: 'num', min: 3, max: 60, value: P.lead || 15 });
    const slot = el('select', {}, el('option', { value: '0.5' }, 'Fast'), el('option', { value: '0.7' }, 'Normal'), el('option', { value: '1' }, 'Slow (older phones, dim lights)'));
    slot.value = String(P.slot || 0.7);
    const count = el('div', { class: 'map-count hidden' });
    const fileRec = el('input', { type: 'file', accept: 'video/*', capture: 'environment', class: 'hidden', onchange: e => e.target.files[0] && decodeVideo(e.target.files[0]) });
    const filePick = el('input', { type: 'file', accept: 'video/*', class: 'hidden', onchange: e => e.target.files[0] && decodeVideo(e.target.files[0]) });
    const recBtn = el('button', { class: 'btn ghost', onclick: () => fileRec.click() }, '🎥 Record now');
    const pickBtn = el('button', { class: 'btn ghost', onclick: () => filePick.click() }, '📁 Pick a video');
    const playBtn = el('button', { class: 'btn primary', onclick: async () => {
      savePrefs({ lead: Number(lead.value), slot: Number(slot.value) });
      try { M.play = await api('mapper/play', 'POST', { lead: Number(lead.value), slot: Number(slot.value) }); } catch (e) { return toast(e.message, true); }
      playBtn.textContent = '↻ Play again';
      count.classList.remove('hidden');
      const tick = () => {
        if (!M.dlg || !M.play) return;
        const now = Date.now(), toStart = (M.play.startsAt - now) / 1000, toEnd = (M.play.endsAt - now) / 1000;
        count.textContent = toStart > 0 ? `Start recording now. Pattern starts in ${Math.ceil(toStart)} s` : toEnd > 0 ? `Recording... keep still (${Math.ceil(toEnd)} s left)` : 'Done. Stop recording, then pick the video below.';
        count.classList.toggle('go', toStart <= 0 && toEnd > 0);
        if (toEnd > -2) setTimeout(tick, 250);
      };
      tick();
    } }, '▶ Play pattern');
    setBody(
      steps(1),
      el('ol', { class: 'map-steps' },
        el('li', {}, 'Get your phone in position outside, with the whole house in the picture.'),
        el('li', {}, 'Press ', el('b', {}, '▶ Play pattern'), '. The lights go dark and a countdown starts.'),
        el('li', {}, 'Start recording ', el('b', {}, 'before the countdown ends'), '. Hold still while the lights flash: all on, then a burst of patterns, then all on again.'),
        el('li', {}, 'When the lights stop flashing, stop recording and pick the video (', el('b', {}, 'Record now'), ' on a phone, or ', el('b', {}, 'Pick a video'), ' if you filmed on another device).')),
      el('div', { class: 'map-film-row' }, playBtn, recBtn, pickBtn, fileRec, filePick),
      count,
      el('details', { class: 'map-adv' }, el('summary', {}, 'Timing (if you need longer to get outside)'),
        el('div', { class: 'lrow' }, el('span', {}, 'Countdown (s)'), lead, el('span', {}, 'Speed'), slot),
        el('p', { class: 'hint' }, 'Make the countdown longer if you need time to walk outside after pressing Play. Use Slow for older phones or dim lights.')),
      el('p', { class: 'hint' }, 'The video stays on this device; only the light positions are sent to the panel.'));
  }

  function seek(v, t) {
    return new Promise((res, rej) => {
      const to = setTimeout(() => rej(new Error('This video could not be read here. Try picking it on a computer.')), 8000);
      v.addEventListener('seeked', () => { clearTimeout(to); res(); }, { once: true });
      v.currentTime = Math.max(0, Math.min(v.duration - 0.01, t));
    });
  }
  async function decodeVideo(file) {
    if (!M.play) return toast('Press Play pattern first, then record', true);
    const msg = el('p', {}, 'Reading the video...');
    const prog = el('progress', { max: 1, value: 0, class: 'map-prog' });
    setBody(steps(1), msg, prog);
    const v = el('video', { muted: true, playsInline: true, preload: 'auto' });
    v.src = URL.createObjectURL(file);
    try {
      await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('This video format can\'t be read in this browser')); setTimeout(() => rej(new Error('The video took too long to open')), 20000); });
      const sw = v.videoWidth, sh = v.videoHeight, dur = v.duration;
      // 1) Find the two "all on" markers with a quick low-res scan.
      const small = sizeFor(sw, sh, 'low'), sW = Math.min(160, small.w), sH = Math.round(sW * sh / sw), cv = document.createElement('canvas');
      const step = 1 / 8, ts = [], imgs = [];
      for (let t = 0; t < dur; t += step) { await seek(v, t); ts.push(t); imgs.push(grab(v, sW, sH, cv)); prog.value = 0.5 * t / dur; if (!M.dlg) return; }
      const mins = new Uint8Array(sW * sH).fill(255);
      for (const im of imgs) for (let i = 0; i < im.length; i++) if (im[i] < mins[i]) mins[i] = im[i];
      const score = imgs.map(im => { let s = 0; for (let i = 0; i < im.length; i++) s += im[i] - mins[i]; return s; });
      const max = Math.max(...score), hi = s => s > max * 0.7;
      let a = score.findIndex(hi);
      if (a < 0 || max < sW * sH * 2) throw new Error('No light flashes were found in this video. Was it recorded while the pattern played?');
      let z = score.length - 1; while (z > a && !hi(score[z])) z--; while (z > a && hi(score[z - 1])) z--;
      const refine = async (i0) => { // walk back in 1/30 s steps to the first lit frame
        let t = ts[i0], base = max * 0.7;
        for (let k = 1; k <= 4; k++) { const tt = ts[i0] - k / 30; if (tt < 0) break; await seek(v, tt); const im = grab(v, sW, sH, cv); let s = 0; for (let i = 0; i < im.length; i++) s += im[i] - mins[i]; if (s > base) t = tt; else break; }
        return t;
      };
      const tl = M.play.timeline;
      const T0 = await refine(a);
      let scale = 1;
      if (z > a) { const T1 = await refine(z); const r = (T1 - T0) / tl.endMark; if (r > 0.9 && r < 1.1) scale = r; }
      if (T0 + (tl.patStart + tl.patterns * tl.slot) * scale > dur) throw new Error('The video stops before the pattern finished. Record until the lights stop flashing.');
      // 2) Grab the frames in the middle of each step at full detail.
      const { w, h } = sizeFor(sw, sh, M.detail);
      const at = [T0 + (tl.mark + tl.gap / 2) * scale, T0 + (tl.mark / 2) * scale];
      for (let k = 0; k < tl.patterns; k++) at.push(T0 + (tl.patStart + (k + 0.5) * tl.slot) * scale);
      const frames = []; let photo = null;
      for (let i = 0; i < at.length; i++) {
        msg.textContent = `Reading pattern ${i + 1} of ${at.length}...`;
        await seek(v, at[i]); frames.push(grab(v, w, h, cv));
        if (i === 1) photo = snapshot(v, sw, sh);
        prog.value = 0.5 + 0.5 * (i + 1) / at.length;
      }
      URL.revokeObjectURL(v.src);
      finish({ w, h, frames, photo });
    } catch (e) { toast(e.message, true); videoStep(); }
  }

  // ---------- result ----------
  function finish({ w, h, frames, photo }) {
    const s = M.sess;
    const r = window.MapDecode.decode({ w, h, off: frames[0], on: frames[1], pats: frames.slice(2), total: s.total, bits: s.bits, devices: s.devices });
    M.result = { ...r, w, h, photo };
    const S = window.PanelApp.S;
    const cv = el('canvas', { class: 'map-result' });
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      if (photo) { ctx.globalAlpha = 0.75; ctx.drawImage(photo, 0, 0, w, h); ctx.globalAlpha = 1; } else { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h); }
      const rad = Math.max(1.5, w / 500);
      s.devices.forEach((d, di) => {
        for (let i = d.first - 1; i < d.first - 1 + d.count; i++) {
          const p = r.points[i]; if (!p) continue;
          ctx.fillStyle = r.found[i] ? COLORS[di % COLORS.length] : 'rgba(255,255,255,0.35)';
          ctx.beginPath(); ctx.arc(p[0], p[1], rad, 0, 7); ctx.fill();
        }
        const st = r.stats[di], p0 = r.points[d.first - 1];
        if (p0 && st.found) { ctx.fillStyle = '#fff'; ctx.font = `${Math.round(w / 60)}px system-ui`; ctx.fillText('▶ ' + d.name, p0[0] + 6, p0[1] - 6); }
      });
    };
    draw();
    const rows = s.devices.map((d, di) => {
      const st = r.stats[di], pct = Math.round((st.found / d.count) * 100);
      return el('div', { class: 'map-stat' }, el('span', { class: 'dot', style: `background:${COLORS[di % COLORS.length]}` }), el('b', {}, d.name),
        el('span', { class: pct >= 60 ? 'ok' : pct >= 20 ? 'meh' : 'bad' }, st.found ? ` ${st.found} of ${d.count} LEDs seen (${pct}%)${st.filled ? `, ${st.filled} filled in along the strip` : ''}` : ' not seen. Was it in the picture and turned on?'));
    });
    const L = window.PanelLayout?._L?.data;
    const hs = L?.house || { w: 44 };
    // Saved in feet; shown in the unit picked in Look and feel.
    const U = window.Units;
    const span = el('input', { type: 'number', class: 'num', min: U.round(U.show(2), 1), max: U.round(U.show(400)), step: U.step(1), value: U.round(U.show(prefs().span || hs.w || 44), 2) });
    const lowest = el('input', { type: 'number', class: 'num', min: 0, max: U.round(U.show(100)), step: U.step(0.5), value: U.round(U.show(prefs().lowest ?? 0), 2) });
    const spanFt = () => U.toFeet(Number(span.value)), lowestFt = () => U.toFeet(Number(lowest.value));
    const usePhoto = el('input', { type: 'checkbox', checked: !!photo });
    const anyFound = r.stats.some(st => st.found >= 2);
    const weak = r.stats.some((st, di) => st.found / s.devices[di].count < 0.6);
    setBody(
      steps(2),
      cv,
      el('p', { class: 'hint' }, 'Check the dots sit on your lights. Colored dots are LEDs the camera saw; faint dots were filled in between them.'),
      el('div', { class: 'map-stats' }, rows),
      weak ? el('div', { class: 'map-check warn' }, el('b', {}, 'Some lights were hard to see'),
        el('ul', { class: 'map-tips' },
          el('li', {}, 'Over 60% is good; the gaps get filled in along the strip.'),
          el('li', {}, 'For better results: try when it\'s darker, stand a little closer, hold the camera stiller, or set Detail to Fine under Advanced settings.'),
          el('li', {}, 'You can still save now and map again later; saving again just updates the same lights.'))) : null,
      el('b', {}, 'Tell it the real size'),
      el('p', { class: 'hint' }, 'The camera knows where lights are, but not how big your house is. A rough guess is fine; you can resize afterwards in My house.'),
      el('div', { class: 'lrow' }, el('span', {}, U.metric ? 'The lights span about (m wide, from the leftmost to the rightmost light)' : 'The lights span about (ft wide, from the leftmost to the rightmost light)'), span),
      el('div', { class: 'lrow' }, el('span', {}, U.metric ? 'Lowest light is (m off the ground, e.g. 0 for lights along the path)' : 'Lowest light is (ft off the ground, e.g. 0 for lights along the path)'), lowest),
      photo ? el('label', { class: 'chk' }, usePhoto, ' Use this picture as the house photo in Layout') : null,
      el('div', { class: 'dlg-actions' },
        el('button', { class: 'btn ghost', onclick: async () => { M.cancel = false; open(); } }, 'Start over'),
        el('button', { class: 'btn primary', disabled: !anyFound, onclick: async e => {
          e.target.disabled = true;
          savePrefs({ span: spanFt(), lowest: lowestFt() });
          try {
            if (usePhoto.checked && photo) {
              const blob = await new Promise(res => photo.toBlob(res, 'image/jpeg', 0.85));
              const pr = await fetch('api/layout/photo', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
              if (!pr.ok) throw new Error('Saving the photo failed');
            }
            const k = photo ? photo.width / w : 1; // points are in decode pixels; the photo may be bigger
            const out = await api('mapper/apply', 'POST', {
              points: r.points.map(p => (p ? [Math.round(p[0] * k * 10) / 10, Math.round(p[1] * k * 10) / 10] : null)),
              imgW: photo ? photo.width : w, imgH: photo ? photo.height : h, span: spanFt(), lowest: lowestFt(), photo: usePhoto.checked && !!photo, devices: s.devices,
            });
            await close();
            toast(`Saved: ${out.ledsPlaced} LEDs placed in ${out.made + out.updated} props`);
            if (window.PanelLayout) { await window.PanelLayout.open(); window.PanelLayout.setView(usePhoto.checked && photo ? 'photo' : 'front'); }
          } catch (err) { e.target.disabled = false; toast(err.message, true); }
        } }, 'Save to Layout')));
  }

  window.PanelMapper = { open, close, _M: M };
})();
