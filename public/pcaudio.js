// "This computer" as the audio source: capture sound in the browser on the panel's computer, turn it into the same
// numbers a WLED mic master sends (16 frequency bands, volume, beats, dominant frequency) and stream them to the
// panel, which sends WLED audio sync packets to the controllers.
(() => {
  const $ = s => document.querySelector(s);
  const toast = (m, e) => window.PanelApp.toast(m, e);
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
  async function api(path, method = 'GET', body) {
    const r = await fetch('api/' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Request failed');
    return j;
  }
  const PREF = 'wledpanel.pcaudio';
  const prefs = () => JSON.parse(localStorage.getItem(PREF) || '{}');
  const savePrefs = p => localStorage.setItem(PREF, JSON.stringify({ ...prefs(), ...p }));

  // WLED's 16 GEQ channels, in Hz (from the AudioReactive usermod's FFT bin grouping).
  const EDGES = [43, 86, 129, 216, 301, 430, 560, 818, 1120, 1421, 1895, 2412, 3015, 3704, 4479, 7106, 9259];
  const A = { running: false, ctx: null, stream: null, an: null, proc: null, sink: null, inFlight: false, smth: 0, agc: 0.02, bassAvg: 0, lastPeak: 0, bands: new Array(16).fill(0), sent: 0, lastErr: 0, gain: 1, autoGain: true };

  function analyse() {
    const an = A.an, sr = A.ctx.sampleRate, N = an.frequencyBinCount, hzPer = sr / an.fftSize;
    const fd = new Float32Array(N); an.getFloatFrequencyData(fd);
    const td = new Float32Array(an.fftSize); an.getFloatTimeDomainData(td);
    let rms = 0; for (const x of td) rms += x * x; rms = Math.sqrt(rms / td.length);
    // Loudness reference: follow the loudest recent sound, so quiet and loud sources both fill the range (auto gain).
    if (A.autoGain) A.agc = Math.max(rms, A.agc * 0.9985, 0.004); else A.agc = 0.25;
    const norm = Math.min(1, rms / A.agc) * A.gain;
    const raw = Math.min(255, norm * 255);
    A.smth = A.smth * 0.7 + raw * 0.3;
    // Bands: average linear magnitude per band, then into 0..254 relative to the gain reference.
    const lin = db => Math.pow(10, db / 20);
    let maxBin = 0, maxMag = 0;
    const avgs = [];
    for (let b = 0; b < 16; b++) {
      const i0 = Math.max(1, Math.floor(EDGES[b] / hzPer)), i1 = Math.max(i0 + 1, Math.floor(EDGES[b + 1] / hzPer));
      let sum = 0; for (let i = i0; i < i1 && i < N; i++) { const m = lin(fd[i]); sum += m; if (m > maxMag && i * hzPer > 60) { maxMag = m; maxBin = i; } }
      // Higher bands carry less energy; tilt them up a little like WLED's pink-noise correction.
      avgs.push((sum / (i1 - i0)) * (1 + b * 0.18));
    }
    // Band auto gain: follow the strongest recent band so the loudest part of the music reaches the top.
    const loudest = Math.max(...avgs);
    A.bandRef = A.autoGain ? Math.max(loudest, (A.bandRef || 0) * 0.998, 2e-4) : 0.02;
    const ref = A.bandRef;
    for (let b = 0; b < 16; b++) {
      const v = Math.min(254, Math.max(0, (avgs[b] / ref) * 240 * A.gain));
      A.bands[b] = Math.round(A.bands[b] * 0.2 + v * 0.8);
    }
    // Beats: bass jumping well above its recent average.
    const bass = (A.bands[0] + A.bands[1] + A.bands[2]) / 3;
    A.bassAvg = A.bassAvg * 0.94 + bass * 0.06;
    const now = performance.now();
    const peak = bass > 50 && bass > A.bassAvg * 1.35 && now - A.lastPeak > 140;
    if (peak) A.lastPeak = now;
    return { raw, smth: A.smth, peak, fft: A.bands.slice(), mag: Math.min(1e5, (maxMag / ref) * 2000 * A.gain), hz: Math.max(1, Math.min(11025, maxBin * hzPer)) };
  }

  function tick() {
    if (!A.running) return;
    const f = analyse();
    A.lastFrame = f;
    if (A.inFlight) return; // drop a frame rather than queue them up
    A.inFlight = true;
    fetch('api/pcaudio/frame', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) })
      .then(r => { if (!r.ok) throw new Error('stopped'); A.sent++; })
      .catch(() => { if (Date.now() - A.lastErr > 5000) { A.lastErr = Date.now(); api('pcaudio').then(st => { if (!st.active) stopCapture(true); }).catch(() => {}); } })
      .finally(() => { A.inFlight = false; });
  }

  async function getStream(kind, deviceId) {
    if (!window.isSecureContext || !navigator.mediaDevices) throw new Error('This browser only allows sound capture on http://localhost or https. Open the panel on this computer at http://localhost:' + (location.port || 8790) + '.');
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    if (kind === 'system') {
      // Chrome/Edge: pick "Entire screen" (Windows) or a tab and tick "Share system/tab audio". Video is dropped.
      const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { ...audio, suppressLocalAudioPlayback: false }, systemAudio: 'include', selfBrowserSurface: 'exclude' });
      s.getVideoTracks().forEach(t => t.stop());
      if (!s.getAudioTracks().length) throw new Error('No sound was shared. Choose the whole screen (or a tab) and tick "Share system audio".');
      return s;
    }
    return navigator.mediaDevices.getUserMedia({ audio: deviceId ? { ...audio, deviceId: { exact: deviceId } } : audio });
  }

  async function startCapture({ kind, deviceId, targets, port, gain, autoGain, mode, multicast, show }) {
    const stream = await getStream(kind, deviceId);
    if (mode === 'ddp') {
      await api('pcaudio/start', 'POST', { mode: 'ddp', source: kind });
      try { await api('show/start', 'POST', show); } catch (e) { stream.getTracks().forEach(t => t.stop()); await api('pcaudio/stop', 'POST', {}).catch(() => {}); throw e; }
      window.PanelLayout?.refreshShow?.().catch(() => {});
    } else {
      await api('pcaudio/start', 'POST', { ...targets, port, source: kind, multicast: !!multicast });
    }
    A.mode = mode || 'sync';
    A.stream = stream;
    const AC = window.AudioContext || window.webkitAudioContext;
    try { A.ctx = new AC({ latencyHint: 'interactive' }); } catch { A.ctx = new AC(); }
    const src = A.ctx.createMediaStreamSource(stream);
    A.an = A.ctx.createAnalyser(); A.an.fftSize = 1024; A.an.smoothingTimeConstant = 0.15;
    // A ScriptProcessor drives the loop: audio callbacks keep running when the tab is in the background,
    // where timers get slowed down. Its output is silent.
    A.proc = A.ctx.createScriptProcessor(512, 1, 1);
    A.sink = A.ctx.createGain(); A.sink.gain.value = 0;
    src.connect(A.an); src.connect(A.proc); A.proc.connect(A.sink); A.sink.connect(A.ctx.destination);
    A.proc.onaudioprocess = tick;
    Object.assign(A, { running: true, gain: gain || 1, autoGain: autoGain !== false, sent: 0, kind });
    stream.getAudioTracks()[0].addEventListener('ended', () => stopCapture());
    showBar();
  }
  async function stopCapture(silent) {
    A.running = false;
    try { A.proc && (A.proc.onaudioprocess = null); A.stream?.getTracks().forEach(t => t.stop()); await A.ctx?.close(); } catch { /* closed */ }
    A.stream = A.ctx = A.an = A.proc = null;
    try { await api('pcaudio/stop', 'POST', {}); } catch { /* fine */ }
    if (A.mode === 'ddp') { try { await api('show/stop', 'POST', {}); window.PanelLayout?.refreshShow?.().catch(() => {}); } catch { /* fine */ } }
    $('#pcaBar')?.remove();
    if (!silent) toast('PC audio stopped');
  }

  // Lights that booted with sound sync Off can't hear the panel until they restart (WLED opens the listener at boot).
  function showNeedRestart(bar, list) {
    let box = bar.querySelector('.pca-restart');
    const key = (list || []).map(d => d.id).join(',');
    if (!key) { box?.remove(); return; }
    if (box?.dataset.key === key) return;
    box?.remove();
    box = el('div', { class: 'pca-restart warn-box' }, el('span', {}, '⚠ These lights need a restart to start receiving the sound: '),
      ...list.map(d => el('button', { class: 'btn ghost xs', title: 'Restart this controller (takes about 10 seconds)', onclick: e => {
        e.target.disabled = true;
        api(`devices/${d.id}/restart`, 'POST').then(() => toast(`${d.name} is restarting. It follows the sound in a few seconds.`)).catch(err => { e.target.disabled = false; toast(err.message, true); });
      } }, `↻ Restart ${d.name}`)));
    box.dataset.key = key;
    bar.append(box);
  }

  // ---------- floating bar with a level meter ----------
  function showBar() {
    $('#pcaBar')?.remove();
    const cv = el('canvas', { width: 160, height: 34, class: 'pca-meter' });
    const info = el('span', { class: 'hint' });
    const gain = el('input', { type: 'range', min: 0.3, max: 3, step: 0.05, value: A.gain, title: 'Sensitivity', oninput: e => { A.gain = Number(e.target.value); savePrefs({ gain: A.gain }); } });
    const bar = el('div', { id: 'pcaBar', class: 'pca-bar' }, el('b', {}, '🎵 PC audio'), cv, el('label', { class: 'chk', title: 'Sensitivity' }, '🔊', gain), info,
      el('button', { class: 'btn ghost xs', onclick: () => stopCapture() }, '■ Stop'));
    document.body.append(bar);
    const ctx = cv.getContext('2d');
    const draw = () => {
      if (!A.running || !document.body.contains(cv)) return;
      const f = A.lastFrame;
      ctx.clearRect(0, 0, 160, 34);
      if (f) {
        f.fft.forEach((v, i) => { const h = (v / 254) * 30; ctx.fillStyle = `hsl(${200 - i * 12},90%,60%)`; ctx.fillRect(i * 10 + 1, 32 - h, 8, h); });
        if (f.peak || performance.now() - A.lastPeak < 120) { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(154, 6, 4, 0, 7); ctx.fill(); }
      }
      info.textContent = A.sent ? `${A.targetsText || ''}` : 'Starting...';
      requestAnimationFrame(draw);
    };
    draw();
    if (A.mode === 'ddp') {
      // Keep checking the panel side, so a problem shows here instead of the lights just sitting still.
      const check = () => {
        if (!A.running || A.mode !== 'ddp' || !document.body.contains(cv)) return;
        api('show').then(st => {
          A.targetsText = !st.running ? 'The panel is not drawing: start it again'
            : `Panel drawing → ${st.targets.length} controller(s)${st.soundLive ? ' · sound ✓' : ' · no sound reaching the panel'}${st.lastError ? ' · ' + st.lastError : ''}`;
        }).catch(() => {});
        setTimeout(check, 2000);
      };
      check();
    }
    else {
      const check = () => {
        if (!A.running || !document.body.contains(cv)) return;
        api('pcaudio').then(st => { A.targetsText = `→ ${st.targets.length} controller(s)`; showNeedRestart(bar, st.needRestart); }).catch(() => {});
        setTimeout(check, 3000);
      };
      check();
    }
  }

  // ---------- setup dialog ----------
  let dlg;
  async function openDialog({ groupId } = {}) {
    if (A.running) return toast('PC audio is already running. Stop it from the bar at the bottom first.');
    const P = prefs();
    const S = window.PanelApp.S;
    const kind = el('select', {}, el('option', { value: 'mic' }, 'A microphone or line-in on this computer'), el('option', { value: 'system' }, 'The sound this computer is playing (music, videos)'),
      el('option', { value: 'ma' }, 'Music Assistant (Home Assistant)'));
    const ma = await api('ma').catch(() => null);
    kind.value = ma?.config?.enabled ? 'ma' : P.kind || 'mic';
    const devSel = el('select', {}, el('option', { value: '' }, 'Default input (the system\'s main one)'));
    const fillDevices = async () => {
      try {
        const list = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId !== 'default');
        devSel.replaceChildren(el('option', { value: '' }, 'Default input (the system\'s main one)'), ...list.map((d, i) => el('option', { value: d.deviceId }, d.label || `Input ${i + 1} (allow access to see names)`)));
        if (P.deviceId && list.some(d => d.deviceId === P.deviceId)) devSel.value = P.deviceId;
      } catch { /* no permission yet */ }
    };
    if (navigator.mediaDevices?.enumerateDevices) fillDevices();
    const devRow = el('label', { class: 'field' }, 'Input', devSel, el('span', { class: 'hint' }, 'Tip: to use what the computer plays without screen sharing, pick "Stereo Mix" (Windows) or a loopback device like BlackHole (Mac) here.'));
    const sysHint = el('p', { class: 'hint' }, 'Your browser will ask what to share. On Windows choose Entire screen and tick "Share system audio". On a Mac, browsers can only share a tab\'s sound; use a loopback input instead for everything.');
    // Music Assistant: the panel joins it as a speaker, so it works without this page open and from any browser.
    const mc = ma?.config || {};
    const maServer = el('input', { type: 'text', value: mc.server || '', placeholder: 'Find it automatically' });
    const maName = el('input', { type: 'text', value: mc.name || 'WLED lights', maxLength: 60 });
    const maDelay = el('input', { type: 'range', min: -500, max: 1500, step: 10, value: mc.delayMs || 0 });
    const maDelayTxt = el('span', { class: 'hint' });
    const showDelay = () => { const v = Number(maDelay.value); maDelayTxt.textContent = v === 0 ? 'in step with Sendspin speakers' : v > 0 ? `${v} ms later` : `${-v} ms earlier`; };
    maDelay.oninput = showDelay; showDelay();
    const maAuto = el('input', { type: 'checkbox', checked: mc.autoStart !== false });
    const maState = el('p', { class: 'hint' });
    const maStatusText = st => !st ? 'The panel could not be reached.'
      : !st.nodeOk ? '⚠ This panel runs on an old Node.js. Music Assistant needs Node 22 or newer (update the panel).'
      : !st.config.enabled ? 'Not connected yet. Save to join Music Assistant.'
      : st.connected ? `✓ Connected to ${st.server}. In Music Assistant, play to "${st.config.name}" (or add it to a group with your speakers).${st.playing ? ' ♪ Music is playing.' : ''}${st.lastError ? ' ⚠ ' + st.lastError : ''}`
      : `Connecting... ${st.lastError || ''}`;
    maState.textContent = maStatusText(ma);
    const maOff = el('button', { type: 'button', class: 'btn ghost xs', onclick: async () => {
      try { const st = await api('ma', 'PUT', { enabled: false }); maState.textContent = maStatusText(st); toast('Music Assistant is off. The lights player will disappear from Music Assistant.'); } catch (e) { toast(e.message, true); }
    } }, 'Leave Music Assistant');
    const maBox = el('div', {},
      el('p', { class: 'hint' }, 'The panel shows up in Music Assistant as a speaker. Play music to it, or group it with your speakers, and the lights follow the music. No browser needs to stay open. In Music Assistant, the Sendspin player provider must be on.'),
      maState,
      el('label', { class: 'field' }, 'Name in Music Assistant', maName),
      el('label', { class: 'field' }, 'Music Assistant address', maServer, el('span', { class: 'hint' }, 'Leave empty to find it on the network. Otherwise its IP, e.g. 192.168.1.20 (port 8927 is added).')),
      el('div', { class: 'lrow' }, el('span', {}, 'Light timing'), maDelay, maDelayTxt),
      el('p', { class: 'hint' }, 'Speakers that are not Sendspin (Cast, HEOS, Sonos...) play a little later than the lights. Slide right until the beat matches.'),
      el('label', { class: 'chk' }, maAuto, ' Send the beat to the lights whenever music plays to this player'),
      el('p', { class: 'hint' }, 'Turn this off to start them yourself with the Start button on the Music Assistant bar. When the music stops, each light gets its own sound setting back.'),
      mc.enabled ? maOff : null);
    const okBtn = el('button', { class: 'btn primary', value: 'ok' }, 'Start');
    const syncKind = () => {
      const isMa = kind.value === 'ma';
      devRow.classList.toggle('hidden', kind.value !== 'mic'); sysHint.classList.toggle('hidden', kind.value !== 'system'); maBox.classList.toggle('hidden', !isMa);
      secureWarn?.classList.toggle('hidden', isMa || !!secure);
      okBtn.textContent = isMa ? 'Save' : 'Start'; okBtn.disabled = !isMa && !secure;
      dlgTitle.textContent = isMa ? '🎵 Lights follow Music Assistant' : '🎵 Use this computer\'s sound';
      dlgIntro.textContent = isMa ? '' : 'The panel listens on this computer and makes your lights follow it. Keep this page open while it runs.';
      dlgIntro.classList.toggle('hidden', isMa);
    };
    let secureWarn;
    const dlgTitle = el('h3', {}), dlgIntro = el('p', { class: 'hint' });
    kind.onchange = syncKind;
    const tgt = el('select', {}, el('option', { value: 'all' }, 'All controllers'), ...S.groups.map(g => el('option', { value: 'g:' + g.id }, 'Group: ' + g.name)));
    tgt.value = groupId ? 'g:' + groupId : P.target && [...tgt.options].some(o => o.value === P.target) ? P.target : 'all';
    const port = el('input', { type: 'number', class: 'num', value: P.port || 11988, min: 1024, max: 65535 });
    const gain = el('input', { type: 'range', min: 0.3, max: 3, step: 0.05, value: P.gain || 1 });
    const autoGain = el('input', { type: 'checkbox', checked: P.autoGain !== false });
    const mode = el('select', {}, el('option', { value: 'ddp' }, '📡 Streamed: the panel draws it (lowest lag, heavier WiFi)'), el('option', { value: 'sync' }, '⚡ Native: each controller runs its own sound effect (light WiFi)'));
    mode.value = P.mode || 'ddp';
    const showSt = await api('show').catch(() => ({ effects: {}, audioEffects: [] }));
    const fxSel = el('select', {}, ...(showSt.audioEffects || []).map(k => el('option', { value: k }, (showSt.effects[k] || k).replace(/^♪\s*/, ''))));
    if (P.ddpEffect && [...fxSel.options].some(o => o.value === P.ddpEffect)) fxSel.value = P.ddpEffect;
    const palSel = el('select', {});
    try {
      palSel._themes = await window.PanelThemes.fillSelect(palSel, P.ddpPalette);
    } catch { /* default colors */ }
    const multicast = el('input', { type: 'checkbox', checked: !!P.multicast });
    const ddpBox = el('div', {},
      el('label', { class: 'field' }, 'Sound effect', fxSel),
      el('label', { class: 'field' }, 'Colors', palSel),
      el('p', { class: 'hint' }, 'The panel turns the sound into light itself and sends finished frames to every controller placed in your Layout, the same way Big show does. No WLED sound effects or audio sync settings needed.'));
    const syncBox = el('div', {},
      el('label', { class: 'field' }, 'Send it to', tgt),
      el('div', { class: 'lrow' }, el('span', {}, 'Audio sync port (WLED default 11988)'), port),
      el('label', { class: 'chk' }, multicast, ' Also send multicast (only needed for controllers the panel does not know about; adds lag on WiFi)'),
      el('p', { class: 'hint' }, 'Sends the beat to each controller directly. Pick a sound-reactive effect (♪ or ♫) on them.'));
    const syncMode = () => { ddpBox.classList.toggle('hidden', mode.value !== 'ddp'); syncBox.classList.toggle('hidden', mode.value !== 'sync'); };
    mode.onchange = syncMode; syncMode();
    const secure = window.isSecureContext && navigator.mediaDevices;
    secureWarn = secure ? null : el('p', { class: 'warn-box' }, `Browsers only allow sound capture on the computer itself. Open http://localhost:${location.port || 8790} on the panel's computer and start it there. Or pick Music Assistant, which works from anywhere.`);
    dlg?.remove();
    dlg = el('dialog', { class: 'wide-dlg' }, el('form', { method: 'dialog' },
      dlgTitle, dlgIntro,
      secureWarn,
      el('label', { class: 'field' }, 'Listen to', kind), devRow, sysHint, maBox,
      el('label', { class: 'field' }, 'How', mode), ddpBox, syncBox,
      el('div', { class: 'lrow' }, el('span', {}, 'Sensitivity'), gain, el('label', { class: 'chk' }, autoGain, ' Auto gain')),
      el('div', { class: 'dlg-actions' }, el('button', { class: 'btn ghost', value: 'cancel' }, 'Cancel'), okBtn)));
    document.body.append(dlg);
    syncKind();
    dlg.addEventListener('close', async () => {
      if (dlg.returnValue !== 'ok') return;
      const t = tgt.value === 'all' ? { all: true } : { groupId: tgt.value.slice(2) };
      savePrefs({ kind: kind.value, deviceId: devSel.value, target: tgt.value, port: Number(port.value), gain: Number(gain.value), autoGain: autoGain.checked, mode: mode.value, ddpEffect: fxSel.value, ddpPalette: palSel.value, multicast: multicast.checked });
      const theme = palSel._themes?.[palSel.value];
      const show = { source: 'builtin', effect: fxSel.value, palette: theme?.colors, paletteId: palSel.value || undefined, intensity: 0.5, speed: 1, brightness: 0.85 };
      if (kind.value === 'ma') {
        try {
          const st = await api('ma', 'PUT', { enabled: true, server: maServer.value.trim(), name: maName.value.trim() || 'WLED lights', delayMs: Number(maDelay.value), autoStart: maAuto.checked,
            mode: mode.value, target: tgt.value, port: Number(port.value) || 11988, multicast: multicast.checked, gain: Number(gain.value), autoGain: autoGain.checked, show });
          toast(`Saved. In Music Assistant, play to "${st.config.name}" and the lights follow the music.`);
          watchMa();
        } catch (e) { toast(e.message, true); }
        return;
      }
      try {
        await startCapture({ kind: kind.value, deviceId: devSel.value || undefined, targets: t, port: Number(port.value) || 11988, gain: Number(gain.value), autoGain: autoGain.checked, mode: mode.value, multicast: multicast.checked, show });
        toast(mode.value === 'ddp' ? 'PC audio is on. The panel is drawing the lights from the sound.' : 'PC audio is on. Choose a sound-reactive effect on your lights.');
      } catch (e) { toast(e.name === 'NotAllowedError' ? 'Sound capture was blocked or cancelled' : e.message, true); }
    });
    dlg.showModal();
  }

  // A small bar while Music Assistant drives the lights, so it's clear why they move and how to stop them.
  let maTimer = null;
  function watchMa() {
    clearTimeout(maTimer);
    api('ma').then(st => {
      // Shown while the lights follow the music, and while music plays without them (stopped, or not started by
      // itself), so there is always a Start or a Stop.
      const on = st.config.enabled && (st.lightsOn || st.playing);
      let bar = $('#maBar');
      if (!on) { bar?.remove(); }
      else {
        if (!bar) {
          const go = el('button', { class: 'btn ghost xs ma-go' });
          go.onclick = () => {
            const starting = go.dataset.on !== '1';
            go.disabled = true;
            api(starting ? 'ma/start' : 'ma/stop', 'POST')
              .then(() => { toast(starting ? 'The lights follow the music.' : (st.config.autoStart !== false ? 'Lights stopped. They start again with the next song.' : 'Lights stopped.')); watchMa(); })
              .catch(e => toast(e.message, true)).finally(() => { go.disabled = false; });
          };
          bar = el('div', { id: 'maBar', class: 'pca-bar' }, el('b', {}, '🎵 Music Assistant'), el('canvas', { width: 160, height: 34, class: 'pca-meter' }), el('span', { class: 'hint' }), go);
          document.body.append(bar);
        }
        const go = bar.querySelector('.ma-go');
        go.dataset.on = st.lightsOn ? '1' : '0';
        go.textContent = st.lightsOn ? '■ Stop' : '▶ Start';
        showNeedRestart(bar, st.needRestart);
        const cv = bar.querySelector('canvas'), ctx = cv.getContext('2d');
        ctx.clearRect(0, 0, 160, 34);
        (st.fft || []).forEach((v, i) => { const h = (v / 254) * 30; ctx.fillStyle = `hsl(${200 - i * 12},90%,60%)`; ctx.fillRect(i * 10 + 1, 32 - h, 8, h); });
        bar.querySelector('.hint').textContent = !st.lightsOn ? `♪ ${st.config.name} · lights not following` : st.playing ? `♪ ${st.config.name}` : 'Waiting for music';
      }
      if (st.config.enabled) maTimer = setTimeout(watchMa, on ? 250 : 5000);
    }).catch(() => { maTimer = setTimeout(watchMa, 10000); });
  }
  watchMa();

  window.PanelPCAudio = { open: openDialog, stop: stopCapture, _A: A, _analyse: analyse };
})();
