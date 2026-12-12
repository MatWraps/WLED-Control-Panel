// Troubleshooter: turns the health numbers (perf.js), give-way state (backoff.js) and schedule results
// (scheduler.js) into plain-language findings, each with what it means and what to try next.
// Nothing here talks to the controllers itself: it reads what the background checks already collected.
const store = require('./store');
const perf = require('./perf');
const backoff = require('./backoff');
const scheduler = require('./scheduler');

const HOUR = 3600e3, DAY = 24 * HOUR;
const LEVELS = { crit: 0, warn: 1, info: 2 };
const startedAt = () => Date.now() - process.uptime() * 1000;

function fmtTime(ms, now = Date.now()) {
  const tz = scheduler.tzOf();
  const day = t => scheduler.partsIn(t, tz).ymd;
  const time = new Date(ms).toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' });
  return day(ms) === day(now) ? time : new Date(ms).toLocaleDateString('en-US', { timeZone: tz, weekday: 'short' }) + ' ' + time;
}
const ago = ms => { const m = Math.max(1, Math.round((Date.now() - ms) / 60e3)); return m < 90 ? `${m} min` : `${Math.round(m / 60)} h`; };
const avg = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

/** Controllers: not answering, dropping off, weak WiFi, slow, another app streaming, plus the Health screen's other alerts. */
function deviceFindings(d, nameOf, now) {
  const out = [];
  const name = nameOf(d);
  const add = f => out.push({ area: 'controller', device: d.id, subject: name, ...f });
  const r = perf.record(d.id);
  if (!r || !r.samples.length) return out; // not checked yet (just added, or the panel just started)
  const last = r.samples[r.samples.length - 1];
  const hour = r.samples.filter(s => now - s.t < HOUR);
  const seenOnline = r.samples.some(s => !s.offline);

  if (last.offline) {
    const lastOk = [...r.samples].reverse().find(s => !s.offline);
    add({
      key: 'offline', level: 'crit', action: 'scan',
      title: seenOnline ? 'Stopped responding' : 'Hasn\'t answered since the panel started',
      why: lastOk ? `The panel last heard from it at ${fmtTime(lastOk.t, now)} (${ago(lastOk.t)} ago).` : 'The panel hasn\'t been able to reach it at its saved address.',
      steps: [
        'Check that it has power: the small light on the controller board should be on.',
        'If its lights still respond to the WLED app, it may have a new network address. Run Find controllers to look for it again.',
        'Give it a fixed address in your router (a DHCP reservation) so it keeps the same one.',
        'Unplug it for ten seconds and plug it back in.',
      ],
    });
    return out; // the other checks need fresh numbers
  }

  const drops = hour.filter(s => s.offline).length;
  const sig = avg(r.samples.slice(-6).filter(s => !s.offline && s.signal != null).map(s => s.signal));
  const rssi = last.rssi;
  if (drops >= 2) {
    add({
      key: 'drops', level: 'warn',
      title: 'Keeps dropping off the network',
      why: `It didn't answer ${drops} times in the last hour.` + (sig != null && sig < 50 ? ' Its WiFi signal is weak, which is the most likely cause.' : ''),
      steps: [
        'Check its WiFi signal below: a weak signal is the most common cause.',
        'A power supply that is too small can make it restart when the lights get bright. Lower the brightness and see if it stops.',
        'Some routers drop small devices. Turn off "band steering" or give the 2.4 GHz network its own name.',
      ],
    });
  }

  if (sig != null && sig < 50) {
    add({
      key: 'wifi', level: sig < 30 ? 'crit' : 'warn',
      title: sig < 30 ? 'Very weak WiFi signal' : 'Weak WiFi signal',
      why: `Signal ${Math.round(sig)}%${rssi != null ? ` (${rssi} dBm)` : ''}. Below about 50%, changes can be slow, synced effects can stutter and the controller can drop off.`,
      steps: [
        'Move the router or a mesh point closer, or move the controller out of metal boxes and away from brick walls.',
        'In WLED, open Config, then WiFi Setup, and tick "Disable WiFi sleep". It makes the connection steadier.',
        'Use a board with an external antenna or a wired network port for spots WiFi can\'t reach.',
      ],
    });
  }

  const a = perf.assess(d, r);
  if (a.avgFps != null) {
    const target = r.targetFps || 42;
    if (a.avgFps < target * 0.7) {
      add({
        key: 'fps', level: a.avgFps < target * 0.45 ? 'crit' : 'warn',
        title: 'Can\'t keep up with its effect',
        why: `It draws ${Math.round(a.avgFps)} frames a second but is set for ${target}, so animations look choppy.`,
        steps: [
          'Try a lighter effect. 2D and sound-reactive effects are the heaviest.',
          `Spread its ${last.leds} LEDs over more outputs (pins), or move some to another controller.`,
          'In WLED LED Preferences, lower the target frame rate to what it can manage (for example 30).',
        ],
      });
    }
  }

  const held = backoff.held(d.id) ? backoff.info(d.id) : null;
  if (held) {
    add({
      key: 'giveway', level: 'info',
      title: 'Playing a show from another app',
      why: `Another program is sending lights to it (${held.lm || 'realtime'}), for example xLights, Falcon Player or Hyperion. The panel is giving way so the show isn't interrupted. Your changes wait until it stops.`,
      steps: [
        'If you didn\'t expect this, stop the show in the other program or close it.',
        'To let the panel take over anyway, turn off "Give way to other apps" (tap the Giving way chip on Home).',
      ],
    });
  } else if (!backoff.enabled() && last.live && backoff.describe(d.id)) {
    add({
      key: 'fight', level: 'warn',
      title: 'Another app and the panel are both driving it',
      why: 'Another program is streaming to it and "Give way to other apps" is off, so both drive the lights and they can flicker.',
      steps: [
        'Turn "Give way to other apps" back on (tap the Other app playing badge on Home).',
        'Or stop the show in the other program.',
      ],
    });
  }

  // Everything else the Health screen flags (memory, restarts, power limit, storage), with its own advice.
  for (const w of a.warnings) {
    if (w.level === 'info' || /Frame rate|WiFi|Not answering/.test(w.text)) continue;
    add({ key: 'health', level: w.level, title: w.text, why: '', steps: w.tip ? [w.tip] : [], action: 'perf' });
  }
  return out;
}

const idTime = id => { const t = parseInt(String(id).replace(/^sc/, '').slice(0, 8), 36); return Number.isFinite(t) && t > 1.5e12 && t < 4e12 ? t : 0; };

/** The latest time a schedule's start or end should have fired in the last day, with that day's date. */
function lastDue(s, which, now) {
  if (!s[which]) return null;
  const tz = scheduler.tzOf();
  for (let i = 0; i < 2; i++) {
    const p = scheduler.partsIn(now - i * DAY, tz);
    if (!s.days.includes(p.dow)) continue;
    const m = scheduler.triggerMinute(s[which], p.y, p.m, p.d, tz);
    if (m == null) continue;
    const at = scheduler.epochOf(p.y, p.m, p.d, m, tz);
    if (at + scheduler.CATCH_UP_MIN * 60e3 < now && now - at < DAY) return { at, ymd: p.ymd };
  }
  return null;
}

/** Schedules: needs a location, no lights left, last run failed or half failed, didn't run when it should have. */
function scheduleFindings(s, nameOf, now) {
  const out = [];
  const name = nameOf(s);
  const add = f => out.push({ area: 'schedule', schedule: s.id, subject: name, action: 'sched', ...f });
  if (!s.enabled) return out;
  const sunny = [s.start, s.end].some(t => t && t.type !== 'time');
  if (sunny && !scheduler.location()) {
    add({
      key: 'noloc', level: 'crit',
      title: 'Can\'t run: it needs your location',
      why: 'It starts or ends at sunrise, sunset, dawn or dusk, and the panel doesn\'t know where you are, so it never fires.',
      steps: ['Open Schedules and set your location, or copy it from a controller, so the panel can work out the sun times.'],
    });
    return out;
  }
  if (s.action.type === 'scene' && !require('./scenes').get(s.action.sceneId)) {
    add({ key: 'noscene', level: 'crit', title: 'Uses a scene that was deleted', why: 'There is nothing for it to show, so it fails each time.', steps: ['Edit the schedule and pick another scene, or delete it.'] });
    return out;
  }
  if (s.action.type !== 'stopShow' && !scheduler.targetIds(s).length) {
    add({ key: 'notargets', level: 'warn', title: 'Has no lights to control', why: 'The controllers or groups it used were removed from the panel.', steps: ['Edit the schedule and choose which lights it should control.'] });
  }
  const lr = s.lastResult;
  if (lr && now - lr.at < DAY) {
    if (lr.ok === false) {
      add({ key: 'failed', level: 'crit', title: `Failed at ${fmtTime(lr.at, now)}`, why: `The panel tried to run it but got an error: ${lr.error || 'unknown'}.`, steps: ['Open Schedules, check what it does, and press Run now to try it again.'] });
    } else if (lr.failed > 0) {
      add({
        key: 'partial', level: 'warn',
        title: `Only reached some lights at ${fmtTime(lr.at, now)}`,
        why: `${lr.failed} of ${lr.devices} controllers didn't answer when it ran.`,
        steps: ['Check the controllers listed above as not responding.', 'Once they are back, press Run now on the schedule to catch them up.'],
      });
    }
  }
  const since = s.editedAt || idTime(s.id);
  for (const which of ['start', 'end']) {
    const due = lastDue(s, which, now);
    if (!due || due.at < since) continue;
    const ran = s.lastFired?.[which] === due.ymd || (lr && lr.which === which && Math.abs(lr.at - due.at) < 15 * 60e3);
    if (ran) continue;
    const up = startedAt();
    add({
      key: 'missed-' + which, level: 'warn',
      title: which === 'end' ? `Didn't end at ${fmtTime(due.at, now)}` : `Didn't run at ${fmtTime(due.at, now)}`,
      why: up > due.at
        ? `The panel wasn't running then: it started at ${fmtTime(up, now)}. Schedules are run by the panel, so the computer it runs on has to be on.`
        : 'The computer the panel runs on was probably asleep then, so the panel missed it.',
      steps: [
        'Turn off sleep on the computer that runs the panel, or run the panel on an always-on device such as a Raspberry Pi or the Home Assistant add-on.',
        'Press Run now on the schedule if you want that look now.',
      ],
    });
  }
  return out;
}

/**
 * All findings, worst first. nameOf(controller|schedule) picks the name to show (the report uses
 * "Controller 1" instead of real names). Returns { at, findings, counts }.
 */
function diagnose({ nameOf = x => x.name, now = Date.now() } = {}) {
  const st = store.get();
  const findings = [];
  const devs = st.devices;
  const checked = devs.filter(d => perf.record(d.id)?.samples.length);
  const down = checked.filter(d => { const r = perf.record(d.id); return r.samples[r.samples.length - 1].offline; });
  if (checked.length >= 2 && down.length === checked.length) {
    findings.push({
      area: 'panel', key: 'alldown', level: 'crit', action: 'scan',
      title: 'None of your controllers are answering',
      why: 'When every controller stops at once, the problem is usually the network of the computer running the panel, not the lights.',
      steps: [
        'Check that the computer running the panel is still on your home network (not a guest network or a VPN).',
        'Restart your router if other devices are having trouble too.',
        'Run Find controllers once the network is back.',
      ],
    });
  }
  for (const d of devs) findings.push(...deviceFindings(d, nameOf, now));
  for (const s of st.schedules || []) findings.push(...scheduleFindings(s, nameOf, now));
  findings.sort((a, b) => LEVELS[a.level] - LEVELS[b.level]);
  return {
    at: now, findings,
    counts: { controllers: devs.length, answering: checked.length - down.length, checking: devs.length - checked.length, schedules: (st.schedules || []).length, crit: findings.filter(f => f.level === 'crit').length, warn: findings.filter(f => f.level === 'warn').length },
  };
}

module.exports = { diagnose, startedAt, lastDue, fmtTime };
