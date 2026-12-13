// Dynamic theme: season / holiday by date, light / dark by time of day, animated background.
// Settings live in localStorage ("wledpanel.theme") so each phone or PC can choose its own look.
(() => {
  const THEMES = {
    christmas:   { label: 'Christmas',       icon: '🎄', accent: '#e5484d', blobs: ['#c81d25', '#0f7a3d', '#d4af37', '#1b5e3a'], fx: ['snow', 'lights'] },
    hanukkah:    { label: 'Hanukkah',        icon: '🕎', accent: '#4f8cff', blobs: ['#1f4fd1', '#9cc4ff', '#e8f0ff', '#3557a8'], fx: ['snow', 'sparkles'] },
    newyear:     { label: "New Year's",      icon: '🎆', accent: '#e8b73a', blobs: ['#d4af37', '#8a8fa3', '#3b2f80', '#f5d77a'], fx: ['fireworks', 'confetti'] },
    winter:      { label: 'Winter',          icon: '❄️', accent: '#5aa9ff', blobs: ['#2d5f9a', '#8fd3ff', '#c9e7ff', '#40507a'], fx: ['snow'] },
    valentines:  { label: "Valentine's",     icon: '💘', accent: '#ff4d8d', blobs: ['#ff2e63', '#ff8fb1', '#8c1c3f', '#ffd1dc'], fx: ['hearts'] },
    stpatricks:  { label: "St. Patrick's",   icon: '☘️', accent: '#2fbf71', blobs: ['#0b8a3e', '#55d68a', '#f0a830', '#0f5132'], fx: ['sparkles'] },
    spring:      { label: 'Spring',          icon: '🌸', accent: '#e86fb0', blobs: ['#ffb7d5', '#b8e0ff', '#c9f2c7', '#e0c3ff'], fx: ['petals'] },
    easter:      { label: 'Easter',          icon: '🐣', accent: '#b07cf0', blobs: ['#ffc4d6', '#b8e0ff', '#fff3a8', '#cbb6ff'], fx: ['petals'] },
    patriotic:   { label: '4th of July',     icon: '🇺🇸', accent: '#3d6bff', blobs: ['#c8102e', '#1d3fbf', '#f2f2f2', '#0a2472'], fx: ['fireworks', 'sparkles'] },
    summer:      { label: 'Summer',          icon: '☀️', accent: '#ff9f1c', blobs: ['#00b4d8', '#ffbe0b', '#ff7b54', '#06d6a0'], fx: ['fireflies'] },
    fall:        { label: 'Fall',            icon: '🍂', accent: '#e07a2f', blobs: ['#c8551b', '#8c3b0f', '#e8a33d', '#5a2e12'], fx: ['leaves'] },
    halloween:   { label: 'Halloween',       icon: '🎃', accent: '#ff7a1a', blobs: ['#ff6a00', '#6a1b9a', '#1b5e20', '#2b0a3d'], fx: ['embers', 'bats'] },
    thanksgiving:{ label: 'Thanksgiving',    icon: '🦃', accent: '#d9822b', blobs: ['#b5541c', '#e8a33d', '#6b3a1e', '#a0522d'], fx: ['leaves'] },
    diwali:      { label: 'Diwali',          icon: '🪔', accent: '#ffb000', blobs: ['#ff9f00', '#e0115f', '#ffd700', '#7a1f5c'], fx: ['embers', 'sparkles'] },
    pride:       { label: 'Pride',           icon: '🌈', accent: '#a259ff', blobs: ['#e40303', '#ffed00', '#008026', '#24408e', '#732982'], fx: ['sparkles'] },
    classic:     { label: 'Classic (no season)', icon: '✨', accent: '#4f8cff', blobs: ['#2b4c9a', '#6a3fb5', '#14708a', '#1b2a4a'], fx: [] },
  };
  // Which holiday themes win when several are "in season" (first match wins).
  const HOLIDAY_THEME = [
    ['newyear', h => h.daysAway <= 1], ['christmas'], ['halloween'], ['july4', null, 'patriotic'], ['thanksgiving'],
    ['valentines'], ['stpatricks'], ['easter'], ['hanukkah'], ['diwali'], ['memorial', null, 'patriotic'],
    ['labor', null, 'patriotic'], ['veterans', null, 'patriotic'], ['pride'],
  ];

  const KEY = 'wledpanel.theme';
  // mode: 'system' follows the device's light/dark setting, 'auto' goes dark at sunset, or always 'light' / 'dark'.
  const settings = Object.assign({ theme: 'auto', mode: 'system', motion: 'on' }, JSON.parse(localStorage.getItem(KEY) || '{}'));
  const sysDark = window.matchMedia('(prefers-color-scheme: dark)');
  let sun = null; // today's sunrise/sunset from the panel's location (Schedules), when it has one
  let suggestions = null;
  // Preview other dates/times with ?date=2026-07-04&hour=21 in the URL.
  const qs = new URLSearchParams(location.search);
  const nowFn = () => {
    const d = qs.get('date') ? new Date(qs.get('date') + 'T12:00:00') : new Date();
    if (qs.get('hour')) d.setHours(Number(qs.get('hour')), 0, 0, 0);
    return d;
  };
  let current = null;

  function seasonFor(d) {
    const m = d.getMonth();
    if (m === 11 || m <= 1) return 'winter';
    if (m <= 4) return 'spring';
    if (m <= 7) return 'summer';
    return 'fall';
  }

  function autoTheme(now) {
    const inSeason = (suggestions?.holidays || []).filter(h => h.inSeason);
    for (const [id, test, themeId] of HOLIDAY_THEME) {
      const h = inSeason.find(x => x.id === id);
      if (h && (!test || test(h))) return themeId || id;
    }
    return seasonFor(now);
  }

  function isDark(now) {
    if (settings.mode === 'light' || settings.mode === 'dark') return settings.mode === 'dark';
    if (settings.mode === 'system' && !qs.get('hour')) return sysDark.matches;
    const h = now.getHours() + now.getMinutes() / 60;
    const toH = s => { const [a, b] = String(s || '').split(':').map(Number); return Number.isFinite(a) ? a + (b || 0) / 60 : null; };
    if (sun && toH(sun.sunrise) != null && toH(sun.sunset) != null && !qs.get('date')) return h < toH(sun.sunrise) || h >= toH(sun.sunset);
    // Rough daylight window that shifts with the season (northern hemisphere).
    const doy = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 864e5);
    const swing = Math.cos(((doy - 172) / 365) * 2 * Math.PI); // 1 at midsummer, -1 at midwinter
    const sunrise = 6.5 - 1.2 * swing, sunset = 18 + 2.2 * swing;
    return h < sunrise || h >= sunset;
  }

  function apply() {
    const now = nowFn();
    const id = settings.theme === 'auto' ? autoTheme(now) : settings.theme;
    const t = THEMES[id] || THEMES.classic;
    const dark = isDark(now);
    const root = document.documentElement;
    root.dataset.mode = dark ? 'dark' : 'light';
    root.dataset.theme = id;
    root.style.setProperty('--accent', t.accent);
    t.blobs.slice(0, 4).forEach((c, i) => root.style.setProperty(`--b${i + 1}`, c));
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#0b0d12' : '#eef1f7');
    const pill = document.getElementById('themePill');
    if (pill) pill.textContent = `${t.icon} ${t.label.replace(' (no season)', '')} · ${dark ? 'Night' : 'Day'}`;
    const changed = !current || current.id !== id || current.dark !== dark;
    current = { id, dark, t };
    if (changed) Particles.setup(t.fx, dark, t);
  }

  // ---------------- Particles ----------------
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const Particles = (() => {
    let canvas, ctx, W = 0, H = 0, dpr = 1, items = [], kinds = [], darkMode = true, theme = null, raf = 0, last = 0, nextBurst = 0;
    const rnd = (a, b) => a + Math.random() * (b - a);
    const pick = a => a[Math.floor(Math.random() * a.length)];

    function resize() {
      dpr = Math.min(1.5, window.devicePixelRatio || 1);
      W = window.innerWidth; H = window.innerHeight;
      canvas.width = W * dpr; canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    const density = () => Math.min(1.4, (W * H) / (1280 * 800));
    function spawn(kind, initial) {
      const y0 = initial ? rnd(0, H) : -20;
      switch (kind) {
        case 'snow': return { kind, x: rnd(0, W), y: y0, r: rnd(0.8, 3.2), vy: rnd(18, 55), sway: rnd(0, 6.28), sw: rnd(0.4, 1.4) };
        case 'lights': return { kind, x: rnd(0, W), y: rnd(0, H), r: rnd(18, 60), c: pick(['#ff3b3b', '#2ecc71', '#ffd166', '#ffffff', '#ff3b3b', '#2ecc71']), ph: rnd(0, 6.28), sp: rnd(0.4, 1.2), vy: rnd(-4, -1) };
        case 'hearts': return { kind, x: rnd(0, W), y: initial ? rnd(0, H) : H + 20, s: rnd(6, 16), vy: rnd(-30, -12), sway: rnd(0, 6.28), c: pick(['#ff2e63', '#ff8fb1', '#ffffff', '#e0115f']) };
        case 'petals': return { kind, x: rnd(0, W), y: y0, s: rnd(4, 8), vy: rnd(20, 45), rot: rnd(0, 6.28), vr: rnd(-1.5, 1.5), sway: rnd(0, 6.28), c: pick(['#ffc0d9', '#ffe4ef', '#ffffff', '#f7a8c8']) };
        case 'leaves': return { kind, x: rnd(0, W), y: y0, s: rnd(6, 12), vy: rnd(25, 60), rot: rnd(0, 6.28), vr: rnd(-2, 2), sway: rnd(0, 6.28), c: pick(['#d35400', '#e67e22', '#c0392b', '#f1c40f', '#8e4b10']) };
        case 'fireflies': return { kind, x: rnd(0, W), y: rnd(H * 0.3, H), vx: rnd(-10, 10), vy: rnd(-8, 8), ph: rnd(0, 6.28), sp: rnd(0.8, 2) };
        case 'sparkles': return { kind, x: rnd(0, W), y: rnd(0, H), s: rnd(3, 8), ph: rnd(0, 6.28), sp: rnd(0.6, 1.8), c: pick(theme.blobs.concat('#ffffff')) };
        case 'embers': return { kind, x: rnd(0, W), y: initial ? rnd(0, H) : H + 10, r: rnd(1, 3), vy: rnd(-40, -15), sway: rnd(0, 6.28), c: pick(['#ff7a1a', '#ffb000', '#ff4500']) };
        case 'confetti': return { kind, x: rnd(0, W), y: y0, w: rnd(4, 8), h: rnd(8, 14), vy: rnd(40, 90), rot: rnd(0, 6.28), vr: rnd(-4, 4), c: pick(['#ffd700', '#c0c0c0', '#ffffff', '#e8b73a', '#9b7bff']) };
        case 'bats': return { kind, x: Math.random() < 0.5 ? -40 : W + 40, y: rnd(H * 0.08, H * 0.5), dir: 0, s: rnd(10, 20), ph: rnd(0, 6.28), vy: rnd(-6, 6) };
        default: return null;
      }
    }
    const COUNTS = { snow: 140, lights: 16, hearts: 26, petals: 45, leaves: 34, fireflies: 40, sparkles: 40, embers: 50, confetti: 60, bats: 3 };

    function setup(fx, dark, t) {
      kinds = fx; darkMode = dark; theme = t;
      if (!canvas) {
        canvas = document.getElementById('fxCanvas');
        if (!canvas) return;
        ctx = canvas.getContext('2d');
        resize();
        window.addEventListener('resize', resize);
        document.addEventListener('visibilitychange', () => { if (!document.hidden) { last = 0; loop(); } });
      }
      items = [];
      for (const k of kinds) {
        const n = Math.round((COUNTS[k] || 0) * (k === 'lights' || k === 'bats' ? 1 : density()));
        for (let i = 0; i < n; i++) { const p = spawn(k, true); if (p) { if (k === 'bats') p.x = rnd(0, W); items.push(p); } }
      }
      items.forEach(p => { if (p.kind === 'bats') p.dir = p.x < W / 2 ? 1 : -1; });
      ctx && ctx.clearRect(0, 0, W, H);
      cancelAnimationFrame(raf);
      if (settings.motion === 'on' && !reduce.matches) loop();
      else drawStatic();
    }

    function drawStatic() { draw(0, performance.now() / 1000); }

    function heart(x, y, s) {
      ctx.beginPath();
      ctx.moveTo(x, y + s * 0.3);
      ctx.bezierCurveTo(x, y, x - s * 0.5, y, x - s * 0.5, y + s * 0.3);
      ctx.bezierCurveTo(x - s * 0.5, y + s * 0.6, x, y + s * 0.8, x, y + s);
      ctx.bezierCurveTo(x, y + s * 0.8, x + s * 0.5, y + s * 0.6, x + s * 0.5, y + s * 0.3);
      ctx.bezierCurveTo(x + s * 0.5, y, x, y, x, y + s * 0.3);
      ctx.fill();
    }
    function star(x, y, s) {
      ctx.beginPath();
      ctx.moveTo(x, y - s); ctx.quadraticCurveTo(x, y, x + s, y); ctx.quadraticCurveTo(x, y, x, y + s);
      ctx.quadraticCurveTo(x, y, x - s, y); ctx.quadraticCurveTo(x, y, x, y - s); ctx.fill();
    }
    function burst(t) {
      const x = rnd(W * 0.1, W * 0.9), y = rnd(H * 0.1, H * 0.45);
      const c = pick(theme.blobs.concat('#ffffff'));
      const n = Math.round(rnd(40, 70));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2, v = rnd(60, 160);
        items.push({ kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, c });
      }
    }

    function draw(dt, t) {
      ctx.clearRect(0, 0, W, H);
      const lightFade = darkMode ? 1 : 0.55;
      if (kinds.includes('fireworks') && dt && t > nextBurst) { burst(t); nextBurst = t + rnd(1.2, 3.5); }
      for (let i = items.length - 1; i >= 0; i--) {
        const p = items[i];
        switch (p.kind) {
          case 'snow':
            p.y += p.vy * dt; p.x += Math.sin(t * p.sw + p.sway) * 12 * dt;
            ctx.globalAlpha = (darkMode ? 0.85 : 0.95) * (0.5 + p.r / 6);
            ctx.fillStyle = darkMode ? '#ffffff' : '#ffffff';
            ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.29); ctx.fill();
            if (!darkMode) { ctx.globalAlpha = 0.25; ctx.strokeStyle = '#8fa8c8'; ctx.lineWidth = 0.6; ctx.stroke(); }
            if (p.y > H + 5) Object.assign(p, spawn('snow'));
            break;
          case 'lights': {
            p.y += p.vy * dt; if (p.y < -p.r) { p.y = H + p.r; p.x = rnd(0, W); }
            const a = (0.10 + 0.12 * (0.5 + 0.5 * Math.sin(t * p.sp + p.ph))) * lightFade;
            const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
            g.addColorStop(0, p.c); g.addColorStop(1, 'transparent');
            ctx.globalAlpha = a * 2.2; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.29); ctx.fill();
            break;
          }
          case 'hearts':
            p.y += p.vy * dt; p.x += Math.sin(t + p.sway) * 15 * dt;
            ctx.globalAlpha = 0.55 * lightFade + 0.2; ctx.fillStyle = p.c; heart(p.x, p.y, p.s);
            if (p.y < -30) Object.assign(p, spawn('hearts'));
            break;
          case 'petals': case 'leaves':
            p.y += p.vy * dt; p.x += Math.sin(t * 0.8 + p.sway) * 30 * dt; p.rot += p.vr * dt;
            ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.scale(1, 0.45 + 0.35 * Math.sin(t * 2 + p.sway));
            ctx.globalAlpha = p.kind === 'leaves' ? 0.8 : 0.75; ctx.fillStyle = p.c;
            ctx.beginPath(); ctx.ellipse(0, 0, p.s, p.s * 0.55, 0, 0, 6.29); ctx.fill();
            if (p.kind === 'leaves') { ctx.globalAlpha = 0.35; ctx.strokeStyle = '#3b1d06'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(-p.s, 0); ctx.lineTo(p.s, 0); ctx.stroke(); }
            ctx.restore();
            if (p.y > H + 20) Object.assign(p, spawn(p.kind));
            break;
          case 'fireflies': {
            p.x += p.vx * dt; p.y += p.vy * dt; p.vx += rnd(-8, 8) * dt; p.vy += rnd(-8, 8) * dt;
            if (p.x < 0 || p.x > W) p.vx *= -1; if (p.y < H * 0.2 || p.y > H) p.vy *= -1;
            const a = Math.max(0, Math.sin(t * p.sp + p.ph));
            const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 10);
            g.addColorStop(0, darkMode ? '#fff7a0' : '#ffb703'); g.addColorStop(1, 'transparent');
            ctx.globalAlpha = a * (darkMode ? 0.9 : 0.5); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, 10, 0, 6.29); ctx.fill();
            break;
          }
          case 'sparkles': {
            const a = Math.max(0, Math.sin(t * p.sp + p.ph));
            ctx.globalAlpha = a * (darkMode ? 0.9 : 0.6); ctx.fillStyle = p.c; star(p.x, p.y, p.s * a + 1);
            if (a < 0.01 && Math.random() < 0.02) { p.x = rnd(0, W); p.y = rnd(0, H); }
            break;
          }
          case 'embers':
            p.y += p.vy * dt; p.x += Math.sin(t * 1.3 + p.sway) * 18 * dt;
            ctx.globalAlpha = 0.5 + 0.4 * Math.sin(t * 5 + p.sway); ctx.fillStyle = p.c;
            ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.29); ctx.fill();
            if (p.y < -10) Object.assign(p, spawn('embers'));
            break;
          case 'confetti':
            p.y += p.vy * dt; p.rot += p.vr * dt; p.x += Math.sin(t + p.rot) * 20 * dt;
            ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.scale(Math.cos(t * 3 + p.rot), 1);
            ctx.globalAlpha = 0.8; ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore();
            if (p.y > H + 20) Object.assign(p, spawn('confetti'));
            break;
          case 'bats': {
            p.x += p.dir * 60 * dt; p.y += Math.sin(t * 2 + p.ph) * 20 * dt + p.vy * dt;
            const flap = Math.sin(t * 14 + p.ph) * p.s * 0.5;
            ctx.globalAlpha = darkMode ? 0.75 : 0.6; ctx.fillStyle = darkMode ? '#0a0a0f' : '#2b1a33';
            ctx.beginPath(); ctx.moveTo(p.x, p.y);
            ctx.quadraticCurveTo(p.x - p.s * 0.6, p.y - flap - p.s * 0.2, p.x - p.s, p.y - flap * 0.3);
            ctx.quadraticCurveTo(p.x - p.s * 0.5, p.y + p.s * 0.1, p.x, p.y + p.s * 0.25);
            ctx.quadraticCurveTo(p.x + p.s * 0.5, p.y + p.s * 0.1, p.x + p.s, p.y - flap * 0.3);
            ctx.quadraticCurveTo(p.x + p.s * 0.6, p.y - flap - p.s * 0.2, p.x, p.y); ctx.fill();
            if ((p.dir > 0 && p.x > W + 60) || (p.dir < 0 && p.x < -60)) { Object.assign(p, spawn('bats')); p.dir = p.x < 0 ? 1 : -1; }
            break;
          }
          case 'spark':
            p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 60 * dt; p.vx *= 0.985; p.life -= dt * 0.7;
            ctx.globalAlpha = Math.max(0, p.life) * (darkMode ? 1 : 0.75); ctx.fillStyle = p.c;
            ctx.beginPath(); ctx.arc(p.x, p.y, 1.8, 0, 6.29); ctx.fill();
            if (p.life <= 0) items.splice(i, 1);
            break;
        }
      }
      ctx.globalAlpha = 1;
    }

    function loop(ts) {
      if (document.hidden || settings.motion !== 'on' || reduce.matches) return;
      const t = (ts || performance.now()) / 1000;
      const dt = last ? Math.min(0.05, t - last) : 0;
      last = t;
      draw(dt, t);
      raf = requestAnimationFrame(loop);
    }
    return { setup };
  })();

  // ---------------- Settings UI ----------------
  function save() { localStorage.setItem(KEY, JSON.stringify(settings)); apply(); }

  // Fills the Look and feel menus on the Settings page (settings.js calls this every time it opens).
  function fill() {
    const sel = document.getElementById('themeSel');
    sel.replaceChildren(new Option(`Automatic (by date): ${THEMES[autoTheme(nowFn())].label}`, 'auto'),
      ...Object.entries(THEMES).map(([id, t]) => new Option(`${t.icon} ${t.label}`, id)));
    sel.value = settings.theme;
    const ms = document.getElementById('modeSel');
    ms.options[0].textContent = `Match my device (${sysDark.matches ? 'dark' : 'light'} right now)`;
    ms.options[1].textContent = sun?.sunset ? `By time of day (dark from sunset, ${sun.sunset}, to sunrise, ${sun.sunrise})` : 'By time of day (dark after sunset)';
    ms.value = settings.mode;
    document.getElementById('motionSel').value = settings.motion;
  }
  function openSettings() {
    if (window.PanelSettings) return window.PanelSettings.open('look');
    fill();
  }

  function init() {
    document.getElementById('themePill')?.addEventListener('click', openSettings);
    fill();
    for (const [id, key] of [['themeSel', 'theme'], ['modeSel', 'mode'], ['motionSel', 'motion']]) {
      document.getElementById(id)?.addEventListener('change', e => { settings[key] = e.target.value; current = null; save(); });
    }
    apply();
    fetch('api/suggestions/palettes' + (qs.get('date') ? '?date=' + qs.get('date') : '')).then(r => r.json()).then(s => { suggestions = s; current = null; apply(); }).catch(() => {});
    setInterval(apply, 60e3); // day/night switch and date changes
    // Follow the device's light/dark setting the moment it changes.
    sysDark.addEventListener?.('change', () => { if (settings.mode === 'system') { current = null; apply(); } });
    // Real sunrise/sunset for "by time of day", once a location is set under Schedules.
    const loadSun = () => fetch('api/schedules/sun?days=1').then(r => r.json()).then(j => { sun = j?.days?.[0] || null; current = null; apply(); }).catch(() => {});
    loadSun(); setInterval(loadSun, 3 * 3600e3);
    reduce.addEventListener?.('change', () => { current = null; apply(); });
  }

  window.PanelTheme = { THEMES, apply, settings, openSettings, fill };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
