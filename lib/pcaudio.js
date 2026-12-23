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
const S = { mode: 'sync', multicast: false, active: false, ids: [], port: audio.DEFAULT_PORT, sock: null, frames: 0, lastFrameAt: 0, startedAt: 0, last: null, source: null, lastError: null, groupId: null, needRestart: new Set(), checkTimer: null, restoring: null };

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
  if (S.restoring) await S.restoring; // the last stop is still putting lights back
  if (beforeChange) await beforeChange(ids);
  const results = await Promise.all(ids.map(async id => {
    const dev = store.getDevice(id);
    try { await remember(dev); await audio.setRole(dev, 'receive', port); return { id, ok: true }; } catch (e) { return { id, ok: false, error: e.message }; }
  }));
  S.needRestart = new Set();
  clearTimeout(S.checkTimer);
  scheduleCheck(results.filter(r => r.ok).map(r => r.id));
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

// ---------- giving each light its own setting back (issue #29) ----------
// Before a light is switched to receive, its sync mode is kept in the config (store.audioPrev), so it can be put back
// when the sound stops, even after a panel restart in between.
function prevModes() { const st = store.get(); st.audioPrev ||= {}; return st.audioPrev; }
async function remember(dev) {
  const prev = prevModes();
  if (prev[dev.id]) return; // already borrowed: keep the light's own setting, not our "receive"
  let st;
  try { st = await audio.status(dev); } catch { return; }
  if (!st.supported || st.mode == null) return; // no AudioReactive, or its settings are locked by a PIN
  prev[dev.id] = { mode: st.mode, port: st.port ?? audio.DEFAULT_PORT, hasMic: st.hasMic };
  store.save();
}
// Lights that still say "(unconnected)" 20 s after the switch may need a restart to hear anything. WLED retries opening
// its listener every 15 s, so asking sooner would warn about lights that are about to work. While a light is on the
// list it is checked again, so the warning goes away if it connects by itself.
const CHECK_MS = 20000;
function scheduleCheck(ids) {
  const list = S.needRestart; // a new start or a stop makes a new list, which ends this round
  S.checkTimer = setTimeout(async () => {
    await Promise.all(ids.map(async id => {
      const dev = store.getDevice(id);
      if (!dev) { list.delete(id); return; }
      try { if ((await audio.status(dev)).unconnected) list.add(id); else list.delete(id); } catch { /* offline */ }
    }));
    if (S.active && S.needRestart === list && list.size) scheduleCheck([...list]);
  }, Number(process.env.WLED_AUDIO_CHECK_MS) || CHECK_MS);
}
async function restoreAll() {
  const prev = prevModes();
  const ids = Object.keys(prev);
  if (!ids.length) return [];
  // Ports that other controllers (not being put back) listen on: a light going to Send there would be heard by them.
  let listenPorts = null;
  const portsListened = async () => {
    if (listenPorts) return listenPorts;
    const others = store.lights().concat(store.get().devices.filter(d => store.isSound(d.id))).filter(d => !prev[d.id]);
    const sts = await Promise.all(others.map(d => audio.status(d).catch(() => null)));
    listenPorts = new Set(sts.filter(st => st?.role === 'receive').map(st => st.port ?? audio.DEFAULT_PORT));
    return listenPorts;
  };
  const results = [];
  for (const id of ids) {
    const p = prev[id], dev = store.getDevice(id);
    if (!dev) { delete prev[id]; continue; }
    const othersListen = Number(p.mode) === 0 && p.hasMic === true ? (await portsListened()).has(p.port) : false;
    const mode = audio.restoreMode(p, { othersListen });
    try { await audio.setMode(dev, mode, p.port); delete prev[id]; results.push({ id, ok: true, mode }); }
    catch (e) { results.push({ id, ok: false, error: e.message }); } // kept: tried again on the next stop or start-up
  }
  store.save();
  return results;
}
function chainRestore(after) {
  const p = after.then(restoreAll).catch(e => { S.lastError = e.message; return []; }).finally(() => { if (S.restoring === p) S.restoring = null; });
  S.restoring = p;
  return p;
}
// Puts back lights left on receive by a panel that stopped mid-song (called at start-up).
function restoreLeftover() {
  if (S.active || S.restoring || !Object.keys(prevModes()).length) return Promise.resolve([]);
  return chainRestore(Promise.resolve());
}

function stop({ groupId } = {}) {
  const was = S.active;
  S.active = false;
  clearTimeout(S.checkTimer); S.needRestart = new Set();
  if (was && S.mode === 'sync') {
    chainRestore(S.restoring || Promise.resolve());
  }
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
    needRestart: [...S.needRestart].map(id => ({ id, name: st.devices.find(d => d.id === id)?.name || id })),
  };
}

function restarted(id) { S.needRestart.delete(id); }
function idle() { return S.restoring || Promise.resolve([]); }

module.exports = { start, frame, stop, status, packet, onFrame, restoreLeftover, restarted, idle, _S: S };
