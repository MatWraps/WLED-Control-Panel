// End-to-end smoke test against fake WLED devices. Run: npm test
const assert = require('assert');
const os = require('os');
const path = require('path');
process.env.WLED_PANEL_DATA = require('fs').mkdtempSync(path.join(os.tmpdir(), 'wledpanel-'));
process.env.WLED_PANEL_UPDATE_API = 'http://127.0.0.1:18995/repos/x/y'; // fake GitHub for the update checks
const sim = require('../sim/fake-wled');
const { server } = require('../server');
const holidays = require('../lib/holidays');
const { sweep } = require('../lib/discovery');

const fakes = [0, 1, 2].map(i => sim.start(i, 18801 + i));
const PORT = 18790;
const call = async (p, method = 'GET', body) => {
  const r = await fetch(`http://127.0.0.1:${PORT}/api/${p}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};

(async () => {
  await new Promise(r => server.listen(PORT, r));
  // Manual add
  const ids = [];
  for (let i = 0; i < 3; i++) {
    const r = await call('devices', 'POST', { ip: `127.0.0.1:${18801 + i}` });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    ids.push(r.body.id);
  }
  assert.strictEqual((await call('devices', 'POST', { ip: '127.0.0.1:1' })).status, 404);
  const listed = (await call('devices')).body;
  assert.strictEqual(listed.length, 3);
  // Names: Server description first, then the mDNS name, never just "WLED"
  assert.deepStrictEqual(listed.map(d => d.name), ['Roofline', 'Mega Tree', 'Porch Arch']);
  const { prettyMdns, pickName } = require('../lib/wled');
  assert.strictEqual(prettyMdns('wled-a1b2c3'), null);
  assert.strictEqual(prettyMdns('wled_garage-door.local'), 'Garage Door');
  assert.strictEqual(prettyMdns('MegaTree'), 'MegaTree');
  assert.strictEqual(pickName('1.2.3.4', { name: 'WLED' }, 'wled-a1b2c3'), 'WLED 1.2.3.4');
  assert.strictEqual(pickName('1.2.3.4', { name: 'Porch' }, 'wled-x'), 'Porch');

  // Full snapshot + single device control
  const full = await call(`devices/${ids[0]}/full`);
  assert.ok(full.body.effects.includes('Chase 3'));
  let st = await call(`devices/${ids[0]}/state`, 'POST', { on: true, bri: 200 });
  assert.strictEqual(st.body.bri, 200);

  // Seg without id = all segments (device 0 has 2 segments)
  st = await call(`devices/${ids[0]}/state`, 'POST', { seg: { col: [[1, 2, 3]] } });
  assert.deepStrictEqual(st.body.seg.map(s => s.col[0]), [[1, 2, 3], [1, 2, 3]]);

  // Name resolution
  st = await call(`devices/${ids[1]}/state`, 'POST', { seg: { fxName: ['Nope', 'Twinklefox'], palName: 'Colors Only' } });
  assert.strictEqual(st.body.seg[0].fx, sim.EFFECTS.indexOf('Twinklefox'));
  assert.strictEqual(st.body.seg[0].pal, 5);

  // Groups fan-out
  const g = (await call('groups', 'POST', { name: 'Yard', members: ids })).body;
  const gr = await call(`groups/${g.id}/state`, 'POST', { on: true, bri: 77, seg: { col: [[255, 0, 0], [0, 255, 0], [255, 255, 255]], fxName: 'Chase 3' } });
  assert.ok(gr.body.results.every(r => r.ok));
  for (const f of fakes) {
    assert.strictEqual(f.dev.state.bri, 77);
    assert.ok(f.dev.state.seg.every(s => s.fx === sim.EFFECTS.indexOf('Chase 3') && s.col[1][1] === 255));
  }

  // Native sync
  await call(`groups/${g.id}/native-sync`, 'POST', { leader: ids[0], enabled: true });
  assert.deepStrictEqual(fakes.map(f => f.dev.state.udpn.send), [true, false, false]);
  assert.deepStrictEqual(fakes.map(f => f.dev.state.udpn.recv), [false, true, true]);

  // Segment add/delete
  st = await call(`devices/${ids[2]}/state`, 'POST', { seg: [{ id: 0, stop: 75 }, { id: 1, start: 75, stop: 150 }] });
  assert.strictEqual(st.body.seg.length, 2);
  st = await call(`devices/${ids[2]}/state`, 'POST', { seg: { id: 1, stop: 0 } });
  assert.strictEqual(st.body.seg.length, 1);

  // Segment options (grouping, spacing, offset, reverse, mirror, freeze) reach WLED and come back in the state
  st = await call(`devices/${ids[2]}/state`, 'POST', { seg: { id: 0, grp: 3, spc: 1, of: 5, rev: true, mi: true, frz: true } });
  assert.deepStrictEqual((({ grp, spc, of, rev, mi, frz }) => ({ grp, spc, of, rev, mi, frz }))(st.body.seg[0]), { grp: 3, spc: 1, of: 5, rev: true, mi: true, frz: true });
  st = await call(`devices/${ids[2]}/state`, 'POST', { seg: { id: 0, grp: 1, spc: 0, of: 0, rev: false, mi: false, frz: false, tp: true } });
  assert.strictEqual(st.body.seg[0].grp, 1);
  assert.strictEqual(st.body.seg[0].tp, undefined, '2D options are ignored on a 1D strip, like WLED');
  // Scrolling Text direction: the settings for each firmware turn the letters upright (see public/segopts.js)
  {
    const vm = require('vm');
    const ctx = { window: {}, document: {} };
    vm.runInNewContext(require('fs').readFileSync(path.join(__dirname, '../public/segopts.js'), 'utf8'), ctx);
    const { dirPatch } = ctx.window.PanelSegOpts;
    const rot = c3 => Math.floor((c3 * 4) / 31) - 2; // WLED: map(c3, 0, 31, -2, 2)
    assert.deepStrictEqual(JSON.parse(JSON.stringify(dirPatch('left', '0.15.0'))), { o3: false, rev: false, mi: false, mY: false, tp: false, rY: false, c3: 16 });
    assert.strictEqual(rot(dirPatch('left', '0.15.0').c3), 0);
    assert.strictEqual(dirPatch('right', '0.15.0').o3, true);
    // 0.14/0.15 letters really rotate: transpose + reverse Y + letter turn +1 = upright, moving up
    const up15 = dirPatch('up', '0.15.3');
    assert.ok(up15.tp && up15.rY && !up15.rev && !up15.o3 && rot(up15.c3) === 1);
    assert.ok(dirPatch('down', '0.14.4').o3);
    // 0.16+ font engine flips letters across the diagonal: transpose + flip -1 = upright
    const up16 = dirPatch('up', '0.16.0-b1');
    assert.ok(up16.tp && !up16.rY && rot(up16.c3) === -1);
    // Check the 0.15 math: glyph col c,row r -> rotate +1 (x=r, y=w-1-c) -> reverse Y -> transpose -> physical (c, r)
    // (on a 32 x 8 panel the transposed picture is 8 columns by 32 rows; reverse Y flips those 32 rows)
    const w = 5, vH = 32;
    for (const [c, r] of [[0, 0], [4, 0], [0, 7], [3, 5]]) {
      let x = r, y = w - 1 - c; y = vH - 1 - y; [x, y] = [y, x];
      assert.deepStrictEqual([x - (vH - w), y], [c, r]);
    }
  }

  // Holiday suggestions
  const dec = holidays.suggest(new Date(2026, 11, 6));
  assert.strictEqual(dec.holidays[0].inSeason, true);
  assert.ok(dec.holidays.filter(h => h.inSeason).some(h => h.id === 'christmas'));
  const jun = holidays.suggest(new Date(2026, 5, 20));
  assert.ok(jun.holidays.filter(h => h.inSeason).map(h => h.id).includes('july4'));
  const sug = await call('suggestions/palettes?date=2026-10-20');
  assert.strictEqual(sug.body.holidays[0].id, 'halloween');

  // Audio: master with mic sends, others receive
  let a0 = (await call(`devices/${ids[0]}/audio`)).body;
  assert.strictEqual(a0.supported, true); assert.strictEqual(a0.hasMic, true); assert.strictEqual(a0.role, 'off');
  const ar = await call(`groups/${g.id}/audio`, 'POST', { master: ids[0], enabled: true });
  assert.ok(ar.body.results.every(r => r.ok), JSON.stringify(ar.body));
  assert.deepStrictEqual(fakes.map(f => f.dev.ar.mode), [1, 2, 2]);
  const a1 = (await call(`devices/${ids[1]}/audio`)).body;
  assert.strictEqual(a1.role, 'receive'); assert.strictEqual(a1.receiving, true);
  assert.strictEqual((await call(`groups/${g.id}/audio`, 'POST', { master: 'nope', enabled: true })).status, 400);
  await call(`groups/${g.id}/audio`, 'POST', { enabled: false });
  assert.deepStrictEqual(fakes.map(f => f.dev.ar.mode), [0, 0, 0]);
  // A busy controller (503) is retried, and the list isn't cached empty.
  fakes[0].dev.busy503 = 2;
  const afx = (await call(`devices/${ids[0]}/audio-effects`)).body;
  assert.strictEqual(afx.source, 'fxdata', JSON.stringify(afx).slice(0, 200));
  assert.ok(afx.list.length >= 20 && afx.list.some(e => e.kind === 'frequency'));
  assert.strictEqual(fakes[0].dev.busy503, 0, 'retried through the busy answers');

  // Live preview over SSE (upstream WebSocket)
  const ctrl = new AbortController();
  const r = await fetch(`http://127.0.0.1:${PORT}/api/live?ids=${ids[0]},${ids[1]}`, { signal: ctrl.signal });
  const reader = r.body.getReader();
  const seen = new Set(); let buf = '';
  while (seen.size < 2) {
    buf += new TextDecoder().decode((await reader.read()).value);
    for (const m of buf.matchAll(/data: (.*)\n/g)) { const msg = JSON.parse(m[1]); if (msg.rgb) seen.add(msg.id + ':' + Buffer.from(msg.rgb, 'base64').length); }
  }
  ctrl.abort();
  assert.deepStrictEqual([...seen].sort(), [`${ids[0]}:900`, `${ids[1]}:1800`].sort());

  // Rename: panel-only, then written to the controller, then reset
  let rn = (await call(`devices/${ids[1]}`, 'PATCH', { name: 'Big Tree', writeToDevice: false })).body;
  assert.strictEqual(rn.name, 'Big Tree'); assert.strictEqual(rn.customName, true); assert.strictEqual(fakes[1].dev.info.name, 'WLED');
  rn = (await call(`devices/${ids[1]}`, 'PATCH', { name: 'Mega Tree Left', writeToDevice: true })).body;
  assert.strictEqual(rn.wroteToDevice, true); assert.strictEqual(fakes[1].dev.info.name, 'Mega Tree Left'); assert.strictEqual(rn.customName, false);
  fakes[1].dev.info.name = 'WLED';
  rn = (await call(`devices/${ids[1]}`, 'PATCH', { resetName: true })).body;
  assert.strictEqual(rn.name, 'Mega Tree');

  // LED hardware: types and guessed looks, plus an override
  let hw = (await call(`devices/${ids[0]}/hardware`)).body;
  assert.strictEqual(hw.outputs[0].typeName, 'SK6812 RGBW'); assert.strictEqual(hw.outputs[0].rgbw, true); assert.strictEqual(hw.outputs[0].style, 'strip-5050');
  hw = (await call(`devices/${ids[1]}/hardware`)).body;
  assert.deepStrictEqual(hw.outputs.map(o => [o.start, o.len, o.style]), [[0, 300, 'bullet'], [300, 300, 'bullet']]);
  await call(`devices/${ids[1]}`, 'PATCH', { ledStyle: { 1: 'bulb' } });
  hw = (await call(`devices/${ids[1]}/hardware`)).body;
  assert.deepStrictEqual(hw.outputs.map(o => o.style), ['bullet', 'bulb']);
  await call(`devices/${ids[1]}`, 'PATCH', { ledStyle: { 1: null } });
  assert.strictEqual((await call(`devices/${ids[1]}/hardware`)).body.outputs[1].style, 'bullet');
  // LED styles: permanent/soffit, fairy and matrix looks are accepted; a style pick sends name + grouping/spacing
  await call(`devices/${ids[1]}`, 'PATCH', { ledStyle: { 0: 'puck', 1: 'fairy' } });
  assert.deepStrictEqual((await call(`devices/${ids[1]}/hardware`)).body.outputs.map(o => o.style), ['puck', 'fairy']);
  await call(`devices/${ids[1]}`, 'PATCH', { ledStyle: { 0: null, 1: null, 2: 'nonsense' } });
  assert.deepStrictEqual((await call(`devices/${ids[1]}/hardware`)).body.outputs.map(o => o.style), ['bullet', 'bullet']);
  await call(`devices/${ids[1]}/state`, 'POST', { on: true, seg: { fxName: ['Solid Pattern Tri'], palName: 'Colors Only', sx: 0, ix: 0, grp: 3, spc: 1 } });
  const s1 = fakes[1].dev.state.seg[0];
  assert.strictEqual(s1.fx, sim.EFFECTS.indexOf('Solid Pattern Tri')); assert.strictEqual(s1.grp, 3); assert.strictEqual(s1.spc, 1);

  // Quick actions
  const bk = (await call('bulk/state', 'POST', { ids: 'all', state: { on: false } })).body;
  assert.strictEqual(bk.results.length, 3); assert.ok(fakes.every(f => f.dev.state.on === false));
  await call('bulk/state', 'POST', { ids: [ids[0]], state: { on: true } });
  assert.deepStrictEqual(fakes.map(f => f.dev.state.on), [true, false, false]);

  // Layout save/load and house photo
  assert.strictEqual((await call('layout', 'PUT', { nope: 1 })).status, 400);
  const lay = { items: [{ id: 'a', deviceId: ids[0], segId: 0, shape: 'line', a: { x: 0, y: 10, z: 0 }, b: { x: 20, y: 10, z: 0 } }], house: { w: 40 } };
  assert.strictEqual((await call('layout', 'PUT', lay)).status, 200);
  assert.strictEqual((await call('layout')).body.items[0].b.x, 20);
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  let pr = await fetch(`http://127.0.0.1:${PORT}/api/layout/photo`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: jpg });
  assert.strictEqual(pr.status, 200);
  pr = await fetch(`http://127.0.0.1:${PORT}/api/layout/photo`);
  assert.strictEqual(pr.headers.get('content-type'), 'image/jpeg'); assert.strictEqual(Buffer.from(await pr.arrayBuffer()).length, jpg.length);
  pr = await fetch(`http://127.0.0.1:${PORT}/api/layout/photo`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'x' });
  assert.strictEqual(pr.status, 415);
  await fetch(`http://127.0.0.1:${PORT}/api/layout/photo`, { method: 'DELETE' });
  assert.strictEqual((await fetch(`http://127.0.0.1:${PORT}/api/layout/photo`)).status, 404);
  // Floor plan pictures, one per floor
  pr = await fetch(`http://127.0.0.1:${PORT}/api/layout/plan/f1`, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: jpg });
  assert.strictEqual(pr.status, 200);
  pr = await fetch(`http://127.0.0.1:${PORT}/api/layout/plan/f1`);
  assert.strictEqual(pr.headers.get('content-type'), 'image/png');
  assert.strictEqual((await fetch(`http://127.0.0.1:${PORT}/api/layout/plan/f2`)).status, 404, 'each floor has its own');
  assert.strictEqual((await fetch(`http://127.0.0.1:${PORT}/api/layout/plan/..%2Fx`)).status, 400);
  await fetch(`http://127.0.0.1:${PORT}/api/layout/plan/f1`, { method: 'DELETE' });
  assert.strictEqual((await fetch(`http://127.0.0.1:${PORT}/api/layout/plan/f1`)).status, 404);
  assert.strictEqual((await fetch(`http://127.0.0.1:${PORT}/api/layout/photo`)).status, 404, 'the house photo is separate');

  // Layout-wide shows over DDP
  const L3 = { items: [
    { id: 'r', deviceId: ids[0], segId: 0, shape: 'line', a: { x: -20, y: 10, z: 0 }, b: { x: 20, y: 10, z: 0 } },
    { id: 't', deviceId: ids[1], segId: 0, shape: 'tree', c: { x: -10, y: 0, z: 10 }, height: 16, radius: 5, strings: 16 },
    { id: 'p', deviceId: ids[2], segId: 0, shape: 'arc', a: { x: 5, y: 0, z: 8 }, b: { x: 13, y: 0, z: 8 }, height: 6 },
  ] };
  await call('layout', 'PUT', L3);
  await call('bulk/state', 'POST', { ids: 'all', state: { on: true } });
  let sh = await call('show/start', 'POST', { source: 'builtin', effect: 'rainbow-sweep', speed: 1 });
  assert.strictEqual(sh.status, 200, JSON.stringify(sh.body));
  assert.strictEqual(sh.body.targets.length, 3);
  await new Promise(r => setTimeout(r, 400));
  assert.ok(fakes.every(f => f.dev.ddpPackets > 0), 'every controller got DDP');
  // Left end of the roofline and right end differ in color (the sweep crosses the layout)
  const rb = fakes[0].dev.realtime.buf;
  const segLen = fakes[0].dev.state.seg[0].stop;
  assert.notDeepStrictEqual([...rb.subarray(0, 3)], [...rb.subarray((segLen - 1) * 3, segLen * 3)]);
  // Live preview now shows the streamed pixels
  assert.deepStrictEqual([...require('../sim/fake-wled').render(fakes[0].dev, Date.now()).subarray(0, 3)], [...fakes[0].dev.realtime.buf.subarray(0, 3)]);
  // Update while running, then mirror a master: the master is not streamed to
  assert.strictEqual((await call('show/update', 'POST', { effect: 'plasma', view: 'top' })).body.opts.effect, 'plasma');
  // Indoor show views are accepted (and fall back to front for anything unknown)
  assert.strictEqual((await call('show/update', 'POST', { view: 'around' })).body.opts.view, 'around');
  assert.strictEqual((await call('show/update', 'POST', { view: 'floors' })).body.opts.view, 'floors');
  assert.strictEqual((await call('show/update', 'POST', { view: 'sideways' })).body.opts.view, 'front');
  assert.strictEqual((await call('show/update', 'POST', { view: 'top' })).body.opts.view, 'top');
  sh = await call('show/start', 'POST', { source: 'master', masterId: ids[0] });
  assert.deepStrictEqual(sh.body.targets.map(t => t.id).sort(), [ids[1], ids[2]].sort());
  await new Promise(r => setTimeout(r, 1200));
  assert.strictEqual((await call('show')).body.masterLive, true);
  await call('show/stop', 'POST', {});
  assert.strictEqual((await call('show')).body.running, false);
  assert.strictEqual((await call('show/start', 'POST', { source: 'master' })).status, 400);

  // "Which lights" (#36): controllers left out of every Big show unless a scene names its own lights
  assert.deepStrictEqual((await call('show')).body.leftOut, []);
  let lt = await call('show/lights', 'POST', { skip: [ids[2], 'not-a-controller'] });
  assert.deepStrictEqual(lt.body.leftOut, [ids[2]], 'unknown ids are dropped');
  sh = await call('show/start', 'POST', { source: 'builtin', effect: 'rainbow-sweep', mode: 'stream' });
  assert.deepStrictEqual(sh.body.targets.map(t => t.id).sort(), [ids[0], ids[1]].sort(), 'left-out controller is not streamed to');
  lt = await call('show/lights', 'POST', { skip: [ids[1], ids[2]] });
  assert.deepStrictEqual(lt.body.targets.map(t => t.id), [ids[0]], 'a running show picks up the change');
  assert.ok(lt.body.results.length === 1, 'restart reports results');
  sh = await call('show/start', 'POST', { source: 'builtin', effect: 'rainbow-sweep', mode: 'stream', deviceIds: [ids[2]] });
  assert.deepStrictEqual(sh.body.targets.map(t => t.id), [ids[2]], 'a show aimed at chosen lights still uses them');
  await call('show/start', 'POST', { source: 'builtin', effect: 'rainbow-sweep', mode: 'stream' });
  lt = await call('show/lights', 'POST', { skip: ids });
  assert.strictEqual(lt.body.running, false, 'unticking every light stops the show');
  assert.ok(/Which lights/.test(lt.body.note));
  const none = await call('show/start', 'POST', { source: 'builtin', effect: 'rainbow-sweep' });
  assert.strictEqual(none.status, 400);
  assert.ok(/Which lights/.test(none.body.error), none.body.error);
  assert.deepStrictEqual((await call('show/lights', 'POST', { skip: [] })).body.leftOut, []);

  // v0.6: speed + intensity
  sh = await call('show/start', 'POST', { source: 'builtin', effect: 'sparkle', speed: 0.5, intensity: 0.9 });
  assert.strictEqual(sh.body.opts.intensity, 0.9);
  assert.strictEqual(sh.body.intensityLabels.sparkle, 'Density');
  assert.strictEqual((await call('show/update', 'POST', { speed: 3, intensity: 0.1 })).body.opts.speed, 3);
  // Studio: paint LED 0 and 5 of the roofline red then blue, save, run it as a show
  const k0 = `${ids[0]}:0`, k5 = `${ids[0]}:5`;
  const fxBody = { name: 'Blink', bg: [0, 0, 0], frames: [{ dur: 0.3, px: { [k0]: [255, 0, 0] } }, { dur: 0.3, fade: 0, px: { [k5]: [0, 0, 255] } }] };
  const fx = (await call('studio/effects', 'POST', fxBody)).body;
  assert.ok(fx.id && fx.frames.length === 2);
  // Draft preview (unsaved) works too
  sh = await call('show/start', 'POST', { source: 'custom', custom: fxBody, speed: 1 });
  assert.strictEqual(sh.status, 200, JSON.stringify(sh.body));
  sh = await call('show/start', 'POST', { source: 'custom', customId: fx.id, speed: 1, brightness: 1 });
  assert.strictEqual(sh.body.customName, 'Blink');
  await new Promise(r => setTimeout(r, 150));
  let rb2 = fakes[0].dev.realtime.buf;
  assert.deepStrictEqual([...rb2.subarray(0, 3)], [255, 0, 0], 'painted LED is red in frame 1');
  assert.deepStrictEqual([...rb2.subarray(15, 18)], [0, 0, 0]);
  await new Promise(r => setTimeout(r, 300));
  rb2 = fakes[0].dev.realtime.buf;
  assert.deepStrictEqual([...rb2.subarray(15, 18)], [0, 0, 255], 'frame 2 shows LED 5 blue');
  // Presets + playlist
  const p1 = (await call('studio/presets', 'POST', { name: 'Blink show', opts: { source: 'custom', customId: fx.id, speed: 1 } })).body;
  const p2 = (await call('studio/presets', 'POST', { name: 'Slow fire', opts: { source: 'builtin', effect: 'fire', speed: 0.4, intensity: 0.8 } })).body;
  const pl = (await call('studio/playlists', 'POST', { name: 'Evening', entries: [{ presetId: p1.id, dur: 2 }, { presetId: p2.id, dur: 2 }], loop: true })).body;
  sh = await call('show/playlist', 'POST', { playlistId: pl.id });
  assert.strictEqual(sh.status, 200, JSON.stringify(sh.body));
  assert.strictEqual(sh.body.playlist.current.name, 'Blink show');
  sh = await call('show/skip', 'POST', {});
  assert.strictEqual(sh.body.playlist.current.name, 'Slow fire');
  assert.strictEqual(sh.body.opts.effect, 'fire');
  await call('show/stop', 'POST', {});
  assert.strictEqual((await call('show')).body.playlist, null);
  // Export / import round trip; import onto a "different house" remaps by position
  const bundle = (await call('studio/export', 'POST', { playlists: [pl.id] })).body;
  assert.strictEqual(bundle.type, 'wled-panel-bundle');
  assert.strictEqual(bundle.effects.length, 1); assert.strictEqual(bundle.presets.length, 2);
  assert.ok(bundle.effects[0].pos[k0], 'export carries LED positions');
  const imp = (await call('studio/import', 'POST', bundle)).body;
  assert.strictEqual(imp.playlists[0].entries[0].presetId, imp.presets[0].id, 'playlist points to imported preset');
  assert.strictEqual(imp.presets[0].opts.customId, imp.effects[0].id);
  const foreign = JSON.parse(JSON.stringify(bundle));
  foreign.effects[0].frames = foreign.effects[0].frames.map(f => ({ ...f, px: Object.fromEntries(Object.entries(f.px).map(([k, v]) => ['otherhouse:' + k.split(':')[1], v])) }));
  foreign.effects[0].pos = Object.fromEntries(Object.entries(foreign.effects[0].pos).map(([k, v]) => ['otherhouse:' + k.split(':')[1], v]));
  const imp2 = (await call('studio/import', 'POST', foreign)).body;
  assert.strictEqual(imp2.remapped, 1);
  assert.deepStrictEqual(Object.keys(imp2.effects[0].frames[0].px), [k0], 'remapped to nearest local LED');
  assert.strictEqual((await call('studio/import', 'POST', { hello: 1 })).status, 400);
  await call(`studio/presets/${p1.id}`, 'DELETE');
  assert.strictEqual((await call(`studio/playlists/${pl.id}`)).body.entries.length, 1, 'deleting a preset drops it from playlists');

  // v0.6: schedules + sunrise/sunset
  const scheduler = require('../lib/scheduler');
  const { applyToDevices } = require('../server');
  scheduler.start({ applyToDevices, show: require('../lib/show'), studio: require('../lib/studio') });
  scheduler.stop();
  fakes[1].dev.lt = 40.71; fakes[1].dev.ln = -74.0;
  let ss = await call('schedules/location-from-device', 'POST', {});
  assert.strictEqual(ss.status, 200, JSON.stringify(ss.body));
  assert.strictEqual(ss.body.location.lat, 40.71);
  ss = await call('schedules/settings', 'PUT', { tz: 'America/New_York' });
  assert.strictEqual(ss.body.tz, 'America/New_York');
  assert.strictEqual((await call('schedules/settings', 'PUT', { tz: 'Mars/Base' })).status, 400);
  const sun = (await call('schedules/sun?days=1')).body;
  assert.match(sun.days[0].sunset, /^1[5-9]:\d\d$/);
  const grp = (await call('groups')).body[0];
  const sc = (await call('schedules', 'POST', { name: 'Dusk on', start: { type: 'sunset', offset: -15 }, end: { type: 'time', time: '23:30' }, targets: { groups: [grp.id] }, action: { type: 'on', bri: 200 } })).body;
  assert.ok(sc.next.start > Date.now() && sc.next.end > Date.now(), 'next run times computed');
  // Fire it by checking at its computed time
  await call('bulk/state', 'POST', { ids: grp.members, state: { on: false } });
  scheduler.list().find(x => x.id === sc.id).lastFired = {};
  await scheduler.check(sc.next.start + 30e3);
  for (const m of grp.members) { const s = (await call(`devices/${m}/state`)).body; assert.strictEqual(s.on, true); assert.strictEqual(s.bri, 200); }
  await scheduler.check(sc.next.start + 60e3); // no double fire the same day
  assert.strictEqual(scheduler._log.filter(l => l.id === sc.id).length, 1);
  await scheduler.check(sc.next.end + 10e3);
  for (const m of grp.members) assert.strictEqual((await call(`devices/${m}/state`)).body.on, false);
  // Run now + a WLED preset action + delete
  const sc2 = (await call('schedules', 'POST', { name: 'Preset 3', start: { type: 'time', time: '07:00' }, targets: { all: true }, action: { type: 'wledPreset', ps: 3 } })).body;
  const ran = (await call(`schedules/${sc2.id}/run`, 'POST', {})).body;
  assert.ok(ran.ok, JSON.stringify(ran));
  assert.strictEqual((await call(`devices/${ids[0]}/state`)).body.ps, 3);
  await call(`schedules/${sc2.id}`, 'DELETE');
  assert.strictEqual((await call('schedules')).body.schedules.length, 1);


  // v0.6: backups + rollback
  const r0 = fakes[0].dev;
  let bkp = (await call('backups', 'POST', { label: 'Good state' })).body;
  assert.ok(bkp.id && bkp.devices.every(d => d.ok), JSON.stringify(bk));
  assert.strictEqual(bkp.devices.find(d => d.id === ids[0]).presetCount, 2);
  // Mess things up: new look, presets lost, a setting changed
  const fxBefore = r0.state.seg[0].fx, briBefore = r0.state.bri;
  await call(`devices/${ids[0]}/state`, 'POST', { on: true, bri: 9, seg: [{ id: 0, fx: 7, col: [[0, 0, 255]] }] });
  r0.presets = { 0: {} };
  r0.lt = 12.5;
  const cmp = (await call(`backups/${bkp.id}/compare?device=${ids[0]}`)).body;
  assert.ok(cmp.settings.some(x => x.path === 'if.ntp.lt'), JSON.stringify(cmp.settings));
  assert.deepStrictEqual(cmp.presets.removed.sort(), ['Candy cane', 'Warm white']);
  assert.ok(cmp.look.some(x => x.path === 'bri'));
  const rs = (await call(`backups/${bkp.id}/restore`, 'POST', { deviceIds: [ids[0]], parts: ['state', 'presets', 'cfg'] })).body;
  assert.deepStrictEqual(rs.results[0].done, ['state', 'presets', 'cfg'], JSON.stringify(rs));
  assert.ok(rs.results[0].rebooting);
  assert.strictEqual(r0.state.bri, briBefore, 'brightness rolled back');
  assert.strictEqual(r0.state.seg[0].fx, fxBefore, 'effect rolled back');
  assert.strictEqual(r0.presets[1].n, 'Warm white', 'presets rolled back');
  assert.notStrictEqual(r0.lt, 12.5, 'setting rolled back');
  assert.ok(rs.undoBackupId && (await call('backups/' + rs.undoBackupId)).body.reason === 'before-restore');
  // Auto backup before writing a name to a controller
  // (changing audio sync earlier made one; a rename within 10 minutes of it doesn't pile up another)
  const nBefore = (await call('backups')).body.length;
  assert.ok((await call('backups')).body.some(m => m.reason === 'before-audio' && m.devices.some(d => d.id === ids[1] && d.ok)), 'auto backup before changing audio sync');
  await call(`devices/${ids[1]}`, 'PATCH', { name: 'Mega Tree', writeToDevice: true });
  assert.strictEqual((await call('backups')).body.length, nBefore);
  // Panel restore brings back deleted schedules; download + import round trip
  const schedCount = (await call('schedules')).body.schedules.length;
  for (const x of (await call('schedules')).body.schedules) await call('schedules/' + x.id, 'DELETE');
  await call(`backups/${bkp.id}/restore`, 'POST', { parts: [], panel: true });
  assert.strictEqual((await call('schedules')).body.schedules.length, schedCount);
  const dl = await fetch(`http://127.0.0.1:${PORT}/api/backups/${bkp.id}/download`).then(r => r.json());
  assert.strictEqual(dl.type, 'wled-panel-backup');
  const imported = (await call('backups/import', 'POST', dl)).body;
  assert.ok(imported.imported && imported.id !== bkp.id);
  await call('backups/' + imported.id, 'DELETE');
  assert.strictEqual((await call('backups/' + imported.id)).status, 404);
  assert.strictEqual((await call('backups/..%2F..%2Fetc')).status, 404);

  // v0.6: performance
  fakes.forEach(f => { f.dev.realtime = null; }); // let any earlier stream time out (realtime hides frame rate)
  Object.assign(fakes[1].dev.state, { on: true, bri: 128 }); fakes[1].dev.state.seg.forEach(g => { g.on = true; g.frz = false; g.fx = 9; }); // animating (Rainbow)
  const perfSt = (await call('performance?refresh=1')).body;
  const tree = perfSt.devices.find(d => d.id === ids[1]);
  assert.strictEqual(tree.level, 'crit', JSON.stringify(tree.warnings));
  assert.ok(tree.warnings.some(w => /memory/i.test(w.text)) && tree.warnings.some(w => /Frame rate/.test(w.text)) && tree.warnings.some(w => /WiFi/.test(w.text)));
  assert.strictEqual(perfSt.devices[0].level, 'crit', 'worst first');
  assert.strictEqual(perfSt.devices.find(d => d.id === ids[0]).level, 'ok');
  assert.ok(tree.last.heap > 0 && tree.targetFps === 42);
  assert.strictEqual(tree.fpsMode, 'animating');
  // A light that is off draws no frames (fps 0): not a frame-rate problem
  const perfOf = async id => (await call('performance?refresh=1')).body.devices.find(d => d.id === id);
  fakes[1].dev.state.on = false;
  let pt = await perfOf(ids[1]);
  assert.strictEqual(pt.last.fps, 0); assert.strictEqual(pt.last.on, false); assert.strictEqual(pt.fpsMode, 'off');
  assert.ok(!pt.warnings.some(w => /Frame rate/.test(w.text)), 'no frame-rate alert while off: ' + JSON.stringify(pt.warnings));
  assert.strictEqual(pt.avgFps, null);
  // Same at brightness 0
  Object.assign(fakes[1].dev.state, { on: true, bri: 0 });
  pt = await perfOf(ids[1]); assert.strictEqual(pt.fpsMode, 'off'); assert.ok(!pt.warnings.some(w => /Frame rate/.test(w.text)));
  // Solid redraws only ~3 times a second: still, not a problem
  fakes[1].dev.state.bri = 128; fakes[1].dev.state.seg.forEach(g => { g.fx = 0; });
  pt = await perfOf(ids[1]); assert.strictEqual(pt.last.fps, 3); assert.strictEqual(pt.fpsMode, 'still');
  assert.ok(!pt.warnings.some(w => /Frame rate/.test(w.text)), 'no frame-rate alert for Solid');
  // Back to an animated effect: the real problem shows again, judged only on animating samples
  fakes[1].dev.state.seg.forEach(g => { g.fx = 9; });
  pt = await perfOf(ids[1]); assert.strictEqual(pt.fpsMode, 'animating');
  assert.ok(pt.warnings.some(w => /Frame rate/.test(w.text)) && pt.avgFps > 10, 'off/still samples are left out of the average: ' + pt.avgFps);
  // Older WLED without /json/si: falls back to /json/info + /json/state
  fakes[1].dev.noSi = true; fakes[1].dev.state.on = false;
  pt = await perfOf(ids[1]); assert.strictEqual(pt.fpsMode, 'off'); assert.ok(require('../lib/perf')._P.get(ids[1]).noSi);
  fakes[1].dev.noSi = false; fakes[1].dev.state.on = true;
  assert.strictEqual(require('../lib/perf').drawMode({ on: true, bri: 50, seg: [{ fx: 0 }, { fx: 9, frz: true }] }), 'still');

  // Troubleshoot: plain-language findings with next steps, and a private bug-report summary
  {
    const fx = async () => (await call('troubleshoot?refresh=1')).body;
    let tr = await fx();
    const mine = (id, key) => tr.findings.find(f => f.device === id && f.key === key);
    assert.ok(mine(ids[1], 'wifi') && mine(ids[1], 'wifi').steps.length, 'weak WiFi found: ' + JSON.stringify(tr.findings.map(f => f.key)));
    assert.ok(mine(ids[1], 'fps'), 'low frame rate found');
    assert.ok(!tr.findings.some(f => f.device === ids[0]), 'healthy controller has no findings');
    assert.ok(tr.findings.every((f, i, a) => !i || ({ crit: 0, warn: 1, info: 2 })[a[i - 1].level] <= ({ crit: 0, warn: 1, info: 2 })[f.level]), 'worst first');
    // A controller that stops answering
    fakes[2].dev.offline = true;
    tr = await fx();
    const off = mine(ids[2], 'offline');
    assert.ok(off && off.level === 'crit' && off.action === 'scan' && off.title === 'Stopped responding', JSON.stringify(off));
    // Report: no addresses or names unless asked
    let rep = (await call('troubleshoot/report')).body.text;
    assert.ok(/WLED Control Panel diagnostics/.test(rep) && /Controller 2: /.test(rep) && /Stopped responding/.test(rep), rep);
    assert.ok(!/127\.0\.0\.1|Mega Tree|Roofline|AA:BB/.test(rep), 'report leaks addresses or names:\n' + rep);
    const iss = (await call('troubleshoot/report')).body.issue;
    assert.ok(iss.startsWith('https://github.com/MatWraps/WLED-Control-Panel/issues/new?') && decodeURIComponent(iss).includes('Controller 2: '), iss);
    rep = (await call('troubleshoot/report?names=1')).body.text;
    assert.ok(/Mega Tree/.test(rep) && !/127\.0\.0\.1/.test(rep), rep);
    assert.strictEqual(require('../lib/report').scrub('err 192.168.1.20:80 / aa:bb:cc:dd:ee:ff'), 'err [address] / [mac]');
    fakes[2].dev.offline = false;
    await call('performance?refresh=1');
    // Schedules: missed (panel off / asleep), half failed, needs a location
    const tz = scheduler.tzOf(), now = Date.now(), p = scheduler.partsIn(now, tz);
    const m = Math.floor((p.min - 90 + 1440) % 1440);
    const hhmm = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    const ms = (await call('schedules', 'POST', { name: 'Porch on', start: { type: 'time', time: hhmm }, targets: { all: true }, action: { type: 'on' } })).body;
    tr = await fx();
    assert.ok(!tr.findings.some(f => f.schedule === ms.id), 'a schedule made after its time is not "missed"');
    const live = scheduler.list().find(x => x.id === ms.id);
    live.editedAt = now - 3 * 864e5; live.lastFired = {};
    tr = await fx();
    const missed = tr.findings.find(f => f.schedule === ms.id && f.key === 'missed-start');
    assert.ok(missed && /^Didn't run at /.test(missed.title) && missed.subject === 'Porch on', JSON.stringify(tr.findings.filter(f => f.schedule)));
    live.lastResult = { at: now - 60e3, which: 'start', ok: true, devices: 3, failed: 1 };
    live.lastFired = { start: scheduler.partsIn(scheduler.epochOf(p.y, p.m, p.d, m, tz) > now ? now - 864e5 : now, tz).ymd };
    tr = await fx();
    assert.ok(tr.findings.some(f => f.schedule === ms.id && f.key === 'partial'), 'half-failed run');
    assert.ok(!tr.findings.some(f => f.schedule === ms.id && f.key === 'missed-start'), 'ran: not missed');
    const ss2 = (await call('schedules', 'POST', { name: 'Dusk', start: { type: 'sunset', offset: 0 }, targets: { all: true }, action: { type: 'on' } })).body;
    const st0 = require('../lib/store').get().settings, loc0 = { lat: st0.lat, lon: st0.lon };
    st0.lat = null; st0.lon = null;
    tr = await fx();
    assert.ok(tr.findings.some(f => f.schedule === ss2.id && f.key === 'noloc' && f.level === 'crit'));
    Object.assign(st0, loc0);
    rep = (await call('troubleshoot/report')).body.text;
    assert.ok(/Schedule \d: /.test(rep) && !/Porch on/.test(rep), rep);
    await call('schedules/' + ms.id, 'DELETE'); await call('schedules/' + ss2.id, 'DELETE');
  }
  // A restart shows up
  fakes[0].dev.bootAt = Date.now() - 7200e3; await call('performance?refresh=1');
  fakes[0].dev.bootAt = Date.now() - 5000;
  const pf2 = (await call('performance?refresh=1')).body.devices.find(d => d.id === ids[0]);
  assert.strictEqual(pf2.reboots.length, 1);
  assert.ok(pf2.warnings.some(w => /Restarted/.test(w.text)));
  require('../lib/perf').stop();


  // v0.6: optional password (remote access)
  const authLib = require('../lib/auth');
  assert.ok(authLib.isLocal('192.168.1.20') && authLib.isLocal('::ffff:10.0.0.5') && !authLib.isLocal('100.101.102.103') && !authLib.isLocal('8.8.8.8'));
  assert.strictEqual((await call('security', 'PUT', { password: 'short' })).status, 400);
  let sec = (await call('security', 'PUT', { user: 'admin', password: 'lights-on-2026', mode: 'remote' })).body;
  assert.strictEqual(sec.enabled, true);
  assert.strictEqual((await call('devices')).status, 200, 'local visitors skip the password in remote mode');
  assert.ok(!JSON.stringify((await call('schedules')).body).includes('salt'), 'hash never leaves the server');
  await call('security', 'PUT', { mode: 'always' });
  assert.strictEqual((await fetch(`http://127.0.0.1:${PORT}/api/devices`)).status, 401);
  const basic = p => ({ Authorization: 'Basic ' + Buffer.from(p).toString('base64') });
  assert.strictEqual((await fetch(`http://127.0.0.1:${PORT}/api/devices`, { headers: basic('admin:wrong') })).status, 401);
  assert.strictEqual((await fetch(`http://127.0.0.1:${PORT}/api/devices`, { headers: basic('admin:lights-on-2026') })).status, 200);
  assert.strictEqual((await fetch(`http://127.0.0.1:${PORT}/`, { headers: basic('admin:lights-on-2026') })).status, 200);
  await fetch(`http://127.0.0.1:${PORT}/api/security`, { method: 'PUT', headers: { ...basic('admin:lights-on-2026'), 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: false }) });
  assert.strictEqual((await call('devices')).status, 200);


  // Bent runs, data direction, matrix wiring
  const Sh = require('../public/shapes.js');
  const bent = { shape: 'line', a: { x: 0, y: 8, z: 0 }, mid: [{ x: 10, y: 8, z: 0 }, { x: 10, y: 8, z: 6 }, { x: 0, y: 8, z: 6 }], b: { x: 0, y: 8, z: 0.01 } };
  assert.ok(Math.abs(Sh.pathLength(bent) - 32) < 0.05);
  const bp = Sh.ledPositions(bent, 33);
  assert.ok(Math.abs(bp[10].x - 10) < 0.05 && Math.abs(bp[10].z) < 0.05, 'LED 10 sits on the first corner');
  assert.deepStrictEqual(Sh.ledPositions({ ...bent, reverse: true }, 33)[0], bp[32], 'reverse = data enters at the other end');
  const mx = { shape: 'matrix', c: { x: 0, y: 0, z: 0 }, width: 3, height: 1, cols: 4 };
  const corner = st => (q => [Math.round(q.x * 10) / 10, Math.round(q.y * 10) / 10])(Sh.ledPositions({ ...mx, start: st }, 8)[0]);
  assert.deepStrictEqual([corner('tl'), corner('tr'), corner('bl'), corner('br')], [[-1.5, 1], [1.5, 1], [-1.5, 0], [1.5, 0]]);
  const flat = Sh.ledPositions({ ...mx, tilt: Math.PI / 2 }, 8);
  assert.ok(flat.every(q => Math.abs(q.y - 0.5) < 1e-6), 'a matrix laid back 90° is flat');
  const L4 = JSON.parse(JSON.stringify(L3)); L4.items[0].mid = [{ x: 0, y: 10, z: 0 }, { x: 0, y: 2, z: 0 }];
  await call('layout', 'PUT', L4);
  sh = await call('show/start', 'POST', { source: 'builtin', effect: 'vertical-wave' });
  assert.strictEqual(sh.status, 200);
  await call('show/stop', 'POST', {});


  // PC as the audio source: WLED audio sync packets
  process.env.WLED_AUDIO_NO_MULTICAST = '1';
  const pca = require('../lib/pcaudio');
  const pk = pca.packet({ raw: 120, smth: 99.5, peak: true, fft: Array.from({ length: 16 }, (_, i) => i * 20), mag: 1234, hz: 440 });
  assert.strictEqual(pk.length, 44);
  assert.strictEqual(pk.toString('ascii', 0, 5), '00002'); assert.strictEqual(pk[5], 0);
  assert.strictEqual(pk.readFloatLE(12), 99.5); assert.strictEqual(pk[16], 1); assert.strictEqual(pk[18 + 15], 254, 'bands are capped at 254');
  assert.strictEqual(pk[18 + 3], 60); assert.strictEqual(pk.readFloatLE(40), 440);
  const udpIn = require('dgram').createSocket('udp4');
  const got = [];
  udpIn.on('message', m => got.push(m));
  await new Promise(r => udpIn.bind(18990, '127.0.0.1', r));
  assert.strictEqual((await call('pcaudio/frame', 'POST', { raw: 1 })).status, 400, 'no frames before start');
  // Each light's own sync mode, to be given back when the sound stops (issue #29)
  await call(`devices/${ids[0]}/audio`, 'POST', { role: 'off' }); // has a mic
  await call(`devices/${ids[1]}/audio`, 'POST', { role: 'send' });
  await call(`devices/${ids[2]}/audio`, 'POST', { role: 'off' }); // no mic
  fakes[0].dev.ar.pdm = true; // a PDM mic counts as a mic too
  fakes[0].dev.ar.listening = true;
  fakes[1].dev.ar.listening = fakes[2].dev.ar.listening = false; // their sync listener didn't open: "unconnected"
  process.env.WLED_AUDIO_CHECK_MS = '1000'; // 20 s in real use
  const pst = (await call('pcaudio/start', 'POST', { all: true, port: 18990, source: 'mic' })).body;
  assert.ok(pst.active && pst.results.every(r => r.ok), JSON.stringify(pst));
  assert.strictEqual(fakes[2].dev.ar.mode, 2, 'targets switched to receive');
  assert.strictEqual(fakes[2].dev.ar.port, 18990);
  await call('pcaudio/frame', 'POST', { raw: 200, smth: 150, peak: false, fft: new Array(16).fill(100), mag: 10, hz: 100 });
  await new Promise(r => setTimeout(r, 200));
  assert.ok(got.length >= 1 && got[0].length === 44 && got[0].readFloatLE(12) === 150, 'controller got an audio sync packet');
  assert.strictEqual((await call('pcaudio')).body.receiving, true);
  assert.deepStrictEqual(Object.keys(require('../lib/store').get().audioPrev).sort(), ids.slice(0, 3).sort(), 'own sync modes remembered');
  assert.strictEqual((await call('pcaudio')).body.needRestart.length, 0, 'no restart warning before the wait is over');
  await new Promise(r => setTimeout(r, 1300));
  let pstat = (await call('pcaudio')).body;
  assert.deepStrictEqual(pstat.needRestart.map(d => d.id).sort(), [ids[1], ids[2]].sort(), 'lights that stay unconnected need a restart: ' + JSON.stringify(pstat.needRestart));
  fakes[1].dev.ar.listening = true; // WLED's own retry worked
  await new Promise(r => setTimeout(r, 1300));
  pstat = (await call('pcaudio')).body;
  assert.deepStrictEqual(pstat.needRestart.map(d => d.id), [ids[2]], 'a light that connects by itself leaves the list: ' + JSON.stringify(pstat.needRestart));
  assert.strictEqual((await call(`devices/${ids[2]}/restart`, 'POST')).status, 200);
  assert.strictEqual(fakes[2].dev.ar.listening, true, 'restarted in receive: listener open');
  assert.strictEqual((await call('pcaudio')).body.needRestart.length, 0);
  await call('pcaudio/stop', 'POST', {});
  assert.strictEqual((await call('pcaudio')).body.active, false);
  await pca.idle();
  assert.strictEqual(fakes[0].dev.ar.mode, 1, 'light with a mic that was Off goes back to Send (keeps its mic, listener stays open)');
  assert.strictEqual(fakes[1].dev.ar.mode, 1, 'Send stays Send');
  assert.strictEqual(fakes[2].dev.ar.mode, 2, 'light without a mic that was Off stays on receive');
  assert.ok(fakes.every(f => f.dev.ar.port === 11988), 'own port back');
  assert.deepStrictEqual(require('../lib/store').get().audioPrev, {}, 'nothing left to restore');
  const audioMod = require('../lib/audio');
  assert.strictEqual(audioMod.restoreMode({ mode: 0, hasMic: true }, { othersListen: true }), 0, 'no Send where others listen');
  assert.strictEqual(audioMod.restoreMode({ mode: 2 }), 2);
  assert.strictEqual(audioMod.restoreMode({ mode: 0, hasMic: null }), 0);

  // DDP mode: the panel draws a ♪ effect from the sound and streams it; no audio sync packets go out
  got.length = 0;
  const ssd = (await call('show')).body;
  assert.ok(ssd.audioEffects.includes('snd-spectrum') && ssd.effects['snd-spectrum'], 'sound effects listed');
  const ddpSt = (await call('pcaudio/start', 'POST', { mode: 'ddp', source: 'mic' })).body;
  assert.ok(ddpSt.active && ddpSt.mode === 'ddp' && ddpSt.multicast === false, JSON.stringify(ddpSt));
  assert.strictEqual((await call('show/start', 'POST', { source: 'builtin', effect: 'snd-vu', brightness: 1 })).status, 200);
  await new Promise(r => setTimeout(r, 300));
  const dark = Buffer.from(fakes[0].dev.realtime.buf).reduce((a, b) => a + b, 0);
  for (let i = 0; i < 6; i++) { await call('pcaudio/frame', 'POST', { raw: 250, smth: 240, peak: i === 0, fft: new Array(16).fill(240), mag: 900, hz: 120 }); await new Promise(r => setTimeout(r, 30)); }
  const loud = Buffer.from(fakes[0].dev.realtime.buf).reduce((a, b) => a + b, 0);
  assert.ok(loud > dark, `loud sound lights more LEDs (${dark} -> ${loud})`);
  assert.strictEqual((await call('show')).body.soundLive, true);
  await new Promise(r => setTimeout(r, 150));
  assert.strictEqual(got.length, 0, 'no audio sync packets in DDP mode');
  await call('pcaudio/stop', 'POST', {}); await call('show/stop', 'POST', {});
  udpIn.close();

  // Music Assistant: the panel joins a (fake) Sendspin server as a player; music played to it drives the ♪ effects
  {
    const fake = await require('../sim/fake-sendspin').createServer({ port: 0 });
    const cfgd = (await call('ma', 'PUT', { enabled: true, server: '127.0.0.1:' + fake.port, mode: 'ddp', autoStart: true, show: { source: 'builtin', effect: 'snd-vu', brightness: 1 } })).body;
    assert.strictEqual(cfgd.config.enabled, true);
    let ms; for (let i = 0; i < 30 && !(ms = (await call('ma')).body).connected; i++) await new Promise(r => setTimeout(r, 100));
    assert.ok(ms.connected, 'connects to the Sendspin server: ' + JSON.stringify(ms));
    const cl = [...fake.clients][0];
    assert.ok(cl.hello.supported_roles.includes('player@v1') && cl.hello['player@v1_support'].supported_formats[0].codec === 'pcm', 'hello offers a PCM player');
    assert.strictEqual(cl.state.state, 'synchronized');
    fake.play(cl);
    await new Promise(r => setTimeout(r, 1200));
    ms = (await call('ma')).body;
    assert.ok(ms.playing && ms.lightsOn, 'music starts the lights: ' + JSON.stringify(ms));
    const shs = (await call('show')).body;
    assert.ok(shs.running && shs.soundLive && shs.opts.effect === 'snd-vu', 'the panel draws the sound effect');
    assert.strictEqual((await call('pcaudio')).body.source, 'music-assistant');
    fake.stop(cl);
    await call('ma/stop', 'POST');
    assert.strictEqual((await call('show')).body.running, false, 'stop ends the show');
    await call('ma', 'PUT', { enabled: false });
    assert.strictEqual((await call('ma')).body.connected, false);
    fake.close();
  }

  // Sound effects still light up on a flat layout (a roofline at one height): they work along the length instead
  {
    const E = require('../lib/show').EFFECTS, P0 = { palette: [[255, 0, 0], [0, 255, 0]], intensity: 0.5, speed: 1 };
    const A0 = { fft: new Array(16).fill(120), vol: 0.5, bass: 0.5, hold: 0.5, peaks: [], now: Date.now(), flat: true };
    const lit = fx => Array.from({ length: 100 }, (_, i) => E[fx].fn(i / 99, 0, 1, P0, i, A0)).filter(c => c[0] + c[1] + c[2] > 60).length;
    assert.ok(lit('snd-spectrum') > 80 && lit('snd-vu') > 30, 'flat layouts still react');
  }

  // Camera light mapper: coded patterns over DDP, decode a synthetic camera view, save as mMapped props
  const mapper = require('../lib/mapper');
  const MD = require('../public/mapdecode');
  const ms = (await call('mapper/start', 'POST', { level: 0.5 })).body;
  assert.ok(ms.active && ms.total > 0 && ms.bits === Math.ceil(Math.log2(ms.total + 1)), JSON.stringify(ms));
  assert.strictEqual(ms.frames, 2 + ms.bits * 2);
  const mD0 = ms.devices[0];
  await call('mapper/frame', 'POST', { frame: 2 + 2 * 1 }); // bit 1, not inverted
  await new Promise(r => setTimeout(r, 150));
  const mRb = fakes.find(f => f.dev.info.mac === mD0.id || f.dev.info.leds.count === mD0.count).dev.realtime.buf;
  for (let k = 0; k < 8; k++) assert.strictEqual(mRb[k * 3] > 0, ((mapper.gray(mD0.first + k) >> 1) & 1) === 1, 'LED ' + k + ' follows bit 1');
  assert.strictEqual((await call('mapper/frame', 'POST', { frame: 999 })).status, 400);
  const mpl = (await call('mapper/play', 'POST', { lead: 2, slot: 0.3 })).body;
  assert.ok(mpl.timeline.patterns === ms.bits * 2 && mpl.startsAt > Date.now(), 'timed run planned');
  // synthetic camera: each controller's LEDs on its own curve in a 900x500 picture
  const MW = 900, MH = 500, mTruth = [];
  ms.devices.forEach((d, di) => { for (let k = 0; k < d.count; k++) { const t = k / Math.max(1, d.count - 1); mTruth.push([60 + t * 780, 80 + di * 150 + 40 * Math.sin(t * 4 + di)]); } });
  const mRender = f => {
    const img = new Uint8Array(MW * MH).fill(20);
    for (let i = 0; i < ms.total; i++) {
      const on = f === 'on' || (f !== 'off' && (((mapper.gray(i + 1) >> f.bit) & 1) === (f.inv ? 0 : 1)));
      if (!on) continue;
      const [x, y] = mTruth[i];
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const X = Math.round(x) + dx, Y = Math.round(y) + dy; img[Y * MW + X] = Math.min(255, img[Y * MW + X] + Math.round(200 * Math.exp(-(dx * dx + dy * dy) / 2))); }
    }
    return img;
  };
  const mCam = []; for (let i = 0; i < ms.frames; i++) mCam.push(mRender(mapper.frameAt(i)));
  const mDec = MD.decode({ w: MW, h: MH, off: mCam[0], on: mCam[1], pats: mCam.slice(2), total: ms.total, bits: ms.bits, devices: ms.devices });
  const mErrs = mDec.points.map((p, i) => Math.hypot(p[0] - mTruth[i][0], p[1] - mTruth[i][1]));
  assert.ok(Math.max(...mErrs) < 3, 'decoded LED positions match the camera (max error ' + Math.max(...mErrs).toFixed(2) + 'px)');
  assert.ok(mDec.stats.every(st => st.found >= st.count * 0.8), JSON.stringify(mDec.stats));
  const mAp = (await call('mapper/apply', 'POST', { points: mDec.points, imgW: MW, imgH: MH, span: 40, lowest: 1, devices: ms.devices })).body;
  assert.ok(mAp.ok && mAp.ledsPlaced === ms.devices.reduce((a, d) => a + d.segs.reduce((b, sg) => b + Math.min(sg.stop, d.count) - sg.start, 0), 0), JSON.stringify(mAp));
  const mLay = (await call('layout')).body;
  const mMapped = mLay.items.filter(i => i.shape === 'mapped');
  assert.ok(mMapped.length >= ms.devices.length && mMapped.every(i => i.pts.length && i.c), 'mapped props saved');
  const mAll = mMapped.flatMap(i => require('../public/shapes').ledPositions(i, i.pts.length));
  const mXs = mAll.map(p => p.x), mYs = mAll.map(p => p.y);
  assert.ok(Math.abs(Math.max(...mXs) - Math.min(...mXs) - 40) < 0.5, 'span is 40 ft');
  assert.ok(Math.abs(Math.min(...mYs) - 1) < 0.2, 'lowest light at 1 ft');
  sh = await call('show/start', 'POST', { source: 'builtin', effect: 'rainbow-sweep' });
  assert.strictEqual(sh.status, 200, 'Big show runs on mMapped props');
  assert.strictEqual((await call('mapper')).body.active, false, 'starting a show stops the mapper');
  await call('show/stop', 'POST', {});

  // Ready-to-go theme catalog
  const cat = (await call('suggestions/palettes?date=2026-12-08')).body.catalog;
  assert.ok(cat.groups.length === 4 && cat.cats.length >= 30, 'categories');
  assert.ok(cat.themes.filter(t => t.cat === 'christmas').length >= 6, 'several Christmas themes');
  for (const lg of ['nfl', 'nba', 'mlb', 'nhl']) assert.ok(cat.themes.filter(t => t.cat === lg).length >= 30, lg + ' teams');
  assert.strictEqual(new Set(cat.themes.map(t => t.id)).size, cat.themes.length, 'theme ids are unique');
  assert.ok(cat.themes.every(t => t.looks.length && t.looks.every(k => cat.looks[k]) && t.colors.every(c => c.length === 3)), 'every look exists');
  assert.ok(cat.cats.find(c => c.id === 'christmas').inSeason && !cat.cats.find(c => c.id === 'july4').inSeason, 'seasons by date');
  const look = cat.looks[cat.themes.find(t => t.id === 'xmas-candycane').looks[0]];
  const ap2 = await call('bulk/state', 'POST', { ids: 'all', state: { on: true, seg: { col: [[255, 0, 0], [255, 255, 255], [255, 0, 0]], fxName: look.fx, palName: 'Colors Only', sx: look.sx, ix: look.ix } } });
  assert.ok(ap2.body.results.every(r => r.ok), 'a look applies to everything');

  // Native mode: controllers run the WLED effect themselves, the panel only sends effect numbers + a shared timebase
  const ddpAt = () => fakes.map(f => f.dev.ddpPackets);
  sh = await call('show/start', 'POST', { source: 'builtin', effect: 'rainbow-sweep', mode: 'stream', deviceIds: ids });
  assert.strictEqual(sh.body.run, 'stream');
  assert.ok(sh.body.bytesPerSec > 10000, 'a stream reports its network use');
  await new Promise(r => setTimeout(r, 300));
  let dv = (await call('drive')).body;
  assert.ok(ids.every(id => dv.devices[id].mode === 'streamed' && dv.devices[id].by === 'Big show'), JSON.stringify(dv.devices));
  assert.ok(dv.summary.streamed === 3 && dv.summary.bytesPerSec > 0);
  const tb0 = fakes.map(f => f.dev.tbCount || 0);
  sh = await call('show/start', 'POST', { source: 'builtin', effect: 'plasma', mode: 'native', speed: 1, intensity: 0.5, brightness: 0.8, palette: [[255, 0, 0], [0, 0, 255]], deviceIds: ids });
  assert.strictEqual(sh.status, 200, JSON.stringify(sh.body));
  assert.strictEqual(sh.body.run, 'native');
  assert.strictEqual(sh.body.targets.length, 0, 'nothing is streamed');
  assert.ok(sh.body.native.length === 3 && sh.body.native.every(n => n.ok));
  for (const f of fakes) {
    assert.ok(f.dev.state.seg.every(sg => sg.fx === sim.EFFECTS.indexOf('Plasma') && sg.pal === 4 && sg.sx === 128 && sg.ix === 128), 'every segment runs Plasma natively');
    assert.deepStrictEqual(f.dev.state.seg[0].col[1], [0, 0, 255]);
    assert.strictEqual(f.dev.state.bri, 204);
    assert.strictEqual(f.dev.realtime, null, 'leaves realtime mode at once');
    assert.ok(f.dev.state.udpn.nn === undefined, 'nn is per call');
  }
  assert.ok(fakes.every((f, i) => f.dev.tbCount > tb0[i]), 'timebase sent to every controller');
  const tbs = fakes.map(f => f.dev.timebase + Date.now());
  assert.ok(Math.max(...tbs) - Math.min(...tbs) < 100, 'effect clocks line up: ' + tbs);
  const ddp1 = ddpAt(); await new Promise(r => setTimeout(r, 300));
  assert.deepStrictEqual(ddpAt(), ddp1, 'no DDP packets in native mode');
  dv = (await call('drive')).body;
  assert.ok(ids.every(id => dv.devices[id].mode === 'native' && dv.devices[id].by === 'Big show'), JSON.stringify(dv.devices));
  assert.strictEqual(dv.summary.bytesPerSec, 0);
  assert.strictEqual(dv.summary.load, 'light');
  // Speed / intensity changes go out as numbers
  sh = await call('show/update', 'POST', { speed: 3, intensity: 1 });
  assert.ok(fakes.every(f => f.dev.state.seg[0].sx === 191 && f.dev.state.seg[0].ix === 255));
  // Re-sync
  const tb1 = fakes.map(f => f.dev.tbCount);
  assert.ok((await call('show/resync', 'POST', {})).body.lastSync);
  assert.ok(fakes.every((f, i) => f.dev.tbCount === tb1[i] + 1));
  // Panel-only effects fall back to streaming, and say why
  sh = await call('show/update', 'POST', { effect: 'snd-vu' });
  assert.strictEqual(sh.body.run, 'stream'); assert.ok(/♪/.test(sh.body.whyStream));
  sh = await call('show/start', 'POST', { source: 'custom', custom: fxBody, mode: 'native' });
  assert.strictEqual(sh.body.run, 'stream'); assert.ok(sh.body.whyStream);
  // Old presets with no mode keep streaming
  assert.strictEqual((await call('show/start', 'POST', { source: 'builtin', effect: 'plasma' })).body.run, 'stream');
  sh = await call('show/start', 'POST', { source: 'builtin', effect: 'fire', mode: 'native', deviceIds: [ids[0]] });
  assert.strictEqual(fakes[0].dev.state.seg[0].fx, sim.EFFECTS.indexOf('Fire 2012'));
  const stopped = (await call('show/stop', 'POST', {})).body;
  assert.ok(stopped.native, 'stopping a native show is reported as native');
  assert.strictEqual(fakes[0].dev.state.seg[0].fx, sim.EFFECTS.indexOf('Fire 2012'), 'lights keep running the effect');
  // Native shows skip left-out controllers too (#36)
  await call('show/lights', 'POST', { skip: [ids[0]] });
  sh = await call('show/start', 'POST', { source: 'builtin', effect: 'plasma', mode: 'native' });
  assert.strictEqual(sh.body.run, 'native');
  assert.deepStrictEqual(sh.body.native.map(n => n.id).sort(), [ids[1], ids[2]].sort(), 'native show leaves the unticked controller alone');
  assert.strictEqual(fakes[0].dev.state.seg[0].fx, sim.EFFECTS.indexOf('Fire 2012'), 'left-out controller untouched');
  await call('show/stop', 'POST', {});
  await call('show/lights', 'POST', { skip: [] });
  // Native names exist in WLED's effect list
  const NATIVE = require('../lib/show').NATIVE;
  for (const [k, n] of Object.entries(NATIVE)) assert.ok(n.fx.some(x => sim.EFFECTS.includes(x)), k + ' has a WLED effect');
  // A controller streamed by another app shows up as streamed
  fakes[1].dev.realtime = { buf: Buffer.alloc(fakes[1].dev.info.leds.count * 3), until: Date.now() + 60e3 };
  await require('../lib/perf').poll();
  dv = (await call('drive')).body;
  assert.strictEqual(dv.devices[ids[1]].mode, 'streamed'); assert.strictEqual(dv.devices[ids[1]].by, 'another app');
  fakes[1].dev.realtime = null;

  // Give way: another app (xLights at 10.9.9.9) streams E1.31 to controller 1, the panel steps back
  const backoff = require('../lib/backoff'), perf = require('../lib/perf'), liveHub = require('../lib/live');
  backoff._reset(); backoff.T.confirm = 300;
  const xl = () => { fakes[1].dev.realtime = { buf: Buffer.alloc(fakes[1].dev.info.leds.count * 3), until: Date.now() + 60e3, lm: 'E1.31', lip: '10.9.9.9' }; };
  xl();
  await perf.poll();
  assert.ok(!backoff.held(ids[1]), 'one sighting is not enough');
  await new Promise(r => setTimeout(r, 500)); // recheck runs
  assert.ok(backoff.held(ids[1]), 'held after the second look');
  assert.ok(!backoff.held(ids[0]));
  dv = (await call('drive')).body;
  assert.ok(dv.devices[ids[1]].held); assert.ok(/E1\.31 from 10\.9\.9\.9/.test(dv.devices[ids[1]].note)); assert.strictEqual(dv.summary.held, 1);
  // Live preview doesn't connect, and says why
  const msgs = []; const unsub = liveHub.subscribe(require('../lib/store').get().devices.find(d => d.id === ids[1]), m => msgs.push(m));
  assert.ok(msgs.some(m => m.held)); assert.strictEqual(liveHub._feeds.get(ids[1]).ws, undefined); unsub();
  // Home's state checks are answered from memory
  const gw = (await call(`devices/${ids[1]}/state`)).body; assert.ok(gw.givingWay);
  // A native Big show leaves it alone and the 60 s re-sync skips it
  const fx1 = fakes[1].dev.state.seg[0].fx;
  sh = await call('show/start', 'POST', { source: 'builtin', effect: 'fire', mode: 'native', deviceIds: [ids[0], ids[1]] });
  assert.strictEqual(sh.status, 200); assert.strictEqual(fakes[1].dev.state.seg[0].fx, fx1, 'held controller untouched');
  assert.ok(sh.body.native.find(n => n.id === ids[1]).held);
  const tbHeld = fakes[1].dev.tbCount; await call('show/resync', 'POST', {}); assert.strictEqual(fakes[1].dev.tbCount, tbHeld);
  // A schedule that comes due waits for it
  const scW = (await call('schedules', 'POST', { name: 'Dim', start: { type: 'time', time: '03:00' }, targets: { devices: [ids[1]] }, action: { type: 'brightness', bri: 77 } })).body;
  const briHeld = fakes[1].dev.state.bri;
  const ranW = (await call(`schedules/${scW.id}/run`, 'POST', {})).body;
  assert.strictEqual(ranW.waiting, 1); assert.strictEqual(fakes[1].dev.state.bri, briHeld);
  // The panel's own stream from this computer is never mistaken for another app
  assert.ok(!backoff.external({ id: ids[0], ip: '127.0.0.1:18801' }, { live: true, lm: 'DDP', lip: '127.0.0.1' }));
  // xLights stops: two clean checks and everything comes back
  fakes[1].dev.realtime = null;
  await perf.poll(); assert.ok(backoff.held(ids[1]));
  await perf.poll(); assert.ok(!backoff.held(ids[1]), 'released');
  await new Promise(r => setTimeout(r, 1500));
  assert.strictEqual(fakes[1].dev.state.bri, 77, 'waiting schedule applied');
  assert.strictEqual(fakes[1].dev.state.seg[0].fx, sim.EFFECTS.indexOf('Fire 2012'), 'joined the native show');
  await call('show/stop', 'POST', {});
  await call(`schedules/${scW.id}`, 'DELETE');
  // Turning give-way off: still shown as another app, but nothing is held
  assert.strictEqual((await call('giveway', 'PUT', { enabled: false })).body.enabled, false);
  xl(); await perf.poll(); await new Promise(r => setTimeout(r, 400)); await perf.poll();
  assert.ok(!backoff.held(ids[1]));
  dv = (await call('drive')).body; assert.strictEqual(dv.devices[ids[1]].by, 'another app'); assert.ok(/10\.9\.9\.9/.test(dv.devices[ids[1]].note));
  await call('giveway', 'PUT', { enabled: true });
  fakes[1].dev.realtime = null; backoff._reset();

  // ---------- Matrix panels: pictures, GIFs, 2D effects, packs ----------
  {
    const GIF = require('../public/gif.js');
    const mxFake = sim.start(6, 18807);
    const mx = (await call('devices', 'POST', { ip: '127.0.0.1:18807' })).body;
    let r = (await call('matrix')).body;
    assert.deepStrictEqual(r.devices.map(d => [d.name, d.w, d.h]), [['Matrix Sign', 32, 16]], 'only the 2D controller is a matrix');
    const desc = (await call(`matrix/${mx.id}`)).body;
    assert.ok(desc.isMatrix && desc.native.ok && desc.seg.w === 32 && desc.seg.h === 16);
    assert.ok(!(await call(`matrix/${ids[0]}`)).body.isMatrix, 'a strip is not a matrix');
    const fx2 = (await call(`matrix/${mx.id}/effects2d`)).body.effects;
    assert.ok(fx2.some(e => e.name === 'Polar Lights' && e.cat === 'Nature & fire') && !fx2.some(e => e.name === 'Chase 3' || e.name === 'Image'));
    // GIF round trip (encoder/decoder used on both sides)
    const w = 40, h = 24, frames = [0, 1, 2].map(k => ({ rgb: Uint8Array.from({ length: w * h * 3 }, (_, i) => ((i / 3 | 0) + k * 7) % 200), ms: 150 }));
    const dec = GIF.decode(GIF.encode(w, h, frames));
    assert.strictEqual(dec.frames.length, 3); assert.strictEqual(dec.frames[1].ms, 150);
    assert.strictEqual(dec.frames[2].rgba[4 * 10], frames[2].rgb[3 * 10], 'exact colors when 256 or fewer');
    // Upload: a big GIF is shrunk to 128 px on its long side
    const big = Buffer.from(GIF.encode(300, 150, [{ rgb: new Uint8Array(300 * 150 * 3).fill(90), ms: 100 }]));
    let up = await fetch(`http://127.0.0.1:${PORT}/api/media`, { method: 'POST', headers: { 'Content-Type': 'image/gif', 'X-Name': 'Big%20one.gif' }, body: big });
    const bigItem = await up.json();
    assert.strictEqual(up.status, 200); assert.deepStrictEqual([bigItem.name, bigItem.w, bigItem.h], ['Big one', 128, 64]);
    up = await fetch(`http://127.0.0.1:${PORT}/api/media`, { method: 'POST', headers: { 'Content-Type': 'image/gif' }, body: Buffer.from('not a gif at all') });
    assert.strictEqual(up.status, 400);
    // Packs that ship with the panel
    const cat = (await call('media/catalog')).body;
    const xmas = cat.packs.find(p => p.id === 'christmas');
    assert.ok(xmas && xmas.items.length >= 4 && cat.packs.length >= 4);
    r = (await call('media/catalog/add', 'POST', { packId: 'christmas' })).body;
    assert.strictEqual(r.added.length, xmas.items.length);
    assert.strictEqual((await call('media/catalog/add', 'POST', { packId: 'christmas' })).body.added.length, xmas.items.length, 'adding again does not duplicate');
    assert.strictEqual((await call('media')).body.length, 1 + xmas.items.length);
    assert.ok((await call('media/catalog')).body.packs.find(p => p.id === 'christmas').items.every(i => i.added));
    const snowman = (await call('media')).body.find(m => m.ref === 'christmas/snowman.gif');
    // Native: the picture is fitted, saved on the controller and played by WLED's Image effect
    let st = (await call(`matrix/${mx.id}/play`, 'POST', { kind: 'media', mediaId: snowman.id, mode: 'auto', fit: 'fill', speed: 2 })).body;
    assert.strictEqual(st.run, 'native', JSON.stringify(st));
    const files = Object.keys(mxFake.dev.files);
    assert.strictEqual(files.length, 1); assert.ok(/^snowman-[0-9a-f]{6}\.gif$/.test(files[0]));
    const onDev = GIF.decode(mxFake.dev.files[files[0]]);
    assert.deepStrictEqual([onDev.w, onDev.h], [32, 16], 'GIF made at the segment size');
    assert.strictEqual(mxFake.dev.state.seg[0].n, files[0]); assert.strictEqual(sim.EFFECTS[mxFake.dev.state.seg[0].fx], 'Image');
    assert.strictEqual(mxFake.dev.state.seg[0].sx, 192, 'speed 2x -> sx 192');
    let dv = (await call('drive')).body.devices[mx.id];
    assert.strictEqual(dv.mode, 'native'); assert.ok(/Snowman/.test(dv.by));
    assert.deepStrictEqual((await call(`matrix/${mx.id}/files`)).body.files.map(f => f.name), files);
    // Another fit makes a new file and tidies up the old copy
    st = (await call(`matrix/${mx.id}/play`, 'POST', { kind: 'media', mediaId: snowman.id, mode: 'native', fit: 'fit' })).body;
    assert.strictEqual(Object.keys(mxFake.dev.files).length, 1); assert.notStrictEqual(Object.keys(mxFake.dev.files)[0], files[0]);
    // Streamed on request: DDP frames at 32 x 16, Big show leaves this controller alone
    const before = mxFake.dev.ddpPackets;
    st = (await call(`matrix/${mx.id}/play`, 'POST', { kind: 'media', mediaId: bigItem.id, mode: 'stream' })).body;
    assert.strictEqual(st.run, 'stream'); assert.strictEqual(st.leds, 512);
    await new Promise(res => setTimeout(res, 700));
    assert.ok(mxFake.dev.ddpPackets > before, 'streamed over DDP');
    assert.strictEqual(mxFake.dev.realtime.buf[0], 90, 'picture pixels arrive');
    dv = (await call('drive')).body;
    assert.strictEqual(dv.devices[mx.id].mode, 'streamed'); assert.ok(dv.summary.bytesPerSec > 0);
    assert.ok(require('../lib/backoff') && !require('../lib/backoff').held(mx.id), 'our own stream is not "another app"');
    // Panel effect (streamed), then recorded into a GIF that can run natively
    st = (await call(`matrix/${mx.id}/play`, 'POST', { kind: 'fx', fx: 'countdown', params: { to: 'newyear' } })).body;
    assert.strictEqual(st.run, 'stream'); assert.strictEqual(st.fps, 30);
    assert.strictEqual((await call(`matrix/${mx.id}/adjust`, 'POST', { speed: 1.5, params: { to: 'christmas' } })).body.speed, 1.5);
    const baked = (await call('media/bake', 'POST', { deviceId: mx.id, fx: 'fireworks', seconds: 2 })).body;
    assert.deepStrictEqual([baked.w, baked.h, baked.source], [32, 16, 'effect']); assert.ok(baked.frames >= 20);
    assert.strictEqual((await call('media/bake', 'POST', { deviceId: mx.id, fx: 'clock' })).status, 400, 'the clock can only run live');
    assert.strictEqual((await call(`matrix/${mx.id}/stop`, 'POST')).body.stopped, true);
    // Not enough room on the controller: auto falls back to streaming and says why
    mxFake.dev.fsTotal = 50;
    st = (await call(`matrix/${mx.id}/play`, 'POST', { kind: 'media', mediaId: baked.id, mode: 'auto' })).body;
    assert.strictEqual(st.run, 'stream'); assert.ok(/Not enough room/.test(st.whyStream));
    assert.strictEqual((await call(`matrix/${mx.id}/play`, 'POST', { kind: 'media', mediaId: baked.id, mode: 'native' })).status, 400);
    mxFake.dev.fsTotal = 1408;
    // Play a file already on the controller; delete it; take a native picture off
    const f0 = Object.keys(mxFake.dev.files)[0];
    st = (await call(`matrix/${mx.id}/play-file`, 'POST', { name: f0 })).body;
    assert.strictEqual(st.run, 'native'); assert.strictEqual(mxFake.dev.state.seg[0].n, f0);
    await call(`matrix/${mx.id}/stop`, 'POST');
    assert.strictEqual(mxFake.dev.state.seg[0].n, ''); assert.strictEqual(mxFake.dev.state.seg[0].fx, 0);
    assert.strictEqual((await call(`matrix/${mx.id}/files`, 'DELETE', { name: f0 })).body.ok, true);
    assert.strictEqual(Object.keys(mxFake.dev.files).length, 0);
    // An ESP8266-style controller (no GIF player) streams instead
    const sv = mxFake.dev.info.arch; mxFake.dev.info.arch = 'esp8266';
    st = (await call(`matrix/${mx.id}/play`, 'POST', { kind: 'media', mediaId: snowman.id })).body;
    assert.strictEqual(st.run, 'stream'); assert.ok(/ESP8266/.test(st.whyStream));
    await call(`matrix/${mx.id}/stop`, 'POST'); mxFake.dev.info.arch = sv;
    // Share: export and import a pack file; rename and delete
    const pack = await (await fetch(`http://127.0.0.1:${PORT}/api/media/export?ids=${snowman.id}`)).json();
    assert.strictEqual(pack.items.length, 1);
    assert.strictEqual((await call('media/import', 'POST', pack)).body.added.length, 1);
    assert.strictEqual((await call(`media/${bigItem.id}`, 'PATCH', { name: 'Renamed_pic.png' })).body.name, 'Renamed pic');
    assert.strictEqual((await call(`media/${bigItem.id}`, 'DELETE')).body.ok, true);
    assert.strictEqual((await call(`media/${bigItem.id}.gif`)).status, 404);
    // Link import refuses web pages and odd schemes
    assert.strictEqual((await call('media/fetch?url=' + encodeURIComponent('file:///etc/passwd'))).status, 400);
    await call(`devices/${mx.id}`, 'DELETE');
    mxFake.server.close(); mxFake.dev.udp.close();
  }

  // v2.6: Scenes. Old Big show presets, playlists and preset schedules become scenes; scenes turn on from anywhere.
  {
    const scenesMod = require('../lib/scenes');
    const legacyPr = (await call('studio/presets', 'POST', { name: 'Legacy wave', opts: { source: 'builtin', effect: 'palette-wave', speed: 1 } })).body;
    const legacyPl = (await call('studio/playlists', 'POST', { name: 'Legacy list', entries: [{ presetId: legacyPr.id, dur: 5 }] })).body;
    const legacySc = (await call('schedules', 'POST', { name: 'Old show', start: { type: 'time', time: '03:10' }, targets: { devices: [ids[0]] }, action: { type: 'show', presetId: legacyPr.id } })).body;
    const legacyPs = (await call('schedules', 'POST', { name: 'Old preset', start: { type: 'time', time: '03:20' }, targets: { all: true }, action: { type: 'wledPreset', ps: 4 } })).body;
    let SN = (await call('scenes')).body;
    const wave = SN.scenes.find(x => x.from === legacyPr.id);
    assert.ok(wave && wave.look.kind === 'show' && wave.look.opts.effect === 'palette-wave', 'preset became a show scene');
    assert.strictEqual(wave.runs.run, 'stream', 'old presets without a mode keep streaming');
    const list = SN.scenes.find(x => x.from === legacyPl.id);
    assert.deepStrictEqual(list.look.steps, [{ sceneId: wave.id, dur: 5 }], 'playlist points at the migrated scene');
    let schs = (await call('schedules')).body.schedules;
    assert.deepStrictEqual(schs.find(x => x.id === legacySc.id).action, { type: 'scene', sceneId: wave.id });
    assert.deepStrictEqual(schs.find(x => x.id === legacySc.id).targets, { devices: [ids[0]], groups: [] }, 'migrated schedule keeps its own lights');
    const psScene = SN.scenes.find(x => x.id === schs.find(y => y.id === legacyPs.id).action.sceneId);
    assert.strictEqual(psScene.look.ps, 4);
    const before = SN.scenes.length;
    scenesMod.migrate(); scenesMod.migrate();
    assert.strictEqual((await call('scenes')).body.scenes.length, before, 'moving over runs once');
    await call('schedules/' + legacySc.id, 'DELETE'); await call('schedules/' + legacyPs.id, 'DELETE');

    // A look (theme colors + WLED effect) on a group
    const grpY = (await call('groups')).body[0];
    const look = (await call('scenes', 'POST', { name: 'Candy cane', icon: '🎄', targets: { groups: [grpY.id] }, bri: 150, look: { kind: 'look', seg: { col: [[255, 0, 0], [255, 255, 255], [0, 0, 0]], fxName: ['Nope', 'Chase 3'], palName: 'Colors Only', sx: 60, ix: 40 } } })).body;
    assert.strictEqual(look.runs.run, 'native');
    let r = (await call(`scenes/${look.id}/activate`, 'POST', {})).body;
    assert.strictEqual(r.failed, 0);
    for (const id of grpY.members) {
      const f = fakes[ids.indexOf(id)];
      assert.ok(f.dev.state.seg.every(sg => sg.fx === sim.EFFECTS.indexOf('Chase 3') && sg.sx === 60), 'look reached every segment');
      assert.strictEqual(f.dev.state.bri, 150);
    }
    assert.strictEqual((await call('scenes')).body.active.id, look.id);

    // "What's on now": capture, change, put back
    await call(`devices/${ids[1]}/state`, 'POST', { on: true, bri: 33, seg: { fxName: 'Twinklefox', col: [[0, 0, 255]] } });
    const snap = (await call('scenes/capture', 'POST', { targets: { devices: [ids[1]] }, name: 'Blue twinkle', save: true })).body;
    assert.strictEqual(snap.look.kind, 'snapshot');
    assert.deepStrictEqual(snap.targets.devices, [ids[1]]);
    await call(`devices/${ids[1]}/state`, 'POST', { bri: 200, seg: { fxName: 'Solid', col: [[9, 9, 9]] } });
    await call(`scenes/${snap.id}/activate`, 'POST', {});
    assert.strictEqual(fakes[1].dev.state.bri, 33);
    assert.strictEqual(fakes[1].dev.state.seg[0].fx, sim.EFFECTS.indexOf('Twinklefox'));
    assert.deepStrictEqual(fakes[1].dev.state.seg[0].col[0].slice(0, 3), [0, 0, 255]);

    // A whole-house show set to auto runs on the controllers when it can; a look takes the lights back
    const house = (await call('scenes', 'POST', { name: 'Wave', look: { kind: 'show', opts: { source: 'builtin', effect: 'palette-wave', palette: [[255, 0, 0], [0, 255, 0]], speed: 1, mode: 'auto' } } })).body;
    assert.strictEqual(house.runs.run, 'native');
    const snd = (await call('scenes', 'POST', { name: 'Beat', look: { kind: 'show', opts: { source: 'builtin', effect: 'snd-ripple', mode: 'auto' } } })).body;
    assert.strictEqual(snd.runs.run, 'stream'); assert.ok(snd.runs.why, 'says why it streams');
    r = (await call(`scenes/${house.id}/activate`, 'POST', {})).body;
    assert.strictEqual(r.run, 'native', JSON.stringify(r));
    assert.ok((await call('show')).body.running);
    await call(`scenes/${look.id}/activate`, 'POST', {});
    assert.ok(!(await call('show')).body.running, 'a look stops the Big show');

    // Playlist of scenes: steps, skip, stop; a Big show started by hand stops it
    const plS = (await call('scenes', 'POST', { name: 'Evening', look: { kind: 'playlist', steps: [{ sceneId: look.id, dur: 30 }, { sceneId: snap.id, dur: 30 }], loop: true } })).body;
    assert.strictEqual(plS.runs.run, 'native');
    await call(`scenes/${plS.id}/activate`, 'POST', {});
    SN = (await call('scenes')).body;
    assert.strictEqual(SN.playlist.current.name, 'Candy cane');
    assert.strictEqual(SN.active.id, plS.id, 'the playlist is the active scene');
    SN = (await call('scenes/skip', 'POST', {})).body;
    assert.strictEqual(SN.playlist.current.name, 'Blue twinkle');
    await call('show/start', 'POST', { source: 'builtin', effect: 'palette-wave', mode: 'native' });
    assert.strictEqual((await call('scenes')).body.playlist, null, 'starting a Big show by hand stops a scene playlist');
    await call('show/stop', 'POST', {});
    // A playlist can't contain itself; deleting a scene drops it from playlists
    const plS2 = (await call(`scenes/${plS.id}`, 'PUT', { ...plS, look: { ...plS.look, steps: [...plS.look.steps, { sceneId: plS.id, dur: 5 }] } })).body;
    assert.strictEqual(plS2.look.steps.length, 2);
    await call(`scenes/${snap.id}`, 'DELETE');
    assert.strictEqual((await call(`scenes/${plS.id}`)).body.look.steps.length, 1);

    // Schedules turn scenes on (with the scene's own lights) and off at the end time
    const scS = (await call('schedules', 'POST', { name: 'Candy at 3', start: { type: 'time', time: '03:30' }, end: { type: 'time', time: '03:40' }, targets: { scene: true }, action: { type: 'scene', sceneId: look.id } })).body;
    assert.deepStrictEqual(scS.targets, { scene: true });
    await call(`devices/${ids[0]}/state`, 'POST', { on: false });
    let run = (await call(`schedules/${scS.id}/run`, 'POST', {})).body;
    assert.ok(run.ok, JSON.stringify(run)); assert.strictEqual(run.devices, grpY.members.length);
    assert.strictEqual(fakes[0].dev.state.on, true);
    run = (await call(`schedules/${scS.id}/run`, 'POST', { which: 'end' })).body;
    assert.ok(run.ok); assert.strictEqual(fakes[0].dev.state.on, false);
    // ...or with lights the schedule picks
    const scS2 = (await call('schedules', 'POST', { name: 'Candy on one', start: { type: 'time', time: '03:50' }, targets: { devices: [ids[1]] }, action: { type: 'scene', sceneId: look.id } })).body;
    assert.strictEqual((await call(`schedules/${scS2.id}/run`, 'POST', {})).body.devices, 1);
    await call('schedules/' + scS.id, 'DELETE'); await call('schedules/' + scS2.id, 'DELETE');

    // Presets saved in the WLED app become scenes: one per name across controllers, kept in sync
    {
      const W = () => (call('scenes')).then(r => r.body.scenes.filter(x => x.wled));
      let r0 = (await call('scenes/sync-wled', 'POST', {})).body;
      assert.strictEqual(r0.controllers, 3);
      let ws = await W();
      const warm = ws.find(x => x.name === 'Warm white');
      assert.ok(warm, 'WLED preset imported');
      assert.deepStrictEqual(warm.targets.devices.sort(), ids.slice(0, 3).sort(), 'same name on every controller = one scene');
      assert.strictEqual(warm.look.kind, 'wledPreset'); assert.strictEqual(warm.favorite, false);
      assert.deepStrictEqual(warm.look.psBy, Object.fromEntries(ids.slice(0, 3).map(id => [id, 1])));
      assert.strictEqual(ws.filter(x => x.name === 'Warm white').length, 1);
      r0 = (await call('scenes/sync-wled', 'POST', {})).body;
      assert.deepStrictEqual([r0.added, r0.updated, r0.removed], [0, 0, 0], 'no duplicates on the next scan');
      // A preset only on one controller, under another number; one removed from a controller
      fakes[0].dev.presets[7] = { n: 'Roof chase', on: true, seg: [{ id: 0, col: [[0, 0, 255]] }] };
      fakes[1].dev.presets[9] = { n: 'warm  WHITE', on: true };
      delete fakes[2].dev.presets[2];
      r0 = (await call('scenes/sync-wled', 'POST', {})).body;
      ws = await W();
      const roof = ws.find(x => x.name === 'Roof chase');
      assert.deepStrictEqual(roof.targets.devices, [ids[0]]); assert.strictEqual(roof.look.ps, 7); assert.deepStrictEqual(roof.colors, ['#0000ff']);
      assert.strictEqual(ws.find(x => x.id === warm.id).look.psBy[ids[1]], 1, 'first preset with the name wins on a controller');
      assert.ok(!ws.find(x => x.name === 'Candy cane').targets.devices.includes(ids[2]), 'removed preset drops that controller');
      // Turning it on sends each controller its own number
      fakes[0].dev.state.ps = -1;
      await call(`scenes/${roof.id}/activate`, 'POST', {});
      assert.strictEqual(fakes[0].dev.state.ps, 7);
      // Starring keeps it in sync; editing detaches it; deleting keeps it gone
      await call(`scenes/${roof.id}`, 'PUT', { ...roof, favorite: true });
      fakes[0].dev.presets[7].n = 'Roof chase'; fakes[0].dev.presets[8] = { n: 'Roof chase', on: true };
      ws = await W();
      assert.ok(!ws.find(x => x.id === roof.id).wled.edited, 'a star is not an edit');
      await call(`scenes/${roof.id}`, 'DELETE');
      await call('scenes/sync-wled', 'POST', {});
      assert.ok(!(await W()).some(x => x.name === 'Roof chase'), 'deleted stays deleted');
      const cc = (await W()).find(x => x.name === 'Candy cane');
      await call(`scenes/${cc.id}`, 'PUT', { ...cc, name: 'My candy' });
      for (const f of fakes.slice(0, 3)) delete f.dev.presets[2];
      await call('scenes/sync-wled', 'POST', {});
      assert.ok((await call(`scenes/${cc.id}`)).body.wled.edited, 'edited scene kept when the preset goes away');
      delete fakes[0].dev.presets[7]; delete fakes[0].dev.presets[8]; delete fakes[1].dev.presets[9];
    }
    // A WLED preset scene never runs the same number on a controller that doesn't have that preset: there it is a
    // different preset, and one saved with segment bounds deletes segments ({stop:0}) - "lost segments" mid-run.
    {
      fakes[0].dev.presets[12] = { n: 'Garage blue', on: true, seg: [{ id: 0, col: [[0, 0, 255]] }] };
      const segsBefore = fakes[1].dev.state.seg.length;
      fakes[1].dev.presets[12] = { n: 'Old one-segment layout', on: true, seg: [{ id: 0, start: 0, stop: fakes[1].dev.info.leds.count }, ...fakes[1].dev.state.seg.filter(x => x.id > 0).map(x => ({ id: x.id, stop: 0 }))] };
      if (segsBefore < 2) await call(`devices/${ids[1]}/state`, 'POST', { seg: [{ id: 0, stop: 20 }, { id: 1, start: 20, stop: 40, on: true }] });
      const nSeg = fakes[1].dev.state.seg.length;
      assert.ok(nSeg >= 2, 'test controller has 2+ segments');
      await call('scenes/sync-wled', 'POST', {});
      const gb = (await call('scenes')).body.scenes.find(x => x.name === 'Garage blue');
      assert.deepStrictEqual(gb.targets.devices, [ids[0]]);
      const sch = (await call('schedules', 'POST', { name: 'Garage at night', start: { type: 'time', time: '04:10' }, targets: { all: true }, action: { type: 'scene', sceneId: gb.id } })).body;
      fakes[1].dev.state.ps = -1;
      const run = (await call(`schedules/${sch.id}/run`, 'POST', {})).body;
      assert.ok(run.ok, JSON.stringify(run));
      assert.strictEqual(fakes[0].dev.state.ps, 12);
      assert.strictEqual(fakes[1].dev.state.ps, -1, 'not sent a preset it does not have');
      assert.strictEqual(fakes[1].dev.state.seg.length, nSeg, 'segments kept');
      await call('schedules/' + sch.id, 'DELETE'); await call('scenes/' + gb.id, 'DELETE');
      delete fakes[0].dev.presets[12]; delete fakes[1].dev.presets[12];
    }
    // Presets that real controllers make hard to read: a busy controller, one that never saved a preset (404),
    // a damaged file (NULs / junk after the end), presets with no name. The Scenes page is told which failed and why.
    {
      const W = () => call('scenes').then(r => r.body);
      fakes[0].dev.presets[14] = { n: '', on: true, seg: [{ id: 0, col: [[0, 255, 0]] }] };
      fakes[0].dev.presets[15] = { n: 'Busy test', on: true };
      let r = (await call('scenes/sync-wled', 'POST', {})).body;
      assert.deepStrictEqual(r.failed, []);
      assert.ok(r.scenes.some(x => x.name === 'Preset 14' && x.wled), 'a preset with an empty name still comes in');
      const busyScene = r.scenes.find(x => x.name === 'Busy test');
      fakes[0].dev.presetsStatus = 503;
      r = (await call('scenes/sync-wled', 'POST', {})).body;
      assert.strictEqual(r.failed.length, 1); assert.strictEqual(r.failed[0].id, ids[0]); assert.strictEqual(r.failed[0].code, 'busy');
      assert.ok(r.scenes.some(x => x.id === busyScene.id), 'a controller that can\'t be read keeps its scenes');
      assert.strictEqual((await W()).wled.failed[0].code, 'busy', 'the failure is remembered for the Scenes page');
      // Damaged file: NUL bytes and junk after the last }
      fakes[0].dev.presetsStatus = 0;
      fakes[0].dev.presets[16] = { n: 'After repair', on: true };
      fakes[0].dev.presetsRaw = JSON.stringify(fakes[0].dev.presets) + '\0\0\0  garbage';
      r = (await call('scenes/sync-wled', 'POST', {})).body;
      assert.deepStrictEqual(r.failed, [], 'a file with junk at the end is still read');
      assert.ok(r.scenes.some(x => x.name === 'After repair'));
      assert.deepStrictEqual((await W()).wled.failed, [], 'fixed controllers leave the problem list');
      fakes[0].dev.presetsRaw = '{"0":{},"1":{"n":"Warm wh';
      r = (await call('scenes/sync-wled', 'POST', {})).body;
      assert.strictEqual(r.failed[0]?.code, 'damaged');
      assert.ok(r.scenes.some(x => x.name === 'After repair'), 'unreadable file keeps what it had');
      fakes[0].dev.presetsRaw = null;
      // Never saved a preset: WLED answers its 404 page. That's "no presets", not a problem.
      fakes[2].dev.presetsStatus = 404;
      r = (await call('scenes/sync-wled', 'POST', {})).body;
      assert.deepStrictEqual(r.failed, []);
      assert.ok(!r.scenes.filter(x => x.wled).some(x => x.targets.devices.includes(ids[2])), '404 = no presets on that controller');
      fakes[2].dev.presetsStatus = 0;
      // Deleted presets stay hidden until "Bring them back"
      await call('scenes/' + busyScene.id, 'DELETE');
      r = (await call('scenes/sync-wled', 'POST', {})).body;
      assert.ok(r.hidden >= 1); assert.ok(r.wled.hidden >= 1);
      assert.ok(!r.scenes.some(x => x.name === 'Busy test'));
      r = (await call('scenes/wled-unhide', 'POST', {})).body;
      assert.ok(r.back >= 1); assert.ok(r.scenes.some(x => x.name === 'Busy test'), 'brought back'); assert.strictEqual(r.wled.hidden, 0);
      // A full check asked while a one-controller check runs still reads every controller
      const [a, b] = await Promise.all([call('devices', 'POST', { ip: '127.0.0.1:18801' }), call('scenes/sync-wled', 'POST', {})]);
      assert.ok(a.status === 200); assert.strictEqual(b.body.controllers, 3);
      for (const k of [14, 15, 16]) delete fakes[0].dev.presets[k];
      await call('scenes/sync-wled', 'POST', {});
    }

    // Off scene, sharing, first-run guide
    const off = (await call('scenes', 'POST', { name: 'All off', look: { kind: 'off' } })).body;
    await call(`scenes/${off.id}/activate`, 'POST', {});
    assert.ok(fakes.slice(0, 3).every(f => f.dev.state.on === false));
    const shared = (await call('studio/export', 'POST', { scenes: [plS.id] })).body;
    assert.deepStrictEqual(shared.scenes.map(x => x.name).sort(), ['Candy cane', 'Evening']);
    assert.ok(!('targets' in shared.scenes[0]), 'which lights stays at home');
    const n0 = (await call('scenes')).body.scenes.length;
    const back = (await call('studio/import', 'POST', shared)).body;
    assert.strictEqual(back.scenes.length, 2);
    const newPl = back.scenes.find(x => x.look.kind === 'playlist');
    assert.ok(back.scenes.some(x => x.id === newPl.look.steps[0].sceneId), 'imported playlist points at the imported scene');
    assert.strictEqual((await call('scenes')).body.scenes.length, n0 + 2);
    assert.strictEqual((await call('scenes/nope/activate', 'POST', {})).status, 404);
    assert.strictEqual((await call('setup')).body.done, false, 'a fresh panel offers the first-run guide');
    assert.strictEqual((await call('setup', 'PUT', { done: true })).body.done, true);
    assert.strictEqual((await call('setup')).body.done, true);
    // Advanced options: a brand-new panel starts simple; the switch is saved for every browser.
    assert.strictEqual((await call('ui')).body.advanced, false, 'a fresh panel hides the power tools');
    assert.strictEqual((await call('ui', 'PUT', { advanced: true })).body.advanced, true);
    assert.strictEqual((await call('ui', 'PUT', { advanced: 'yes' })).body.advanced, true, 'only true/false change it');
    assert.strictEqual((await call('ui')).body.advanced, true);
  }

  // Home Assistant: MQTT discovery entities, commands from HA, removal of stale entities, login errors
  {
    const fakeMqtt = require('../sim/fake-mqtt');
    const broker = fakeMqtt.start(18831, { username: 'ha', password: 'pw' });
    const hass = require('../lib/hass');
    const wait = async (fn, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await new Promise(r => setTimeout(r, 50)); } throw new Error('timed out waiting'); };
    await require('../server').startHass();
    assert.strictEqual(hass.status().enabled, false, 'off until a broker is set (not in the add-on)');
    // Wrong password: shows a clear error, never connects
    let hs = (await call('homeassistant', 'PUT', { host: '127.0.0.1', port: 18831, username: 'ha', password: 'nope' })).body;
    assert.strictEqual(hs.enabled, true);
    await wait(() => /user name or password/.test(hass.status().error || ''));
    assert.ok(!JSON.stringify((await call('homeassistant')).body).includes('nope'), 'password never leaves the server');
    assert.ok(!JSON.stringify((await call('schedules')).body).includes('nope'));
    hs = (await call('homeassistant', 'PUT', { password: 'pw' })).body;
    await wait(() => hass.status().status === 'connected');
    const pre = 'homeassistant/', node = hass.status().nodeId, b = hass.status().topic;
    const cfgOf = (comp, oid) => { const v = broker.retained.get(`${pre}${comp}/${node}/${oid}/config`); return v && JSON.parse(v.toString()); };
    const hsScene = (await call('scenes', 'POST', { name: 'HA Candy', look: { kind: 'look', seg: { col: [[255, 0, 0], [255, 255, 255]], fxName: 'Chase 3', sx: 77 } } })).body;
    const hsShow = (await call('scenes', 'POST', { name: 'HA Wave', look: { kind: 'show', opts: { source: 'builtin', effect: 'palette-wave', palette: [[255, 0, 0], [0, 255, 0]], speed: 1, mode: 'auto' } } })).body;
    hass.sync();
    const sceneCfg = await wait(() => cfgOf('scene', 'scene_' + hsScene.id.toLowerCase()));
    assert.strictEqual(sceneCfg.name, 'HA Candy');
    assert.ok(!Object.keys(Object.fromEntries(broker.retained)).some(t => /\/scene\/[^/]+\/(show|playlist)_/.test(t)), 'old presets/playlists only appear as scenes');
    assert.strictEqual(sceneCfg.device.name, 'WLED Panel');
    assert.strictEqual(broker.retained.get(b + '/status').toString(), 'online');
    const sel = cfgOf('select', 'scene');
    assert.ok(sel.options.includes('None') && sel.options.includes('HA Candy') && sel.options.includes('HA Wave'));
    assert.ok(cfgOf('select', 'theme').options.includes('Christmas: Classic red & green'));
    const yardKey = 'g_' + g.id.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const yardLight = cfgOf('light', 'light_' + yardKey);
    assert.strictEqual(yardLight.name, 'Yard'); assert.strictEqual(yardLight.schema, 'json');
    assert.ok(cfgOf('light', 'light_all') && cfgOf('button', 'stop_show') && cfgOf('sensor', 'driving') && cfgOf('binary_sensor', 'giving_way') && cfgOf('switch', 'give_way'));
    // Activate a scene from HA -> every controller runs it; select + "Now playing" follow
    broker.publish(sceneCfg.command_topic, 'ON');
    await wait(() => fakes.slice(0, 3).every(f => f.dev.state.seg[0].fx === sim.EFFECTS.indexOf('Chase 3') && f.dev.state.seg[0].sx === 77));
    await wait(() => broker.retained.get(b + '/scene/state')?.toString() === 'HA Candy');
    assert.strictEqual(broker.retained.get(b + '/now/state').toString(), 'HA Candy');
    assert.strictEqual((await call('scenes')).body.active.id, hsScene.id);
    // A Big show scene from the Scene select; "None" stops it
    broker.publish(b + '/scene/set', 'HA Wave');
    await wait(() => require('../lib/show').status().running);
    await wait(() => broker.retained.get(b + '/scene/state')?.toString() === 'HA Wave');
    broker.publish(b + '/scene/set', 'None');
    await wait(() => !require('../lib/show').status().running);
    await wait(() => broker.retained.get(b + '/scene/state')?.toString() === 'None');
    // Theme select -> every controller gets the theme's colors and first look
    broker.publish(b + '/theme/set', 'Christmas: Classic red & green');
    await wait(() => fakes[0].dev.state.seg[0].col[0][0] === 255 && fakes[0].dev.state.seg[0].col[0][1] === 0);
    await wait(() => fakes[1].dev.state.seg[0].fx === sim.EFFECTS.indexOf('Running')); // candy cane look -> Running
    await wait(() => broker.retained.get(b + '/theme/state')?.toString() === 'Christmas: Classic red & green');
    // Group light: off, then on with brightness + color, then a theme as the effect
    broker.publish(yardLight.command_topic, JSON.stringify({ state: 'OFF' }));
    await wait(() => fakes[0].dev.state.on === false && fakes[1].dev.state.on === false);
    await wait(() => JSON.parse(broker.retained.get(yardLight.state_topic)?.toString() || '{}').state === 'OFF');
    broker.publish(yardLight.command_topic, JSON.stringify({ state: 'ON', brightness: 99, color: { r: 0, g: 0, b: 255 } }));
    await wait(() => fakes[0].dev.state.on === true && fakes[0].dev.state.bri === 99 && fakes[0].dev.state.seg[0].col[0][2] === 255 && fakes[0].dev.state.seg[0].fx === 0);
    const ls = await wait(() => { const j = JSON.parse(broker.retained.get(yardLight.state_topic)?.toString() || '{}'); return j.state === 'ON' && j.brightness === 99 && j; });
    assert.deepStrictEqual(ls.color, { r: 0, g: 0, b: 255 });
    broker.publish(yardLight.command_topic, JSON.stringify({ state: 'ON', effect: 'Halloween: ' + require('../lib/themes').THEMES.find(t => t.cat === 'halloween').name }));
    await wait(() => fakes[1].dev.state.seg[0].col[0][0] > 200 && fakes[1].dev.state.seg[0].col[0][2] < 50 && fakes[1].dev.state.seg[0].fx !== 0);
    // Teams aren't in the dropdown but can be set by name
    assert.ok(hass.findTheme('Kansas City Chiefs'));
    // Schedule switch
    const hsSched = (await call('schedules', 'POST', { name: 'HA test', start: { type: 'time', time: '05:00' }, targets: { all: true }, action: { type: 'on' } })).body;
    hass.sync();
    const swCfg = await wait(() => cfgOf('switch', 'schedule_' + hsSched.id.toLowerCase()));
    broker.publish(swCfg.command_topic, 'OFF');
    await wait(() => (require('../lib/scheduler').list().find(x => x.id === hsSched.id) || {}).enabled === false);
    await call('schedules/' + hsSched.id, 'DELETE');
    // Deleting a scene removes it from HA
    await call(`scenes/${hsScene.id}`, 'DELETE'); await call(`scenes/${hsShow.id}`, 'DELETE');
    hass.sync();
    await wait(() => !cfgOf('scene', 'scene_' + hsScene.id.toLowerCase()) && !cfgOf('switch', 'schedule_' + hsSched.id.toLowerCase()));
    // Stale retained config left from an older run is cleaned up on reconnect
    broker.retained.set(`${pre}scene/${node}/show_gone/config`, Buffer.from('{"name":"Old"}'));
    await call('homeassistant/republish', 'POST');
    broker.retained.set(b + '/theme/set', Buffer.from('Halloween: ' + require('../lib/themes').THEMES.find(t => t.cat === 'halloween').name)); // an old retained command
    fakes[0].dev.state.seg[0].col[0] = [1, 2, 3];
    hass.connect(); await wait(() => hass.status().status === 'connected');
    await wait(() => !broker.retained.has(`${pre}scene/${node}/show_gone/config`));
    await new Promise(r => setTimeout(r, 200));
    assert.deepStrictEqual(fakes[0].dev.state.seg[0].col[0], [1, 2, 3], 'a retained (old) command is never acted on');
    broker.retained.delete(b + '/theme/set');
    // HA restarting (birth message) gets everything again
    const before = broker.seen.length;
    broker.publish(pre + 'status', 'online');
    await wait(() => broker.seen.slice(before).some(m => m.topic.endsWith('/select/' + node + '/scene/config')), 5000);
    // Turning it off says goodbye
    await call('homeassistant', 'PUT', { enabled: false });
    await wait(() => broker.retained.get(b + '/status')?.toString() === 'offline');
    assert.strictEqual(hass.status().status, 'off');
    // MQTT topic matching
    const { matches, parseUrl } = require('../lib/mqtt');
    assert.ok(matches('a/+/c', 'a/b/c') && matches('a/#', 'a/b/c') && !matches('a/+', 'a/b/c') && !matches('a/b', 'a'));
    assert.deepStrictEqual(parseUrl('mqtt://u%40x:p@broker:1884'), { host: 'broker', port: 1884, tls: false, username: 'u@x', password: 'p' });
    broker.close();
  }

  // Sound source (no LEDs, issue #20): a mic-only controller is left out of everything that drives lights,
  // and the panel shows which controllers listen to it.
  {
    await call(`devices/${ids[0]}/audio`, 'POST', { role: 'send' });
    await call(`devices/${ids[1]}/audio`, 'POST', { role: 'receive' });
    await call(`devices/${ids[2]}/audio`, 'POST', { role: 'off' });
    const marked = (await call(`devices/${ids[0]}`, 'PATCH', { role: 'sound' })).body;
    assert.strictEqual(marked.role, 'sound');
    assert.strictEqual((await call('devices')).body.find(d => d.id === ids[0]).role, 'sound');
    fakes[0].dev.state.bri = 5;
    let r = (await call('bulk/state', 'POST', { ids: 'all', state: { on: true, bri: 99 } })).body.results;
    assert.deepStrictEqual(r.map(x => x.id).sort(), [ids[1], ids[2]].sort(), 'All lights skips the sound source');
    assert.strictEqual(fakes[0].dev.state.bri, 5);
    r = (await call('bulk/state', 'POST', { ids: [ids[0], ids[1]], state: { bri: 98 } })).body.results;
    assert.deepStrictEqual(r.map(x => x.id), [ids[1]]);
    const sg = (await call('groups', 'POST', { name: 'With mic', members: ids })).body;
    r = (await call(`groups/${sg.id}/state`, 'POST', { bri: 97 })).body.results;
    assert.ok(!r.some(x => x.id === ids[0]) && fakes[0].dev.state.bri === 5, 'groups skip the sound source');
    const scenesLib = require('../lib/scenes'), sched = require('../lib/scheduler');
    assert.ok(!scenesLib.targetIds({ all: true }).includes(ids[0]));
    assert.ok(!scenesLib.targetIds({ groups: [sg.id] }).includes(ids[0]));
    assert.ok(!sched.targetIds({ targets: { all: true }, action: {} }).includes(ids[0]));
    assert.ok(!require('../lib/store').lights().some(d => d.id === ids[0]));
    // Who is listening: the one set to receive on the same port
    const L = (await call(`devices/${ids[0]}/listeners`)).body;
    assert.strictEqual(L.sending, true);
    assert.deepStrictEqual(L.listening.map(x => x.id), [ids[1]]);
    assert.ok(L.others.some(x => x.id === ids[2]));
    // Health: no frame-rate or power warnings for something with no lights
    const perfLib = require('../lib/perf');
    const fakeRec = { samples: Array.from({ length: 6 }, () => ({ t: Date.now(), fps: 3, draw: 'animating', pwr: 990, maxpwr: 1000, heap: 90000 })), reboots: [], targetFps: 42 };
    assert.ok(perfLib.assess({ role: 'sound' }, fakeRec).warnings.length === 0);
    assert.ok(perfLib.assess({}, fakeRec).warnings.some(w => /Frame rate/.test(w.text)));
    // Unmark: it is a light again
    const un = (await call(`devices/${ids[0]}`, 'PATCH', { role: null })).body;
    assert.strictEqual(un.role, undefined);
    r = (await call('bulk/state', 'POST', { ids: 'all', state: { bri: 96 } })).body.results;
    assert.ok(r.some(x => x.id === ids[0]));
    await call(`groups/${sg.id}`, 'DELETE');
    for (const id of ids) await call(`devices/${id}/audio`, 'POST', { role: 'off' });
  }

  // Unknown device after delete; group membership cleaned
  await call(`devices/${ids[2]}`, 'DELETE');
  assert.strictEqual((await call('groups')).body[0].members.length, 2);

  // Sweep runs and finds nothing on a dead subnet quickly
  const t = Date.now();
  const hits = await sweep(['127.0.0'], { timeout: 300 });
  assert.ok(Array.isArray(hits));
  console.log(`sweep of 254 hosts took ${Date.now() - t}ms`);

  // In-app updates against a fake GitHub releases API
  {
    const updater = require('../lib/updater');
    assert.ok(updater.compare('2.10.0', '2.9.9') > 0);
    assert.ok(updater.compare('v2.6.0', '2.6.0-beta.1') > 0);
    assert.strictEqual(updater.compare('2.5.1', '2.5.1'), 0);
    assert.ok(updater.compare('2.5.0', '2.5.1') < 0);
    assert.strictEqual(updater.HA_SLUG, '364882fb_wled_control_panel'); // what Mat's Home Assistant shows
    let gh = 'ok';
    const http = require('http');
    const fakeGh = http.createServer((req, res) => {
      if (gh === 'private') { res.writeHead(404); return res.end('{}'); }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ tag_name: 'v99.1.0', name: 'WLED Control Panel 99.1.0', body: '## New\n- **Updates** inside the panel', html_url: 'https://example.invalid/r', published_at: '2026-12-12T10:00:00Z', assets: [] }));
    });
    await new Promise(r => fakeGh.listen(18995, '127.0.0.1', r));
    let up = (await call('update')).body;
    assert.strictEqual(up.available, false);
    up = (await call('update/check', 'POST')).body;
    assert.strictEqual(up.available, true, JSON.stringify(up));
    assert.strictEqual(up.latest.version, '99.1.0');
    assert.ok(/Updates/.test(up.latest.notes));
    process.env.WLED_PANEL_INSTALL = 'ha-addon';
    up = (await call('update')).body;
    assert.strictEqual(up.install.kind, 'ha-addon');
    assert.strictEqual(up.install.canApply, false);
    assert.strictEqual((await call('update/apply', 'POST')).status, 409); // HA updates through its own add-on page
    process.env.WLED_PANEL_INSTALL = 'linux';
    up = (await call('update')).body;
    assert.strictEqual(up.install.canApply, false); // a source checkout is not laid out like the Linux download
    delete process.env.WLED_PANEL_INSTALL;
    up = (await call('update', 'PUT', { skip: '99.1.0', autoCheck: false })).body;
    assert.strictEqual(up.skipped, '99.1.0');
    assert.strictEqual(up.autoCheck, false);
    await call('update', 'PUT', { autoCheck: true });
    gh = 'private';
    up = (await call('update/check', 'POST')).body;
    assert.ok(/private/.test(up.error), up.error);
    assert.strictEqual(up.available, true); // keeps what it last saw
    fakeGh.close();
  }

  // Partial failures: some controllers change, some don't. Every multi-controller action says which, with the
  // reason in plain words, and "Retry failed" sends it again to just the ones that failed.
  {
    await call('show/stop', 'POST', {}).catch(() => {});
    await call('scenes/stop', 'POST', {});
    const { plainError } = require('../lib/results');
    assert.strictEqual(plainError('The operation was aborted due to timeout'), 'Did not answer in time.');
    assert.strictEqual(plainError('fetch failed'), 'Could not be reached.');
    assert.strictEqual(plainError('127.0.0.1:1/json/state -> HTTP 503 (controller busy)'), 'Was busy and did not take the change.');
    assert.strictEqual(plainError('x -> HTTP 500'), 'Answered with an error (HTTP 500).');
    for (let i = 0; i < 3; i++) await call('devices', 'POST', { ip: `127.0.0.1:${18801 + i}` }); // (one was removed above)
    const devList = (await call('devices')).body;
    const fids = fakes.map((f, i) => devList.find(d => d.ip === `127.0.0.1:${18801 + i}`).id); // ids may have changed above (restore)
    const porch = fakes[2], porchId = fids[2];
    const nm = id => (store => store.getDevice(id).name)(require('../lib/store'));
    const PN = nm(porchId);
    const mg = (await call('groups', 'POST', { name: 'Failing yard', members: fids })).body;

    // Group: two change, Porch Arch is unplugged
    porch.dev.offline = true;
    let r = (await call(`groups/${mg.id}/state`, 'POST', { on: true, bri: 33 })).body.results;
    assert.deepStrictEqual(r.map(x => x.ok), [true, true, false]);
    assert.strictEqual(r[2].name, PN);
    assert.strictEqual(r[2].error, 'Could not be reached.');
    assert.ok(r[2].detail, 'the raw error is kept for issue reports');
    assert.strictEqual(fakes[0].dev.state.bri, 33);
    assert.notStrictEqual(porch.dev.state.bri, 33);
    // Quick actions report the same way
    r = (await call('bulk/state', 'POST', { ids: fids, state: { bri: 34 } })).body.results;
    assert.deepStrictEqual(r.filter(x => !x.ok).map(x => x.id), [porchId]);
    // Retry failed = the same change to just the failed ones: the others are not touched again
    porch.dev.offline = false;
    fakes[0].dev.state.bri = 99; // changed by someone else meanwhile: a retry must not overwrite it
    r = (await call('bulk/state', 'POST', { ids: [porchId], state: { on: true, bri: 33 } })).body.results;
    assert.ok(r.length === 1 && r[0].ok);
    assert.strictEqual(porch.dev.state.bri, 33);
    assert.strictEqual(fakes[0].dev.state.bri, 99);

    // Native sync and audio sync name the controller that didn't take the setting
    porch.dev.offline = true;
    r = (await call(`groups/${mg.id}/native-sync`, 'POST', { leader: fids[0], enabled: false })).body.results;
    assert.deepStrictEqual(r.map(x => x.ok), [true, true, false]);
    assert.strictEqual(r[2].name, PN);

    // Scene: a look on all three; the result lists each controller
    const sc = (await call('scenes', 'POST', { name: 'Ice blue', targets: { devices: fids }, look: { kind: 'look', seg: { col: [[0, 120, 255]], fx: 0 } } })).body;
    r = (await call(`scenes/${sc.id}/activate`, 'POST', {})).body;
    assert.strictEqual(r.failed, 1);
    assert.deepStrictEqual(r.results.filter(x => !x.ok).map(x => x.name), [PN]);
    assert.deepStrictEqual(fakes[0].dev.state.seg[0].col[0], [0, 120, 255]);
    porch.dev.offline = false;
    fakes[0].dev.state.seg[0].col[0] = [1, 1, 1];
    r = (await call(`scenes/${sc.id}/activate`, 'POST', { retry: [porchId] })).body;
    assert.ok(r.retried && r.failed === 0 && r.results.length === 1 && r.results[0].id === porchId, JSON.stringify(r));
    assert.deepStrictEqual(porch.dev.state.seg[0].col[0], [0, 120, 255]);
    assert.deepStrictEqual(fakes[0].dev.state.seg[0].col[0], [1, 1, 1], 'retry leaves the controllers that worked alone');
    // A WLED preset scene retries with each controller's own preset number
    const ps = (await call('scenes', 'POST', { name: 'Preset 3', targets: { devices: fids }, look: { kind: 'wledPreset', ps: 3, psBy: { [porchId]: 7 } } })).body;
    porch.dev.offline = true;
    r = (await call(`scenes/${ps.id}/activate`, 'POST', {})).body;
    assert.strictEqual(r.failed, 1);
    porch.dev.offline = false;
    fakes[0].dev.state.ps = -1;
    r = (await call(`scenes/${ps.id}/activate`, 'POST', { retry: [porchId] })).body;
    assert.strictEqual(r.failed, 0);
    assert.strictEqual(porch.dev.state.ps, 7, "the controller's own preset number");
    assert.strictEqual(fakes[0].dev.state.ps, -1, 'the others are not sent it again');

    // Big show, native: the one that didn't join is named; retry joins it on the same clock without restarting the rest
    porch.dev.offline = true;
    let sh = (await call('show/start', 'POST', { source: 'builtin', effect: 'plasma', mode: 'native', deviceIds: fids })).body;
    assert.strictEqual(sh.run, 'native');
    assert.deepStrictEqual(sh.results.map(x => [x.name, x.ok]), [[nm(fids[0]), true], [nm(fids[1]), true], [PN, false]]);
    assert.strictEqual(sh.results[2].error, 'Could not be reached.');
    porch.dev.offline = false;
    const startedAt = require('../lib/show')._S.startedAt, tbOthers = fakes[0].dev.tbCount;
    sh = (await call('show/retry', 'POST', { ids: [porchId] })).body;
    assert.deepStrictEqual(sh.results.map(x => [x.id, x.ok]), [[porchId, true]]);
    assert.ok(sh.native.every(n => n.ok), 'all three are in the show now ' + JSON.stringify(sh.native));
    assert.strictEqual(require('../lib/show')._S.startedAt, startedAt, 'the show was not restarted');
    assert.strictEqual(porch.dev.state.seg[0].fx, sim.EFFECTS.indexOf('Plasma'));
    assert.ok(fakes[0].dev.tbCount > tbOthers, 'everyone gets the shared clock again');
    // Big show, streamed: there is no reply over UDP, so each controller is asked whether it's there
    // (the Porch Arch isn't placed in My house, so this uses the Mega Tree)
    fakes[1].dev.offline = true;
    sh = (await call('show/start', 'POST', { source: 'builtin', effect: 'rainbow-sweep', mode: 'stream', deviceIds: fids })).body;
    assert.strictEqual(sh.run, 'stream');
    assert.deepStrictEqual(sh.results.filter(x => !x.ok).map(x => x.id), [fids[1]], JSON.stringify(sh.results));
    fakes[1].dev.offline = false;
    sh = (await call('show/retry', 'POST', { ids: [fids[1]] })).body;
    assert.ok(sh.results.length === 1 && sh.results[0].ok);
    // A scene that is a Big show: retry goes to the running show, not a restart
    const wave = (await call('scenes', 'POST', { name: 'Wave 2', targets: { devices: fids }, look: { kind: 'show', opts: { source: 'builtin', effect: 'plasma', mode: 'native' } } })).body;
    porch.dev.offline = true;
    r = (await call(`scenes/${wave.id}/activate`, 'POST', {})).body;
    assert.strictEqual(r.failed, 1, JSON.stringify(r.results));
    assert.deepStrictEqual(r.results.filter(x => !x.ok).map(x => x.id), [porchId]);
    porch.dev.offline = false;
    const at2 = require('../lib/show')._S.startedAt;
    r = (await call(`scenes/${wave.id}/activate`, 'POST', { retry: [porchId] })).body;
    assert.strictEqual(r.failed, 0, JSON.stringify(r.results));
    assert.strictEqual(require('../lib/show')._S.startedAt, at2);
    await call('show/stop', 'POST', {});

    // Scan: a controller the panel knew that didn't answer is listed as missing; "Retry failed" checks it again
    porch.dev.offline = true;
    const scan = (await call('scan', 'POST', { wait: true, skipSweep: true })).body;
    assert.deepStrictEqual((scan.missing || []).map(x => [x.id, x.name, x.ok]), [[porchId, PN, false]], JSON.stringify(scan));
    assert.strictEqual((await call('devices')).body.find(d => d.id === porchId).online, false);
    r = (await call('devices/recheck', 'POST', { ids: [porchId] })).body.results;
    assert.strictEqual(r[0].ok, false);
    porch.dev.offline = false;
    r = (await call('devices/recheck', 'POST', { ids: [porchId] })).body.results;
    assert.ok(r[0].ok);
    assert.strictEqual((await call('devices')).body.find(d => d.id === porchId).online, true);

    await call(`groups/${mg.id}`, 'DELETE');
    for (const x of [sc, ps, wave]) await call(`scenes/${x.id}`, 'DELETE');
  }

  // Languages: files are served (also behind an ingress prefix), valid, and up to date.
  {
    const fs = require('fs');
    const langDir = path.join(__dirname, '..', 'public', 'lang');
    const get = async p => { const r = await fetch(`http://127.0.0.1:${PORT}${p}`); return { status: r.status, type: r.headers.get('content-type'), body: await r.text() }; };
    const list = JSON.parse((await get('/lang/languages.json')).body);
    assert.ok(list.some(l => l.code === 'en') && list.some(l => l.code === 'fr'), JSON.stringify(list));
    const fr = await get('/some/prefix/lang/fr.json');
    assert.strictEqual(fr.status, 200);
    assert.ok(/json/.test(fr.type));
    assert.strictEqual(JSON.parse(fr.body)._meta.code, 'fr');
    assert.strictEqual((await get('/lang/../server.json')).status, 404);
    assert.ok(/i18n\.js/.test((await get('/')).body));
    const { collect } = require('../tools/i18n-extract');
    const keys = collect();
    const en = JSON.parse(fs.readFileSync(path.join(langDir, 'en.json'), 'utf8')).strings;
    assert.deepStrictEqual(Object.keys(en), keys, 'Interface text changed: run node tools/i18n-extract.js');
    for (const l of list.filter(l => l.code !== 'en')) {
      const s = JSON.parse(fs.readFileSync(path.join(langDir, l.code + '.json'), 'utf8')).strings;
      assert.deepStrictEqual(Object.keys(s), keys, `${l.code}.json is out of date: run node tools/i18n-extract.js`);
      for (const [k, v] of Object.entries(s)) {
        if (!v) continue;
        // A translation may drop a value (an English plural "s"), but never add one.
        const ph = x => x.match(/\{\d+\}/g) || [];
        for (const p of ph(v)) assert.ok(ph(k).includes(p), `${l.code}.json: "${k}" has no ${p} value`);
      }
    }
  }

  // Your own translation: kept in the data folder, laid over the built-in file, export/import/remove.
  {
    const raw = async (p, opts) => { const r = await fetch(`http://127.0.0.1:${PORT}${p}`, opts); return { status: r.status, head: r.headers, body: await r.text() }; };
    const builtinFr = JSON.parse((await raw('/lang/fr.json')).body).strings;
    const key = Object.keys(builtinFr).find(k => builtinFr[k] && !/\{\d+\}/.test(k));
    const blank = Object.keys(builtinFr).find(k => !builtinFr[k]);
    let r = await raw('/api/lang/fr');
    assert.ok(/attachment/.test(r.head.get('content-disposition')));
    const file = JSON.parse(r.body);
    assert.strictEqual(file._meta.code, 'fr');
    assert.deepStrictEqual(Object.keys(file.strings), Object.keys(builtinFr));
    file.strings[key] = 'Mon texte'; file.strings[blank] = 'Nouveau';
    r = await call('lang/fr', 'PUT', file);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.changed, 2); // only lines that differ from the built-in file are kept
    const fr = JSON.parse((await raw('/lang/fr.json')).body);
    assert.strictEqual(fr.strings[key], 'Mon texte');
    assert.strictEqual(fr.strings[blank], 'Nouveau');
    assert.ok(JSON.parse((await raw('/lang/languages.json')).body).find(l => l.code === 'fr').own);
    // A new language from the blank file.
    const blankFile = JSON.parse((await raw('/api/lang/new')).body);
    assert.strictEqual(blankFile._meta.code, 'xx');
    blankFile._meta = { code: 'pl', name: 'Polski<script>' }; blankFile.strings[key] = 'Mój tekst';
    assert.strictEqual((await call('lang/pl', 'PUT', blankFile)).status, 200);
    const pl = JSON.parse((await raw('/lang/languages.json')).body).find(l => l.code === 'pl');
    assert.strictEqual(pl.name, 'Polskiscript');
    assert.strictEqual(JSON.parse((await raw('/lang/pl.json')).body).strings[key], 'Mój tekst');
    // Bad files and codes are refused.
    assert.strictEqual((await call('lang/fr', 'PUT', { nope: 1 })).status, 400);
    assert.strictEqual((await call('lang/en', 'PUT', { strings: {} })).status, 400);
    assert.strictEqual((await call('lang/x', 'PUT', { _meta: { code: '../../config' }, strings: {} })).status, 400);
    // Back to built-in.
    await call('lang/fr', 'DELETE'); await call('lang/pl', 'DELETE');
    assert.strictEqual(JSON.parse((await raw('/lang/fr.json')).body).strings[key], builtinFr[key]);
    assert.strictEqual((await raw('/lang/pl.json')).status, 404);
  }

  // 2.17: Holiday effects pack. Color order, puck versions per controller, direction relative to the segment's own
  // reverse, ready-made nights (a playlist of looks of its own).
  {
    const themes = require('../lib/themes');
    const north = themes.THEMES.find(t => t.id === 'xmas-northpole');
    let seg = themes.segFor(north, themes.LOOKS.sleigh);
    assert.deepStrictEqual(seg.col, [north.colors[1], [0, 0, 0], north.colors[0]], 'looks pick their own color order');
    assert.strictEqual(seg.dir, 'ltr');
    assert.ok(seg.puck && seg.puck.sx < seg.sx, 'puck version is slower');
    assert.deepStrictEqual(themes.segFor(north, themes.LOOKS.sleigh, { dir: 'out' }).dir, 'out');
    for (const t of themes.THEMES) for (const k of t.looks) assert.ok(themes.LOOKS[k], `${t.id} has look ${k}`);
    const cat = (await call('suggestions/palettes')).body.catalog;
    assert.strictEqual(cat.nights.length, 3);
    assert.ok(cat.looks.bats.isNew && !cat.looks.chase.isNew);
    assert.ok(cat.themes.find(t => t.id === 'halloween-ghostly').isNew);
    assert.ok(cat.themes.find(t => t.id === 'newyear-midnight').looks.includes('countdown'));
    assert.ok(cat.themes.find(t => t.cat === 'nfl').looks.includes('teammarch'), 'Game day looks for teams');

    // Pucks get the puck version, other lights the main one.
    await call(`devices/${ids[2]}`, 'PATCH', { ledStyle: { 0: 'puck' } });
    await call('bulk/state', 'POST', { ids: [ids[1], ids[2]], state: { on: true, seg } });
    assert.ok(fakes[1].dev.state.seg.every(x => x.fx === sim.EFFECTS.indexOf('Multi Comet') && x.sx === 150));
    assert.ok(fakes[2].dev.state.seg.every(x => x.fx === sim.EFFECTS.indexOf('Meteor') && x.sx === 90));
    await call(`devices/${ids[2]}`, 'PATCH', { ledStyle: { 0: null } });

    // Direction: the strip is reversed in WLED because it's wired backwards. "Left to right" keeps that.
    const s0 = () => fakes[1].dev.state.seg[0];
    const go = async dir => call(`devices/${ids[1]}/state`, 'POST', { seg: { ...seg, dir } });
    fakes[1].dev.state.seg.forEach(x => { x.rev = true; x.mi = false; });
    await go('rtl'); assert.deepStrictEqual([s0().rev, s0().mi], [false, false]);
    await go('out'); assert.deepStrictEqual([s0().rev, s0().mi], [false, true]);
    await go('ltr'); assert.deepStrictEqual([s0().rev, s0().mi], [true, false], 'back to how it was set up');
    await go('rtl'); assert.strictEqual(s0().rev, false);
    // Someone flips it in the WLED app: that becomes the new setting.
    fakes[1].dev.state.seg.forEach(x => { x.rev = true; x.mi = true; });
    await go('ltr'); assert.deepStrictEqual([s0().rev, s0().mi], [true, true]);
    fakes[1].dev.state.seg.forEach(x => { x.rev = false; x.mi = false; });
    await go('ltr');

    // A ready-made night: a scene playlist whose steps are looks of their own. Saving keeps dir and the puck version.
    const halloween = themes.THEMES.find(t => t.id === 'halloween');
    const steps = [['bats', 'Bats'], ['march', 'March']].map(([k, name]) => ({ name, seg: themes.segFor(halloween, themes.LOOKS[k]), dur: 300 }));
    const night = (await call('scenes', 'POST', { name: 'Halloween night', targets: { devices: [ids[1]] }, look: { kind: 'playlist', steps, loop: true } })).body;
    assert.strictEqual(night.look.steps.length, 2);
    assert.strictEqual(night.look.steps[0].seg.dir, 'ltr');
    assert.ok(night.look.steps[0].seg.puck.sx);
    let r = await call(`scenes/${night.id}/activate`, 'POST', {});
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    let SN = (await call('scenes')).body;
    assert.strictEqual(SN.playlist.current.name, 'Bats');
    assert.strictEqual(fakes[1].dev.state.seg[0].fx, sim.EFFECTS.indexOf('Chunchun'));
    SN = (await call('scenes/skip', 'POST', {})).body;
    assert.strictEqual(SN.playlist.current.name, 'March');
    assert.strictEqual(fakes[1].dev.state.seg[0].fx, sim.EFFECTS.indexOf('Chase 3'));
    assert.strictEqual(SN.playlist.current.scene, undefined);
    await call('scenes/stop', 'POST', {});
    await call(`scenes/${night.id}`, 'DELETE');
  }

  console.log('ALL SMOKE TESTS PASSED');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
