// "How is each controller being driven right now?" One place that answers it for the UI:
//  - native:   the controller runs its own WLED effect. The panel only sends a short command when something changes.
//  - streamed: something sends it every pixel, ~30 times a second (DDP / realtime). Heavy on WiFi; the controller's
//              own effect is hidden until the stream stops.
// Sources of streams the panel knows about: Big show (streamed), the panel's ♪ sound effects (they run as a Big show),
// the light mapper. A controller that reports realtime mode while the panel isn't streaming to it is being streamed
// by another app (xLights, Home Assistant, Hyperion...).
const store = require('./store');
const show = require('./show');
const mapper = require('./mapper');
const pcaudio = require('./pcaudio');
const perf = require('./perf');
const backoff = require('./backoff');
const matrix = require('./matrix');

const AUDIO_PPS = 40;          // audio sync packets per second from PC audio
const AUDIO_PKT = 44 + 28;     // payload + IP/UDP headers

function status() {
  const devices = store.get().devices;
  const sh = show.status(), mp = mapper.status(), pa = pcaudio.status();
  const live = perf.liveFlags();
  const out = {};
  for (const d of devices) out[d.id] = { mode: d.online === false ? 'offline' : 'native', by: null, note: null };

  const showName = sh.playlist ? `Playlist "${sh.playlist.name}"` : (sh.opts?.source === 'builtin' && sh.audioEffects?.includes(sh.opts?.effect) ? 'Sound effects (♪)' : 'Big show');
  if (sh.running && sh.run === 'native') {
    for (const n of sh.native) if (out[n.id] && !n.held) Object.assign(out[n.id], { mode: n.ok ? 'native' : out[n.id].mode, by: showName, note: n.ok ? 'running the show itself, kept in step by the panel' : n.error });
  }
  if (sh.running && sh.run === 'stream') {
    for (const t of sh.targets) if (out[t.id] && !t.held) Object.assign(out[t.id], { mode: 'streamed', by: showName, note: `${t.leds} LEDs sent ${sh.fps} times a second` });
  }
  for (const m of matrix.all()) { // a matrix playing a picture or a panel matrix effect
    if (!out[m.id] || m.held) continue;
    const what = m.kind === 'fx' ? `Matrix effect "${m.name}"` : `Picture "${m.name}"`;
    if (m.run === 'native') Object.assign(out[m.id], { mode: 'native', by: what, note: 'a GIF saved on the controller, played by WLED\'s Image effect' });
    else Object.assign(out[m.id], { mode: 'streamed', by: what, note: m.kind === 'fx' ? `${m.leds} pixels sent ${m.fps} times a second` : `${m.leds} pixels sent once per GIF frame` });
  }
  if (mp.active) for (const t of mp.devices) if (out[t.id]) Object.assign(out[t.id], { mode: 'streamed', by: 'Light mapper', note: 'flashing mapping patterns' });
  if (pa.active && pa.mode === 'sync') for (const t of pa.targets) if (out[t.id] && out[t.id].mode === 'native') out[t.id].note = 'its own sound-reactive effect, fed sound by the panel (audio sync)';
  for (const [id, isLive] of Object.entries(live)) {
    if (isLive && out[id] && out[id].mode === 'native' && !(sh.running && sh.run === 'native' && sh.native.some(n => n.id === id && !n.held)))
      Object.assign(out[id], { mode: 'streamed', by: 'another app', note: (backoff.describe(id) ? backoff.describe(id) + ', ' : '') + 'in WLED realtime mode (xLights, FPP, Home Assistant, Hyperion or similar)' });
  }
  // Controllers the panel is giving way on: another app's show is running there and the panel stays out of its way.
  for (const id of backoff.heldIds()) {
    if (!out[id]) continue;
    const what = backoff.describe(id);
    Object.assign(out[id], { mode: 'streamed', by: 'another app', held: true, since: backoff.info(id)?.since || null,
      note: `${what ? what + '. ' : ''}The panel is giving way: no live preview, no status checks beyond one every 15 s, schedules and shows wait until it stops` });
  }

  const vals = Object.values(out);
  const streamed = vals.filter(v => v.mode === 'streamed').length, native = vals.filter(v => v.mode === 'native').length;
  const audioRate = pa.active && pa.mode === 'sync' ? pa.targets.length * AUDIO_PPS * AUDIO_PKT : 0;
  const bytesPerSec = Math.round(sh.bytesPerSec + matrix.streamRate() + audioRate + (mp.active ? mp.total * 3 * 2 : 0));
  return {
    at: Date.now(), devices: out,
    giveWay: backoff.enabled(),
    summary: { streamed, native, held: backoff.heldIds().filter(id => out[id]).length, offline: vals.filter(v => v.mode === 'offline').length, bytesPerSec, load: bytesPerSec > 300e3 ? 'heavy' : bytesPerSec > 20e3 ? 'medium' : 'light' },
    show: sh.running ? { run: sh.run, by: showName, effect: sh.opts?.effect, whyStream: sh.whyStream } : null,
  };
}

module.exports = { status };
