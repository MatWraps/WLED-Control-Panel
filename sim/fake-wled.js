// Fake WLED controllers for trying the panel without hardware.
// Usage: node sim/fake-wled.js [count=3] [startPort=8801] [--matrix] [--offline=3] [--offline=2:60]
//   --offline=N makes fake number N (counting from 1) stop answering, like a controller that lost power or Wi-Fi.
//   --offline=N:S does the same for the first S seconds only, so you can see a failure and then "Retry failed" work.
//   Tests can also set fake.dev.offline = true / false at any time.
// Then add them in the panel by IP: 127.0.0.1:8801, 127.0.0.1:8802, ...
const http = require('http');
const crypto = require('crypto');
const dgram = require('dgram');

const EFFECTS = ['Solid', 'Blink', 'Breathe', 'Wipe', 'Wipe Random', 'Random Colors', 'Sweep', 'Dynamic', 'Colorloop', 'Rainbow',
  'Scan', 'Scan Dual', 'Fade', 'Theater', 'Theater Rainbow', 'Running', 'Saw', 'Twinkle', 'Dissolve', 'Dissolve Rnd', 'Sparkle',
  'Sparkle Dark', 'Sparkle+', 'Strobe', 'Strobe Rainbow', 'Strobe Mega', 'Blink Rainbow', 'Android', 'Chase', 'Chase Random',
  'Chase Rainbow', 'Chase Flash', 'Chase Flash Rnd', 'Rainbow Runner', 'Colorful', 'Traffic Light', 'Sweep Random', 'Chase 2',
  'Aurora', 'Stream', 'Scanner', 'Lighthouse', 'Fireworks', 'Rain', 'Tetrix', 'Fire Flicker', 'Gradient', 'Loading',
  'Rolling Balls', 'Fairy', 'Two Dots', 'Fairytwinkle', 'Running Dual', 'RSVD', 'Chase 3', 'Tri Wipe', 'Tri Fade', 'Lightning',
  'ICU', 'Multi Comet', 'Scanner Dual', 'Stream 2', 'Oscillate', 'Pride 2015', 'Juggle', 'Palette', 'Fire 2012', 'Colorwaves',
  'Bpm', 'Fill Noise', 'Noise 1', 'Noise 2', 'Noise 3', 'Noise 4', 'Colortwinkles', 'Lake', 'Meteor', 'Meteor Smooth', 'Railway',
  'Ripple', 'Twinklefox', 'Twinklecat', 'Halloween Eyes', 'Solid Pattern', 'Solid Pattern Tri', 'Spots', 'Spots Fade', 'Glitter',
  'Candle', 'Fireworks Starburst', 'Fireworks 1D', 'Bouncing Balls', 'Sinelon', 'Sinelon Dual', 'Sinelon Rainbow', 'Popcorn',
  'Drip', 'Plasma', 'Percent', 'Ripple Rainbow', 'Heartbeat', 'Pacifica', 'Candle Multi', 'Solid Glitter', 'Sunrise', 'Phased',
  'Twinkleup', 'Noise Pal', 'Sine', 'Phased Noise', 'Flow', 'Chunchun', 'Dancing Shadows', 'Washing Machine',
  // Sound-reactive effects (AudioReactive usermod)
  'Gravcenter', 'Gravcentric', 'Gravimeter', 'Juggles', 'Matripix', 'Midnoise', 'Noisefire', 'Noisemeter', 'Pixelwave',
  'Plasmoid', 'Puddlepeak', 'Puddles', 'Ripple Peak', 'Waterfall', 'Freqmap', 'Freqmatrix', 'Freqpixels', 'Freqwave', 'GEQ',
  'DJ Light', 'Rocktaves', 'Blurz',
  // A few 2D effects (need a matrix)
  'Scrolling Text', 'Metaballs', 'Polar Lights', 'Matrix'];
const FREQ_FX = new Set(['Waterfall', 'Freqmap', 'Freqmatrix', 'Freqpixels', 'Freqwave', 'GEQ', 'DJ Light', 'Rocktaves', 'Blurz', 'Noisefire']);
const AUDIO_FX = new Set(EFFECTS.slice(EFFECTS.indexOf('Gravcenter'), EFFECTS.indexOf('Blurz') + 1));
const FX_2D = new Set(EFFECTS.slice(EFFECTS.indexOf('Blurz') + 1));
// Like real WLED, /json/fxdata holds only the part after '@' (sliders;colors;palette;flags;defaults).
// More 2D effects (WLED 0.15+) and the GIF player, for the Matrix tab. Appended so earlier effect numbers stay the same.
for (const n of ['Black Hole', 'DNA', 'DNA Spiral', 'Drift', 'Firenoise', 'Frizzles', 'Game Of Life', 'Hiphotic', 'Julia', 'Lissajous',
  'Noise2D', 'Plasma Ball', 'Pulser', 'Sindots', 'Squared Swirl', 'Sun Radiation', 'Tartan', 'Waverly', 'Crazy Bees', 'Ghost Rider', 'Blobs',
  'Drift Rose', 'Distortion Waves', 'Soap', 'Octopus', 'Waving Cell', 'Image']) if (!EFFECTS.includes(n)) { EFFECTS.push(n); FX_2D.add(n); }
const FXDATA = EFFECTS.map(n => (AUDIO_FX.has(n) ? `!,!;!,!;!;1${FREQ_FX.has(n) ? 'f' : 'v'};si=0` : n === 'Image' ? '!,Blur,;;;12;sx=128,ix=0' : FX_2D.has(n) ? '!,!;!,!,!;!;2' : '!,!;!,!,!;!;1'));
const GIF = require('../public/gif.js');
const ALL = []; // every fake device, so receivers can tell whether a sender exists

const PALETTES = ['Default', '* Random Cycle', '* Color 1', '* Colors 1&2', '* Color Gradient', '* Colors Only', 'Party', 'Cloud',
  'Lava', 'Ocean', 'Forest', 'Rainbow', 'Rainbow Bands', 'Sunset', 'Rivendell', 'Breeze', 'Red & Blue', 'Yellowout', 'Analogous',
  'Splash', 'Pastel', 'Sunset 2', 'Beach', 'Vintage', 'Departure', 'Landscape', 'Beech', 'Sherbet', 'Hult', 'Hult 64', 'Drywet',
  'Jul', 'Grintage', 'Rewhi', 'Tertiary', 'Fire', 'Icefire', 'Cyane', 'Light Pink', 'Autumn', 'Magenta', 'Magred', 'Yelmag',
  'Yelblu', 'Orange & Teal', 'Tiamat', 'April Night', 'Orangery', 'C9', 'Sakura', 'Aurora', 'Atlantica', 'C9 2', 'C9 New',
  'Temperature', 'Aurora 2', 'Retro Clown', 'Candy', 'Toxy Reaf', 'Fairy Reaf', 'Semi Blue', 'Pink Candy', 'Red Reaf'];

const NAMES = ['Roofline', 'Mega Tree', 'Porch Arch', 'Window Frames', 'Bushes', 'Garage', 'Matrix Sign'];
const LEDS = [300, 600, 150, 200, 120, 250, 512];
const MATRIX = { 6: { w: 32, h: 16 } }; // the 7th fake is a 32 x 16 matrix panel set up as 2D in WLED

function makeDevice(i, port, opts = {}) {
  if (opts.matrix) return makeMatrix(i, port);
  const count = LEDS[i % LEDS.length], mx = MATRIX[i];
  const seg = (id, start, stop) => ({ id, start, stop, len: stop - start, grp: 1, spc: 0, of: 0, on: true, frz: false, bri: 255,
    cct: 127, n: '', col: [[255, 160, 80], [0, 0, 0], [0, 0, 0]], fx: 0, sx: 128, ix: 128, c1: 128, c2: 128, c3: 16,
    pal: 0, sel: id === 0, rev: false, mi: false });
  return {
    state: { on: true, bri: 128, transition: 7, ps: -1, pl: -1, nl: { on: false, dur: 60, mode: 1, tbri: 0 },
      udpn: { send: false, recv: true, sgrp: 1, rgrp: 1 }, lor: 0, mainseg: 0,
      seg: i === 0 ? [seg(0, 0, count / 2), seg(1, count / 2, count)] : mx ? [{ ...seg(0, 0, mx.w), startY: 0, stopY: mx.h, len: mx.w * mx.h, fx: EFFECTS.indexOf('Metaballs') }] : [seg(0, 0, count)] },
    info: { ver: '0.15.0', vid: 2412100, leds: { count, pwr: 0, fps: 42, maxpwr: 5000, maxseg: 32, rgbw: false, cct: 0 },
      name: NAMES[i % NAMES.length], udpport: 21324, live: false, fxcount: EFFECTS.length, palcount: PALETTES.length,
      arch: i === 4 ? 'esp8266' : 'esp32', brand: 'WLED', product: 'FOSS', mac: `aabbcc00${(port % 256).toString(16).padStart(2, '0')}${i.toString(16).padStart(2, '0')}`,
      ip: '127.0.0.1' },
  };
}

// A 32x8 2D matrix (a window sign), started with --matrix. Its segment has the 2D fields real WLED sends.
function makeMatrix(i, port) {
  const w = 32, h = 8;
  const seg = { id: 0, start: 0, stop: w, startY: 0, stopY: h, len: w, grp: 1, spc: 0, of: 0, on: true, frz: false, bri: 255,
    cct: 127, n: 'Merry Christmas', col: [[255, 40, 40], [0, 0, 0], [0, 0, 0]], fx: EFFECTS.indexOf('Scrolling Text'), sx: 128, ix: 128,
    c1: 0, c2: 128, c3: 16, o1: false, o2: false, o3: false, pal: 0, sel: true, rev: false, mi: false, rY: false, mY: false, tp: false, m12: 0, si: 0 };
  return {
    state: { on: true, bri: 128, transition: 7, ps: -1, pl: -1, nl: { on: false, dur: 60, mode: 1, tbri: 0 },
      udpn: { send: false, recv: true, sgrp: 1, rgrp: 1 }, lor: 0, mainseg: 0, seg: [seg] },
    info: { ver: '0.15.0', vid: 2412100, leds: { count: w * h, pwr: 0, fps: 42, maxpwr: 5000, maxseg: 32, rgbw: false, cct: 0, matrix: { w, h } },
      name: 'Window Sign', udpport: 21324, live: false, fxcount: EFFECTS.length, palcount: PALETTES.length,
      arch: 'esp32', brand: 'WLED', product: 'FOSS', mac: `aabbcc00${(port % 256).toString(16).padStart(2, '0')}${i.toString(16).padStart(2, '0')}`,
      ip: '127.0.0.1' },
  };
}

function applyState(dev, patch) {
  const s = dev.state;
  for (const k of ['on', 'bri', 'transition', 'ps', 'mainseg']) if (patch[k] !== undefined) s[k] = patch[k] === 't' ? !s[k] : patch[k];
  // Running a preset applies what it saved, like WLED (a preset saved with segment bounds can delete segments).
  if (patch.ps !== undefined && dev.presets?.[patch.ps] && !dev.presets[patch.ps].playlist) { const { n, ql, ...saved } = dev.presets[patch.ps]; applyState(dev, saved); }
  if (patch.udpn) { const { nn, ...u } = patch.udpn; Object.assign(s.udpn, u); } // nn applies to this call only
  if (patch.tb !== undefined) { dev.timebase = Number(patch.tb) - Date.now(); dev.tbCount = (dev.tbCount || 0) + 1; } // effect clock, like WLED
  if (patch.live === false) dev.realtime = null; // leave realtime mode right away
  if (patch.nl) Object.assign(s.nl, patch.nl);
  const segs = patch.seg === undefined ? [] : [].concat(patch.seg);
  for (const p of segs) {
    if (p.id === undefined) { s.seg.forEach(seg => mergeSeg(seg, p)); continue; } // no id = all segments (like WLED "sel")
    let seg = s.seg.find(x => x.id === p.id);
    if (p.stop === 0) { s.seg = s.seg.filter(x => x.id !== p.id); continue; } // delete
    if (!seg) {
      seg = { id: p.id, start: 0, stop: dev.info.leds.count, grp: 1, spc: 0, of: 0, on: true, bri: 255, col: [[255, 255, 255], [0, 0, 0], [0, 0, 0]],
        fx: 0, sx: 128, ix: 128, pal: 0, sel: false, rev: false, mi: false, n: '' };
      s.seg.push(seg); s.seg.sort((a, b) => a.id - b.id);
    }
    mergeSeg(seg, p);
  }
}

function mergeSeg(seg, p) {
  for (const [k, v] of Object.entries(p)) {
    if (k === 'id') continue;
    if (['startY', 'stopY', 'rY', 'mY', 'tp', 'm12'].includes(k) && seg.startY === undefined) continue; // 2D only, like WLED
    if (k === 'col') seg.col = v.map((c, i) => (Array.isArray(c) ? c : seg.col[i]));
    else if (k === 'on' && v === 't') seg.on = !seg.on;
    else seg[k] = v;
  }
  seg.len = seg.stop - seg.start;
}

// ---- Audio reactive simulation ----
function arInfo(dev) {
  const ar = dev.ar;
  let source;
  if (!ar.enabled) source = null;
  else if ((ar.mode & 2) && !ar.listening) source = ['UDP sound sync', ' - no connection'];
  else if (ar.mode & 2) {
    const sender = ALL.some(d => d !== dev && d.ar.enabled && (d.ar.mode & 1) && d.ar.port === ar.port);
    source = ['UDP sound sync', sender ? ' - receiving' : ' - idle'];
  } else if (ar.mic) source = [ar.pdm ? 'PDM digital' : 'I2S digital', ` - peak ${Math.round(40 + 30 * level(Date.now()))}%`];
  else source = ['not initialized', ' - check pin settings'];
  const u = { AudioReactive: ['<button>'] };
  if (source) u['Audio Source'] = source;
  // Same words as WLED 16.0.1 (usermods/audioreactive addToJsonInfo)
  if (ar.enabled) {
    u['UDP Sound Sync'] = [ar.mode & 1 ? 'send mode' : ar.mode & 2 ? 'receive mode' : 'off'];
    if (ar.mode && !ar.listening) u['UDP Sound Sync'].push(' <i>(unconnected)</i>');
  }
  return u;
}
// Fake music: a 120 BPM kick plus slower swells, 0..1.
function level(t) {
  const beat = Math.exp(-((t % 500) / 120));
  return Math.min(1, 0.65 * beat + 0.35 * (0.5 + 0.5 * Math.sin(t / 1700)));
}
function hearsAudio(dev) {
  const ar = dev.ar;
  if (!ar.enabled) return false;
  if (ar.mode & 2) return ALL.some(d => d !== dev && d.ar.enabled && (d.ar.mode & 1) && d.ar.port === ar.port);
  return ar.mic;
}

// ---- Very rough effect renderer, so the live preview has something to show ----
function hsv(h, s, v) {
  const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
  const [r, g, b] = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][((i % 6) + 6) % 6];
  return [r * 255, g * 255, b * 255];
}
function render(dev, t) {
  const n = dev.info.leds.count;
  if (dev.realtime && Date.now() < dev.realtime.until) return Buffer.from(dev.realtime.buf); // DDP stream wins, like WLED
  const out = Buffer.alloc(n * 3);
  const st = dev.state;
  if (!st.on) return out;
  const audioOn = hearsAudio(dev);
  if (dev.matrix) return render2d(dev, t, out);
  for (const seg of st.seg) {
    if (!seg.on) continue;
    const name = EFFECTS[seg.fx] || 'Solid';
    const cols = seg.col.filter(c => c && c[0] + c[1] + c[2] > 0);
    if (!cols.length) cols.push([255, 255, 255]);
    const speed = 0.2 + (seg.sx ?? 128) / 128;
    const len = seg.stop - seg.start;
    const lvl = AUDIO_FX.has(name) ? (audioOn ? level(t) : 0.03) : 1;
    for (let k = 0; k < len; k++) {
      let c;
      const x = k / Math.max(1, len);
      if (name === 'Solid') c = cols[0];
      else if (AUDIO_FX.has(name)) {
        // Volume effects: a bar from the middle; frequency effects: a moving spectrum.
        if (FREQ_FX.has(name)) { const band = 0.5 + 0.5 * Math.sin(x * 12 + t / 300); c = hsv(x, 1, 1).map(v => v * band * lvl); }
        else { const d = Math.abs(x - 0.5) * 2; c = d < lvl ? hsv(0.33 - lvl * 0.33 + d * 0.1, 1, 1) : [0, 0, 0]; }
      } else if (/rainbow|colorloop|pride|palette|colorwaves|flow/i.test(name)) c = hsv(x + t * speed / 4000, 1, 1);
      else if (/twinkle|sparkle|firework|glitter|fairy|starburst|colortwinkles|popcorn/i.test(name)) {
        const r = Math.sin(k * 12.9898 + Math.floor(t * speed / 180) * 78.233) * 43758.5453 % 1;
        const on = Math.abs(r) > 0.82;
        const base = cols[k % cols.length];
        c = on ? base : base.map(v => v * 0.08);
      } else if (/breathe|fade|heartbeat/i.test(name)) c = cols[0].map(v => v * (0.15 + 0.85 * (0.5 + 0.5 * Math.sin(t * speed / 600))));
      else if (/candle|fire/i.test(name)) { const f = 0.55 + 0.45 * Math.abs(Math.sin(k * 3.1 + t * speed / 90) * Math.sin(k * 1.7 + t / 140)); c = cols[0].map(v => v * f); }
      else { // chase / running / theater and anything else: moving color blocks
        const block = Math.floor((k + t * speed / 60) / 4);
        c = cols[((block % cols.length) + cols.length) % cols.length];
      }
      const scale = (st.bri / 255) * ((seg.bri ?? 255) / 255);
      const idx = (seg.start + k) * 3;
      if (idx + 2 < out.length) { out[idx] = c[0] * scale; out[idx + 1] = c[1] * scale; out[idx + 2] = c[2] * scale; }
    }
  }
  return out;
}

// 2D: the Image effect plays the GIF named by the segment name from the fake's files; other 2D effects draw a
// moving pattern so the preview shows something.
function render2d(dev, t, out) {
  const { w, h } = dev.matrix, st = dev.state, seg = st.seg[0];
  const name = EFFECTS[seg.fx] || 'Solid';
  const scale = st.bri / 255;
  if (name === 'Image') {
    const f = dev.files[seg.n];
    if (!f) return out;
    if (!dev.gifCache || dev.gifCache.name !== seg.n) { try { dev.gifCache = { name: seg.n, g: GIF.decode(f) }; } catch { return out; } }
    const g = dev.gifCache.g, k = (2 - (seg.sx ?? 128) / 128) || 0.01;
    const total = g.frames.reduce((a, fr) => a + fr.ms * k, 0);
    let ms = t % Math.max(1, total), fr = g.frames[0];
    for (const x of g.frames) { if (ms < x.ms * k) { fr = x; break; } ms -= x.ms * k; }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const sx = Math.floor(x * g.w / w), sy = Math.floor(y * g.h / h), si = (sy * g.w + sx) * 4, o = (y * w + x) * 3;
      out[o] = fr.rgba[si] * scale; out[o + 1] = fr.rgba[si + 1] * scale; out[o + 2] = fr.rgba[si + 2] * scale;
    }
    return out;
  }
  const cols = seg.col.filter(c => c && c[0] + c[1] + c[2] > 0);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = Math.sin(x / 4 + t / 700) + Math.sin(y / 3 - t / 900) + Math.sin((x + y) / 6 + t / 1100);
    const c = name === 'Solid' ? (cols[0] || [255, 255, 255]) : hsv(v / 6 + 0.5 + t / 9000, 1, 1);
    const o = (y * w + x) * 3; out[o] = c[0] * scale; out[o + 1] = c[1] * scale; out[o + 2] = c[2] * scale;
  }
  return out;
}

// ---- Minimal WebSocket server for /ws live view (binary frames 'L', 1, r,g,b...) ----
function wsFrame(payload, opcode = 0x2) {
  const len = payload.length;
  let head;
  if (len < 126) head = Buffer.from([0x80 | opcode, len]);
  else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | opcode; head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x80 | opcode; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([head, payload]);
}
function handleUpgrade(dev, req, socket) {
  if (!req.url.startsWith('/ws')) return socket.destroy();
  const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.write(wsFrame(Buffer.from(JSON.stringify({ state: dev.state, info: dev.info })), 0x1));
  let liveOn = false, timer = null;
  socket.on('data', buf => {
    const opcode = buf[0] & 0x0f;
    if (opcode === 0x8) { socket.end(); return; }
    // Any text message containing "lv" turns live view on (good enough for a fake).
    let plen = buf[1] & 0x7f, off = 2;
    if (plen === 126) { plen = buf.readUInt16BE(2); off = 4; }
    const mask = buf.subarray(off, off + 4); off += 4;
    const text = Buffer.from(buf.subarray(off, off + plen).map((b, i) => b ^ mask[i % 4])).toString();
    if (/"lv"\s*:\s*true/.test(text) && !liveOn) {
      liveOn = true;
      const head = dev.matrix ? Buffer.from([0x4c, 2, dev.matrix.w, dev.matrix.h]) : Buffer.from([0x4c, 1]);
      timer = setInterval(() => socket.write(wsFrame(Buffer.concat([head, render(dev, Date.now())]))), 40);
    }
  });
  socket.on('close', () => clearInterval(timer));
  socket.on('error', () => clearInterval(timer));
}

function start(i, port, opts = {}) {
  const dev = makeDevice(i, port, opts);
  dev.info.ip = `127.0.0.1:${port}`;
  dev.ar = { enabled: true, mode: 0, port: 11988, mic: i === 0, listening: true }; // listening: sync listener opened at boot (WLED_SIM_AR_OFF_BOOT=1: like real WLED booted with sync Off)
  if (process.env.WLED_SIM_AR_OFF_BOOT === '1') dev.ar.listening = false;
  // LED outputs like real installs: SK6812 RGBW strip, 12V WS2811 bullet nodes on two pins, WS2812 strip, 12V pixels.
  const n = dev.info.leds.count;
  const out = (start, len, type, pin, ledma = 55) => ({ start, len, pin: [pin], order: 0, rev: false, skip: 0, type, ref: false, rgbwm: 0, freq: 0, maxpwr: 0, ledma });
  dev.outputs = [
    [out(0, n, 30, 16)],
    [out(0, n / 2, 24, 16, 30), out(n / 2, n / 2, 24, 17, 30)],
    [out(0, n, 22, 2)],
    [out(0, n, 22, 16, 30)],
  ][i % 4];
  if (i === 0) dev.info.leds.rgbw = true;
  // Like real setups: most people only set the mDNS name, so the Server description stays "WLED".
  const label = dev.info.name;
  dev.mdns = i === 3 ? `wled-${dev.info.mac.slice(-6)}` : 'wled-' + label.toLowerCase().replace(/ /g, '-');
  if (i !== 0) dev.info.name = 'WLED';
  dev.state.AudioReactive = { on: true };
  dev.perf = [{ heap: 142000, fps: 41, rssi: -58, fsu: 64 }, { heap: 7800, fps: 18, rssi: -79, fsu: 120 }, { heap: 98000, fps: 42, rssi: -66, fsu: 40 }, { heap: 21000, fps: 40, rssi: -72, fsu: 30 }][i % 4];
  dev.bootAt = Date.now() - (i + 1) * 3600e3 * 7;
  dev.targetFps = 42;
  dev.uploads = [];
  dev.files = {}; // GIFs on the fake's file system (name without the leading slash -> bytes)
  if (MATRIX[i] && !opts.matrix) { dev.matrix = MATRIX[i]; dev.info.leds.matrix = MATRIX[i]; dev.info.name = NAMES[i]; dev.outputs = [out(0, n, 22, 16)]; }
  if (opts.matrix) dev.matrix = dev.info.leds.matrix; // the --matrix window sign plays GIFs too
  dev.presets = { 0: {}, 1: { n: 'Warm white', on: true, bri: 200, seg: [{ id: 0, col: [[255, 180, 90]] }] }, 2: { n: 'Candy cane', on: true, bri: 255, seg: [{ id: 0, fx: 2 }] } };
  ALL.push(dev);
  const readBody = (req, cb) => {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => { let b = {}; try { b = JSON.parse(raw || '{}'); } catch { b = null; } cb(b, raw); });
  };
  const server = http.createServer((req, res) => {
    // A controller that is unplugged or off the Wi-Fi: the connection just drops.
    if (dev.offline && (dev.offline === true || Date.now() < dev.offline)) return req.socket.destroy();
    const json = body => { res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(body)); };
    const url = req.url.split('?')[0].replace(/\/$/, '');
    const info = () => {
      // Health numbers like real WLED: the 600-LED tree on an ESP32 is low on memory and dropping frames.
      const P = dev.perf, up = Math.floor((Date.now() - dev.bootAt) / 1000), on = dev.state.on;
      const wob = Math.sin(Date.now() / 3000 + i), liveNow = !!(dev.realtime && Date.now() < dev.realtime.until);
      // Like WLED: no frames while off or at brightness 0, and only ~3 FPS for a still effect (Solid).
      const ma = on ? Math.round(dev.info.leds.count * 22 * (dev.state.bri / 255)) : 0;
      return { ...dev.info, u: arInfo(dev), freeheap: Math.round(P.heap + wob * 1500), maxalloc: Math.round(P.heap * 0.6), uptime: up,
        leds: { ...dev.info.leds, fps: liveNow ? Math.max(1, Math.round(P.fps + wob * 2)) : !on || !dev.state.bri ? 0 : dev.state.seg.filter(g => g.on !== false).every(g => g.frz || !g.fx) ? 3 : Math.max(1, Math.round(P.fps + wob * 2)), pwr: Math.min(ma, dev.info.leds.maxpwr), maxpwr: dev.info.leds.maxpwr },
        wifi: { bssid: 'AA:BB:CC:DD:EE:FF', rssi: P.rssi, signal: Math.max(0, Math.min(100, 2 * (P.rssi + 100))), channel: 6 },
        fs: dev.matrix ? { u: 40 + Math.ceil(Object.values(dev.files).reduce((a, f) => a + f.length, 0) / 1024), t: dev.fsTotal || 1408, pmt: 0 } : { u: P.fsu, t: 983, pmt: 0 }, live: !!(dev.realtime && Date.now() < dev.realtime.until),
        // Like WLED: which protocol is streaming and who sends it (an empty string when nothing is).
        lm: dev.realtime && Date.now() < dev.realtime.until ? dev.realtime.lm || 'E1.31' : '', lip: dev.realtime && Date.now() < dev.realtime.until ? dev.realtime.lip || '' : '' };
    };
    if (url === '/presets.json' && req.method === 'GET') {
      // Tests can make it act like real trouble: dev.presetsStatus (503 busy / 404 never saved) or dev.presetsRaw (damaged file).
      if (dev.presetsStatus) { res.writeHead(dev.presetsStatus, { 'Content-Type': 'text/html' }); return res.end('<html>error</html>'); }
      if (dev.presetsRaw != null) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(dev.presetsRaw); }
      return json(dev.presets);
    }
    if (url === '/upload' && req.method === 'POST') {
      // Minimal multipart parse: one file part. presets.json replaces presets; cfg.json applies and "reboots".
      const chunks = [];
      req.on('data', c => chunks.push(c));
      return req.on('end', () => {
        const bin = Buffer.concat(chunks), raw = bin.toString('latin1');
        const name = (raw.match(/filename="([^"]+)"/) || [])[1] || '';
        if (/\.gif$/i.test(name)) { // binary file: keep the bytes between the part header and the closing boundary
          const start = bin.indexOf('\r\n\r\n') + 4, boundary = raw.slice(0, raw.indexOf('\r\n'));
          const end = bin.indexOf('\r\n' + boundary, start);
          const bytes = bin.subarray(start, end);
          const used = Object.values(dev.files).reduce((a, f) => a + f.length, 0) + bytes.length;
          if (used / 1024 + 40 > (dev.fsTotal || 1408)) { res.writeHead(507); return res.end('FS full'); }
          dev.files[name.replace(/^\//, '')] = Buffer.from(bytes); dev.uploads.push(name);
          res.writeHead(200); return res.end('File Uploaded!');
        }
        const body = raw.split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n--[^\r\n]*--\r\n?$/, '');
        let obj; try { obj = JSON.parse(body); } catch { res.writeHead(400); return res.end('bad json'); }
        if (/presets\.json$/.test(name)) { dev.presets = obj; dev.uploads.push('presets'); res.writeHead(200); return res.end('File Uploaded!'); }
        if (/cfg\.json$/.test(name)) {
          if (typeof obj?.id?.name === 'string') dev.info.name = obj.id.name;
          const sy = obj?.um?.AudioReactive?.sync; if (sy) { dev.ar.mode = Number(sy.mode); dev.ar.port = Number(sy.port); }
          if (obj?.if?.ntp) { dev.lt = obj.if.ntp.lt; dev.ln = obj.if.ntp.ln; }
          if (obj?.hw?.led?.fps) dev.targetFps = obj.hw.led.fps;
          dev.uploads.push('cfg'); dev.bootAt = Date.now(); dev.ar.listening = dev.ar.mode !== 0;
          res.writeHead(200); return res.end('Configuration restore successful.\nRebooting...');
        }
        res.writeHead(200); res.end('File Uploaded!');
      });
    }
    if (req.method === 'POST' && (url === '/json/state' || url === '/json')) {
      return readBody(req, (patch, raw) => {
        if (!patch) { res.writeHead(400); return res.end('{"error":9}'); }
        applyState(dev, patch);
        if (patch.rb) { dev.bootAt = Date.now(); dev.ar.listening = dev.ar.mode !== 0; }
        if (patch.AudioReactive?.enabled !== undefined) { dev.ar.enabled = !!patch.AudioReactive.enabled; dev.state.AudioReactive.on = dev.ar.enabled; }
        console.log(`[${dev.info.name}] ${raw}`);
        json(patch.v ? dev.state : { success: true });
      });
    }
    if (req.method === 'POST' && url === '/json/cfg') {
      return readBody(req, (patch, raw) => {
        if (typeof patch?.id?.name === 'string') dev.info.name = patch.id.name.slice(0, 32);
        const sync = patch?.um?.AudioReactive?.sync;
        if (sync?.mode !== undefined) dev.ar.mode = Number(sync.mode);
        if (sync?.port !== undefined) dev.ar.port = Number(sync.port);
        console.log(`[${dev.info.name}] cfg ${raw}`);
        json({ success: true });
      });
    }
    if (url === '/edit' && req.method === 'GET') {
      const q = new URL(req.url, 'http://x').searchParams;
      if (q.get('func') === 'list' || q.has('list')) return json([{ name: 'cfg.json', type: 'file', size: 2100 }, { name: 'presets.json', type: 'file', size: 300 }, ...Object.entries(dev.files).map(([n, f]) => ({ name: n, type: 'file', size: f.length }))]);
      // WLED 16.1+ (isTrustedSource with requireEvidence): a delete needs an Origin or Referer from the local network
      if (q.get('func') === 'delete' && !/^http:\/\/(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|localhost|[^/]+\.local\b)/.test(req.headers.origin || req.headers.referer || '')) { res.writeHead(403); return res.end('Cross-site request blocked.'); }
      if (q.get('func') === 'delete') { const n = String(q.get('path') || '').replace(/^\//, ''); if (!dev.files[n]) { res.writeHead(404); return res.end('Not found'); } delete dev.files[n]; res.writeHead(200); return res.end('File deleted'); }
    }
    if (url === '/json') return json({ state: dev.state, info: info(), effects: EFFECTS, palettes: PALETTES });
    if (url === '/json/state') return json(dev.state);
    if (url === '/json/info') return json(info());
    if (url === '/json/eff') return json(EFFECTS);
    if (url === '/json/pal') return json(PALETTES);
    if (url === '/json/fxdata') { if (dev.busy503 > 0) { dev.busy503--; res.writeHead(503, { 'Content-Type': 'application/json' }); return res.end('{"error":3}'); } return json(FXDATA); }
    if (url === '/json/cfg') return json({ id: { mdns: dev.mdns, name: dev.info.name, inv: 'Light' }, hw: { led: { total: dev.info.leds.count, fps: dev.targetFps, maxpwr: dev.info.leds.maxpwr, ins: dev.outputs } }, um: { AudioReactive: { enabled: dev.ar.enabled, sync: { port: dev.ar.port, mode: dev.ar.mode } } }, if: { ntp: { en: true, tz: 0, offset: 0, lt: dev.lt ?? 0, ln: dev.ln ?? 0 } } });
    if (url === '/json/si' && dev.noSi) { res.writeHead(404); return res.end('Not found'); } // WLED before 0.10
    if (url === '/json/si') return json({ state: dev.state, info: info() });
    if (url === '/json/live') {
      const buf = render(dev, Date.now());
      const leds = [];
      for (let k = 0; k < buf.length; k += 3) leds.push(((buf[k] << 16) | (buf[k + 1] << 8) | buf[k + 2]).toString(16).padStart(6, '0').toUpperCase());
      return json({ leds, n: 1 });
    }
    res.writeHead(404); res.end('not found');
  });
  server.on('upgrade', (req, socket) => handleUpgrade(dev, req, socket));
  // DDP receiver. Real WLED listens on 4048; fakes share one IP, so each uses port + 10000 and reports it in info.
  dev.info.ddpPort = port + 10000;
  dev.realtime = null; dev.ddpPackets = 0;
  const udp = dgram.createSocket('udp4');
  udp.on('message', (msg, rinfo) => {
    if (msg.length < 10 || (msg[0] & 0xc0) !== 0x40) return;
    const off = msg.readUInt32BE(4), len = msg.readUInt16BE(8);
    if (!dev.realtime || Date.now() > dev.realtime.until) dev.realtime = { buf: Buffer.alloc(dev.info.leds.count * 3), until: 0 };
    msg.copy(dev.realtime.buf, off, 10, 10 + Math.min(len, dev.realtime.buf.length - off));
    dev.realtime.until = Date.now() + 2500; dev.realtime.lm = 'DDP'; dev.realtime.lip = rinfo.address;
    dev.ddpPackets++;
  });
  udp.bind(dev.info.ddpPort);
  dev.udp = udp;
  server.listen(port, () => console.log(`Fake WLED "${dev.info.name}" (${dev.info.leds.count} LEDs${dev.ar.mic ? ', has mic' : ''}) on http://127.0.0.1:${port}`));
  return { server, dev };
}

if (require.main === module) {
  const args = process.argv.slice(2).filter(a => !a.startsWith('--'));
  const count = Number(args[0] || 3);
  const startPort = Number(args[1] || 8801);
  const fakes = [];
  for (let i = 0; i < count; i++) fakes.push(start(i, startPort + i));
  for (const a of process.argv.filter(x => x.startsWith('--offline='))) {
    for (const part of a.slice(10).split(',')) {
      const [n, secs] = part.split(':').map(Number);
      const f = fakes[n - 1];
      if (!f) continue;
      f.dev.offline = secs ? Date.now() + secs * 1000 : true;
      console.log(`Fake #${n} (port ${startPort + n - 1}) is offline${secs ? ` for the first ${secs} seconds` : ''}.`);
    }
  }
  // --matrix adds one more fake: a 32x8 2D matrix sign, for trying the 2D segment options and Scrolling Text.
  if (process.argv.includes('--matrix')) start(count, startPort + count, { matrix: true });
}

module.exports = { start, render, EFFECTS, PALETTES, AUDIO_FX };
