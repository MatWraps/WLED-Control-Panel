// Music Assistant as a sound source. The panel joins Music Assistant's Sendspin server as a player (it shows up in
// Music Assistant as a speaker, "WLED lights" by default). Music played to it, alone or grouped with other speakers,
// arrives here as timestamped PCM; the panel analyses each slice at the moment it is due to play, so the lights
// follow the music in step with the speakers, and feeds the result into the same path as "This computer" audio
// (lib/pcaudio.js): the panel's own ♪ effects over DDP, or WLED audio sync packets.
//
// Protocol: Sendspin (https://github.com/Sendspin/spec), client-initiated, using the unencrypted hello that Music
// Assistant still accepts from older clients ("Allow legacy clients", on by default in its Sendspin settings).
// Needs Node 22+ for the built-in WebSocket client.
const crypto = require('crypto');
const store = require('./store');
const pcaudio = require('./pcaudio');
const analyser = require('./analyser');

const DEFAULTS = { enabled: false, server: '', name: 'WLED lights', delayMs: 0, autoStart: true, mode: 'ddp', target: 'all', port: 11988, multicast: false, gain: 1, autoGain: true, show: null };
const HEADER = 9; // legacy (unencrypted) audio chunk header: type(1) + timestamp int64 BE (8)
const nowUs = () => Number(process.hrtime.bigint() / 1000n);
let deps = { show: null, mapper: null, beforeChange: null };
const showMod = () => deps.show || require('./show');
const mapperMod = () => deps.mapper || require('./mapper');

const S = {
  ws: null, url: null, connected: false, serverName: null, lastError: null, retryMs: 3000, retryTimer: null, tickTimer: null, timeTimer: null,
  clock: [], offset: null, rtt: null, // offset: serverUs - localUs
  stream: null, chunks: [], volume: 100, muted: false, startedLights: false, stopTimer: null, lastAudioAt: 0, lastFrame: null, an: null, framesSent: 0, group: null,
};

function cfg() {
  const st = store.get();
  st.settings.musicAssistant = { ...DEFAULTS, ...(st.settings.musicAssistant || {}) };
  if (!st.settings.musicAssistant.clientId) { st.settings.musicAssistant.clientId = 'wled-panel-' + crypto.randomBytes(4).toString('hex'); store.save(); }
  return st.settings.musicAssistant;
}

// ---------- finding the server ----------
function discoverServers(ms = 2500) {
  return new Promise(resolve => {
    let Bonjour; try { ({ Bonjour } = require('bonjour-service')); } catch { return resolve([]); }
    let b; try { b = new Bonjour(); } catch { return resolve([]); }
    const found = new Map();
    const br = b.find({ type: 'sendspin-server' }, svc => {
      const ip = (svc.addresses || []).find(a => /^\d+\.\d+\.\d+\.\d+$/.test(a) && !a.startsWith('127.')) || svc.referer?.address;
      if (!ip) return;
      const p = svc.txt?.path || '/sendspin';
      found.set(ip + ':' + svc.port, { url: `ws://${ip}:${svc.port}${p.startsWith('/') ? p : '/' + p}`, name: svc.txt?.name || svc.name });
    });
    setTimeout(() => { try { br.stop(); b.destroy(); } catch { /* ignore */ } resolve([...found.values()]); }, ms);
  });
}
function urlFor(server) {
  let s = String(server || '').trim();
  if (!s) return null;
  if (!/^wss?:\/\//.test(s)) s = 'ws://' + s.replace(/^https?:\/\//, '');
  const u = new URL(s);
  if (!u.port) u.port = '8927';
  if (u.pathname === '/' || !u.pathname) u.pathname = '/sendspin';
  return u.toString();
}
async function candidates() {
  const c = cfg();
  if (c.server) return [{ url: urlFor(c.server), name: c.server }];
  const list = await discoverServers();
  // In the Home Assistant add-on, Music Assistant runs on the same host (both use host networking).
  list.push({ url: 'ws://127.0.0.1:8927/sendspin', name: 'this host' });
  return list;
}

// ---------- connection ----------
function send(type, payload) { try { if (S.ws?.readyState === 1) S.ws.send(JSON.stringify({ type, payload })); } catch (e) { S.lastError = e.message; } }
function sendState() {
  send('client/state', {
    state: 'synchronized',
    player: { volume: S.volume, muted: S.muted, static_delay_ms: 0, required_lead_time_ms: 150, min_buffer_ms: 300, supported_commands: ['volume', 'mute'] },
  });
}
function hello() {
  const c = cfg();
  send('client/hello', {
    client_id: c.clientId, name: c.name || DEFAULTS.name, version: 1,
    device_info: { product_name: 'WLED Control Panel', manufacturer: 'WLED Control Panel', software_version: require('../package.json').version },
    supported_roles: ['player@v1'],
    'player@v1_support': {
      // Plain PCM only: the panel only needs the samples, and it saves decoding FLAC/Opus.
      supported_formats: [
        { codec: 'pcm', channels: 2, sample_rate: 48000, bit_depth: 16 },
        { codec: 'pcm', channels: 2, sample_rate: 44100, bit_depth: 16 },
        { codec: 'pcm', channels: 1, sample_rate: 48000, bit_depth: 16 },
      ],
      buffer_capacity: 2_000_000,
      supported_commands: ['volume', 'mute'],
    },
  });
}
function syncClock() { send('client/time', { client_transmitted: nowUs() }); }
function onTime(p) {
  const t4 = nowUs(), t1 = Number(p.client_transmitted), t2 = Number(p.server_received), t3 = Number(p.server_transmitted);
  if (![t1, t2, t3].every(Number.isFinite)) return;
  const rtt = (t4 - t1) - (t3 - t2), off = ((t2 - t1) + (t3 - t4)) / 2;
  S.clock.push({ rtt, off, at: t4 });
  if (S.clock.length > 12) S.clock.shift();
  // Use the sample with the shortest round trip: it has the least network noise in it.
  const best = S.clock.reduce((a, b) => (b.rtt < a.rtt ? b : a));
  S.offset = S.offset == null ? best.off : S.offset * 0.8 + best.off * 0.2;
  S.rtt = best.rtt;
}

async function connect() {
  clearTimeout(S.retryTimer);
  const c = cfg();
  if (!c.enabled || S.ws) return;
  if (typeof WebSocket === 'undefined') { S.lastError = 'This needs Node.js 22 or newer (built-in WebSocket).'; return; }
  const list = await candidates();
  for (const cand of list) {
    if (!cfg().enabled || S.ws) return;
    const ok = await tryConnect(cand.url).catch(e => { S.lastError = `${cand.name}: ${e.message}`; return false; });
    if (ok) { S.retryMs = 3000; return; }
  }
  if (!S.lastError) S.lastError = 'No Music Assistant server found. Enter its address (e.g. 192.168.1.20).';
  scheduleRetry();
}
function scheduleRetry() {
  clearTimeout(S.retryTimer);
  if (!cfg().enabled) return;
  S.retryTimer = setTimeout(connect, S.retryMs);
  S.retryMs = Math.min(60000, S.retryMs * 2);
}

function tryConnect(url) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    const fail = msg => { if (!settled) { settled = true; try { ws.close(); } catch { /* closed */ } reject(new Error(msg)); } };
    const timer = setTimeout(() => fail('no answer'), 5000);
    ws.onopen = () => { S.ws = ws; S.url = url; hello(); };
    ws.onerror = () => fail('could not connect');
    ws.onclose = () => {
      clearTimeout(timer);
      if (S.ws === ws) { teardown(); S.lastError = S.lastError || 'Music Assistant closed the connection'; scheduleRetry(); }
      fail('connection closed');
    };
    ws.onmessage = ev => {
      if (typeof ev.data === 'string') {
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        if (m.type === 'server/hello' && !settled) {
          settled = true; clearTimeout(timer);
          S.connected = true; S.serverName = m.payload?.name || url; S.lastError = null;
          sendState();
          for (let i = 0; i < 5; i++) setTimeout(syncClock, i * 150);
          S.timeTimer = setInterval(syncClock, 2000);
          S.tickTimer = setInterval(tick, 20);
          resolve(true);
        } else if (m.type === 'server/error') fail(m.payload?.message || m.payload?.reason || 'refused');
        else onMessage(m);
      } else onBinary(Buffer.from(ev.data));
    };
  });
}

function teardown() {
  clearInterval(S.timeTimer); clearInterval(S.tickTimer);
  const ws = S.ws;
  Object.assign(S, { ws: null, connected: false, stream: null, chunks: [], clock: [], offset: null });
  if (ws) { try { ws.close(); } catch { /* closed */ } }
  endOfMusic();
}

function onMessage(m) {
  const p = m.payload || {};
  switch (m.type) {
    case 'server/time': return onTime(p);
    case 'stream/start':
      if (p.player) {
        if (p.player.codec !== 'pcm') { S.lastError = `Music Assistant sent ${p.player.codec}; the panel needs PCM`; S.stream = null; return; }
        S.stream = { rate: p.player.sample_rate, channels: p.player.channels, bits: p.player.bit_depth };
        S.chunks = []; S.an = analyser.create({ gain: cfg().gain, autoGain: cfg().autoGain });
        S.lastAudioAt = Date.now();
        startOfMusic();
      }
      return;
    case 'stream/clear': S.chunks = []; return;
    case 'stream/end': S.stream = null; S.chunks = []; endOfMusic(); return;
    case 'server/command': {
      const pl = p.player || {};
      if (pl.command === 'volume' && Number.isFinite(pl.volume)) S.volume = Math.max(0, Math.min(100, pl.volume));
      if (pl.command === 'mute') S.muted = !!pl.mute;
      sendState();
      return;
    }
    case 'group/update':
      S.group = { ...(S.group || {}), ...p };
      // Music Assistant may say "stopped"/"paused" here before (or instead of) ending the stream.
      if (p.playback_state && p.playback_state !== 'playing' && S.stream) endOfMusic();
      return;
    default:
  }
}

// ---------- audio ----------
function onBinary(buf) {
  if (buf[0] !== 4 || !S.stream || buf.length <= HEADER || S.offset == null) return;
  const ts = Number(buf.readBigInt64BE(1));
  const { channels, bits } = S.stream, bps = bits / 8, frame = bps * channels;
  const n = Math.floor((buf.length - HEADER) / frame);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) {
      const o = HEADER + i * frame + c * bps;
      sum += bits === 16 ? buf.readInt16LE(o) / 32768 : bits === 24 ? buf.readIntLE(o, 3) / 8388608 : buf.readInt32LE(o) / 2147483648;
    }
    out[i] = sum / channels;
  }
  S.chunks.push({ t: ts - S.offset, samples: out }); // local µs when the first sample plays on the speakers
  if (S.chunks.length > 600) S.chunks.splice(0, S.chunks.length - 600);
  const wasQuiet = Date.now() - S.lastAudioAt > 5000;
  S.lastAudioAt = Date.now();
  if (wasQuiet && !S.startedLights) startOfMusic();
}

// The FFT window of samples that end at local time T (µs), or null if that audio has not arrived.
function windowAt(T) {
  const rate = S.stream.rate, N = analyser.FFT_SIZE, out = new Float32Array(N);
  let have = 0;
  for (let ci = S.chunks.length - 1; ci >= 0 && have < N; ci--) {
    const ch = S.chunks[ci];
    if (ch.t > T) continue;
    const upto = Math.min(ch.samples.length, Math.floor(((T - ch.t) * rate) / 1e6));
    for (let i = upto - 1; i >= 0 && have < N; i--) out[N - 1 - have++] = ch.samples[i];
  }
  // Forget audio that has finished playing.
  const keepFrom = T - 500_000;
  while (S.chunks.length > 1 && S.chunks[1].t < keepFrom) S.chunks.shift();
  return have >= N / 2 ? out : null;
}

function tick() {
  if (!S.stream || !S.an) return;
  // No audio for a while (stopped without a stream/end): treat it as the end of the music.
  if (S.lastAudioAt && Date.now() - S.lastAudioAt > 5000 && !S.stopTimer) endOfMusic();
  const T = nowUs() + (Number(cfg().delayMs) || 0) * -1000; // a positive delay shows the lights later
  const win = windowAt(T);
  const f = !win || S.muted || S.volume === 0 ? S.an.silence() : S.an.analyse(win, S.stream.rate);
  S.lastFrame = f;
  const st = pcaudio.status();
  if (st.active && st.source === 'music-assistant') { try { pcaudio.frame(f); S.framesSent++; } catch { /* stopped meanwhile */ } }
}

// ---------- starting and stopping the lights with the music ----------
function targetOpts(c) { return c.target === 'all' || !c.target ? { all: true } : { groupId: String(c.target).replace(/^g:/, '') }; }
async function startLights() {
  const c = cfg();
  const st = pcaudio.status();
  if (st.active && st.source !== 'music-assistant') return; // the computer's own sound is driving the lights
  if (st.active) return;
  if (c.mode === 'ddp') {
    await pcaudio.start({ mode: 'ddp', source: 'music-assistant' });
    if (mapperMod().status().active) mapperMod().stop();
    try { await showMod().start(c.show || { source: 'builtin', effect: 'snd-spectrum', intensity: 0.5, speed: 1, brightness: 0.85 }); }
    catch (e) { pcaudio.stop(); throw e; }
  } else {
    await pcaudio.start({ ...targetOpts(c), port: c.port, multicast: c.multicast, source: 'music-assistant' }, { beforeChange: deps.beforeChange });
  }
  S.startedLights = true;
}
function stopLights() {
  if (!S.startedLights) return;
  S.startedLights = false;
  const st = pcaudio.status();
  if (st.active && st.source === 'music-assistant') {
    const wasDdp = st.mode === 'ddp';
    pcaudio.stop();
    if (wasDdp) { try { showMod().stop(); } catch { /* not running */ } }
  }
}
function startOfMusic() {
  clearTimeout(S.stopTimer); S.stopTimer = null;
  if (!cfg().autoStart) return;
  startLights().catch(e => { S.lastError = 'Could not start the lights: ' + e.message; });
}
function endOfMusic() {
  clearTimeout(S.stopTimer);
  // Wait a little: a pause or the next track usually starts a new stream right away.
  const at = S.lastAudioAt;
  S.stopTimer = setTimeout(() => { S.stopTimer = null; if (!S.stream || S.lastAudioAt === at) stopLights(); }, 8000);
}

// ---------- public ----------
function init(d) { deps = { ...deps, ...d }; if (cfg().enabled) connect(); }
function configure(body = {}) {
  const c = cfg();
  const keys = ['enabled', 'server', 'name', 'delayMs', 'autoStart', 'mode', 'target', 'port', 'multicast', 'gain', 'autoGain', 'show'];
  const before = { enabled: c.enabled, server: c.server, name: c.name };
  for (const k of keys) if (k in body) c[k] = body[k];
  c.delayMs = Math.max(-2000, Math.min(2000, Number(c.delayMs) || 0));
  c.name = String(c.name || DEFAULTS.name).slice(0, 60);
  c.server = String(c.server || '').trim();
  store.save();
  if (S.an) Object.assign(S.an.state, { gain: Number(c.gain) || 1, autoGain: c.autoGain !== false });
  if (before.enabled !== c.enabled || before.server !== c.server || before.name !== c.name) {
    if (S.ws) { teardown(); }
    stopLights();
    S.lastError = null; S.retryMs = 3000;
    if (c.enabled) connect();
  }
  return status();
}
function status() {
  const c = cfg();
  return {
    config: { ...c, clientId: undefined },
    connected: S.connected, server: S.serverName, url: S.url, lastError: S.lastError,
    playing: !!S.stream && Date.now() - S.lastAudioAt < 3000, lightsOn: S.startedLights && pcaudio.status().active,
    needRestart: S.startedLights ? pcaudio.status().needRestart : [],
    clockRttMs: S.rtt != null ? Math.round(S.rtt / 100) / 10 : null,
    level: S.lastFrame?.smth ?? 0, fft: S.lastFrame?.fft || null, volume: S.volume, muted: S.muted,
    nodeOk: typeof WebSocket !== 'undefined',
  };
}
async function startNow() { await startLights(); return status(); }
function stopNow() { stopLights(); return status(); }

module.exports = { init, configure, status, startNow, stopNow, discoverServers, urlFor, _S: S };
