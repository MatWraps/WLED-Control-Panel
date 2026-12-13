// Audio reactive support via WLED's AudioReactive usermod.
// One controller with a microphone runs in "send" mode and multicasts sound data (239.0.0.1:port, default 11988);
// the others run in "receive" mode and drive their sound-reactive effects from it.
// Config keys (WLED 0.15 usermods/audioreactive): cfg.um.AudioReactive.sync.{mode,port}, mode bit0=send, bit1=receive.
// Runtime on/off: state.AudioReactive.enabled.
const wled = require('./wled');

const MODES = { off: 0, send: 1, receive: 2 };
const DEFAULT_PORT = 11988;

function joinInfo(arr) { return Array.isArray(arr) ? arr.join('').trim() : arr == null ? '' : String(arr); }

async function status(dev) {
  const info = await wled.request(dev.ip, '/json/info');
  const u = info.u || {};
  const supported = Object.prototype.hasOwnProperty.call(u, 'AudioReactive');
  const out = { supported, arch: info.arch, enabled: null, mode: null, role: null, port: null, source: joinInfo(u['Audio Source']), hasMic: null };
  if (!supported) return out;
  try {
    const cfg = await wled.request(dev.ip, '/json/cfg');
    const ar = cfg?.um?.AudioReactive || {};
    out.mode = Number(ar.sync?.mode ?? 0);
    out.port = Number(ar.sync?.port ?? DEFAULT_PORT);
    out.role = out.mode & 1 ? 'send' : out.mode & 2 ? 'receive' : 'off';
  } catch { /* cfg may be locked by a settings PIN */ }
  try {
    const st = await wled.request(dev.ip, '/json/state');
    out.enabled = st.AudioReactive?.on ?? null;
  } catch { /* ignore */ }
  const src = out.source.toLowerCase();
  if (String(info.arch).toLowerCase().includes('8266')) out.hasMic = false;
  else if (src.includes('i2s') || src.includes('adc')) out.hasMic = true;
  else if (src.includes('not initialized')) out.hasMic = false;
  out.receiving = src.includes('receiving');
  out.peak = (/peak\s*(\d+)%/.exec(out.source) || [])[1] ? Number(/peak\s*(\d+)%/.exec(out.source)[1]) : null;
  return out;
}

async function setRole(dev, role, port = DEFAULT_PORT) {
  if (!(role in MODES)) throw new Error(`unknown audio role ${role}`);
  await wled.request(dev.ip, '/json/cfg', { method: 'POST', body: { um: { AudioReactive: { sync: { mode: MODES[role], port } } } } });
  if (role !== 'off') await wled.request(dev.ip, '/json/state', { method: 'POST', body: { AudioReactive: { enabled: true } } });
  return { role, port };
}

// Sound-reactive effects. /json/fxdata metadata has flags in the 4th ';' part: v = volume, f = frequency.
// fxdata is large and slow on an ESP, so give it time; if it still can't be read, fall back to matching the names of
// WLED 0.15's sound-reactive effects. Failures are not cached, so the next try asks again.
const KNOWN_AUDIO_FX = {
  volume: ['Ripple Peak', 'Swirl', 'Waverly', 'Gravcenter', 'Gravcentric', 'Gravimeter', 'Juggles', 'Matripix', 'Midnoise', 'Noisefire', 'Noisemeter', 'Pixelwave', 'Plasmoid', 'Puddlepeak', 'Puddles', 'Pixels'],
  frequency: ['Blurz', 'DJ Light', 'Freqmap', 'Freqmatrix', 'Freqpixels', 'Freqwave', 'Gravfreq', 'Noisemove', 'Rocktaves', 'Waterfall', 'GEQ', 'Funky Plank', 'Akemi'],
};
const fxCache = new Map();
async function audioEffects(dev) {
  const hit = fxCache.get(dev.id);
  if (hit && Date.now() - hit.at < 30 * 60e3) return hit.result;
  let result;
  try {
    const data = await wled.request(dev.ip, '/json/fxdata', { timeout: 10000 });
    if (!Array.isArray(data)) throw new Error('unexpected fxdata');
    const list = data.map((meta, i) => {
      const flags = String(meta || '').split(';')[3] || '';
      return /[vf]/.test(flags) ? { i, kind: flags.includes('f') ? 'frequency' : 'volume' } : null;
    }).filter(Boolean);
    result = { list, source: 'fxdata', total: data.length };
  } catch (e) {
    // Fall back to names.
    let names = [];
    try { names = await wled.request(dev.ip, '/json/eff', { timeout: 8000 }); } catch { /* offline */ }
    const norm = n => String(n).replace(/@.*$/, '').replace(/^2D\s*/i, '').trim().toLowerCase();
    const kindOf = n => (KNOWN_AUDIO_FX.frequency.some(k => k.toLowerCase() === norm(n)) ? 'frequency' : KNOWN_AUDIO_FX.volume.some(k => k.toLowerCase() === norm(n)) ? 'volume' : null);
    const list = (Array.isArray(names) ? names : []).map((n, i) => (kindOf(n) ? { i, kind: kindOf(n) } : null)).filter(Boolean);
    result = { list, source: list.length ? 'names' : 'none', error: e.message, total: names.length || 0 };
    return result; // not cached
  }
  fxCache.set(dev.id, { result, at: Date.now() });
  return result;
}

// A sound source (a controller with a mic and no lights, issue #20): its own audio status plus which of the other
// controllers take its sound. WLED audio sync is multicast, so "listening" means set to receive on the same port.
async function listeners(dev, others) {
  const me = await status(dev);
  const port = me.port ?? DEFAULT_PORT;
  const rows = await Promise.all(others.map(async d => {
    try {
      const st = await status(d);
      return { id: d.id, name: d.name, supported: st.supported, role: st.role, port: st.port, receiving: !!st.receiving };
    } catch (e) { return { id: d.id, name: d.name, offline: true }; }
  }));
  const listening = rows.filter(r => r.role === 'receive' && (r.port ?? DEFAULT_PORT) === port);
  return { me, port, sending: me.role === 'send', listening, others: rows.filter(r => !listening.includes(r)) };
}

module.exports = { status, setRole, audioEffects, listeners, DEFAULT_PORT };
