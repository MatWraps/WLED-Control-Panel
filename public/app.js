// WLED Panel front end. Plain JS, no build step. All URLs are relative so it works behind a proxy/ingress.
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
};

async function api(path, opts = {}) {
  const res = await fetch('api/' + path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

let toastTimer;
function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (err ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 3200);
}

const rgbCss = c => (c && c.length >= 3 ? `rgb(${c[0]},${c[1]},${c[2]})` : '#000');
const toHex = c => '#' + c.slice(0, 3).map(v => v.toString(16).padStart(2, '0')).join('');
const fromHex = h => { const m = /^#?([0-9a-f]{6})$/i.exec(h.trim()); if (!m) return null; const n = parseInt(m[1], 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const isBlack = c => !c || (c[0] + c[1] + c[2] + (c[3] || 0)) === 0;

// Throttle per key so slider drags send at most ~8 requests/sec, always ending with the last value.
const throttles = new Map();
function throttled(key, fn, ms = 120) {
  const t = throttles.get(key) || { last: 0, timer: null, fn: null };
  t.fn = fn;
  const now = Date.now();
  clearTimeout(t.timer);
  if (now - t.last >= ms) { t.last = now; fn(); }
  else t.timer = setTimeout(() => { t.last = Date.now(); t.fn(); }, ms - (now - t.last));
  throttles.set(key, t);
}

// ---------- App state ----------
const S = {
  devices: [], groups: [], states: new Map(),
  cur: null, // { type: 'device'|'group', id, full: {state, info, effects, palettes}, seg: 'all'|number }
  slot: 0, lastInteract: 0, suggestions: null,
  drive: null, // from api/drive: is each controller running its own effect (native) or being streamed?
};

// A sound source: a controller with a microphone and no lights that only sends sound to the others (issue #20).
// It gets a simple card and is left out of everything that drives lights.
const isSound = d => (typeof d === 'string' ? S.devices.find(x => x.id === d) : d)?.role === 'sound';
const lightDevices = () => S.devices.filter(d => !isSound(d));
S.listeners = new Map(); // sound source id -> { at, data } from api/devices/:id/listeners

async function loadAll() {
  [S.devices, S.groups] = await Promise.all([api('devices'), api('groups')]);
  renderHome();
  refreshStates();
}

async function refreshStates() {
  refreshDrive();
  await Promise.all(S.devices.map(async d => {
    try { S.states.set(d.id, await api(`devices/${d.id}/state`)); d.online = true; }
    catch { d.online = false; }
  }));
  renderHome();
  loadListeners();
}

// Who is listening to each sound source. Asks every controller, so at most every 30 s.
async function loadListeners(force) {
  const due = S.devices.filter(d => isSound(d) && d.online !== false && (force || Date.now() - (S.listeners.get(d.id)?.at || 0) > 30e3));
  if (!due.length) return;
  await Promise.all(due.map(async d => {
    try { S.listeners.set(d.id, { at: Date.now(), data: await api(`devices/${d.id}/listeners`) }); }
    catch (e) { S.listeners.set(d.id, { at: Date.now(), error: e.message }); }
  }));
  if (!S.cur) renderHome();
  else if (S.cur.type === 'device' && due.some(d => d.id === S.cur.id)) renderSoundRole(S.devices.find(d => d.id === S.cur.id));
}

// ---------- Native vs streamed ----------
// Native: the controller runs its own WLED effect; the panel only sends a short command when something changes.
// Streamed: something sends it every pixel ~30 times a second (Big show, ♪ sound effects, the mapper, or another app).
const DRIVE = {
  native: { icon: '⚡', word: 'Native', tip: 'Runs its own effect. The panel only sends a short command when you change something, so it is light on WiFi.' },
  streamed: { icon: '📡', word: 'Streamed', tip: 'Being sent every pixel about 30 times a second. Heavy on WiFi, and its own effect is hidden until the stream stops.' },
  mixed: { icon: '🔀', word: 'Mixed', tip: 'Some controllers run their own effect, some are being streamed.' },
};
async function refreshDrive() {
  try { S.drive = await api('drive'); } catch { return; }
  renderDriveChip();
  if (S.cur) renderDriveNote();
  else {
    $$('[data-drv]').forEach(b => { const n = driveBadge(b.dataset.drv.split(',')); if (n) b.replaceWith(n); else b.remove(); });
  }
}
const fmtRate = b => (b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB/s' : b >= 1e3 ? Math.round(b / 1e3) + ' KB/s' : Math.round(b) + ' B/s');
function driveOf(ids) {
  const ds = ids.map(id => S.drive?.devices?.[id]).filter(x => x && x.mode !== 'offline');
  if (!ds.length) return null;
  const st = ds.filter(x => x.mode === 'streamed').length;
  return st === 0 ? 'native' : st === ds.length ? 'streamed' : 'mixed';
}
const allHeld = ids => ids.length > 0 && ids.every(id => S.drive?.devices?.[id]?.held);
function driveBadge(ids) {
  const m = driveOf(ids);
  const one = ids.length === 1 ? S.drive?.devices?.[ids[0]] : null;
  if (!m) return el('span', { 'data-drv': ids.join(','), hidden: true });
  if (allHeld(ids)) return el('span', { class: 'drv held', title: 'Another app (xLights, FPP or similar) is playing a show here' + (one?.note ? ': ' + one.note : '') + '.', 'data-drv': ids.join(',') }, '🎬 Other app playing');
  const tip = DRIVE[m].tip + (one?.by ? ` (${one.by}${one.note ? ': ' + one.note : ''})` : '');
  return el('span', { class: 'drv ' + m, title: tip, 'data-drv': ids.join(',') }, DRIVE[m].icon + ' ' + DRIVE[m].word + (m === 'streamed' && one?.by ? ' · ' + one.by : ''));
}
function renderDriveChip() {
  const c = $('#driveChip'), sm = S.drive?.summary;
  if (!c || !sm) return;
  const total = sm.streamed + sm.native;
  c.className = 'drive-chip' + (sm.streamed ? ' streamed' : '') + (sm.load === 'heavy' ? ' heavy' : '') + (sm.held ? ' held' : '');
  c.textContent = sm.held
    ? `🎬 Giving way to another app on ${sm.held} of ${total}`
    : sm.streamed
    ? `📡 Streaming to ${sm.streamed} of ${total} · ${fmtRate(sm.bytesPerSec)}`
    : `⚡ All native · WiFi light`;
}
function renderDriveNote() {
  const box = $('#driveNote');
  if (!S.cur || !S.drive || (S.cur.type === 'device' && isSound(S.cur.id))) return box.classList.add('hidden'); // a sound source has no lights to drive
  const ids = S.cur.type === 'device' ? [S.cur.id] : (S.groups.find(g => g.id === S.cur.id)?.members || []);
  const m = driveOf(ids);
  if (!m) return box.classList.add('hidden');
  if (allHeld(ids)) {
    const one = S.drive.devices[ids[0]];
    box.className = 'drive-note streamed held';
    return box.replaceChildren(el('b', {}, '🎬 Another app is playing a show here. '),
      `${ids.length === 1 && one?.note ? one.note.split('. ')[0] + '. ' : ''}The panel is giving way so that show runs smoothly: the live preview is off, it checks in only every 15 s, and schedules and Big shows wait. Everything comes back by itself about 30 s after the other app stops.`);
  }
  const streamedBy = [...new Set(ids.map(id => S.drive.devices[id]).filter(x => x?.mode === 'streamed').map(x => x.by))];
  const ours = streamedBy.some(b => b && b !== 'another app');
  let text;
  if (m === 'native') {
    const by = S.drive.devices[ids[0]]?.by;
    text = [el('b', {}, '⚡ Native. '), S.cur.type === 'device' ? 'This controller runs its own effect' : 'Every controller here runs its own effect', by ? ` (from ${by}). ` : '. ', 'The panel only sends a short command when you change something.'];
  } else {
    text = [el('b', {}, m === 'mixed' ? '🔀 Partly streamed. ' : '📡 Streamed. '), `${streamedBy.join(', ')} is sending ${m === 'mixed' ? 'some of these controllers' : S.cur.type === 'device' ? 'this controller' : 'these controllers'} every pixel, so changes you make here won't show until it stops.`,
      ours ? el('button', { class: 'btn ghost', onclick: async () => { await api('show/stop', { method: 'POST', body: {} }).catch(() => {}); await api('mapper/stop', { method: 'POST', body: {} }).catch(() => {}); for (const id of ids) if (/^(Picture|Matrix effect)/.test(S.drive.devices[id]?.by || '') && S.drive.devices[id].mode === 'streamed') await api(`matrix/${id}/stop`, { method: 'POST', body: {} }).catch(() => {}); window.PanelMatrix?.state.d && window.PanelMatrix.state.devId && ids.includes(window.PanelMatrix.state.devId) && (window.PanelMatrix.state.d.playing = null, window.PanelMatrix.render()); window.PanelLayout?.refreshShow?.().catch(() => {}); refreshDrive(); } }, 'Stop the stream') : ' Turn it off in the other app.'];
  }
  box.className = 'drive-note' + (m === 'native' ? '' : ' streamed');
  box.replaceChildren(...text);
}
$('#driveChip')?.addEventListener('click', async () => {
  await refreshDrive();
  const D = S.drive; if (!D) return;
  const rows = S.devices.map(d => {
    const x = D.devices[d.id] || { mode: 'offline' };
    const badge = x.mode === 'offline' ? el('span', { class: 'drv' }, 'offline') : x.held ? el('span', { class: 'drv held' }, '🎬 Giving way') : el('span', { class: 'drv ' + x.mode }, DRIVE[x.mode].icon + ' ' + DRIVE[x.mode].word);
    return el('div', {}, badge, el('b', {}, d.name), x.by || x.note ? el('span', { class: 'sub' }, [x.by, x.note].filter(Boolean).join(': ')) : null);
  });
  await dialog('How your lights are driven', [
    el('p', { class: 'hint' }, el('b', {}, '⚡ Native: '), DRIVE.native.tip, ' Lights keep going if the panel is off.'),
    el('p', { class: 'hint' }, el('b', {}, '📡 Streamed: '), DRIVE.streamed.tip, ' Needed for effects that flow across the whole house, your own Create effects and the ♪ sound effects.'),
    el('div', { class: 'drive-list' }, rows),
    el('label', { class: 'hint giveway' }, el('input', { type: 'checkbox', checked: D.giveWay !== false, onchange: async e => {
      try { await api('giveway', { method: 'PUT', body: { enabled: e.target.checked } }); toast(e.target.checked ? 'The panel will give way to xLights, FPP and other apps' : 'Giving way is off'); refreshDrive(); }
      catch (err) { toast(err.message, true); }
    } }), ' ', el('span', {}, el('b', {}, 'Give way to other apps. '), 'When xLights, Falcon Player or another app streams to a controller, the panel stops its live preview, status checks, schedules and shows there until it stops, so that show doesn\'t lag. Recommended.')),
    el('p', { class: 'hint' }, `Network use by the panel right now: about ${fmtRate(D.summary.bytesPerSec)}${D.summary.load === 'heavy' ? ' (heavy: if lights stutter, run Big show on "⚡ Each controller")' : ''}.`),
  ], 'Done');
});
setInterval(() => { if (!document.hidden && S.cur) refreshDrive(); }, 5000);

// ---------- Home ----------
function deviceColors(st) {
  const seg = st?.seg?.[0];
  return (seg?.col || []).filter(c => !isBlack(c));
}

function renderHome() {
  const devWrap = $('#devices'), grpWrap = $('#groups');
  devWrap.replaceChildren(...S.devices.map(deviceCard));
  grpWrap.replaceChildren(...S.groups.map(groupCard));
  $('#devicesEmpty').classList.toggle('hidden', S.devices.length > 0);
  $('#groupsEmpty').classList.toggle('hidden', S.groups.length > 0);
  if (!S.cur) liveWatch(lightDevices().filter(d => d.online !== false).map(d => d.id));
  renderQuick();
}

function glow(colors, on) {
  if (!on || !colors.length) return el('div', { class: 'glow' });
  const css = colors.length === 1 ? rgbCss(colors[0]) : `linear-gradient(120deg, ${colors.map(rgbCss).join(',')})`;
  return el('div', { class: 'glow', style: `background:${css}` });
}

function powerSwitch(checked, onChange) {
  const input = el('input', { type: 'checkbox' });
  input.checked = !!checked;
  input.addEventListener('click', e => e.stopPropagation());
  input.addEventListener('change', () => onChange(input.checked));
  return el('label', { class: 'switch', onclick: e => e.stopPropagation() }, input, el('span'));
}

function briSlider(value, onInput) {
  const r = el('input', { type: 'range', min: 1, max: 255, value: value ?? 128 });
  r.addEventListener('click', e => e.stopPropagation());
  r.addEventListener('pointerdown', e => e.stopPropagation());
  r.addEventListener('input', () => onInput(Number(r.value)));
  return r;
}

// What a sound source is doing, in one line: "Sending sound to 3 controllers".
function soundLine(d) {
  const L = S.listeners.get(d.id);
  if (d.online === false) return '';
  if (!L) return 'Checking who is listening...';
  if (L.error) return "Couldn't read its sound settings";
  const x = L.data;
  if (!x.me?.supported) return 'No AudioReactive support in this firmware';
  if (!x.sending) return 'Not sending sound: set its audio role to Master';
  const n = x.listening.length;
  return n ? `Sending sound to ${n} controller(s)` : 'Sending sound, but no controller is listening yet';
}

function soundCard(d) {
  const selCls = S.selecting ? ' sel-skip' : ''; // not a light, so not selectable
  return el('div', { class: 'card sound-card' + (d.online === false ? ' offline' : '') + selCls, onclick: () => S.selecting ? null : openSheet('device', d.id) },
    el('div', { class: 'head' },
      el('div', { class: 'name-wrap' }, el('div', { class: 'name', title: d.name }, d.name),
        el('button', { class: 'rename', title: 'Rename', 'aria-label': 'Rename', onclick: e => { e.stopPropagation(); renameFlow('device', d.id); } }, '✎')),
      d.online === false ? el('span', { class: 'badge' }, 'offline') : el('span', { class: 'snd-badge', title: 'Has a microphone and no lights. It sends sound to your other controllers.' }, '🎤 Sound source')),
    el('div', { class: 'meta' }, `${d.ip} · no LEDs`),
    el('div', { class: 'meta snd-line' }, soundLine(d)));
}

function deviceCard(d) {
  if (isSound(d)) return soundCard(d);
  const st = S.states.get(d.id);
  const colors = deviceColors(st);
  const fxName = st && S.fxNames?.[d.id]?.[st.seg?.[0]?.fx];
  const selCls = S.selecting ? ' selectable' + (S.selected.has(d.id) ? ' selected' : '') : '';
  return el('div', { class: 'card' + (d.online === false ? ' offline' : '') + selCls, onclick: () => S.selecting ? toggleSelect(d.id) : openSheet('device', d.id) },
    glow(colors, st?.on),
    el('div', { class: 'head' },
      el('div', { class: 'name-wrap' }, el('div', { class: 'name', title: d.name }, d.name),
        el('button', { class: 'rename', title: 'Rename', 'aria-label': 'Rename', onclick: e => { e.stopPropagation(); renameFlow('device', d.id); } }, '✎')),
      d.online === false ? el('span', { class: 'badge' }, 'offline') : powerSwitch(st?.on, on => setDevice(d.id, { on }))),
    el('div', { class: 'meta' }, `${d.ip} · ${d.ledCount ?? '?'} LEDs${st?.seg?.length > 1 ? ` · ${st.seg.length} segments` : ''}${fxName ? ' · ' + fxName : ''}`, d.online === false ? null : driveBadge([d.id])),
    d.online === false ? null : el('canvas', { class: 'strip', 'data-live': d.id, width: 300, height: 1 }),
    el('div', { class: 'dots' }, colors.map(c => el('i', { style: `background:${rgbCss(c)}` }))),
    d.online === false ? null : briSlider(st?.bri, bri => throttled('bri' + d.id, () => setDevice(d.id, { bri, on: true }))));
}

function groupCard(g) {
  const members = g.members.map(id => S.devices.find(d => d.id === id)).filter(d => d && !isSound(d)); // a sound source has no lights to show
  const states = members.map(m => S.states.get(m.id)).filter(Boolean);
  const anyOn = states.some(s => s.on);
  const avgBri = states.length ? Math.round(states.reduce((a, s) => a + s.bri, 0) / states.length) : 128;
  const colors = states.length ? deviceColors(states[0]) : [];
  const online = members.filter(m => m.online !== false).length;
  return el('div', { class: 'card', onclick: () => openSheet('group', g.id) },
    glow(colors, anyOn),
    el('div', { class: 'head' },
      el('div', { class: 'name-wrap' }, el('div', { class: 'name' }, g.name),
        el('button', { class: 'rename', title: 'Rename', 'aria-label': 'Rename', onclick: e => { e.stopPropagation(); renameFlow('group', g.id); } }, '✎')),
      powerSwitch(anyOn, on => setGroup(g.id, { on }))),
    el('div', { class: 'meta' }, `${members.length} controller${members.length === 1 ? '' : 's'} · ${online} online${g.nativeSync ? ' · native sync' : ''}${g.audioSync ? ' · audio sync' : ''}`, driveBadge(g.members)),
    members.length ? el('canvas', { class: 'strip', 'data-live': members.map(m => m.id).join(','), width: 300, height: 1 }) : null,
    el('div', { class: 'dots' }, colors.map(c => el('i', { style: `background:${rgbCss(c)}` }))),
    briSlider(avgBri, bri => throttled('gbri' + g.id, () => setGroup(g.id, { bri, on: true }))));
}

// Some controllers changed and some didn't: say which, and let "Retry failed" send the same change to just those.
function report(key, title, results, state) {
  window.PanelResults?.show({
    key, title, results,
    retry: async ids => {
      const { results: again } = await api('bulk/state', { method: 'POST', body: { ids, state } });
      again.filter(r => r.ok).forEach(r => S.states.set(r.id, r.state));
      if (!S.cur) renderHome();
      return again;
    },
  });
}

async function setDevice(id, patch) {
  try {
    const st = await api(`devices/${id}/state`, { method: 'POST', body: patch });
    S.states.set(id, st);
    if (S.cur?.type === 'device' && S.cur.id === id) { S.cur.full.state = st; renderSheetState(); }
    else if (!S.cur) renderHome();
  } catch (e) { toast(e.message, true); }
}

async function setGroup(id, patch) {
  try {
    const { results } = await api(`groups/${id}/state`, { method: 'POST', body: patch });
    results.filter(r => r.ok).forEach(r => S.states.set(r.id, r.state));
    const g = S.groups.find(x => x.id === id);
    report('group:' + id, `${g?.name || 'Group'}: not every controller changed`, results, patch);
    if (S.cur?.type === 'group' && S.cur.id === id) {
      const first = results.find(r => r.ok);
      if (first) { S.cur.full.state = first.state; renderSheetState(); }
    } else if (!S.cur) renderHome();
  } catch (e) { toast(e.message, true); }
}

// Send a change for whatever the sheet is showing.
function send(patch, key) {
  S.lastInteract = Date.now();
  const fn = () => (S.cur.type === 'device' ? setDevice(S.cur.id, patch) : setGroup(S.cur.id, patch));
  if (key) throttled(key, fn); else fn();
}

// Wrap a segment-level change for the "Apply to" target.
function segPatch(obj) {
  return { on: true, seg: S.cur.seg === 'all' ? obj : { ...obj, id: S.cur.seg } };
}

// Segment currently shown in the sheet (selected one, or first).
function curSeg() {
  const segs = S.cur?.full?.state?.seg || [];
  return (S.cur.seg === 'all' ? segs[0] : segs.find(s => s.id === S.cur.seg)) || segs[0] || {};
}

// ---------- Detail sheet ----------
async function openSheet(type, id) {
  let full;
  try {
    if (type === 'device') full = await api(`devices/${id}/full`);
    else {
      const g = S.groups.find(x => x.id === id);
      full = null;
      for (const m of g.members) { try { full = await api(`devices/${m}/full`); break; } catch { /* try next */ } }
      if (!full) full = { state: { on: false, bri: 128, seg: [] }, info: {}, effects: [], palettes: [] };
    }
  } catch (e) { return toast(e.message, true); }
  S.cur = { type, id, full, seg: 'all' };
  const sound = type === 'device' && isSound(id);
  $('#sheet').classList.toggle('sound-src', sound); // a sound source only gets the Device tab
  const watchIds = type === 'device' ? (sound ? [] : [id]) : S.groups.find(x => x.id === id).members.filter(m => !isSound(m));
  liveWatch(watchIds);
  $('#bigPreview').dataset.liveBig = watchIds.join(',');
  if (watchIds.length) loadAudioEffects(watchIds[0]);
  loadHardware(watchIds.filter(x => !S.hw.has(x)));
  if (type === 'device' && !sound) loadHardware([id]);
  if (type === 'device') { S.fxNames ||= {}; S.fxNames[id] = full.effects; }
  $('#sheet').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  const isDev = type === 'device';
  $('#tabSegBtn').classList.toggle('hidden', !isDev);
  $('#tabDeviceBtn').classList.toggle('hidden', !isDev);
  $('#tabGroupBtn').classList.toggle('hidden', isDev);
  $('#tabMatrixBtn').classList.toggle('hidden', !isMatrixSheet());
  showTab(sound ? 'device' : 'color');
  renderSheet();
  renderDriveNote(); refreshDrive();
}

// A 2D matrix in WLED, or LEDs whose look is set to "Matrix / panel": show the Matrix tab (it explains setup if needed).
function isMatrixSheet() {
  if (S.cur?.type !== 'device') return false;
  return !!S.cur.full.info?.leds?.matrix || (S.hw.get(S.cur.id)?.outputs || []).some(o => o.style === 'matrix');
}

function closeSheet() {
  S.cur = null;
  $('#fxAudioOnly').checked = false;
  $('#sheet').classList.add('hidden');
  document.body.style.overflow = '';
  refreshStates();
}

function showTab(name) {
  $$('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  $$('.tab').forEach(t => t.classList.toggle('hidden', t.id !== 'tab-' + name));
  $('#sheet .preview-wrap')?.classList.toggle('hidden', name === 'matrix'); // the Matrix tab has its own grid preview
  if (name === 'scenes') renderScenes();
  if (name === 'group') loadGroupAudio();
  if (name === 'device') { loadDeviceAudio(); if (!isSound(S.cur.id)) renderHardware(); }
  if (name === 'matrix') { $('#tabMatrixBtn').classList.remove('hidden'); window.PanelMatrix?.open(S.cur.id); }
}

function renderSheet() {
  const { type, id, full } = S.cur;
  if (type === 'device') {
    const d = S.devices.find(x => x.id === id);
    $('#sheetName').value = d.name;
    $('#sheetSub').textContent = isSound(d) ? `${d.ip} · 🎤 Sound source (no LEDs) · WLED ${full.info.ver ?? ''}` : `${d.ip} · ${full.info.leds?.count ?? '?'} LEDs · WLED ${full.info.ver ?? ''}`;
    renderDeviceTab(d);
  } else {
    const g = S.groups.find(x => x.id === id);
    $('#sheetName').value = g.name;
    $('#sheetSub').textContent = `${g.members.length} controllers · changes go to all of them`;
    renderGroupTab(g);
  }
  S.ledStyleView = null;
  renderEffects(); renderPalettes(); renderLedStyles();
  renderSheetState();
}
// Effect picks for the kind of lights (strip, permanent/soffit, fairy, matrix). See ledstyles.js.
function renderLedStyles() { if (S.cur) window.PanelLedStyles?.render(window.PanelApp); }

function renderSheetState() {
  const st = S.cur.full.state;
  $('#sheetPower').checked = !!st.on;
  if (Date.now() - S.lastInteract > 800) { $('#sheetBri').value = st.bri; }
  $('#sheetBriVal').textContent = Math.round((st.bri / 255) * 100) + '%';

  // Apply-to picker (device: segments; group: all only)
  const pick = $('#segPick');
  const segs = st.seg || [];
  $('#segPickRow').classList.toggle('hidden', S.cur.type !== 'device' || segs.length < 2);
  pick.replaceChildren(el('option', { value: 'all' }, 'All segments'),
    ...segs.map(s => el('option', { value: s.id }, s.n || `Segment ${s.id} (${s.start}-${s.stop})`)));
  pick.value = String(S.cur.seg);

  const seg = curSeg();
  const col = seg.col || [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  $$('.slot').forEach((b, i) => { b.querySelector('i').style.background = rgbCss(col[i]); b.classList.toggle('active', i === S.slot); });
  if (document.activeElement !== $('#hexIn')) $('#hexIn').value = toHex(col[S.slot] || [0, 0, 0]);
  $('#whiteIn').parentElement.classList.toggle('hidden', !S.cur.full.info.leds?.rgbw && S.cur.type === 'device');
  $('#whiteIn').value = col[S.slot]?.[3] ?? 0;
  if (Date.now() - S.lastInteract > 800) { $('#fxSpeed').value = seg.sx ?? 128; $('#fxIntensity').value = seg.ix ?? 128; }
  $$('#fxList button').forEach(b => b.classList.toggle('active', Number(b.dataset.i) === seg.fx));
  $$('#palList button').forEach(b => b.classList.toggle('active', Number(b.dataset.i) === seg.pal));
  if (S.cur.type === 'device') renderSegments();
  window.PanelSegOpts?.renderText();
}

// ---------- Color ----------
const wheel = $('#wheel');
function drawWheel() {
  const ctx = wheel.getContext('2d');
  const { width: w, height: h } = wheel;
  const img = ctx.createImageData(w, h);
  const r0 = w / 2;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = x - r0, dy = y - r0, d = Math.hypot(dx, dy);
    const i = (y * w + x) * 4;
    if (d > r0) { img.data[i + 3] = 0; continue; }
    const [r, g, b] = hsv((Math.atan2(dy, dx) / (2 * Math.PI) + 1) % 1, Math.min(1, d / r0), 1);
    img.data.set([r, g, b, 255], i);
  }
  ctx.putImageData(img, 0, 0);
}
function hsv(h, s, v) {
  const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
  const [r, g, b] = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6];
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}
function pickFromWheel(e) {
  const rect = wheel.getBoundingClientRect();
  const x = (e.clientX - rect.left) / rect.width - 0.5, y = (e.clientY - rect.top) / rect.height - 0.5;
  const d = Math.min(1, Math.hypot(x, y) * 2);
  setColor(hsv((Math.atan2(y, x) / (2 * Math.PI) + 1) % 1, d, 1));
}
let wheelDown = false;
wheel.addEventListener('pointerdown', e => { wheelDown = true; wheel.setPointerCapture(e.pointerId); pickFromWheel(e); });
wheel.addEventListener('pointermove', e => { if (wheelDown) pickFromWheel(e); });
wheel.addEventListener('pointerup', () => { wheelDown = false; });

function setColor(rgb) {
  const seg = curSeg();
  const col = (seg.col || [[0, 0, 0], [0, 0, 0], [0, 0, 0]]).map(c => [...c]);
  const w = Number($('#whiteIn').value) || 0;
  col[S.slot] = (S.cur.full.info.leds?.rgbw || S.cur.type === 'group') ? [...rgb.slice(0, 3), w] : rgb.slice(0, 3);
  // Optimistic local update so the UI feels instant.
  (S.cur.seg === 'all' ? S.cur.full.state.seg || [] : [seg]).forEach(s => { s.col = col.map(c => [...c]); });
  renderSheetState();
  send(segPatch({ col }), 'color');
}

const SWATCHES = ['#ff0000', '#ff4000', '#ff8c00', '#ffd000', '#ffffff', '#ffb46b', '#ff9329', '#ffe4c4',
  '#00ff00', '#00c060', '#00ffd0', '#00a0ff', '#0000ff', '#6000ff', '#c000ff', '#ff00a0'];
$('#swatches').append(...SWATCHES.map(h => el('button', { style: `background:${h}`, title: h, onclick: () => setColor(fromHex(h)) })));
$$('.slot').forEach(b => b.addEventListener('click', () => { S.slot = Number(b.dataset.slot); renderSheetState(); }));
$('#hexIn').addEventListener('change', e => { const c = fromHex(e.target.value); if (c) setColor(c); else toast('Use a hex color like #ff8800', true); });
$('#whiteIn').addEventListener('input', () => { const c = curSeg().col?.[S.slot] || [0, 0, 0]; setColor(c.slice(0, 3)); });

// ---------- Effects & palettes ----------
const clean = n => String(n).replace(/@.*$/, '');
function renderEffects() {
  const q = $('#fxSearch').value.toLowerCase();
  const audioOnly = $('#fxAudioOnly').checked;
  const list = S.cur.full.effects.map((n, i) => ({ n: clean(n), i, a: S.audioFx?.get(i) }))
    .filter(e => e.n && e.n !== 'RSVD' && e.n !== '-' && e.n.toLowerCase().includes(q) && (!audioOnly || e.a))
    .sort((a, b) => (a.i === 0 ? -1 : b.i === 0 ? 1 : a.n.localeCompare(b.n)));
  $('#fxList').replaceChildren(...list.map(e => el('button', { 'data-i': e.i, title: e.a ? `Sound reactive (${e.a})` : null, onclick: () => send(segPatch({ fx: e.i, fxName: e.n })) }, e.n, e.a ? (e.a === 'frequency' ? ' ♫' : ' ♪') : null)));
  // Explain an empty sound-reactive list instead of showing nothing.
  const info = S.audioFxInfo || {};
  const note = $('#fxAudioNote');
  note.classList.toggle('hidden', !audioOnly || (list.length > 0 && info.source !== 'names'));
  if (audioOnly) {
    if (info.loading) note.replaceChildren('Reading which effects react to sound...');
    else if (info.source === 'names' && list.length) note.replaceChildren('The controller was too busy to send its effect details, so these are matched by name. ', el('button', { class: 'btn ghost xs', onclick: () => loadAudioEffects(info.id) }, 'Try again'));
    else if (!list.length && q && S.audioFx.size) note.replaceChildren('No sound-reactive effect matches your search.');
    else if (!list.length) note.replaceChildren(
      info.error ? `Couldn't read the effect list from the controller (${info.error}). ` : 'This controller\'s firmware doesn\'t list any sound-reactive effects. They come with WLED 0.14 or newer (the standard ESP32 builds); older or ESP8266 builds may not have them. ',
      el('button', { class: 'btn ghost xs', onclick: () => loadAudioEffects(info.id) }, 'Try again'));
  }
  renderSheetState();
}
function renderPalettes() {
  const q = $('#palSearch').value.toLowerCase();
  const list = S.cur.full.palettes.map((n, i) => ({ n: clean(n), i })).filter(p => p.n.toLowerCase().includes(q));
  $('#palList').replaceChildren(...list.map(p => el('button', { 'data-i': p.i, onclick: () => send(segPatch({ pal: p.i, palName: p.n })) }, p.n)));
}
$('#fxSearch').addEventListener('input', renderEffects);
$('#fxAudioOnly').addEventListener('change', renderEffects);
$('#palSearch').addEventListener('input', () => { renderPalettes(); renderSheetState(); });
$('#fxSpeed').addEventListener('input', e => send(segPatch({ sx: Number(e.target.value) }), 'sx'));
$('#fxIntensity').addEventListener('input', e => send(segPatch({ ix: Number(e.target.value) }), 'ix'));

// ---------- Themes (holiday & event palettes) ----------
async function renderScenes() {
  // Category tiles that pop up their themes; a look applies to this controller/group (selected segment or all).
  window.PanelThemes.setTargets(S.cur.type === 'device' ? { devices: [S.cur.id] } : { groups: [S.cur.id] });
  if (S.themesRendered === S.cur) return;
  S.themesRendered = S.cur;
  await window.PanelThemes.render($('#themeBox'), (t, look) => {
    send(segPatch(window.PanelThemes.segFor(t, look)));
    toast(`${t.name}: ${look.name}`);
  }, { targets: S.cur.type === 'device' ? { devices: [S.cur.id] } : { groups: [S.cur.id] } });
}

// ---------- Segments (device only) ----------
function renderSegments() {
  const segs = S.cur.full.state.seg || [];
  const count = S.cur.full.info.leds?.count || 0;
  const rows = segs.map(s => {
    const start = el('input', { type: 'number', class: 'num', min: 0, max: count, value: s.start });
    const stop = el('input', { type: 'number', class: 'num', min: 1, max: count, value: s.stop });
    const commit = () => send({ seg: { id: s.id, start: Number(start.value), stop: Number(stop.value) } });
    start.addEventListener('change', commit); stop.addEventListener('change', commit);
    const name = el('input', { class: 'segname', value: s.n || `Segment ${s.id}` });
    name.addEventListener('change', () => send({ seg: { id: s.id, n: name.value } }));
    const bri = el('input', { type: 'range', min: 0, max: 255, value: s.bri ?? 255 });
    bri.addEventListener('input', () => send({ seg: { id: s.id, bri: Number(bri.value) } }, 'segbri' + s.id));
    return el('div', { class: 'seg' },
      powerSwitch(s.on, on => send({ seg: { id: s.id, on } })),
      name,
      el('button', { class: 'icon-btn', title: 'Delete segment', onclick: () => segs.length > 1 ? send({ seg: { id: s.id, stop: 0 } }) : toast('A device needs at least one segment', true) }, '×'),
      el('div', { class: 'range', style: 'grid-column:1/-1' }, 'LEDs', start, 'to', stop,
        el('span', { class: 'badge', style: `background:${rgbCss(s.col?.[0])};color:#000` }, ' '),
        el('button', { class: 'btn ghost', onclick: () => { S.cur.seg = s.id; renderSheetState(); showTab('color'); } }, 'Edit colors')),
      bri,
      window.PanelSegOpts ? window.PanelSegOpts.options(s) : null);
  });
  // Don't rebuild while the user is typing in a segment field.
  const a = document.activeElement;
  const typing = $('#segList').contains(a) && (a.tagName === 'SELECT' || (a.tagName === 'INPUT' && /^(text|number|search)$/.test(a.type)));
  if (!typing) $('#segList').replaceChildren(...rows);
}

$('#segAdd').addEventListener('click', () => {
  const segs = S.cur.full.state.seg || [];
  const last = segs[segs.length - 1];
  const id = Math.max(-1, ...segs.map(s => s.id)) + 1;
  if (!last || last.stop - last.start < 2) return toast('No room to add a segment', true);
  const mid = Math.floor((last.start + last.stop) / 2);
  send({ seg: [{ id: last.id, stop: mid }, { id, start: mid, stop: last.stop, on: true }] });
});

$('#segSplit').addEventListener('click', () => {
  const n = Math.max(1, Math.min(16, Number($('#segSplitN').value) || 1));
  const count = S.cur.full.info.leds?.count || 0;
  const segs = S.cur.full.state.seg || [];
  const size = Math.floor(count / n);
  const seg = [];
  for (let i = 0; i < n; i++) seg.push({ id: i, start: i * size, stop: i === n - 1 ? count : (i + 1) * size, on: true });
  segs.filter(s => s.id >= n).forEach(s => seg.push({ id: s.id, stop: 0 }));
  S.cur.seg = 'all';
  send({ seg });
});

// ---------- Group tab ----------
function renderGroupTab(g) {
  $('#groupMembers').replaceChildren(...S.devices.map(d => {
    const cb = el('input', { type: 'checkbox' });
    cb.checked = g.members.includes(d.id);
    cb.addEventListener('change', async () => {
      const members = cb.checked ? [...g.members, d.id] : g.members.filter(m => m !== d.id);
      Object.assign(g, await api(`groups/${g.id}`, { method: 'PUT', body: { members } }));
      renderGroupTab(g);
    });
    return el('label', {}, cb, `${d.name}`, el('span', { class: 'sub' }, isSound(d) ? ` ${d.ip} · 🎤 sound source` : ` ${d.ip}`));
  }));
  const leader = $('#syncLeader');
  leader.replaceChildren(...g.members.map(id => { const d = S.devices.find(x => x.id === id); return el('option', { value: id }, d?.name || id); }));
  if (g.nativeSync?.leader) leader.value = g.nativeSync.leader;
  $('#syncStatus').textContent = g.nativeSync
    ? `Native sync is on. Leader: ${S.devices.find(d => d.id === g.nativeSync.leader)?.name || '?'}`
    : 'Native sync is off. Changes are sent by this app to every member.';
}

async function nativeSync(enabled) {
  const g = S.groups.find(x => x.id === S.cur.id);
  try {
    const { results } = await api(`groups/${g.id}/native-sync`, { method: 'POST', body: { leader: $('#syncLeader').value, enabled } });
    g.nativeSync = enabled ? { leader: $('#syncLeader').value } : null;
    const bad = results.filter(r => !r.ok).length;
    if (bad) window.PanelResults?.show({ key: 'nsync', title: "Native sync: some controllers didn't take the setting", results });
    else toast(enabled ? 'Native sync on' : 'Native sync off');
    renderGroupTab(g);
  } catch (e) { toast(e.message, true); }
}
$('#syncOn').addEventListener('click', () => nativeSync(true));
$('#syncOff').addEventListener('click', () => nativeSync(false));
$('#groupDelete').addEventListener('click', async () => {
  const g = S.groups.find(x => x.id === S.cur.id);
  if (!confirm(`Delete group "${g.name}"? The controllers stay in the panel.`)) return;
  await api(`groups/${g.id}`, { method: 'DELETE' });
  S.groups = S.groups.filter(x => x.id !== g.id);
  closeSheet();
});

// ---------- Device tab ----------
function renderDeviceTab(d) {
  const i = S.cur.full.info;
  const lit = !isSound(d); // a sound source has no LEDs to describe
  const rows = [['IP', d.ip], ['Server description', i.name], ['mDNS name', d.mdnsName], ['MAC', i.mac], ['WLED version', i.ver], ['LEDs', lit ? i.leds?.count : null], ['RGBW', lit ? (i.leds?.rgbw ? 'yes' : 'no') : null],
    ['Chip', i.arch], ['Wi-Fi signal', i.wifi?.signal != null ? i.wifi.signal + '%' : null], ['Found by', d.source]];
  $('#devInfo').replaceChildren(...rows.filter(r => r[1] != null).flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, String(v))]));
  $('#devOpen').href = d.ip.startsWith('http') ? d.ip : `http://${d.ip}`;
  renderSoundRole(d);
}

// "Sound source (no LEDs)": the switch, and for a sound source, who is listening to it.
function renderSoundRole(d, audio) {
  const box = $('#devRole');
  if (!box || S.cur?.id !== d.id) return;
  const sound = isSound(d);
  const cb = el('input', { type: 'checkbox', checked: sound, onchange: e => setSoundRole(d, e.target.checked) });
  const parts = [el('label', { class: 'chk' }, cb, ' ', el('b', {}, 'Sound source (no LEDs)')),
    el('p', { class: 'hint' }, 'Tick this for a controller that has a microphone and no lights of its own, and only sends sound to your other controllers. It then gets a simple card, and All lights, groups, scenes, schedules, Big show and My house leave it out.')];
  if (!sound && audio?.role === 'send' && d.soundHint !== 'dismissed') {
    parts.unshift(el('div', { class: 'snd-suggest' },
      el('span', {}, '🎤 This controller sends sound to the others. If it has no lights of its own, mark it as a sound source.'),
      el('button', { class: 'btn primary xs', onclick: () => setSoundRole(d, true) }, 'Mark as sound source'),
      el('button', { class: 'btn ghost xs', onclick: async () => { d.soundHint = 'dismissed'; renderSoundRole(d); api(`devices/${d.id}`, { method: 'PATCH', body: { soundHint: 'dismissed' } }).catch(() => {}); } }, 'It has lights')));
  }
  if (sound) {
    const L = S.listeners.get(d.id), x = L?.data;
    parts.push(el('h3', {}, 'Who is listening'));
    if (!L) parts.push(el('p', { class: 'hint' }, 'Checking who is listening...'));
    else if (L.error) parts.push(el('p', { class: 'hint' }, `Couldn't read its sound settings (${L.error}).`));
    else {
      parts.push(el('p', { class: 'hint' }, x.sending ? `Sends sound on port ${x.port}. Controllers set to receive on that port follow it.` : 'It is not sending sound yet: set its Audio role below to "Master: send sound to others".'));
      parts.push(el('div', { class: 'audio-status' }, x.listening.length
        ? x.listening.map(r => el('div', { class: 'audio-row' }, el('span', { class: 'nm' }, r.name), el('span', { class: 'role receive' }, 'Listening'), el('span', { class: 'src' }, r.receiving ? 'Getting sound now' : 'Set to receive, no sound arriving yet')))
        : [el('div', { class: 'hint' }, 'No controller is listening yet.')]));
      const free = x.others.filter(r => !r.offline && r.supported);
      if (x.sending && free.length) {
        parts.push(el('div', { class: 'row wrap' },
          el('span', { class: 'hint' }, `Not listening: ${free.map(r => r.name).join(', ')}`),
          el('button', { class: 'btn ghost xs', onclick: () => listenAll(d, free) }, 'Make them all listen')));
      }
      const off = x.others.filter(r => r.offline).length + x.others.filter(r => !r.offline && r.supported === false).length;
      if (off) parts.push(el('p', { class: 'hint' }, `${off} other controller(s) are offline or have no sound support.`));
    }
    parts.push(el('div', { class: 'row' }, el('button', { class: 'btn ghost xs', onclick: () => loadListeners(true) }, '↻ Check again')));
  }
  box.replaceChildren(...parts);
}

async function setSoundRole(d, on) {
  try {
    const r = await api(`devices/${d.id}`, { method: 'PATCH', body: { role: on ? 'sound' : null } });
    Object.assign(d, r);
    if (!on) delete d.role;
    toast(on ? `${d.name} is now a sound source` : `${d.name} is a light again`);
    const id = d.id;
    closeSheet(); await loadAll(); openSheet('device', id).then(() => showTab('device'));
  } catch (e) { toast(e.message, true); }
}

// Set these controllers to receive this sound source's sound (same as Follower in their own Audio role).
async function listenAll(d, rows) {
  const port = S.listeners.get(d.id)?.data?.port;
  const out = await Promise.all(rows.map(async r => {
    try { await api(`devices/${r.id}/audio`, { method: 'POST', body: { role: 'receive', port } }); return { id: r.id, name: r.name, ok: true }; }
    catch (e) { return { id: r.id, name: r.name, ok: false, error: e.message }; }
  }));
  const bad = out.filter(r => !r.ok);
  if (bad.length) window.PanelResults?.show({ key: 'listen', title: "Some controllers didn't take the setting", results: out });
  else toast(`${out.length} controller(s) now listen to ${d.name}`);
  setTimeout(() => loadListeners(true), 1500);
}
$('#devDelete').addEventListener('click', async () => {
  const d = S.devices.find(x => x.id === S.cur.id);
  if (!confirm(`Remove "${d.name}" from the panel? A future scan may add it again.`)) return;
  await api(`devices/${d.id}`, { method: 'DELETE' });
  closeSheet(); loadAll();
});

// ---------- Sheet header controls ----------
$('#sheetClose').addEventListener('click', closeSheet);
$('#sheetPower').addEventListener('change', e => send({ on: e.target.checked }));
$('#sheetBri').addEventListener('input', e => {
  $('#sheetBriVal').textContent = Math.round((e.target.value / 255) * 100) + '%';
  send({ bri: Number(e.target.value), on: true }, 'sheetbri');
});
$('#segPick').addEventListener('change', e => { S.cur.seg = e.target.value === 'all' ? 'all' : Number(e.target.value); renderSheetState(); renderLedStyles(); });
// ---------- Rename ----------
async function renameFlow(type, id) {
  const isDev = type === 'device';
  const item = isDev ? S.devices.find(x => x.id === id) : S.groups.find(x => x.id === id);
  if (!item) return;
  const input = el('input', { type: 'text', value: item.name, maxlength: isDev ? 32 : 60, autocomplete: 'off' });
  const write = el('input', { type: 'checkbox' }); write.checked = true;
  const body = [input];
  if (isDev) {
    body.push(el('label', { class: 'chk', style: 'margin-top:8px;white-space:normal' }, write,
      "Also save it on the controller, so WLED's own app and other tools show it too"));
    const bits = [item.description && item.description !== 'WLED' ? `Server description: ${item.description}` : null, item.mdnsName ? `mDNS name: ${item.mdnsName}` : null].filter(Boolean);
    if (bits.length) body.push(el('p', { class: 'hint' }, 'On the controller now: ' + bits.join(' · ')));
    if (item.customName) body.push(el('p', { class: 'hint' }, "This name only exists in the panel. Clear the box and press Save to go back to the controller's name."));
  }
  setTimeout(() => { input.focus(); input.select(); }, 50);
  if (!(await dialog(isDev ? 'Rename controller' : 'Rename group', body, 'Save'))) return;
  const name = input.value.trim();
  try {
    if (isDev) {
      const d = await api(`devices/${id}`, { method: 'PATCH', body: name ? { name, writeToDevice: write.checked } : { resetName: true } });
      Object.assign(item, d);
      if (d.deviceError) toast(`Renamed in the panel only. The controller said: ${d.deviceError}`, true);
      else toast(d.wroteToDevice ? 'Renamed here and on the controller' : 'Renamed');
    } else {
      if (!name) return;
      Object.assign(item, await api(`groups/${id}`, { method: 'PUT', body: { name } }));
      toast('Renamed');
    }
  } catch (e) { return toast(e.message, true); }
  if (S.cur?.id === id) renderSheet(); else renderHome();
}
$('#sheetName').addEventListener('click', () => renameFlow(S.cur.type, S.cur.id));
$('#sheetRename').addEventListener('click', () => renameFlow(S.cur.type, S.cur.id));
$('#devRename').addEventListener('click', () => renameFlow('device', S.cur.id));
$$('#tabs button').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
document.addEventListener('keydown', e => { if (e.key === 'Escape' && S.cur && !$('#dlg').open) closeSheet(); });

// ---------- Dialogs ----------
function dialog(title, body, okText = 'OK') {
  $('#dlgTitle').textContent = title;
  $('#dlgBody').replaceChildren(...body);
  $('#dlgOk').textContent = okText;
  const dlg = $('#dlg');
  dlg.showModal();
  return new Promise(res => dlg.addEventListener('close', () => res(dlg.returnValue === 'ok'), { once: true }));
}

$('#btnAdd').addEventListener('click', async () => {
  const input = el('input', { type: 'text', placeholder: '192.168.1.50 or wled-roof.local', autocomplete: 'off' });
  setTimeout(() => input.focus(), 50);
  if (!(await dialog('Add a WLED device', [el('p', { class: 'hint' }, 'Enter the IP address or hostname of the controller.'), input], 'Add'))) return;
  const ip = input.value.trim();
  if (!ip) return;
  try { await api('devices', { method: 'POST', body: { ip } }); toast('Added'); loadAll(); }
  catch (e) { toast(e.message, true); }
});

$('#btnGroup').addEventListener('click', async () => {
  if (!S.devices.length) return toast('Add or scan for devices first', true);
  const name = el('input', { type: 'text', placeholder: 'e.g. Front yard', value: '' });
  const boxes = S.devices.map(d => { const cb = el('input', { type: 'checkbox', value: d.id }); return { cb, row: el('label', {}, cb, ' ', d.name) }; });
  setTimeout(() => name.focus(), 50);
  if (!(await dialog('New group', [name, el('div', { class: 'checklist' }, boxes.map(b => b.row))], 'Create'))) return;
  const members = boxes.filter(b => b.cb.checked).map(b => b.cb.value);
  try {
    await api('groups', { method: 'POST', body: { name: name.value.trim() || 'New group', members } });
    loadAll();
  } catch (e) { toast(e.message, true); }
});

// ---------- Scan ----------
async function scan() {
  const bar = $('#scanBar');
  $('#btnScan').disabled = true;
  try {
    const st = await api('scan', { method: 'POST', body: {} });
    const info = await api('scan');
    bar.textContent = `Scanning for WLED devices (mDNS, then ${info.subnets.map(s => s + '.x').join(', ') || 'local network'})...`;
    bar.classList.remove('hidden');
    let s = st;
    while (s.running) { await new Promise(r => setTimeout(r, 1500)); s = await api('scan'); }
    await loadAll();
    scanReport(s);
  } catch (e) { toast(e.message, true); }
  bar.classList.add('hidden');
  $('#btnScan').disabled = false;
}
$('#btnScan').addEventListener('click', scan);

// After a scan: new controllers, and the ones the panel knew that didn't answer (with "Retry failed").
function scanReport(s) {
  if (s.error) return toast(`Scan error: ${s.error}`, true);
  const added = s.added?.length ? ` · ${s.added.length} new` : '';
  const missing = s.missing || [];
  if (!missing.length) return toast(`Scan done: found ${s.found} device(s)` + added);
  window.PanelResults?.show({
    key: 'scan', title: `Scan done: ${missing.length} controller(s) didn't answer`,
    results: missing,
    failText: 'These were found before. Check their power and Wi-Fi. If one has a new address, add it again by IP.',
    retry: async ids => { const r = await api('devices/recheck', { method: 'POST', body: { ids } }); await loadAll(); return r.results; },
  });
}

// ---------- Live refresh ----------
setInterval(async () => {
  if (document.hidden) return;
  if (!S.cur) return refreshStates();
  if (Date.now() - S.lastInteract < 4000) return;
  try {
    const id = S.cur.type === 'device' ? S.cur.id : S.groups.find(g => g.id === S.cur.id)?.members[0];
    if (id) { S.cur.full.state = await api(`devices/${id}/state`); renderSheetState(); }
  } catch { /* offline */ }
}, 8000);

// ---------- Live preview ----------
const Live = { es: null, key: '', frames: new Map(), preview: false }; // frames: id -> { rgb: Uint8Array, at }; preview: a look preview draws them (lookpreview.js)
function liveWatch(ids) {
  const key = [...new Set(ids)].sort().join(',');
  if (key === Live.key) return;
  Live.key = key;
  if (Live.es) { Live.es.close(); Live.es = null; }
  if (!key) return;
  Live.es = new EventSource('api/live?ids=' + encodeURIComponent(key));
  Live.es.onmessage = e => {
    if (Live.preview) return; // a look preview is drawing the frames
    const m = JSON.parse(e.data);
    if (m.offline || m.held) return Live.frames.delete(m.id); // held: another app is streaming, preview paused
    const bin = atob(m.rgb);
    const rgb = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) rgb[i] = bin.charCodeAt(i);
    Live.frames.set(m.id, { rgb, w: m.w, h: m.h, at: Date.now() });
  };
}

// Thin strip on cards. Several ids (a group) are drawn side by side, sized by LED count.
function drawStrip(canvas) {
  const ids = canvas.dataset.live.split(',');
  const frames = ids.map(id => Live.frames.get(id)).filter(Boolean);
  const total = frames.reduce((a, f) => a + f.rgb.length / 3, 0);
  if (!total) return;
  if (canvas.width !== total) canvas.width = total;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(total, 1);
  let o = 0;
  for (const f of frames) for (let i = 0; i < f.rgb.length; i += 3) { img.data.set([f.rgb[i], f.rgb[i + 1], f.rgb[i + 2], 255], o); o += 4; }
  ctx.putImageData(img, 0, 0);
}

// ---------- Big realistic preview ----------
// Each controller's outputs are drawn to look like their hardware: 5050 strips (with an RGBW chip for SK6812),
// bullet nodes with wires, square modules, COB/analog strips, C9 bulbs. Look is guessed from the LED config
// and can be changed per output in the Device tab.
S.hw = new Map(); // device id -> { outputs: [...] }
async function loadHardware(ids) {
  await Promise.all(ids.map(async id => { try { S.hw.set(id, await api(`devices/${id}/hardware`)); } catch { /* offline */ } }));
  Preview.key = '';
  if (S.cur?.type === 'device' && ids.includes(S.cur.id)) renderHardware();
  if (S.cur) renderLedStyles();
  if (S.cur) $('#tabMatrixBtn').classList.toggle('hidden', !isMatrixSheet() && $('#tab-matrix').classList.contains('hidden'));
}

const STYLE = { // base pitch (px per LED), row height, label
  'strip-5050':  { pitch: 15, row: 24 },
  'strip-dense': { pitch: 9,  row: 18 },
  'bullet':      { pitch: 24, row: 30 },
  'square':      { pitch: 22, row: 28 },
  'cob':         { pitch: 4,  row: 18 },
  'bulb':        { pitch: 28, row: 40 },
  'dot':         { pitch: 11, row: 14 },
  'puck':        { pitch: 26, row: 30 },
  'fairy':       { pitch: 10, row: 14 },
  'matrix':      { pitch: 22, row: 28 },
};

const Preview = { key: '', layout: null };

function buildLayout(ids, cssW) {
  const multi = ids.length > 1;
  const blocks = [];
  let y = 4;
  const MAX_BLOCK_H = multi ? 150 : 300;
  for (const id of ids) {
    const d = S.devices.find(x => x.id === id);
    const f = Live.frames.get(id);
    const fN = f ? f.rgb.length / 3 : d?.ledCount || 0;
    const total = d?.ledCount || fN || 1;
    const outs = S.hw.get(id)?.outputs || [{ index: 0, start: 0, len: total, style: d?.rgbw ? 'strip-5050' : 'strip-5050', rgbw: d?.rgbw, typeName: '' }];
    const blk = { id, name: d?.name || id, y, outputs: [], pos: new Array(fN) };
    if (multi) y += 16;
    for (const o of outs) {
      const st = STYLE[o.style] || STYLE.dot;
      // Output range in frame-index space (the live feed may be downsampled on big setups).
      const a = Math.floor((o.start * fN) / total), z = Math.min(fN, Math.ceil(((o.start + o.len) * fN) / total));
      const n = Math.max(0, z - a);
      if (!n) continue;
      // Shrink the look until the output fits a reasonable height.
      let scale = 1;
      for (; scale > 0.35; scale -= 0.05) {
        const perRow = Math.max(1, Math.floor((cssW - 8) / (st.pitch * scale)));
        if (Math.ceil(n / perRow) * st.row * scale <= MAX_BLOCK_H / Math.max(1, outs.length) + st.row) break;
      }
      const pitch = st.pitch * scale, rowH = st.row * scale;
      const perRow = Math.max(1, Math.floor((cssW - 8) / pitch));
      const rows = Math.ceil(n / perRow);
      const out = { ...o, a, z, pitch, rowH, perRow, rows, y, scale };
      for (let k = 0; k < n; k++) {
        const row = Math.floor(k / perRow), col = k % perRow;
        blk.pos[a + k] = { x: 4 + col * pitch + pitch / 2, y: y + row * rowH + rowH / 2, out };
      }
      blk.outputs.push(out);
      y += rows * rowH + 14;
    }
    blk.h = y - blk.y;
    blocks.push(blk);
    y += multi ? 6 : 4;
  }
  return { blocks, height: Math.max(40, y), multi };
}

const rgbStr = (r, g, b, a = 1) => `rgba(${r},${g},${b},${a})`;

function drawLed(ctx, out, x, y, r, g, b, i) {
  const lit = r + g + b > 8;
  const s = out.scale;
  const peak = Math.max(r, g, b, 1);
  // Boost toward full saturation so dim LEDs still read as their color, like a camera would see them.
  const k = 255 / peak, R = Math.min(255, r * k), G = Math.min(255, g * k), B = Math.min(255, b * k);
  const level = peak / 255;
  switch (out.style) {
    case 'strip-5050': case 'strip-dense': {
      const c = (out.style === 'strip-5050' ? 10 : 6) * s;
      if (lit) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = rgbStr(R, G, B, 0.18 * level + 0.05); ctx.beginPath(); ctx.arc(x, y, c * 1.5, 0, 7); ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.fillStyle = '#d9d4c7'; ctx.fillRect(x - c / 2, y - c / 2, c, c);                // chip housing
      ctx.fillStyle = lit ? rgbStr(R, G, B, 0.35 + 0.65 * level) : '#bdb6a3';               // lens
      ctx.beginPath(); ctx.arc(x, y, c * 0.38, 0, 7); ctx.fill();
      if (lit) { ctx.fillStyle = rgbStr(255, 255, 255, 0.55 * level); ctx.beginPath(); ctx.arc(x, y, c * 0.14, 0, 7); ctx.fill(); }
      if (out.rgbw) { ctx.fillStyle = '#f3d27a'; ctx.fillRect(x + c * 0.18, y - c * 0.42, c * 0.22, c * 0.22); } // RGBW: white emitter
      break;
    }
    case 'bullet': case 'bulb': {
      const rad = (out.style === 'bullet' ? 7 : 9) * s;
      if (lit) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = rgbStr(R, G, B, 0.16 * level + 0.04); ctx.beginPath(); ctx.arc(x, y, rad * 2.4, 0, 7); ctx.fill();
        ctx.fillStyle = rgbStr(R, G, B, 0.3 * level); ctx.beginPath(); ctx.arc(x, y, rad * 1.5, 0, 7); ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
      }
      if (out.style === 'bullet') { ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(x, y, rad + 1.6 * s, 0, 7); ctx.fill(); } // bezel
      else { ctx.fillStyle = '#1f3b1f'; ctx.fillRect(x - rad * 0.45, y + rad * 0.7, rad * 0.9, rad * 0.6); }              // C9 socket
      ctx.fillStyle = lit ? rgbStr(R, G, B, 0.45 + 0.55 * level) : 'rgba(210,210,200,0.22)';
      ctx.beginPath();
      if (out.style === 'bulb') ctx.ellipse(x, y - rad * 0.1, rad * 0.62, rad, 0, 0, 7); else ctx.arc(x, y, rad, 0, 7);
      ctx.fill();
      ctx.fillStyle = `rgba(255,255,255,${lit ? 0.5 * level : 0.12})`; ctx.beginPath(); ctx.arc(x - rad * 0.3, y - rad * 0.35, rad * 0.28, 0, 7); ctx.fill();
      break;
    }
    case 'puck': { // permanent/soffit light: flat frosted lens in a dark track
      const rad = 8 * s;
      if (lit) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = rgbStr(R, G, B, 0.14 * level + 0.04); ctx.beginPath(); ctx.ellipse(x, y + rad * 0.6, rad * 2.6, rad * 1.8, 0, 0, 7); ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.fillStyle = '#26282d'; ctx.beginPath(); ctx.arc(x, y, rad + 2 * s, 0, 7); ctx.fill();
      const g3 = ctx.createRadialGradient(x, y, 0, x, y, rad);
      g3.addColorStop(0, lit ? rgbStr(Math.min(255, R + 90), Math.min(255, G + 90), Math.min(255, B + 90), 0.6 + 0.4 * level) : 'rgba(225,225,220,.35)');
      g3.addColorStop(1, lit ? rgbStr(R, G, B, 0.4 + 0.5 * level) : 'rgba(150,150,150,.25)');
      ctx.fillStyle = g3; ctx.beginPath(); ctx.arc(x, y, rad, 0, 7); ctx.fill();
      break;
    }
    case 'fairy': { // tiny LED blob on copper wire
      const rad = 2.2 * s;
      if (lit) { ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = rgbStr(R, G, B, 0.25 * level + 0.05); ctx.beginPath(); ctx.arc(x, y, rad * 3.2, 0, 7); ctx.fill(); ctx.globalCompositeOperation = 'source-over'; }
      ctx.fillStyle = lit ? rgbStr(Math.min(255, R + 70), Math.min(255, G + 70), Math.min(255, B + 70), 0.5 + 0.5 * level) : 'rgba(230,220,190,.35)';
      ctx.beginPath(); ctx.arc(x, y, rad, 0, 7); ctx.fill();
      break;
    }
    case 'square': case 'matrix': {
      const c = 15 * s;
      if (lit) { ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = rgbStr(R, G, B, 0.2 * level); ctx.fillRect(x - c, y - c, c * 2, c * 2); ctx.globalCompositeOperation = 'source-over'; }
      ctx.fillStyle = '#0d0d0d'; ctx.fillRect(x - c / 2 - 1, y - c / 2 - 1, c + 2, c + 2);
      const g2 = ctx.createRadialGradient(x, y, 0, x, y, c * 0.7);
      g2.addColorStop(0, lit ? rgbStr(Math.min(255, R + 60), Math.min(255, G + 60), Math.min(255, B + 60), level) : 'rgba(200,200,200,.18)');
      g2.addColorStop(1, lit ? rgbStr(R, G, B, 0.5 * level) : 'rgba(120,120,120,.12)');
      ctx.fillStyle = g2; ctx.fillRect(x - c / 2, y - c / 2, c, c);
      break;
    }
    case 'cob': {
      const w = out.pitch + 0.6, h = 7 * s;
      if (lit) { ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = rgbStr(R, G, B, 0.12 * level); ctx.fillRect(x - w / 2, y - h * 1.6, w, h * 3.2); ctx.globalCompositeOperation = 'source-over'; }
      ctx.fillStyle = lit ? rgbStr(R, G, B, 0.35 + 0.65 * level) : '#e9e3cf';
      ctx.fillRect(x - w / 2, y - h / 2, w, h);
      break;
    }
    default: {
      const rad = 3.5 * s;
      if (lit) { ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = rgbStr(r, g, b, 0.22); ctx.beginPath(); ctx.arc(x, y, rad * 2.6, 0, 7); ctx.fill(); ctx.globalCompositeOperation = 'source-over'; }
      ctx.fillStyle = lit ? rgbStr(r, g, b) : '#15171c'; ctx.beginPath(); ctx.arc(x, y, lit ? rad : rad * 0.8, 0, 7); ctx.fill();
    }
  }
}

// Backing drawn under a row of LEDs: PCB tape for strips, wires for nodes, silicone channel for COB.
function drawBacking(ctx, out, x0, x1, y) {
  const s = out.scale;
  if (out.style === 'strip-5050' || out.style === 'strip-dense') {
    const h = (out.style === 'strip-5050' ? 14 : 9) * s;
    ctx.fillStyle = '#1c1f24'; ctx.fillRect(x0, y - h / 2, x1 - x0, h);
    ctx.fillStyle = 'rgba(200,150,80,.35)'; // copper pads at the cut marks
    for (let x = x0 + out.pitch * 3; x < x1; x += out.pitch * 3) ctx.fillRect(x - 1 * s, y - h / 2 + 1, 2 * s, 2.5 * s), ctx.fillRect(x - 1 * s, y + h / 2 - 3.5 * s, 2 * s, 2.5 * s);
  } else if (out.style === 'bullet' || out.style === 'bulb') {
    ['#3a3a3a', '#2b2b2b', '#444'].forEach((c, k) => {
      ctx.strokeStyle = c; ctx.lineWidth = 1.2 * s; ctx.beginPath();
      const off = (k - 1) * 1.6 * s + (out.style === 'bulb' ? -2 * s : 0);
      ctx.moveTo(x0, y + off); ctx.lineTo(x1, y + off); ctx.stroke();
    });
  } else if (out.style === 'puck') {
    const h = 16 * s; ctx.fillStyle = '#1a1b1f'; ctx.fillRect(x0, y - h / 2, x1 - x0, h); // aluminum track
    ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.fillRect(x0, y - h / 2, x1 - x0, 1.5 * s);
  } else if (out.style === 'fairy') {
    ctx.strokeStyle = '#b87333'; ctx.lineWidth = 0.9 * s; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
  } else if (out.style === 'cob') {
    const h = 11 * s; ctx.fillStyle = '#d8d2bd'; ctx.globalAlpha = 0.18; ctx.fillRect(x0, y - h / 2, x1 - x0, h); ctx.globalAlpha = 1;
  }
}

function drawBig(canvas) {
  const ids = (canvas.dataset.liveBig || '').split(',').filter(Boolean);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = canvas.clientWidth;
  if (!cssW || !ids.length) return;
  const key = [ids.join(','), cssW, ...ids.map(id => (Live.frames.get(id)?.rgb.length || 0) + ':' + JSON.stringify((S.hw.get(id)?.outputs || []).map(o => o.style)))].join('|');
  if (key !== Preview.key) { Preview.key = key; Preview.layout = buildLayout(ids, cssW); }
  const L = Preview.layout;
  const cssH = Math.ceil(L.height + (L.multi ? 0 : 12));
  if (canvas.height !== Math.round(cssH * dpr) || canvas.width !== Math.round(cssW * dpr)) {
    canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr); canvas.style.height = cssH + 'px';
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, cssW, cssH);
  let fresh = false;
  Preview.labels = [];
  for (const b of L.blocks) {
    const f = Live.frames.get(b.id);
    if (L.multi) { ctx.fillStyle = '#c3c9d6'; ctx.font = '600 11px system-ui'; ctx.fillText(b.name, 4, b.y + 10); }
    if (f && Date.now() - f.at < 3000) fresh = true;
    for (const out of b.outputs) {
      // Backing per row
      for (let row = 0; row < out.rows; row++) {
        const first = out.a + row * out.perRow, last = Math.min(out.z, first + out.perRow) - 1;
        const p0 = b.pos[first], p1 = b.pos[last];
        if (p0 && p1) drawBacking(ctx, out, p0.x - out.pitch / 2, p1.x + out.pitch / 2, p0.y);
      }
      for (let i = out.a; i < out.z; i++) {
        const p = b.pos[i];
        if (!p) continue;
        const r = f ? f.rgb[i * 3] : 0, g = f ? f.rgb[i * 3 + 1] : 0, bl = f ? f.rgb[i * 3 + 2] : 0;
        drawLed(ctx, out, p.x, p.y, r, g, bl, i);
      }
      // Output label under the block
      const lastP = b.pos[out.z - 1];
      if (lastP && (!L.multi || b.outputs.length > 1)) {
        const pins = out.pins?.length ? ` · GPIO ${out.pins.join(',')}` : '';
        const ly = out.y + out.rows * out.rowH + 9;
        const txt = `${b.outputs.length > 1 ? `Output ${out.index + 1} · ` : ''}${out.typeName || ''}${pins} · ${out.len} LEDs`;
        const hot = Preview.hover && Preview.hover.id === b.id && Preview.hover.index === out.index;
        ctx.font = '10px system-ui'; ctx.fillStyle = hot ? '#d6dbe6' : '#9aa2b5';
        ctx.fillText(txt, 4, ly);
        const tw = ctx.measureText(txt).width;
        // Clickable: change how this output's LEDs look in the preview.
        const look = S.hw.get(b.id)?.styles?.[out.style];
        const tag = `  ✎ ${look || 'Change look'}`;
        ctx.font = '600 10px system-ui'; ctx.fillStyle = hot ? '#ffffff' : '#9fb4ff';
        ctx.fillText(tag, 4 + tw, ly);
        Preview.labels.push({ id: b.id, index: out.index, x: 0, y: ly - 11, w: 8 + tw + ctx.measureText(tag).width, h: 15 });
      }
    }
    // Segment markers (single device): a colored tick under each LED, and the name at its first LED.
    if (!L.multi && S.cur?.full?.state?.seg?.length > 1 && f) {
      const fN = f.rgb.length / 3, total = S.cur.full.info.leds?.count || fN;
      S.cur.full.state.seg.forEach((sg, k) => {
        const a = Math.floor((sg.start * fN) / total), z = Math.ceil((sg.stop * fN) / total);
        const col = S.cur.seg === sg.id ? '#4f8cff' : ['#8a91a8', '#b08ad8', '#6cc4a4', '#d8b06c'][k % 4];
        ctx.fillStyle = col;
        for (let i = a; i < z; i++) { const p = b.pos[i]; if (p) ctx.fillRect(p.x - p.out.pitch / 2 + 0.5, p.y + p.out.rowH / 2 - 2, p.out.pitch - 1, 1.5); }
        const p = b.pos[a];
        if (p) { ctx.font = '600 10px system-ui'; ctx.fillText(sg.n || `Seg ${sg.id}`, p.x - p.out.pitch / 2 + 1, p.y - p.out.rowH / 2 + 1); }
      });
    }
  }
  $('.live-dot').classList.toggle('stale', !fresh);
  const pvIds = ($('#bigPreview').dataset.liveBig || '').split(',').filter(Boolean);
  $('#previewNote').textContent = fresh ? '' : allHeld(pvIds) ? '(paused while another app plays a show here)' : '(no data yet: the controller may be offline or busy)';
}

// How an output's LEDs are drawn in the preview (strip, bullet, bulb...). Saved per controller output.
async function setLedStyle(id, o, value) {
  await api(`devices/${id}`, { method: 'PATCH', body: { ledStyle: { [o.index]: value === o.guess ? null : value } } });
  const d = S.devices.find(x => x.id === id);
  if (d) d.ledStyle = { ...(d.ledStyle || {}), [o.index]: value };
  await loadHardware([id]);
}

// Clicking the label under the live preview opens a small menu of looks for that output.
function previewLabelAt(e) {
  const c = $('#bigPreview'), r = c.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  return (Preview.labels || []).find(l => x >= l.x && x <= l.x + l.w && y >= l.y && y <= l.y + l.h) || null;
}
$('#bigPreview').addEventListener('mousemove', e => {
  const hit = previewLabelAt(e);
  e.currentTarget.style.cursor = hit ? 'pointer' : '';
  Preview.hover = hit;
});
$('#bigPreview').addEventListener('mouseleave', () => { Preview.hover = null; });
$('#bigPreview').addEventListener('click', e => {
  const hit = previewLabelAt(e);
  if (!hit) return;
  const hw = S.hw.get(hit.id), o = hw?.outputs.find(x => x.index === hit.index);
  if (!o) return;
  $('#lookMenu')?.remove();
  const menu = el('div', { id: 'lookMenu', class: 'look-menu' },
    el('div', { class: 'hint' }, `Preview look${hw.outputs.length > 1 ? ` · Output ${o.index + 1}` : ''}`),
    ...Object.entries(hw.styles).map(([k, v]) => el('button', {
      class: k === o.style ? 'active' : '',
      onclick: async () => { menu.remove(); try { await setLedStyle(hit.id, o, k); } catch (err) { toast(err.message, true); } },
    }, (k === o.style ? '✓ ' : '') + v + (k === o.guess ? ' (detected)' : ''))));
  document.body.append(menu);
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  menu.style.left = Math.max(8, Math.min(window.innerWidth - mw - 8, e.clientX - 20)) + 'px';
  menu.style.top = (e.clientY + 12 + mh > window.innerHeight ? e.clientY - mh - 8 : e.clientY + 12) + 'px';
  setTimeout(() => document.addEventListener('pointerdown', function off(ev) { if (!menu.contains(ev.target)) { menu.remove(); document.removeEventListener('pointerdown', off, true); } }, true), 0);
});

// Device tab: LED outputs and their preview look.
function renderHardware() {
  const wrap = $('#devHw');
  const hw = S.hw.get(S.cur?.id);
  if (!wrap) return;
  if (!hw) { wrap.replaceChildren(el('div', { class: 'hint' }, 'Reading LED setup...')); return; }
  wrap.replaceChildren(...[
    hw.source === 'info' ? el('div', { class: 'hint' }, 'Could not read the LED settings (they may be PIN-protected), so this is a guess.') : null,
    ...hw.outputs.map(o => {
      const sel = el('select', {}, ...Object.entries(hw.styles).map(([k, v]) => el('option', { value: k }, v + (k === o.guess ? ' (detected)' : ''))));
      sel.value = o.style;
      sel.addEventListener('change', () => setLedStyle(S.cur.id, o, sel.value).catch(err => toast(err.message, true)));
      return el('div', { class: 'audio-row' },
        el('span', { class: 'nm' }, `Output ${o.index + 1}`),
        el('span', { class: 'src' }, `${o.typeName} · ${o.channels}${o.pins?.length ? ' · GPIO ' + o.pins.join(',') : ''} · LEDs ${o.start}-${o.start + o.len - 1}`),
        el('span', { style: 'flex:1' }), el('span', { class: 'src' }, 'Looks like'), sel);
    })].filter(Boolean));
}

function liveLoop() {
  if (!document.hidden) {
    if (S.cur) drawBig($('#bigPreview'));
    else $$('canvas.strip[data-live]').forEach(drawStrip);
  }
  requestAnimationFrame(liveLoop);
}
requestAnimationFrame(liveLoop);

// ---------- Audio reactive ----------
async function loadAudioEffects(id) {
  S.audioFx = new Map();
  S.audioFxInfo = { loading: true, id };
  if (!id) return;
  try {
    const r = await api(`devices/${id}/audio-effects`);
    const list = Array.isArray(r) ? r : r.list || [];
    list.forEach(e => S.audioFx.set(e.i, e.kind));
    S.audioFxInfo = { id, source: r.source || 'fxdata', error: r.error, count: list.length };
  } catch (e) { S.audioFxInfo = { id, source: 'none', error: e.message, count: 0 }; }
  if (S.cur) renderEffects();
}

function audioRow(d, st) {
  const role = st?.supported ? st.role || 'off' : null;
  const roleLabel = { send: 'Master (sending)', receive: 'Follower (receiving)', off: 'Off' }[role];
  const mic = st?.hasMic === true ? 'has mic' : st?.hasMic === false ? 'no mic' : 'mic unknown';
  return el('div', { class: 'audio-row' },
    el('span', { class: 'nm' }, d?.name || '?'),
    st?.error ? el('span', { class: 'src' }, 'offline') :
    !st?.supported ? el('span', { class: 'src' }, 'No AudioReactive support in this firmware') : [
      el('span', { class: 'role ' + role }, roleLabel),
      el('span', { class: 'src' }, `${mic}${st.source ? ' · ' + st.source : ''}`),
      st.peak != null ? el('span', { class: 'meter' }, el('i', { style: `width:${st.peak}%` })) : null,
    ]);
}

async function audioStatuses(ids) {
  return Promise.all(ids.map(async id => { try { return [id, await api(`devices/${id}/audio`)]; } catch (e) { return [id, { error: e.message }]; } }));
}

async function loadGroupAudio() {
  const g = S.groups.find(x => x.id === S.cur?.id);
  if (!g) return;
  const sel = $('#audioMaster');
  $('#audioStatus').replaceChildren(el('div', { class: 'hint' }, 'Checking audio support...'));
  const statuses = await audioStatuses(g.members);
  if (S.cur?.id !== g.id) return;
  const map = new Map(statuses);
  sel.replaceChildren(...g.members.map(id => {
    const d = S.devices.find(x => x.id === id), st = map.get(id);
    const tag = st?.hasMic ? ' (mic)' : st?.supported === false ? ' (no audio support)' : '';
    return el('option', { value: id, disabled: st?.supported === false }, (d?.name || id) + tag);
  }));
  const pick = g.audioSync?.master || g.members.find(m => isSound(m)) || statuses.find(([, st]) => st?.role === 'send')?.[0] || statuses.find(([, st]) => st?.hasMic)?.[0];
  if (pick) sel.value = pick;
  if (g.audioSync?.port) $('#audioPort').value = g.audioSync.port;
  $('#audioStatus').replaceChildren(...statuses.map(([id, st]) => audioRow(S.devices.find(x => x.id === id), st)));
}

async function groupAudio(enabled) {
  const g = S.groups.find(x => x.id === S.cur.id);
  const master = $('#audioMaster').value;
  if (enabled && !master) return toast('Pick a master controller first', true);
  try {
    const { results } = await api(`groups/${g.id}/audio`, { method: 'POST', body: { master, enabled, port: Number($('#audioPort').value) || 11988 } });
    g.audioSync = enabled ? { master, port: Number($('#audioPort').value) || 11988 } : null;
    const bad = results.filter(r => !r.ok);
    if (bad.length) window.PanelResults?.show({ key: 'async', title: "Audio sync: some controllers didn't take the setting", results });
    else toast(enabled ? 'Audio sync on' : 'Audio sync off');
    setTimeout(loadGroupAudio, 1500); // give controllers a moment to join the multicast group
  } catch (e) { toast(e.message, true); }
}
$('#audioOn').addEventListener('click', () => groupAudio(true));
$('#audioOff').addEventListener('click', () => groupAudio(false));
$('#audioFx').addEventListener('click', () => { $('#fxAudioOnly').checked = true; showTab('effects'); renderEffects(); });
$('#audioPc').addEventListener('click', () => window.PanelPCAudio?.open({ groupId: S.cur?.id }));
$('#btnPcAudio').addEventListener('click', () => window.PanelPCAudio?.open());
$('#btnThemes').addEventListener('click', () => window.PanelThemes.openForAll());

async function loadDeviceAudio() {
  const d = S.devices.find(x => x.id === S.cur?.id);
  if (!d) return;
  let st;
  try { st = await api(`devices/${d.id}/audio`); } catch (e) { st = { error: e.message }; }
  if (S.cur?.id !== d.id) return;
  $('#devAudio').replaceChildren(audioRow(d, st));
  $('#devAudioCtl').classList.toggle('hidden', !st?.supported);
  if (st?.role) $('#devAudioRole').value = st.role;
  if (!isSound(d) && st?.role === 'send') renderSoundRole(d, st); // suggest marking it a sound source
}
$('#devAudioApply').addEventListener('click', async () => {
  try {
    await api(`devices/${S.cur.id}/audio`, { method: 'POST', body: { role: $('#devAudioRole').value } });
    toast('Audio role saved');
    setTimeout(loadDeviceAudio, 1200);
    if (isSound(S.cur.id)) setTimeout(() => loadListeners(true), 1500);
  } catch (e) { toast(e.message, true); }
});

drawWheel();
loadAll().then(async () => {
  // If the server is still running its startup scan, show it.
  const s = await api('scan').catch(() => null);
  if (s?.running) scan();
});

// ---------- Quick controls ----------
S.selecting = false;
S.selected = new Set();

async function bulk(ids, state) {
  try {
    const { results } = await api('bulk/state', { method: 'POST', body: { ids, state } });
    results.filter(r => r.ok).forEach(r => S.states.set(r.id, r.state));
    report('bulk', 'Not every controller changed', results, state);
    if (!S.cur) renderHome();
  } catch (e) { toast(e.message, true); }
}
$('#allOn').addEventListener('click', () => bulk('all', { on: true }));
$('#allOff').addEventListener('click', () => bulk('all', { on: false }));
$('#allBri').addEventListener('input', e => throttled('allbri', () => bulk('all', { on: true, bri: Number(e.target.value) }), 200));

// Suggest groups from words that several controller names share ("Tree", "Window"), plus "Everything".
const STOP = new Set(['wled', 'the', 'and', 'of', 'led', 'leds', 'light', 'lights', 'strip', 'controller', '1', '2', '3', '4', '5']);
function suggestGroups() {
  const byWord = new Map();
  for (const d of lightDevices()) {
    const words = new Set(d.name.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w)));
    for (const w of words) byWord.set(w, [...(byWord.get(w) || []), d.id]);
  }
  const existing = new Set(S.groups.map(g => [...g.members].sort().join(',')));
  const out = [];
  for (const [w, ids] of byWord) {
    if (ids.length < 2) continue;
    const key = [...ids].sort().join(',');
    if (existing.has(key) || out.some(o => o.key === key)) continue;
    const name = w[0].toUpperCase() + w.slice(1) + (w.endsWith('s') ? '' : 's');
    out.push({ name, ids, key });
  }
  const all = lightDevices().map(d => d.id);
  if (all.length > 1 && !existing.has([...all].sort().join(','))) out.push({ name: 'Everything', ids: all, key: 'all' });
  return out.sort((a, b) => b.ids.length - a.ids.length).slice(0, 8);
}

function renderQuick() {
  $('#quickSec').classList.toggle('hidden', !S.devices.length);
  const sug = suggestGroups();
  $('#quickGroups').replaceChildren(...(sug.length ? [el('span', { class: 'qlabel' }, 'Quick groups:')] : []),
    ...sug.map(sg => el('button', { class: 'qchip', title: sg.ids.map(id => S.devices.find(d => d.id === id)?.name).join(', '), onclick: () => quickGroup(sg) },
      '+ ', el('b', {}, sg.name), ` (${sg.ids.length})`)));
}

async function quickGroup(sg) {
  try {
    await api('groups', { method: 'POST', body: { name: sg.name, members: sg.ids } });
    toast(`Group "${sg.name}" created`);
    loadAll();
  } catch (e) { toast(e.message, true); }
}

function toggleSelect(id) {
  if (S.selected.has(id)) S.selected.delete(id); else S.selected.add(id);
  updateSelBar(); renderHome();
}
function updateSelBar() {
  $('#selBar').classList.toggle('hidden', !S.selecting);
  $('#selCount').textContent = `${S.selected.size} selected`;
  ['#selOn', '#selOff', '#selGroup', '#selBri'].forEach(q => { $(q).disabled = !S.selected.size; });
}
function setSelecting(on) {
  S.selecting = on; if (!on) S.selected.clear();
  $('#btnSelect').classList.toggle('primary', on);
  updateSelBar(); renderHome();
}
$('#btnSelect').addEventListener('click', () => setSelecting(!S.selecting));
$('#selDone').addEventListener('click', () => setSelecting(false));
$('#selAll').addEventListener('click', () => { lightDevices().forEach(d => S.selected.add(d.id)); updateSelBar(); renderHome(); });
$('#selOn').addEventListener('click', () => bulk([...S.selected], { on: true }));
$('#selOff').addEventListener('click', () => bulk([...S.selected], { on: false }));
$('#selBri').addEventListener('input', e => throttled('selbri', () => bulk([...S.selected], { on: true, bri: Number(e.target.value) }), 200));
$('#selGroup').addEventListener('click', async () => {
  const name = el('input', { type: 'text', placeholder: 'e.g. Front yard', autocomplete: 'off' });
  const names = [...S.selected].map(id => S.devices.find(d => d.id === id)?.name).join(', ');
  setTimeout(() => name.focus(), 50);
  if (!(await dialog('Name the new group', [name, el('p', { class: 'hint' }, names)], 'Create'))) return;
  await quickGroup({ name: name.value.trim() || 'New group', ids: [...S.selected] });
  setSelecting(false);
});

// ---------- Hooks for the layout view ----------
window.PanelApp = {
  S, Live, isSound, lightDevices, loadAll, refreshDrive, scanReport, liveWatch, refreshStates, openSheet, toast, el, send, segPatch, setLedStyle, showTab, dialog,
  selectSegment(segId) { if (!S.cur) return; S.cur.seg = segId; renderSheetState(); },
};
$('#btnLayout').addEventListener('click', () => window.PanelLayout.open());

// ---------- Installed app: Quit button (only on the computer running the panel) ----------
api('app').then(info => {
  if (!info.canQuit) return;
  const b = $('#btnQuit');
  b.classList.remove('hidden');
  b.addEventListener('click', async () => {
    const msg = el('p', {}, 'Stop WLED Panel on this computer? Schedules, shows and PC audio stop until you open it again from the Start menu or desktop icon. Your lights keep showing what they show now.');
    if (!(await dialog('Quit WLED Panel', [msg], 'Quit'))) return;
    await api('app/quit', { method: 'POST' }).catch(() => {});
    document.body.innerHTML = '<div style="font:16px system-ui;padding:40px;color:#ccc;background:#0f1115;height:100vh">WLED Panel has stopped. Open it again from the Start menu, the desktop icon or your Applications folder.</div>';
  });
}).catch(() => {});
