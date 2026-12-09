// Camera light mapper. The panel lights binary-coded patterns on every LED (Gray code of the LED's number, each
// pattern followed by its inverse), a camera watches, and the browser works out where each LED is from which
// patterns it was lit in. The result is saved as "mapped" props in the Layout, so Big show plays across the house
// as one big picture. Patterns go out over DDP like a show; controllers go back to normal a few seconds after.
const dgram = require('dgram');
const store = require('./store');
const wled = require('./wled');

const DDP_PORT = 4048;
const MAX_PER_PACKET = 480;
const hostOf = ip => ip.replace(/^https?:\/\//, '').replace(/:\d+$/, '');
const gray = i => i ^ (i >> 1);

// Timeline for the "record a video" mode, in seconds from the start marker (all LEDs on).
const MARK = 1.5, GAP = 1.0, TAIL = 1.0;
function timeline(bits, slot) {
  const n = bits * 2;
  return { mark: MARK, gap: GAP, slot, patterns: n, patStart: MARK + GAP, endMark: MARK + GAP + n * slot + TAIL, total: MARK + GAP + n * slot + TAIL + MARK + 0.5 };
}

const S = { active: false, sock: null, targets: [], total: 0, bits: 0, frame: null, level: 0.5, timer: null, play: null, startedAt: 0 };

// frame: 'off' | 'on' | { bit, inv }. LED number i (1..total) is lit in pattern bit b when bit b of gray(i) is 1 (inverse: 0).
function paint(frame) {
  S.frame = frame;
  const v = Math.round(255 * S.level);
  for (const t of S.targets) {
    t.buf.fill(0);
    for (let k = 0; k < t.count; k++) {
      let on;
      if (frame === 'on') on = true;
      else if (frame === 'off') on = false;
      else { const g = gray(t.first + k); on = ((g >> frame.bit) & 1) === (frame.inv ? 0 : 1); }
      if (on) t.buf.fill(v, k * 3, k * 3 + 3);
    }
  }
  sendAll();
}

function sendAll() {
  if (!S.sock) return;
  for (const t of S.targets) {
    for (let off = 0; off < t.count; off += MAX_PER_PACKET) {
      const count = Math.min(MAX_PER_PACKET, t.count - off), last = off + count >= t.count;
      const pkt = Buffer.alloc(10 + count * 3);
      pkt[0] = 0x40 | (last ? 1 : 0); pkt[1] = (t.seq = (t.seq % 15) + 1); pkt[2] = 0x0b; pkt[3] = 1;
      pkt.writeUInt32BE(off * 3, 4); pkt.writeUInt16BE(count * 3, 8);
      t.buf.copy(pkt, 10, off * 3, (off + count) * 3);
      S.sock.send(pkt, t.port, t.host, () => {});
    }
  }
}

// The order frames are shown in the live-camera mode: off, on, then each bit and its inverse.
const frameAt = i => (i === 0 ? 'off' : i === 1 ? 'on' : { bit: (i - 2) >> 1, inv: (i - 2) % 2 === 1 });

async function start({ deviceIds, level } = {}) {
  stop();
  const devices = store.get().devices.filter(d => !deviceIds?.length || deviceIds.includes(d.id));
  const found = await Promise.all(devices.map(async d => {
    try { const [info, st] = await Promise.all([wled.request(d.ip, '/json/info'), wled.request(d.ip, '/json/state')]); return { d, info, st }; } catch { return null; }
  }));
  let first = 1;
  S.targets = [];
  for (const f of found.filter(Boolean)) {
    const count = f.info.leds?.count || 0;
    if (!count) continue;
    S.targets.push({ id: f.d.id, name: f.d.name, host: hostOf(f.d.ip), port: f.d.ddpPort || DDP_PORT, count, first, buf: Buffer.alloc(count * 3), seq: 0,
      segs: (f.st.seg || []).filter(s => s.stop > s.start).map(s => ({ id: s.id, start: s.start, stop: s.stop, n: s.n || '' })) });
    first += count;
  }
  if (!S.targets.length) throw new Error('No reachable controllers to map');
  S.total = first - 1;
  S.bits = Math.max(1, Math.ceil(Math.log2(S.total + 1)));
  S.level = Math.max(0.05, Math.min(1, Number(level) || 0.5));
  S.sock = dgram.createSocket('udp4');
  S.active = true; S.startedAt = Date.now();
  paint('off');
  // Keep resending so WLED stays in realtime mode (it falls back after ~2.5 s of silence).
  S.timer = setInterval(() => { if (S.play) return; sendAll(); if (Date.now() - S.startedAt > 15 * 60e3) stop(); }, 250);
  return status();
}

function showFrame(i) {
  if (!S.active) throw new Error('The mapper is not running');
  i = Number(i);
  if (!(i >= 0 && i < 2 + S.bits * 2)) throw new Error('No such pattern');
  S.play = null;
  paint(frameAt(i));
  return { ok: true, frame: i };
}

// Video mode: a timed run that starts after `lead` seconds of darkness.
function play({ lead = 10, slot = 0.6 } = {}) {
  if (!S.active) throw new Error('The mapper is not running');
  lead = Math.max(2, Math.min(60, Number(lead) || 10)); slot = Math.max(0.25, Math.min(2, Number(slot) || 0.6));
  const tl = timeline(S.bits, slot);
  const t0 = Date.now() + lead * 1000;
  const P = { t0, tl, lead, timer: null };
  S.play = P;
  paint('off');
  const step = () => {
    if (S.play !== P) return;
    const t = (Date.now() - t0) / 1000;
    let f;
    if (t < 0) f = 'off';
    else if (t < tl.mark) f = 'on';
    else if (t < tl.patStart) f = 'off';
    else if (t < tl.patStart + tl.patterns * slot) { const k = Math.floor((t - tl.patStart) / slot); f = { bit: k >> 1, inv: k % 2 === 1 }; }
    else if (t < tl.endMark) f = 'off';
    else if (t < tl.endMark + tl.mark) f = 'on';
    else f = 'off';
    paint(f);
    if (t > tl.total + 1) { S.play = null; return; }
    P.timer = setTimeout(step, 20);
  };
  step();
  return { ok: true, lead, slot, timeline: tl, bits: S.bits, total: S.total, startsAt: t0, endsAt: t0 + tl.total * 1000 };
}

function stop() {
  clearInterval(S.timer); S.timer = null;
  if (S.play) { clearTimeout(S.play.timer); S.play = null; }
  if (S.sock && S.targets.length) { try { paint('off'); } catch { /* closed */ } }
  if (S.sock) { const s = S.sock; setTimeout(() => { try { s.close(); } catch { /* closed */ } }, 50); S.sock = null; }
  const was = S.active; S.active = false;
  return { ok: true, was };
}

function status() {
  return {
    active: S.active, total: S.total, bits: S.bits, frames: 2 + S.bits * 2, level: S.level, playing: !!S.play,
    devices: S.targets.map(t => ({ id: t.id, name: t.name, first: t.first, count: t.count, segs: t.segs })),
  };
}

// ---------- turning the camera's points into Layout props ----------
// points: one [x, y] in image pixels (or null when not seen) per LED number - 1. imgW/imgH: the picture size.
// span: real width in feet of the area the lights cover; lowest: height in feet of the lowest light.
function apply({ points, imgW, imgH, span, lowest, devices, photo } = {}) {
  const devs = devices || status().devices;
  if (!Array.isArray(points) || !devs?.length) throw new Error('Nothing to save: map the lights first');
  const seen = points.filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (seen.length < 2) throw new Error('Too few lights were found to save');
  const xs = seen.map(p => p[0]), ys = seen.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), maxY = Math.max(...ys);
  const layout = store.getLayout() || { items: [] };
  layout.items = layout.items || [];
  const hs = layout.house || { x: 0, z: -8, w: 44, d: 30, h: 10 };
  const k = (Number(span) > 0 ? Number(span) : hs.w || 44) / Math.max(1, maxX - minX); // feet per pixel
  const low = Number.isFinite(Number(lowest)) ? Number(lowest) : 0;
  const cx = (minX + maxX) / 2, zFront = (hs.z || 0) + (hs.d || 30) / 2 + 0.6;
  const toFt = p => ({ x: (hs.x || 0) + (p[0] - cx) * k, y: low + (maxY - p[1]) * k });
  const r2 = x => Math.round(x * 100) / 100;
  let made = 0, updated = 0, ledsPlaced = 0;
  for (const d of devs) {
    const dev = store.getDevice(d.id);
    for (const sg of d.segs?.length ? d.segs : [{ id: 0, start: 0, stop: d.count, n: '' }]) {
      const pts = [];
      for (let i = sg.start; i < Math.min(sg.stop, d.count); i++) { const p = points[d.first - 1 + i]; pts.push(Array.isArray(p) ? toFt(p) : null); }
      const good = pts.filter(Boolean);
      if (!good.length) continue;
      const c = { x: good.reduce((a, p) => a + p.x, 0) / good.length, y: good.reduce((a, p) => a + p.y, 0) / good.length };
      const rel = pts.map(p => (p ? [r2(p.x - c.x), r2(p.y - c.y)] : null));
      ledsPlaced += good.length;
      let it = layout.items.find(i => i.deviceId === d.id && i.segId === sg.id);
      const fields = { shape: 'mapped', c: { x: r2(c.x), y: r2(Math.max(0, c.y)), z: r2(zFront) }, pts: rel, reverse: false, rotY: 0, roll: 0, tilt: 0, mappedAt: Date.now() };
      if (c.y < 0) fields.pts = rel.map(p => (p ? [p[0], r2(p[1] + c.y)] : null)); // keep everything above ground
      for (const key of ['a', 'b', 'mid', 'height', 'radius', 'strings', 'width', 'cols', 'start', 'wiring']) if (it) delete it[key];
      if (it) { Object.assign(it, fields); updated++; }
      else {
        it = { id: 'i' + Math.random().toString(36).slice(2, 9), kind: 'segment', deviceId: d.id, segId: sg.id, name: sg.n || (d.segs?.length > 1 ? `${dev?.name || d.name} · Seg ${sg.id}` : dev?.name || d.name), ...fields };
        layout.items.push(it); made++;
      }
    }
  }
  if (photo && imgW && imgH) {
    layout.photo = { w: r2(imgW * k), x: r2((hs.x || 0) + (imgW / 2 - cx) * k), y: r2(low - (imgH - maxY) * k), z: r2(zFront - 0.7), opacity: 0.9, rotY: 0, aspect: imgW / imgH };
    if (layout.house) layout.house.show = false;
  }
  layout.savedAt = Date.now();
  store.setLayout(layout);
  return { ok: true, made, updated, ledsPlaced, feetPerPixel: k };
}

module.exports = { start, showFrame, play, stop, status, apply, gray, frameAt, timeline, _S: S };
