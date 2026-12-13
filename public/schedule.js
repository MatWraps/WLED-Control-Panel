// Schedules: timers and sunrise/sunset automations for controllers and groups.
(() => {
  const $ = s => document.querySelector(s);
  const toast = (m, e) => window.PanelApp.toast(m, e);
  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k in n) n[k] = v;
      else n.setAttribute(k, v);
    }
    n.append(...kids.flat().filter(x => x != null && x !== false));
    return n;
  }
  async function api(path, method = 'GET', body) {
    const r = await fetch('api/' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Request failed');
    return j;
  }
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const TRIG = { time: 'At a time', sunset: 'Sunset', sunrise: 'Sunrise', dusk: 'Dusk (after sunset)', dawn: 'Dawn (before sunrise)' };
  const ACT = { scene: 'Turn on a scene', on: 'Turn on (as they were)', off: 'Turn off', brightness: 'Set brightness', stopShow: 'Stop the Big show' };
  // Older schedules (from before scenes) are moved over to scenes by the panel; these names are only shown if one is left.
  const OLD_ACT = { wledPreset: 'Run a WLED preset', show: 'Play a Big show preset', playlist: 'Play a playlist' };
  const SC = { status: null, sun: null, lib: { presets: [], playlists: [] }, scenes: [], timer: null };

  const fmtTime = (ms, tz) => new Date(ms).toLocaleString([], { timeZone: tz, weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const hm12 = hm => { if (!hm) return '—'; const [h, m] = hm.split(':').map(Number); return new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
  function trigText(t) {
    if (!t) return '';
    if (t.type === 'time') return hm12(t.time);
    const o = Number(t.offset) || 0;
    return TRIG[t.type].replace(/ \(.*\)/, '') + (o ? ` ${o > 0 ? '+' : '−'}${Math.abs(o)} min` : '');
  }
  function daysText(d) {
    if (d.length === 7) return 'Every day';
    if (d.join() === '1,2,3,4,5') return 'Weekdays';
    if (d.join() === '0,6') return 'Weekends';
    return d.map(i => DAYS[i]).join(', ');
  }
  function targetText(t) {
    const S = window.PanelApp.S;
    if (t.scene) return 'The scene\'s lights';
    if (t.all) return 'All controllers';
    const names = [...(t.groups || []).map(id => S.groups.find(g => g.id === id)?.name), ...(t.devices || []).map(id => S.devices.find(d => d.id === id)?.name)].filter(Boolean);
    return names.length ? names.join(', ') : 'No controllers picked';
  }
  function actionText(a) {
    if (a.type === 'scene') { const sc = SC.scenes.find(x => x.id === a.sceneId); return sc ? `${sc.icon || '✨'} ${sc.name}` : '⚠ Scene was deleted'; }
    if (a.type === 'on') return 'Turn on' + (a.bri ? ` at ${Math.round(a.bri / 2.55)}%` : '');
    if (a.type === 'brightness') return `Brightness ${Math.round((a.bri || 128) / 2.55)}%`;
    if (a.type === 'wledPreset') return `WLED preset ${a.ps}`;
    if (a.type === 'show') return 'Big show: ' + (SC.lib.presets.find(p => p.id === a.presetId)?.name || 'missing preset');
    if (a.type === 'playlist') return 'Playlist: ' + (SC.lib.playlists.find(p => p.id === a.playlistId)?.name || 'missing playlist');
    return ACT[a.type] || OLD_ACT[a.type];
  }

  // ---------- location ----------
  function renderLocation() {
    const st = SC.status, s = st.settings || {}, sun = SC.sun?.days?.[0];
    const zones = Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [st.tz];
    const tzSel = el('select', {}, el('option', { value: '' }, `This computer's (${Intl.DateTimeFormat().resolvedOptions().timeZone})`), ...zones.map(z => el('option', { value: z }, z.replace(/_/g, ' '))));
    tzSel.value = s.tz || '';
    const lat = el('input', { class: 'num', type: 'number', step: 0.0001, placeholder: 'Latitude', value: s.lat ?? '' });
    const lon = el('input', { class: 'num', type: 'number', step: 0.0001, placeholder: 'Longitude', value: s.lon ?? '' });
    const saveLoc = async patch => { try { SC.status = await api('schedules/settings', 'PUT', patch); await loadSun(); render(); toast('Location saved'); } catch (e) { toast(e.message, true); } };
    const geo = () => {
      if (!navigator.geolocation) return toast('This browser cannot share its location', true);
      navigator.geolocation.getCurrentPosition(
        p => saveLoc({ lat: +p.coords.latitude.toFixed(4), lon: +p.coords.longitude.toFixed(4), place: 'This device\'s location' }),
        () => toast('The browser would not share its location. Browsers only allow it on https or localhost; type it in or copy it from a controller instead.', true), { timeout: 10000 });
    };
    const fromDev = async () => { try { const r = await api('schedules/location-from-device', 'POST', {}); SC.status = r; await loadSun(); render(); toast(`Copied the location from ${r.from}`); } catch (e) { toast(e.message, true); } };
    $('#schedLoc').replaceChildren(
      el('div', { class: 'sched-loc-head' }, el('h3', {}, '☀ Sunrise and sunset'),
        sun ? el('div', { class: 'sun-row' }, el('span', {}, '🌅 ', el('b', {}, hm12(sun.sunrise))), el('span', {}, '🌇 ', el('b', {}, hm12(sun.sunset))), el('span', { class: 'hint' }, `dawn ${hm12(sun.dawn)} · dusk ${hm12(sun.dusk)} · today`))
          : el('span', { class: 'hint' }, 'Set your location to use sunrise and sunset.')),
      el('div', { class: 'lrow' }, el('span', {}, 'Time zone'), tzSel, el('button', { class: 'btn ghost xs', onclick: () => saveLoc({ tz: tzSel.value }) }, 'Save')),
      el('div', { class: 'lrow' }, el('span', {}, `Location${s.place ? ` (${s.place})` : ''}`), lat, lon,
        el('button', { class: 'btn primary xs', onclick: () => saveLoc({ lat: lat.value, lon: lon.value, place: 'Typed in' }) }, 'Save'),
        el('button', { class: 'btn ghost xs', onclick: geo, title: 'Use this browser\'s location' }, '📍 Use my location'),
        el('button', { class: 'btn ghost xs', onclick: fromDev, title: 'WLED keeps a location under Config > Time & Macros' }, '⌁ Copy from a controller')),
      el('p', { class: 'hint' }, 'Only rough coordinates are needed (a couple of decimals is plenty). Times follow the time zone above, including daylight saving.'),
    );
  }

  // ---------- list ----------
  function renderList() {
    const st = SC.status;
    $('#schedClock').textContent = `Now ${new Date().toLocaleTimeString([], { timeZone: st.tz, hour: 'numeric', minute: '2-digit' })} (${st.tz.replace(/_/g, ' ')})`;
    const list = st.schedules;
    $('#schedList').replaceChildren(...(list.length ? list : []).map(s => {
      const sunNoLoc = !st.location && [s.start, s.end].some(t => t && t.type !== 'time');
      const next = s.next?.start ? fmtTime(s.next.start, st.tz) : null;
      const card = el('div', { class: 'card sched-card' + (s.enabled ? '' : ' off') },
        el('div', { class: 'sched-row' },
          el('label', { class: 'switch', title: s.enabled ? 'On' : 'Paused' }, el('input', { type: 'checkbox', checked: s.enabled, onchange: async e => { await api('schedules/' + s.id, 'PUT', { ...s, enabled: e.target.checked }); load(); } }), el('i')),
          el('div', { class: 'sched-main' },
            el('b', {}, s.name),
            el('div', { class: 'sched-when' }, `${trigText(s.start)}${s.end ? ` → off at ${trigText(s.end)}` : ''} · ${daysText(s.days)}`),
            el('div', { class: 'hint' }, `${actionText(s.action)} · ${targetText(s.targets)}`),
            el('div', { class: 'hint' }, sunNoLoc ? '⚠ Needs your location (above) to know when the sun sets.' : s.enabled ? (next ? `Next: ${next}` : 'No upcoming run') : 'Paused',
              s.lastResult ? ` · Last ran ${fmtTime(s.lastResult.at, st.tz)}${s.lastResult.ok ? (s.lastResult.failed ? `, ${s.lastResult.failed} controller(s) didn't answer` : ', OK') : ': ' + s.lastResult.error}` : '')),
          el('div', { class: 'lib-btns' },
            el('button', { class: 'btn ghost xs', title: 'Run it now', onclick: async () => { const r = await api(`schedules/${s.id}/run`, 'POST', {}); toast(r.ok ? `Ran "${s.name}"` : r.error, !r.ok); load(); } }, '▶ Run now'),
            el('button', { class: 'btn ghost xs', onclick: () => edit(s) }, '✎ Edit'),
            el('button', { class: 'btn danger xs', onclick: async () => { if (!confirm(`Delete "${s.name}"?`)) return; await api('schedules/' + s.id, 'DELETE'); load(); } }, '🗑'))));
      return card;
    }), ...(list.length ? [] : [el('p', { class: 'hint' }, 'No schedules yet. Start from one of the ideas above or press + New schedule.')]));
    $('#schedLog').replaceChildren(...(st.log.length ? st.log.slice(0, 8).map(l => el('div', {}, `${fmtTime(l.at, st.tz)} · ${l.name} (${l.which === 'end' ? 'off' : 'start'}${l.manual ? ', by hand' : ''}) · ${l.ok ? 'OK' : l.error}`)) : ['Nothing has run since the panel started.']));
  }

  const TEMPLATES = [
    { label: '✨ A scene at sunset, off at 11 PM', s: { name: 'Evening scene', start: { type: 'sunset', offset: 0 }, end: { type: 'time', time: '23:00' }, action: { type: 'scene' }, targets: { scene: true } } },
    { label: '🌇 On at sunset, off at 11 PM', s: { name: 'Sunset to 11 PM', start: { type: 'sunset', offset: 0 }, end: { type: 'time', time: '23:00' }, action: { type: 'on' }, targets: { all: true } } },
    { label: '🌅 Off at sunrise', s: { name: 'Off at sunrise', start: { type: 'sunrise', offset: 0 }, action: { type: 'off' }, targets: { all: true } } },
    { label: '🌙 Dim at 10 PM', s: { name: 'Dim for the night', start: { type: 'time', time: '22:00' }, action: { type: 'brightness', bri: 60 }, targets: { all: true } } },
  ];
  function renderTemplates() {
    $('#schedTemplates').replaceChildren(el('span', { class: 'hint' }, 'Ideas:'), ...TEMPLATES.map(t => el('button', { class: 'btn ghost xs', onclick: () => edit({ ...JSON.parse(JSON.stringify(t.s)), days: [0, 1, 2, 3, 4, 5, 6], enabled: true }, true) }, t.label)));
  }
  function render() { renderLocation(); renderTemplates(); renderList(); }

  // ---------- editor ----------
  function trigEditor(t, allowNone) {
    const wrap = el('div', { class: 'trig' });
    const type = el('select', {}, ...(allowNone ? [el('option', { value: '' }, 'Leave them on (no end)')] : []), ...Object.entries(TRIG).map(([k, v]) => el('option', { value: k }, allowNone ? (k === 'time' ? 'Turn off at a time' : 'Turn off at ' + v.toLowerCase()) : v)));
    type.value = t?.type || '';
    const time = el('input', { type: 'time', value: t?.time || (allowNone ? '23:00' : '18:00'), class: 'num' });
    const off = el('input', { type: 'number', class: 'num', step: 5, value: t?.offset || 0, title: 'Minutes before (−) or after (+)' });
    const offWrap = el('span', { class: 'chk' }, off, ' min (− before, + after)');
    const sync = () => { time.classList.toggle('hidden', type.value !== 'time'); offWrap.classList.toggle('hidden', !type.value || type.value === 'time'); };
    type.onchange = sync; sync();
    wrap.append(type, time, offWrap);
    wrap.value = () => (type.value ? { type: type.value, time: time.value, offset: Number(off.value) || 0 } : null);
    return wrap;
  }
  function edit(s, isNew) {
    const S = window.PanelApp.S;
    s = s ? JSON.parse(JSON.stringify(s)) : { name: 'Evening scene', enabled: true, days: [0, 1, 2, 3, 4, 5, 6], start: { type: 'sunset', offset: 0 }, end: { type: 'time', time: '23:00' }, targets: { scene: true }, action: { type: 'scene' } };
    if (!s.id) isNew = true;
    $('#schedDlgTitle').textContent = isNew ? 'New schedule' : 'Edit schedule';
    const name = el('input', { type: 'text', value: s.name, maxLength: 60, required: true });
    const start = trigEditor(s.start, false), end = trigEditor(s.end, true);
    const days = DAYS.map((d, i) => el('label', { class: 'day' }, el('input', { type: 'checkbox', checked: s.days.includes(i), value: i }), d));
    const all = el('input', { type: 'checkbox', checked: !!s.targets.all });
    const own = el('input', { type: 'checkbox', checked: !!s.targets.scene || (s.action.type !== 'scene' ? false : !s.targets.all && !(s.targets.devices || []).length && !(s.targets.groups || []).length) });
    const ownRow = el('label', { class: 'chk' }, own, ' The scene\'s own lights');
    const allRow = el('label', { class: 'chk' }, all, ' All controllers');
    const pickers = el('div', { class: 'pick-list' },
      ...S.groups.map(g => el('label', { class: 'chk' }, el('input', { type: 'checkbox', checked: (s.targets.groups || []).includes(g.id), 'data-g': g.id }), ' ▦ ' + g.name)),
      ...S.devices.filter(d => d.role !== 'sound').map(d => el('label', { class: 'chk' }, el('input', { type: 'checkbox', checked: (s.targets.devices || []).includes(d.id), 'data-d': d.id }), ' ⌁ ' + d.name)));
    const syncAll = () => { const useOwn = own.checked && act.value === 'scene'; ownRow.classList.toggle('hidden', act.value !== 'scene'); allRow.classList.toggle('hidden', useOwn); pickers.classList.toggle('hidden', all.checked || useOwn); };
    all.onchange = () => syncAll(); own.onchange = () => syncAll();
    const act = el('select', {}, ...Object.entries(ACT).map(([k, v]) => el('option', { value: k }, v)), ...(OLD_ACT[s.action.type] ? [el('option', { value: s.action.type }, OLD_ACT[s.action.type])] : []));
    act.value = s.action.type;
    const bri = el('input', { type: 'range', min: 1, max: 100, value: Math.round((s.action.bri || 255) / 2.55) });
    const briVal = el('b', { class: 'val' }, bri.value + '%'); bri.oninput = () => { briVal.textContent = bri.value + '%'; };
    const briRow = el('div', { class: 'lrow' }, el('span', {}, 'Brightness '), bri, briVal);
    const ps = el('input', { type: 'number', class: 'num', min: 1, max: 250, value: s.action.ps || 1 });
    const psRow = el('div', { class: 'lrow' }, el('span', {}, 'WLED preset number (as saved on each controller)'), ps);
    const scn = el('select', {}, ...(SC.scenes.length ? SC.scenes.map(x => el('option', { value: x.id }, `${x.icon || '✨'} ${x.name}`)) : [el('option', { value: '' }, 'No scenes yet')]));
    if (s.action.sceneId) scn.value = s.action.sceneId;
    const scnRow = el('div', { class: 'lrow' }, el('span', {}, 'Scene'), scn, el('button', { type: 'button', class: 'btn ghost xs', title: 'Make a new scene', onclick: () => { $('#schedDlg').close(); window.PanelNav.go('scenes').then(() => window.PanelScenes.edit(null)); } }, '+ New scene'));
    const pre = el('select', {}, ...(SC.lib.presets.length ? SC.lib.presets.map(p => el('option', { value: p.id }, p.name)) : [el('option', { value: '' }, 'No presets yet (Layout > Create > Library)')]));
    if (s.action.presetId) pre.value = s.action.presetId;
    const preRow = el('div', { class: 'lrow' }, el('span', {}, 'Big show preset'), pre);
    const pls = el('select', {}, ...(SC.lib.playlists.length ? SC.lib.playlists.map(p => el('option', { value: p.id }, p.name)) : [el('option', { value: '' }, 'No playlists yet (Layout > Create > Library)')]));
    if (s.action.playlistId) pls.value = s.action.playlistId;
    const plRow = el('div', { class: 'lrow' }, el('span', {}, 'Playlist'), pls);
    const syncAct = () => {
      scnRow.classList.toggle('hidden', act.value !== 'scene');
      syncAll();
      briRow.classList.toggle('hidden', !['on', 'brightness'].includes(act.value));
      briRow.firstChild.textContent = act.value === 'on' ? 'Brightness (100% keeps what it was)' : 'Brightness';
      psRow.classList.toggle('hidden', act.value !== 'wledPreset');
      preRow.classList.toggle('hidden', act.value !== 'show');
      plRow.classList.toggle('hidden', act.value !== 'playlist');
    };
    act.onchange = syncAct; syncAct();
    $('#schedDlgBody').replaceChildren(
      el('label', { class: 'field' }, 'Name', name),
      el('label', { class: 'field' }, 'When', start),
      el('label', { class: 'field' }, 'Until', end),
      el('div', { class: 'field' }, 'Days', el('div', { class: 'days' }, ...days)),
      el('label', { class: 'field' }, 'Do this', act), scnRow, briRow, psRow, preRow, plRow,
      el('div', { class: 'field' }, 'Which lights', ownRow, allRow, pickers),
    );
    const dlg = $('#schedDlg');
    dlg.returnValue = '';
    dlg.onclose = async () => {
      if (dlg.returnValue !== 'ok') return;
      const a = { type: act.value };
      if (act.value === 'on' && Number(bri.value) < 100) a.bri = Math.round(bri.value * 2.55);
      if (act.value === 'brightness') a.bri = Math.round(bri.value * 2.55);
      if (act.value === 'wledPreset') a.ps = Number(ps.value);
      if (act.value === 'scene') { if (!scn.value) return toast('Save a scene first', true); a.sceneId = scn.value; }
      if (act.value === 'show') { if (!pre.value) return toast('Save a Big show preset first', true); a.presetId = pre.value; }
      if (act.value === 'playlist') { if (!pls.value) return toast('Make a playlist first', true); a.playlistId = pls.value; }
      const body = {
        name: name.value || 'Schedule', enabled: s.enabled !== false, start: start.value(), end: end.value(),
        days: days.filter(d => d.firstChild.checked).map(d => Number(d.firstChild.value)),
        targets: act.value === 'scene' && own.checked ? { scene: true } : all.checked ? { all: true } : { groups: [...pickers.querySelectorAll('[data-g]:checked')].map(x => x.dataset.g), devices: [...pickers.querySelectorAll('[data-d]:checked')].map(x => x.dataset.d) },
        action: a,
      };
      if (!body.days.length) return toast('Pick at least one day', true);
      if (!body.targets.all && !body.targets.scene && !body.targets.groups.length && !body.targets.devices.length) return toast('Pick which lights', true);
      try {
        const saved = isNew ? await api('schedules', 'POST', body) : await api('schedules/' + s.id, 'PUT', body);
        toast(saved.next?.start ? `Saved. Next run ${fmtTime(saved.next.start, SC.status.tz)}` : 'Saved');
        load();
      } catch (e) { toast(e.message, true); }
    };
    dlg.showModal();
  }

  // ---------- open / close ----------
  async function loadSun() { try { SC.sun = await api('schedules/sun?days=1'); } catch { SC.sun = null; } }
  async function load() {
    try {
      let sn;
      [SC.status, SC.lib, sn] = await Promise.all([api('schedules'), api('studio'), api('scenes')]);
      SC.scenes = sn.scenes;
      await loadSun();
      render();
    } catch (e) { toast(e.message, true); }
  }
  // The Tools view (tools.js) owns opening/closing and tabs; these run when the Schedules tab shows/hides.
  function show() {
    load();
    clearInterval(SC.timer);
    SC.timer = setInterval(() => api('schedules').then(st => { SC.status = st; renderList(); }).catch(() => {}), 30000);
  }
  function hide() { clearInterval(SC.timer); }
  function init() {
    $('#schedNew').addEventListener('click', () => edit(null, true));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.PanelSchedule = { show, hide, _SC: SC };
})();
