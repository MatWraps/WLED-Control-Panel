// Live LED preview ("Peek") hub. One upstream feed per device, shared by every browser watching it.
// Upstream: WLED WebSocket (ws://ip/ws, send {"lv":true}, binary frames 'L', ver, [w, h,] r,g,b...).
// Fallback: polling GET /json/live ({"leds":["RRGGBB",...]}) when WebSocket isn't available.
const wled = require('./wled');
const backoff = require('./backoff');

const FRAME_MS = 66;     // max ~15 fps per device to the browser
const POLL_MS = 500;     // fallback polling interval (each poll is a full HTTP request to the controller)

function parseBinary(buf) {
  const b = new Uint8Array(buf);
  if (b.length < 2 || b[0] !== 0x4c) return null; // 'L'
  let w = 0, h = 0, off = 2;
  if (b[1] === 2 && b.length >= 4) { w = b[2]; h = b[3]; off = 4; }
  return { w, h, rgb: Buffer.from(b.subarray(off, off + Math.floor((b.length - off) / 3) * 3)) };
}

function parseJsonLive(j) {
  const leds = j?.leds || [];
  const rgb = Buffer.alloc(leds.length * 3);
  leds.forEach((hex, i) => {
    const n = parseInt(String(hex).slice(-6), 16) || 0;
    rgb[i * 3] = n >> 16; rgb[i * 3 + 1] = (n >> 8) & 255; rgb[i * 3 + 2] = n & 255;
  });
  return { w: j?.w || 0, h: j?.h || 0, rgb };
}

class Feed {
  constructor(dev) {
    this.dev = dev;
    this.subs = new Set();
    this.lastSent = 0;
    this.pending = null;
    this.mode = null;
    this.stopped = false;
    this.start();
  }

  start() {
    // Another app (xLights, FPP...) is streaming to it: don't open a connection; say why instead.
    if (backoff.held(this.dev.id)) { this.mode = 'held'; return this.say({ id: this.dev.id, held: true }); }
    if (typeof WebSocket === 'function' && !this.dev.ip.startsWith('http')) this.startWs();
    else this.startPoll();
  }

  startWs() {
    this.mode = 'ws';
    let gotFrame = false;
    let ws;
    try { ws = new WebSocket(`ws://${this.dev.ip}/ws`); } catch { return this.startPoll(); }
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    const fallback = setTimeout(() => { if (!gotFrame && !this.stopped && this.ws === ws) { try { ws.close(); } catch {} this.startPoll(); } }, 4000);
    ws.onopen = () => ws.send(JSON.stringify({ lv: true }));
    ws.onmessage = ev => {
      if (typeof ev.data === 'string' || this.ws !== ws) return; // state updates; ignored here
      const f = parseBinary(ev.data);
      if (f) { gotFrame = true; this.emit(f); }
    };
    ws.onclose = ws.onerror = () => {
      clearTimeout(fallback);
      if (this.stopped || this.ws !== ws) return;
      this.ws = null;
      // Reconnect if it had been working (controller rebooted); otherwise poll.
      setTimeout(() => !this.stopped && (gotFrame ? this.startWs() : this.startPoll()), gotFrame ? 2000 : 0);
    };
  }

  startPoll() {
    if (this.stopped || this.mode === 'poll') return;
    this.mode = 'poll';
    const tick = async () => {
      if (this.stopped || this.mode !== 'poll') return;
      try { const f = parseJsonLive(await wled.request(this.dev.ip, '/json/live', { timeout: 1500 })); if (this.mode === 'poll') this.emit(f); }
      catch { if (this.mode === 'poll') this.emit(null); }
      if (this.mode === 'poll') this.timer = setTimeout(tick, POLL_MS);
    };
    tick();
  }

  emit(frame) {
    this.pending = frame;
    const now = Date.now();
    if (now - this.lastSent >= FRAME_MS) this.flush();
    else if (!this.flushTimer) this.flushTimer = setTimeout(() => this.flush(), FRAME_MS - (now - this.lastSent));
  }

  flush() {
    this.flushTimer = null;
    this.lastSent = Date.now();
    const f = this.pending;
    const msg = f ? { id: this.dev.id, w: f.w, h: f.h, rgb: f.rgb.toString('base64') } : { id: this.dev.id, offline: true };
    for (const cb of this.subs) cb(msg);
  }

  say(msg) { for (const cb of this.subs) cb(msg); }

  /** Close the upstream connection but keep the subscribers (used while another app streams). */
  pause() {
    if (this.mode === 'held') return;
    this.halt();
    this.mode = 'held';
    this.say({ id: this.dev.id, held: true });
  }
  resume() {
    if (this.mode !== 'held' || this.stopped) return;
    this.mode = null;
    this.start();
  }

  halt() {
    clearTimeout(this.timer); clearTimeout(this.flushTimer); this.flushTimer = null;
    const ws = this.ws; this.ws = null;
    if (ws) { try { ws.close(); } catch {} }
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer); clearTimeout(this.flushTimer);
    if (this.ws) { try { this.ws.close(); } catch {} this.ws = null; }
  }
}

const feeds = new Map();
backoff.onChange((what, id) => { const f = feeds.get(id); if (f) (what === 'hold' ? f.pause() : f.resume()); });

/** Subscribe to live frames for a device. Returns an unsubscribe function. */
function subscribe(dev, cb) {
  let feed = feeds.get(dev.id);
  if (!feed || feed.dev.ip !== dev.ip) { feed?.stop(); feed = new Feed(dev); feeds.set(dev.id, feed); }
  feed.subs.add(cb);
  if (feed.mode === 'held') cb({ id: dev.id, held: true });
  return () => {
    feed.subs.delete(cb);
    if (!feed.subs.size) { feed.stop(); if (feeds.get(dev.id) === feed) feeds.delete(dev.id); }
  };
}

module.exports = { subscribe, parseBinary, parseJsonLive, _feeds: feeds };
