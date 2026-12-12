// "Copy details for a bug report": a plain-text summary of the panel, its controllers, schedules and what the
// troubleshooter found. Always in English (it goes to the developer), and private by default: no IP or MAC
// addresses, no passwords, no location, no Home Assistant or MQTT details. Controllers and schedules are
// "Controller 1", "Schedule 1"... unless the user ticks "include names".
// (Kept out of the translation files on purpose: see SKIP_LIB in tools/i18n-extract.js.)
const os = require('os');
const store = require('./store');
const perf = require('./perf');
const backoff = require('./backoff');
const scheduler = require('./scheduler');
const { diagnose, startedAt } = require('./diagnose');

const dur = ms => { const m = Math.floor(ms / 60e3), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60); return d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : `${m % 60}m`; };
// Anything that still looks like an address after the names are swapped out is masked too.
const scrub = t => String(t)
  .replace(/\b\d{1,3}(\.\d{1,3}){3}(:\d+)?\b/g, '[address]')
  .replace(/\b[0-9a-f]{2}([:-][0-9a-f]{2}){5}\b/gi, '[mac]')
  .replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, '[email]');

function trigger(t) {
  if (!t) return 'none';
  if (t.type === 'time') return t.time;
  return t.type + (t.offset ? ` ${t.offset > 0 ? '+' : ''}${t.offset} min` : '');
}

function build({ names = false } = {}) {
  const st = store.get();
  const pkg = require('../package.json');
  const devIdx = new Map(st.devices.map((d, i) => [d.id, i + 1]));
  const schIdx = new Map((st.schedules || []).map((s, i) => [s.id, i + 1]));
  const nameOf = x => (names ? x.name : devIdx.has(x.id) ? `Controller ${devIdx.get(x.id)}` : `Schedule ${schIdx.get(x.id)}`);
  const dx = diagnose({ nameOf });
  let install = 'unknown';
  try { install = require('./updater').installInfo().kind; } catch { /* keep unknown */ }
  const s = st.settings || {};
  const L = [];
  L.push('WLED Control Panel diagnostics');
  L.push(`Generated: ${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}`);
  L.push(`Panel ${pkg.version} (${install}) · Node ${process.version} · ${os.platform()} ${os.arch()} · running for ${dur(Date.now() - startedAt())}`);
  L.push(`Controllers: ${st.devices.length} (${dx.counts.answering} answering${dx.counts.checking ? `, ${dx.counts.checking} not checked yet` : ''}) · Groups: ${(st.groups || []).length} · Schedules: ${(st.schedules || []).length}`);
  L.push(`Give way to other apps: ${backoff.enabled() ? 'on' : 'off'} · Location for sun times: ${scheduler.location() ? 'set' : 'not set'} · Password: ${process.env.WLED_PANEL_PASSWORD || (s.auth?.enabled && s.auth?.hash) ? 'on' : 'off'}`);
  L.push('');
  L.push(`Problems found: ${dx.findings.length}`);
  for (const f of dx.findings) L.push(`- [${f.level}] ${f.subject ? f.subject + ': ' : ''}${f.title}${f.why ? ' — ' + f.why : ''}`);
  L.push('');
  L.push('Controllers:');
  for (const d of st.devices) {
    const r = perf.record(d.id), last = r?.samples[r.samples.length - 1];
    const bits = [];
    if (r?.info) bits.push(r.info.arch || '?', 'WLED ' + (r.info.ver || '?'));
    if (!last) bits.push('not checked yet');
    else if (last.offline) bits.push(`not answering for ${dur(Date.now() - (r.offlineSince || last.t))}`);
    else {
      bits.push(`${last.leds} LEDs`);
      if (last.signal != null) bits.push(`WiFi ${last.signal}% (${last.rssi} dBm, ch ${last.channel ?? '?'})`);
      if (last.heap != null) bits.push(`memory ${Math.round(last.heap / 1024)} KB free`);
      const a = perf.assess(d, r);
      bits.push(a.avgFps != null ? `${Math.round(a.avgFps)}/${r.targetFps || 42} FPS` : `frame rate: ${a.fpsMode || '?'}`);
      if (last.maxpwr) bits.push(`power ${(last.pwr / 1000).toFixed(1)}/${(last.maxpwr / 1000).toFixed(1)} A`);
      if (last.uptime != null) bits.push(`up ${dur(last.uptime * 1000)}`);
      if (last.live) bits.push(`streamed (${last.lm || 'realtime'}${backoff.held(d.id) ? ', panel giving way' : ''})`);
    }
    const hour = (r?.samples || []).filter(x => Date.now() - x.t < 3600e3);
    const drops = hour.filter(x => x.offline).length;
    if (drops) bits.push(`no answer ${drops}x in the last hour`);
    if (r?.reboots.length) bits.push(`${r.reboots.length} restart(s) seen`);
    L.push(`- ${nameOf(d)}: ${bits.join(' · ')}`);
  }
  if ((st.schedules || []).length) {
    L.push('');
    L.push('Schedules:');
    for (const sc of st.schedules) {
      const lr = sc.lastResult;
      const res = lr ? `last ${lr.which} ${lr.manual ? '(run by hand) ' : ''}${lr.ok === false ? 'failed: ' + lr.error : `ok, ${lr.devices - (lr.failed || 0)}/${lr.devices} controllers`}, ${dur(Date.now() - lr.at)} ago` : 'not run yet';
      const tg = sc.targets.scene ? "scene's lights" : sc.targets.all ? 'all' : `${(sc.targets.devices || []).length} controller(s), ${(sc.targets.groups || []).length} group(s)`;
      L.push(`- ${nameOf(sc)}: ${sc.enabled ? '' : '(off) '}${trigger(sc.start)} -> ${trigger(sc.end)} · days ${sc.days.join('')} · ${sc.action.type} · targets ${tg} · ${res}`);
    }
  }
  return scrub(L.join('\n'));
}

// A "new issue" link for the panel's GitHub repo, with the bug-report layout and the report filled in when it
// fits in a link (browsers and GitHub cut very long ones); otherwise the user pastes the copied text.
const ISSUES = 'https://github.com/MatWraps/WLED-Control-Panel/issues/new';
function issueUrl(text) {
  const head = '**What happened**\n\n\n**What you expected**\n\n\n**Diagnostics** (from Troubleshoot in the panel)\n';
  const url = body => `${ISSUES}?labels=bug&body=${encodeURIComponent(body)}`;
  const full = url(head + '```\n' + text + '\n```\n');
  return full.length < 7500 ? full : url(head + '(paste the details copied from Troubleshoot here)\n');
}

module.exports = { build, scrub, issueUrl };
