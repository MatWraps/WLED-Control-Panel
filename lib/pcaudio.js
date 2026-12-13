// "This computer" as the audio source for WLED audio sync.
// A browser on the panel's computer captures sound (mic/line-in, or the sound the computer is playing), analyses it
// and posts small frames here ~40 times a second. Each frame becomes a WLED AudioReactive sync packet (format "00002",
// 44 bytes, little-endian) sent to the multicast group 239.0.0.1:<port> like a WLED master would, and also straight to
// every target controller (helps on WiFi that drops multicast). Targets are switched to "receive".
//
// Packet layout (WLED 0.14/0.15 usermods/audioreactive, struct audioSyncPacket):
//   0  char[6]  "00002\0"        8  float sampleRaw        12 float sampleSmth
//   16 uint8    samplePeak       17 uint8 reserved          18 uint8[16] fftResult (0..254)
//   34 uint16   reserved         36 float FFT_Magnitude     40 float FFT_MajorPeak (Hz)
const dgram = require('dgram');
const store = require('./store');
const audio = require('./audio');

const MCAST = '239.0.0.1';
const listeners = new Set();
function onFrame(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const S = { mode: 'sync', multicast: false, active: false, ids: [], port: audio.DEFAULT_PORT, sock: null, frames: 0, lastFrameAt: 0, startedAt: 0, last: null, source: null, lastError: null, groupId: null };

const clampN = (x, lo, hi) => (Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : lo);
function packet(f) {
  const b = Buffer.alloc(44);
  b.write('00002', 0, 'ascii'); // byte 5 stays 0 (string terminator)
  b.writeFloatLE(clampN(Number(f.raw), 0, 255), 8);
  b.writeFloatLE(clampN(Number(f.smth), 0, 255), 12);
  b[16] = f.peak ? 1 : 0;
  const fft = Array.isArray(f.fft) ? f.fft : [];
  for (let i = 0; i < 16; i++) b[18 + i] = Math.round(clampN(Number(fft[i]), 0, 254));
  b.writeFloatLE(clampN(Number(f.mag), 0, 1e6), 36);
  b.writeFloatLE(clampN(Number(f.hz), 1, 11025), 40);
  return b;
}
const hostOf = ip => ip.replace(/^https?:\/\//, '').replace(/:\d+$/, '');

function targetsOf({ deviceIds, groupId, all }) {
  const st = store.get();
  if (all) return store.lights().map(d => d.id);
  if (groupId) return (st.groups.find(g => g.id === groupId)?.members || []).filter(id => !store.isSound(id));
  return (deviceIds || []).filter(id => st.devices.some(d => d.id === id) && !store.isSound(id));
}

async function start(opts = {}, { beforeChange } = {}) {
  // mode 'ddp': the panel draws sound effects itself and streams pixels (Big show); no audio sync packets.
  if (opts.mode === 'ddp') {
    Object.assign(S, { active: true, mode: 'ddp', ids: [], startedAt: Date.now(), frames: 0, groupId: null, source: opts.source || null, lastError: null });
    return { ...status(), results: [] };
  }
  const ids = targetsOf(opts);
  if (!ids.length) throw new Error('Pick which controllers should follow the computer\'s sound');
  const port = Number(opts.port) || audio.DEFAULT_PORT;
  if (beforeChange) await beforeChange(ids);
  const results = await Promise.all(ids.map(async id => {
    const dev = store.getDevice(id);
    try { await audio.setRole(dev, 'receive', port); return { id, ok: true }; } catch (e) { return { id, ok: false, error: e.message }; }
  }));
  if (!S.sock) {
    S.sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    S.sock.on('error', e => { S.lastError = e.message; });
    await new Promise(r => S.sock.bind(0, () => { try { S.sock.setMulticastTTL(2); if (process.env.WLED_AUDIO_IFACE) S.sock.setMulticastInterface(process.env.WLED_AUDIO_IFACE); } catch (e) { S.lastError = e.message; } r(); }));
  }
  Object.assign(S, { active: true, mode: 'sync', multicast: !!opts.multicast, ids, port, startedAt: Date.now(), frames: 0, groupId: opts.groupId || null, source: opts.source || null, lastError: null });
  if (opts.groupId) { const g = store.getGroup(opts.groupId); if (g) { g.audioSync = { master: 'pc', port }; store.save(); } }
  return { ...status(), results };
}

function frame(f) {
  if (!S.active) throw new Error('PC audio is not running');
  for (const fn of listeners) { try { fn(f || {}); } catch { /* listener error */ } }
  S.frames++; S.lastFrameAt = Date.now();
  S.last = { smth: f.smth, peak: !!f.peak, fft: f.fft };
  if (S.mode === 'ddp') return { ok: true };
  const pkt = packet(f || {});
  const send = (port, host) => S.sock.send(pkt, port, host, err => { if (err) S.lastError = err.message; });
  // Straight to each controller. WiFi holds multicast back for the next beacon (often 100-300 ms), which shows as lag,
  // so multicast is only added when asked for.
  if (S.multicast && process.env.WLED_AUDIO_NO_MULTICAST !== '1') send(S.port, MCAST);
  const hosts = new Set(S.ids.map(id => store.getDevice(id)).filter(Boolean).map(d => hostOf(d.ip)));
  for (const h of hosts) send(S.port, h);
  return { ok: true };
}

function stop({ groupId } = {}) {
  const was = S.active;
  S.active = false;
  const gid = groupId || S.groupId;
  if (gid) { const g = store.getGroup(gid); if (g?.audioSync?.master === 'pc') { g.audioSync = null; store.save(); } }
  if (S.sock) { try { S.sock.close(); } catch { /* closed */ } S.sock = null; }
  return { stopped: was };
}

function status() {
  const st = store.get();
  return {
    active: S.active, mode: S.mode, multicast: S.multicast, port: S.port, frames: S.frames, source: S.source, lastError: S.lastError,
    receiving: S.active && Date.now() - S.lastFrameAt < 1500, // the capture page is still sending
    targets: S.ids.map(id => ({ id, name: st.devices.find(d => d.id === id)?.name || id })),
    groupId: S.groupId, level: S.last?.smth ?? 0,
  };
}

module.exports = { start, frame, stop, status, packet, onFrame, _S: S };
