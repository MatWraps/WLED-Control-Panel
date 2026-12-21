// 3D property layout: place controllers and every segment (prop) in real-world feet, see live colors.
// Plain canvas 2D with a tiny perspective camera, so it works offline with no 3D library.
(() => {
  const $ = s => document.querySelector(s);
  const FT = 1; // saved units are always feet; public/units.js converts for display
  const U = window.Units;
  const R = window.Rooms; // floors and rooms for indoor layouts (public/rooms.js)
  // Common LED densities (LEDs per foot) so props can be sized to their real length.
  const DENSITIES = [
    ['Permanent / track lights (108 per 100 ft)', 1.08], ['C9 bulbs, 12 in apart', 1], ['Bullet pixels, 6 in apart', 2],
    ['Bullet pixels, 4 in apart', 3], ['Bullet pixels, 3 in apart', 4], ['Strip 30 LEDs/m', 9.14], ['Strip 60 LEDs/m', 18.29],
    ['Strip 96 LEDs/m', 29.26], ['Strip 144 LEDs/m', 43.89],
  ];
  const SHAPES = { line: 'Line / run', arc: 'Arch', tree: 'Mega tree', circle: 'Wreath / circle', matrix: 'Matrix / panel', star: 'Star', point: 'Single spot', mapped: 'Camera mapped' };

  const L = {
    data: null, open: false, sel: null, hover: null, drag: null, dirty: false, saveTimer: null,
    cam: { yaw: -0.6, pitch: 0.42, dist: 75, tx: 0, ty: 4, tz: 0, fov: 0.9 },
    floor: null, floorOnly: true, planImgs: new Map(), roomProj: [],
    snap: true, labels: true, heightMode: false, canvas: null, ctx: null, W: 0, H: 0, dpr: 1, proj: [],
  };

  // ---------- Math ----------
  const v = (x = 0, y = 0, z = 0) => ({ x, y, z });
  const add = (a, b) => v(a.x + b.x, a.y + b.y, a.z + b.z);
  const sub = (a, b) => v(a.x - b.x, a.y - b.y, a.z - b.z);
  const mul = (a, k) => v(a.x * k, a.y * k, a.z * k);
  const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
  const lerp = (a, b, t) => v(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
  const norm = a => { const l = Math.hypot(a.x, a.y, a.z) || 1; return v(a.x / l, a.y / l, a.z / l); };
  const cross = (a, b) => v(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);

  function camera() {
    const c = L.cam;
    const f = norm(v(Math.cos(c.pitch) * Math.sin(c.yaw), -Math.sin(c.pitch), -Math.cos(c.pitch) * Math.cos(c.yaw)));
    const r = norm(cross(f, v(0, 1, 0)));
    const u = cross(r, f);
    const pos = sub(v(c.tx, c.ty, c.tz), mul(f, c.dist));
    const fpx = (L.H / 2) / Math.tan(c.fov / 2);
    return { f, r, u, pos, fpx };
  }
  function project(C, p) {
    const d = sub(p, C.pos);
    const z = dot(d, C.f);
    if (z < 0.5) return null;
    return { x: L.W / 2 + (C.fpx * dot(d, C.r)) / z, y: L.H / 2 - (C.fpx * dot(d, C.u)) / z, z };
  }
  function ray(C, sx, sy) {
    const dx = (sx - L.W / 2) / C.fpx, dy = -(sy - L.H / 2) / C.fpx;
    return { o: C.pos, d: norm(add(C.f, add(mul(C.r, dx), mul(C.u, dy)))) };
  }
  function hitPlaneY(C, sx, sy, y) {
    const rr = ray(C, sx, sy);
    if (Math.abs(rr.d.y) < 1e-4) return null;
    const t = (y - rr.o.y) / rr.d.y;
    return t > 0 ? add(rr.o, mul(rr.d, t)) : null;
  }
  const snapV = n => (L.snap ? U.snap(n) : Math.round(n * 100) / 100);

  // ---------- Data ----------
  const devices = () => (window.PanelApp?.S.devices || []).filter(d => d.role !== 'sound'); // sound sources have no lights to place
  const stateOf = id => window.PanelApp?.S.states.get(id);
  const segInfo = it => (stateOf(it.deviceId)?.seg || []).find(s => s.id === it.segId);
  const devOf = id => devices().find(d => d.id === id);

  // ---------- Inside / outside ----------
  // place: 'outside' (house box + yard), 'inside' (floors and rooms) or 'both'.
  const placeOf = () => L.data?.place || 'outside';
  const indoors = () => placeOf() !== 'outside';
  const outdoors = () => placeOf() !== 'inside';
  const floors = () => R.floorsOf(L.data);
  const activeFloor = () => floors().find(f => f.id === L.floor) || floors()[0];
  const floorRooms = f => R.roomsOf(L.data).filter(r => R.floorById(L.data, r.floor).id === f.id);
  const multiFloor = () => indoors() && floors().length > 1;
  const floorShown = f => !multiFloor() || !L.floorOnly || f.id === activeFloor().id;
  const offFloorPt = p => multiFloor() && L.floorOnly && R.floorAt(L.data, p.y).id !== activeFloor().id;
  const offFloor = it => offFloorPt(anchorOf(it));
  const newId = pre => pre + Math.random().toString(36).slice(2, 8);
  function ensureFloors() {
    if (!Array.isArray(L.data.floors) || !L.data.floors.length) L.data.floors = [{ ...R.DEFAULT_FLOOR }];
    if (!Array.isArray(L.data.rooms)) L.data.rooms = [];
    if (!L.data.floors.some(f => f.id === L.floor)) L.floor = floors()[0].id;
  }
  // Middle and size of the rooms on a floor (or a sensible patch when there are none yet).
  function floorBox(f) {
    const P = floorRooms(f).flatMap(r => R.outline(r));
    if (!P.length) return { x: 0, z: 0, w: 30, d: 24 };
    const xs = P.map(p => p.x), zs = P.map(p => p.z);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
    return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0 };
  }
  function lookAtFloor(f = activeFloor()) {
    const b = floorBox(f);
    Object.assign(L.cam, { tx: b.x, tz: b.z, ty: f.y + 3, dist: Math.max(25, Math.min(200, Math.max(b.w, b.d) * 2)) });
  }

  function guessShape(name) {
    const n = name.toLowerCase();
    if (/tree/.test(n)) return 'tree';
    if (/arch/.test(n)) return 'arc';
    if (/wreath|circle|ring/.test(n)) return 'circle';
    if (/matrix|panel|screen|grid|sign/.test(n)) return 'matrix';
    if (/star/.test(n)) return 'star';
    return 'line';
  }

  function outdoorItem(d, seg, slot, roofPart) {
    const name = seg.n || (d && (stateOf(d.id)?.seg?.length > 1) ? `${d.name} · Seg ${seg.id}` : d?.name || 'Prop');
    const shape = guessShape(`${seg.n || ''} ${d?.name || ''}`);
    const n = Math.max(1, (seg.stop - seg.start) || 1);
    const len = Math.max(3, Math.min(40, n * 0.1));
    const x0 = -30 + (slot % 6) * 12, z0 = 14 + Math.floor(slot / 6) * 10;
    const base = { id: 'i' + Math.random().toString(36).slice(2, 9), kind: 'segment', deviceId: d.id, segId: seg.id, name, shape, reverse: false };
    if (shape === 'line') {
      // Rooflines sit on the eave of the house; everything else goes in the yard.
      if (/roof|eave|gutter/i.test(name)) {
        // Split the front eave between all roofline segments, left to right.
        const h = L.data.house, [i, total] = roofPart || [0, 1], w = h.w / total, x0r = h.x - h.w / 2 + i * w;
        return { ...base, a: v(x0r, h.h, h.z + h.d / 2 + 0.3), b: v(x0r + w, h.h, h.z + h.d / 2 + 0.3) };
      }
      return { ...base, a: v(x0, 3, z0), b: v(x0 + len, 3, z0) };
    }
    if (shape === 'arc') return { ...base, a: v(x0, 0, z0), b: v(x0 + 8, 0, z0), height: 6 };
    if (shape === 'tree') return { ...base, c: v(x0 + 4, 0, z0 + 4), height: 16, radius: 5, strings: 16, rotY: 0 };
    if (shape === 'circle') return { ...base, c: v(x0, 6, z0), radius: 2, rotY: 0 };
    if (shape === 'star') return { ...base, c: v(x0, 8, z0), radius: 2.5, rotY: 0 };
    if (shape === 'matrix') return { ...base, c: v(x0, 4, z0), width: 6, height: 4, cols: 0, rotY: 0 };
    return { ...base, c: v(x0, 3, z0) };
  }

  // Inside, a new prop goes into the room its name mentions (or a room on this floor), and lands in the spot its
  // name suggests: "Kitchen cabinets" under the kitchen cabinets, "Bedroom cove" around the bedroom ceiling.
  function newItemFor(d, seg, slot, roofPart) {
    const it = outdoorItem(d, seg, slot, roofPart);
    if (!indoors() || (roofPart && outdoors())) return it;
    const room = R.guessRoom(L.data, it.name), where = R.guessSpot(it.name);
    if (placeOf() === 'both' && !room && !where) return it; // outside, unless the name says it's indoors
    const f = room ? R.floorById(L.data, room.floor) : activeFloor();
    const list = floorRooms(f), here = room || list[slot % Math.max(1, list.length)] || null;
    if (here && where) {
      const s = R.spot(L.data, here, where, null);
      if (s) { delete it.c; Object.assign(it, { shape: 'line', a: s.a, b: s.b }); if (s.mid) it.mid = s.mid; return it; }
    }
    // Otherwise stand it in the room (or on this floor), keeping its shape.
    const c = here ? R.centroid(R.outline(here)) : { x: -10 + (slot % 5) * 5, z: Math.floor(slot / 5) * 5 };
    const a = anchorOf(it), lift = it.shape === 'tree' || it.shape === 'arc' ? 0 : 3;
    const dx = c.x + ((slot % 3) - 1) * 2 - a.x, dz = c.z - a.z, dy = f.y + lift - a.y;
    for (const [, hp] of handlesOf(it)) { hp.x = Math.round((hp.x + dx) * 100) / 100; hp.y = Math.max(0, Math.round((hp.y + dy) * 100) / 100); hp.z = Math.round((hp.z + dz) * 100) / 100; }
    return it;
  }

  function defaultLayout() {
    return { version: 1, units: 'ft', house: { x: 0, z: -8, w: 44, d: 30, h: 10, roof: 8, rotY: 0, show: true }, ground: { w: 120, d: 90 }, items: [], controllers: {} };
  }

  // Add items for segments that aren't placed yet (new controllers, new segments).
  function reconcile() {
    const D = L.data;
    let slot = D.items.length;
    const unplaced = [];
    for (const d of devices()) {
      const segs = stateOf(d.id)?.seg || [];
      for (const s of segs) if (!D.items.some(it => it.deviceId === d.id && it.segId === s.id)) unplaced.push({ d, s });
      if (!D.controllers[d.id]) D.controllers[d.id] = { pos: ctlHome(Object.keys(D.controllers).length) };
    }
    const isRoof = ({ d, s }) => outdoors() && /roof|eave|gutter/i.test(`${s.n || ''} ${d.name}`) && guessShape(`${s.n || ''} ${d.name}`) === 'line';
    const roofTotal = unplaced.filter(isRoof).length + D.items.filter(i => /roof|eave|gutter/i.test(i.name) && i.shape === 'line').length;
    let roofIdx = D.items.filter(i => /roof|eave|gutter/i.test(i.name) && i.shape === 'line').length;
    for (const u of unplaced) D.items.push(newItemFor(u.d, u.s, isRoof(u) ? slot : slot++, isRoof(u) ? [roofIdx++, roofTotal] : null));
    if (unplaced.length) markDirty();
    return unplaced.length;
  }

  // ---------- keeping things findable ----------
  const CAM0 = { yaw: -0.6, pitch: 0.42, dist: 75, tx: 0, ty: 4, tz: 0, fov: 0.9 };
  function bounds() { const g = L.data.ground || { w: 120, d: 90 }; return { x: Math.max(60, g.w * 1.5), z: Math.max(60, g.d * 1.5), y: 150 }; }
  function clampPt(p) {
    const B = bounds();
    p.x = Math.max(-B.x, Math.min(B.x, Number.isFinite(p.x) ? p.x : 0));
    p.z = Math.max(-B.z, Math.min(B.z, Number.isFinite(p.z) ? p.z : 0));
    p.y = Math.max(0, Math.min(B.y, Number.isFinite(p.y) ? p.y : 0));
    return p;
  }
  function isLost(p) {
    if (!p) return false;
    const g = L.data.ground || { w: 120, d: 90 };
    return ![p.x, p.y, p.z].every(Number.isFinite) || Math.abs(p.x) > Math.max(80, g.w * 2) || Math.abs(p.z) > Math.max(80, g.d * 2) || p.y > 200 || p.y < -1;
  }
  function resetItem(it) {
    const d = devOf(it.deviceId), seg = segInfo(it), shape = it.shape;
    if (shape === 'mapped') { const hs = L.data.house; it.c = v(hs.x, 4, hs.z + hs.d / 2 + 0.6); it.hidden = false; markDirty(); return; } // keep the camera's shape
    const fresh = newItemFor(d || { id: it.deviceId, name: it.name }, seg || { id: it.segId, start: 0, stop: 50 }, Math.max(0, L.data.items.indexOf(it)));
    for (const k of ['a', 'b', 'c', 'mid', 'roll', 'tilt', 'rotY', 'height', 'radius', 'strings', 'width', 'cols']) delete it[k];
    Object.assign(it, { ...fresh, id: it.id, name: it.name, reverse: it.reverse, hidden: false });
    if (it.shape !== shape && SHAPES[shape]) convertShape(it, shape); // keep what kind of prop it is
    markDirty();
  }
  // Where a controller box starts: by the front door outside, or in a room on this floor inside.
  function ctlHome(i) {
    if (placeOf() !== 'inside') return v(-L.data.house.w / 2 + 3 + i * 7, 1.5, L.data.house.z + L.data.house.d / 2 + 1.5);
    const f = activeFloor(), r = floorRooms(f)[0], c = r ? R.centroid(R.outline(r)) : { x: 0, z: 0 };
    return v(Math.round((c.x - 3 + i * 3) * 100) / 100, f.y + 1.5, Math.round(c.z * 100) / 100);
  }
  function resetController(id) {
    const i = Math.max(0, devices().findIndex(d => d.id === id));
    L.data.controllers[id] = { ...(L.data.controllers[id] || {}), hidden: false, pos: ctlHome(i) };
    markDirty();
  }
  // Anything that ended up miles away (or broken) is put back in the yard.
  function rescueLost() {
    let n = 0;
    for (const it of L.data.items) if (handlesOf(it).some(([, p]) => isLost(p))) { resetItem(it); n++; }
    for (const [id, c] of Object.entries(L.data.controllers)) if (isLost(c.pos)) { resetController(id); n++; }
    if (!Object.values(L.cam).every(Number.isFinite)) Object.assign(L.cam, CAM0);
    return n;
  }
  function zoomTo(it) {
    const P = handlesOf(it).map(h => h[1]);
    const a = anchorOf(it);
    const span = Math.max(4, ...P.map(p => Math.hypot(p.x - a.x, p.y - a.y, p.z - a.z) * 2), it.height || 0, it.width || 0, (it.radius || 0) * 2);
    Object.assign(L.cam, { tx: a.x, ty: Math.max(1, a.y), tz: a.z, dist: Math.max(10, Math.min(200, span * 2.2)) });
  }

  // Hidden props/controllers are only hidden in this view; they keep working and still take part in big shows.
  const ctlHidden = id => !!L.data.controllers[id]?.hidden;
  const isHidden = it => !!it.hidden || ctlHidden(it.deviceId);

  // ---------- LED positions per shape ----------
  const ledPositions = (it, n) => window.Shapes.ledPositions(it, n);

  function handlesOf(it) {
    if (it.shape === 'line') return [['a', it.a], ...(it.mid || []).map((p, i) => ['m' + i, p]), ['b', it.b]];
    if (it.shape === 'arc') return [['a', it.a], ['b', it.b]];
    return [['c', it.c]];
  }
  const handlePoint = (it, key) => (key[0] === 'm' ? it.mid[Number(key.slice(1))] : it[key]);
  function anchorOf(it) {
    if (it.c) return it.c;
    const P = handlesOf(it).map(h => h[1]);
    return mul(P.reduce((a, p) => add(a, p), v()), 1 / P.length);
  }

  // ---------- rotating props ----------
  // Turn = around the vertical axis (like spinning it on the ground). Tilt = in the plane you are looking at
  // (stand a horizontal run up, or lay it back down). Lines rotate their points; flat shapes use rotY / roll.
  function rotateAround(p, c, axis, ang) { // Rodrigues
    const k = norm(axis), d = sub(p, c), cs = Math.cos(ang), sn = Math.sin(ang);
    const r = add(add(mul(d, cs), mul(cross(k, d), sn)), mul(k, dot(k, d) * (1 - cs)));
    return add(c, r);
  }
  function tiltAxis() { const C = camera(); const f = v(C.f.x, 0, C.f.z); return Math.hypot(f.x, f.z) > 1e-3 ? norm(f) : v(0, 0, -1); }
  function snapAng(a) { return L.snap ? Math.round(a / (Math.PI / 12)) * (Math.PI / 12) : a; }
  function snapshotRot(it) { return { pts: handlesOf(it).map(h => ({ ...h[1] })), rotY: it.rotY || 0, roll: it.roll || 0 }; }
  function applyRot(it, snap, kind, ang) {
    if (it.shape === 'line' || it.shape === 'arc') {
      const c = mul(snap.pts.reduce((a, p) => add(a, p), v()), 1 / snap.pts.length);
      const axis = kind === 'turn' ? v(0, 1, 0) : tiltAxis();
      handlesOf(it).forEach(([, hp], i) => {
        const q = rotateAround(snap.pts[i], c, axis, ang);
        hp.x = Math.round(q.x * 100) / 100; hp.y = Math.max(0, Math.round(q.y * 100) / 100); hp.z = Math.round(q.z * 100) / 100;
      });
    } else if (kind === 'turn') it.rotY = snap.rotY + ang;
    else it.roll = snap.roll + ang;
  }
  function rotateBy(it, kind, ang) { applyRot(it, snapshotRot(it), kind, ang); markDirty(); renderInspector(); }
  // Screen positions of the two rotate knobs for the selected prop.
  function rotHandles(C, it) {
    const pr = L.proj.find(x => x.it === it);
    if (!pr || !pr.pp.length || it.shape === 'point') return null;
    const xs = pr.pp.map(p => p.x), ys = pr.pp.map(p => p.y);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const top = Math.min(...ys), right = Math.max(...xs);
    return { pivot: { x: cx, y: cy }, tilt: { x: cx, y: top - 46 }, turn: { x: right + 34, y: cy } };
  }

  // ---------- Drawing ----------
  function resize() {
    const r = L.canvas.getBoundingClientRect();
    L.dpr = Math.min(2, window.devicePixelRatio || 1);
    L.W = r.width; L.H = r.height;
    L.canvas.width = r.width * L.dpr; L.canvas.height = r.height * L.dpr;
  }

  function drawPoly(C, pts, fill, stroke) {
    const p = pts.map(q => project(C, q));
    if (p.some(x => !x)) return;
    const ctx = L.ctx;
    ctx.beginPath(); p.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
  }

  // House photo as a vertical backdrop plane. Drawn with an affine fit of its corners (exact from the front).
  function photoCorners(ph) {
    const h = ph.w / (ph.aspect || 1.5), cs = Math.cos(ph.rotY || 0), sn = Math.sin(ph.rotY || 0);
    const at = (dx, y) => v(ph.x + dx * cs, y, ph.z + dx * sn);
    return { tl: at(-ph.w / 2, ph.y + h), tr: at(ph.w / 2, ph.y + h), bl: at(-ph.w / 2, ph.y), br: at(ph.w / 2, ph.y) };
  }
  function drawPhoto(C) {
    const ph = L.data.photo;
    if (!ph || !L.photoImg?.complete || !L.photoImg.naturalWidth) return;
    const k = photoCorners(ph);
    const tl = project(C, k.tl), tr = project(C, k.tr), bl = project(C, k.bl);
    if (!tl || !tr || !bl) return;
    const iw = L.photoImg.naturalWidth, ih = L.photoImg.naturalHeight, ctx = L.ctx;
    ctx.save();
    ctx.globalAlpha = ph.opacity ?? 0.85;
    ctx.setTransform(L.dpr * (tr.x - tl.x) / iw, L.dpr * (tr.y - tl.y) / iw, L.dpr * (bl.x - tl.x) / ih, L.dpr * (bl.y - tl.y) / ih, L.dpr * tl.x, L.dpr * tl.y);
    ctx.drawImage(L.photoImg, 0, 0);
    ctx.restore();
  }

  function drawHouse(C) {
    const h = L.data.house;
    if (!h.show) return;
    const x0 = h.x - h.w / 2, x1 = h.x + h.w / 2, z0 = h.z - h.d / 2, z1 = h.z + h.d / 2;
    const faces = [
      { pts: [v(x0, 0, z1), v(x1, 0, z1), v(x1, h.h, z1), v(x0, h.h, z1)], c: 'rgba(120,130,150,0.20)' },  // front
      { pts: [v(x0, 0, z0), v(x1, 0, z0), v(x1, h.h, z0), v(x0, h.h, z0)], c: 'rgba(120,130,150,0.14)' },  // back
      { pts: [v(x0, 0, z0), v(x0, 0, z1), v(x0, h.h, z1), v(x0, h.h + h.roof, h.z), v(x0, h.h, z0)], c: 'rgba(120,130,150,0.17)' }, // gable L
      { pts: [v(x1, 0, z0), v(x1, 0, z1), v(x1, h.h, z1), v(x1, h.h + h.roof, h.z), v(x1, h.h, z0)], c: 'rgba(120,130,150,0.17)' }, // gable R
      { pts: [v(x0, h.h, z1), v(x1, h.h, z1), v(x1, h.h + h.roof, h.z), v(x0, h.h + h.roof, h.z)], c: 'rgba(90,100,125,0.30)' },     // roof front
      { pts: [v(x0, h.h, z0), v(x1, h.h, z0), v(x1, h.h + h.roof, h.z), v(x0, h.h + h.roof, h.z)], c: 'rgba(90,100,125,0.24)' },     // roof back
    ];
    faces.forEach(f => { f.depth = f.pts.reduce((a, p) => a + (project(C, p)?.z || 0), 0) / f.pts.length; });
    faces.sort((a, b) => b.depth - a.depth).forEach(f => drawPoly(C, f.pts, f.c, 'rgba(200,210,230,0.25)'));
    // door + windows hint
    drawPoly(C, [v(h.x - 1.6, 0, z1 + 0.01), v(h.x + 1.6, 0, z1 + 0.01), v(h.x + 1.6, 7, z1 + 0.01), v(h.x - 1.6, 7, z1 + 0.01)], 'rgba(30,30,40,0.35)');
    for (const wx of [-0.3, 0.3]) drawPoly(C, [v(h.x + wx * h.w - 2.5, 3, z1 + 0.01), v(h.x + wx * h.w + 2.5, 3, z1 + 0.01), v(h.x + wx * h.w + 2.5, 7, z1 + 0.01), v(h.x + wx * h.w - 2.5, 7, z1 + 0.01)], 'rgba(255,220,150,0.10)', 'rgba(200,210,230,0.2)');
  }

  function drawGround(C) {
    const g = L.data.ground, ctx = L.ctx;
    drawPoly(C, [v(-g.w / 2, 0, -g.d / 2), v(g.w / 2, 0, -g.d / 2), v(g.w / 2, 0, g.d / 2), v(-g.w / 2, 0, g.d / 2)], 'rgba(40,80,50,0.22)');
    ctx.lineWidth = 1;
    for (let x = -g.w / 2; x <= g.w / 2; x += 5) { const a = project(C, v(x, 0, -g.d / 2)), b = project(C, v(x, 0, g.d / 2)); if (a && b) { ctx.strokeStyle = x % 25 === 0 ? 'rgba(160,200,170,0.22)' : 'rgba(160,200,170,0.08)'; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); } }
    for (let z = -g.d / 2; z <= g.d / 2; z += 5) { const a = project(C, v(-g.w / 2, 0, z)), b = project(C, v(g.w / 2, 0, z)); if (a && b) { ctx.strokeStyle = z % 25 === 0 ? 'rgba(160,200,170,0.22)' : 'rgba(160,200,170,0.08)'; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); } }
    // Street side marker
    const s = project(C, v(0, 0, g.d / 2 + 2));
    if (s) { ctx.fillStyle = 'rgba(200,210,230,0.45)'; ctx.font = '11px system-ui'; ctx.textAlign = 'center'; ctx.fillText('street side', s.x, s.y); ctx.textAlign = 'left'; }
  }

  // ---------- Indoors: floor grid, floor plans, rooms ----------
  function drawFloorGrid(C) {
    const f = activeFloor(), b = floorBox(f), ctx = L.ctx;
    const w = Math.max(30, b.w + 12), d = Math.max(24, b.d + 12), x0 = Math.floor((b.x - w / 2) / 5) * 5, z0 = Math.floor((b.z - d / 2) / 5) * 5;
    const x1 = x0 + Math.ceil(w / 5) * 5, z1 = z0 + Math.ceil(d / 5) * 5, y = f.y;
    drawPoly(C, [v(x0, y, z0), v(x1, y, z0), v(x1, y, z1), v(x0, y, z1)], 'rgba(70,80,110,0.16)');
    ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(170,180,210,0.09)';
    for (let x = x0; x <= x1; x += 5) { const a = project(C, v(x, y, z0)), q = project(C, v(x, y, z1)); if (a && q) { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(q.x, q.y); ctx.stroke(); } }
    for (let z = z0; z <= z1; z += 5) { const a = project(C, v(x0, y, z)), q = project(C, v(x1, y, z)); if (a && q) { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(q.x, q.y); ctx.stroke(); } }
    const s = project(C, v(b.x, y, z1 + 2));
    if (s) { ctx.fillStyle = 'rgba(200,210,230,0.45)'; ctx.font = '11px system-ui'; ctx.textAlign = 'center'; ctx.fillText('front of the house', s.x, s.y); ctx.textAlign = 'left'; }
  }
  // A picture lying flat (a floor plan). Drawn in small tiles so it stays true in perspective.
  function drawFlatImage(C, img, corner, alpha, n = 8) {
    const iw = img.naturalWidth, ih = img.naturalHeight, ctx = L.ctx, cw = iw / n, ch = ih / n;
    const P = [];
    for (let j = 0; j <= n; j++) { P.push([]); for (let i = 0; i <= n; i++) P[j].push(project(C, corner(i / n, j / n))); }
    ctx.save(); ctx.globalAlpha = alpha;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const p00 = P[j][i], p10 = P[j][i + 1], p01 = P[j + 1][i], p11 = P[j + 1][i + 1];
      if (!p00 || !p10 || !p01 || !p11) continue;
      ctx.save();
      ctx.setTransform(L.dpr, 0, 0, L.dpr, 0, 0);
      ctx.beginPath(); ctx.moveTo(p00.x, p00.y); ctx.lineTo(p10.x, p10.y); ctx.lineTo(p11.x, p11.y); ctx.lineTo(p01.x, p01.y); ctx.closePath(); ctx.clip();
      ctx.setTransform(L.dpr * (p10.x - p00.x) / cw, L.dpr * (p10.y - p00.y) / cw, L.dpr * (p01.x - p00.x) / ch, L.dpr * (p01.y - p00.y) / ch, L.dpr * p00.x, L.dpr * p00.y);
      ctx.drawImage(img, i * cw, j * ch, cw + 1, ch + 1, 0, 0, cw + 1, ch + 1);
      ctx.restore();
    }
    ctx.restore();
    ctx.setTransform(L.dpr, 0, 0, L.dpr, 0, 0);
  }
  function planCorner(f) {
    const pl = f.plan, h = pl.w / (pl.aspect || 1.4), cs = Math.cos(pl.rotY || 0), sn = Math.sin(pl.rotY || 0), y = f.y + 0.02;
    return (u, w) => { const dx = (u - 0.5) * pl.w, dz = (w - 0.5) * h; return v(pl.x + dx * cs - dz * sn, y, pl.z + dx * sn + dz * cs); };
  }
  function drawPlans(C) {
    for (const f of floors()) {
      const img = L.planImgs.get(f.id);
      if (!f.plan || !floorShown(f) || !img?.complete || !img.naturalWidth) continue;
      drawFlatImage(C, img, planCorner(f), (f.plan.opacity ?? 0.8) * (f.id === activeFloor().id ? 1 : 0.4));
    }
  }
  function drawRooms(C) {
    const ctx = L.ctx;
    L.roomProj = [];
    for (const f of floors()) {
      if (!floorShown(f)) continue;
      const dim = f.id === activeFloor().id ? 1 : 0.4;
      for (const r of floorRooms(f)) {
        const P = R.outline(r), y0 = f.y, y1 = f.y + R.ceilingOf(L.data, r), sel = L.sel === 'room:' + r.id;
        drawPoly(C, P.map(p => v(p.x, y0, p.z)), sel ? 'rgba(79,140,255,0.20)' : `rgba(120,140,190,${0.10 * dim})`);
        for (let i = 0; i < P.length; i++) {
          const a = P[i], b = P[(i + 1) % P.length];
          drawPoly(C, [v(a.x, y0, a.z), v(b.x, y0, b.z), v(b.x, y1, b.z), v(a.x, y1, a.z)], `rgba(150,165,200,${0.05 * dim})`);
        }
        ctx.lineWidth = sel ? 2 : 1;
        drawPoly(C, P.map(p => v(p.x, y0, p.z)), null, sel ? 'rgba(120,170,255,0.9)' : `rgba(190,200,230,${0.4 * dim})`);
        drawPoly(C, P.map(p => v(p.x, y1, p.z)), null, sel ? 'rgba(120,170,255,0.6)' : `rgba(190,200,230,${0.18 * dim})`);
        ctx.strokeStyle = `rgba(190,200,230,${0.14 * dim})`;
        for (const p of P) { const a = project(C, v(p.x, y0, p.z)), b = project(C, v(p.x, y1, p.z)); if (a && b) { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); } }
        ctx.lineWidth = 1;
        const c = R.centroid(P), lp = project(C, v(c.x, y0 + 0.05, c.z));
        let handle = null;
        if (sel && !r.pts) {
          handle = project(C, v(r.x + r.w / 2, y0, r.z + r.d / 2));
          if (handle) { ctx.fillStyle = '#fff'; ctx.strokeStyle = '#4f8cff'; ctx.lineWidth = 3; ctx.fillRect(handle.x - 6, handle.y - 6, 12, 12); ctx.strokeRect(handle.x - 6, handle.y - 6, 12, 12); ctx.lineWidth = 1; }
        }
        if (lp) {
          ctx.font = (sel ? '700 ' : '600 ') + '12px system-ui';
          const txt = r.name || 'Room', w = ctx.measureText(txt).width;
          ctx.fillStyle = sel ? 'rgba(79,140,255,0.9)' : `rgba(40,48,70,${0.75 * dim})`;
          ctx.beginPath(); ctx.roundRect(lp.x - w / 2 - 7, lp.y - 10, w + 14, 20, 10); ctx.fill();
          ctx.fillStyle = `rgba(255,255,255,${dim})`; ctx.textAlign = 'center'; ctx.fillText(txt, lp.x, lp.y + 4); ctx.textAlign = 'left';
          if (dim === 1) L.roomProj.push({ room: r, p: lp, w: w + 14, handle });
        }
      }
    }
  }

  function frameColor(it, k, n) {
    const f = window.PanelApp?.Live.frames.get(it.deviceId);
    const seg = segInfo(it), d = devOf(it.deviceId);
    if (!f || !seg) return null;
    const fN = f.rgb.length / 3, total = d?.ledCount || fN;
    const idx = Math.floor(((seg.start + (k * (seg.stop - seg.start)) / n) * fN) / total);
    if (idx < 0 || idx >= fN) return null;
    return [f.rgb[idx * 3], f.rgb[idx * 3 + 1], f.rgb[idx * 3 + 2]];
  }

  function draw() {
    if (!L.open) return;
    const ctx = L.ctx, C = camera();
    ctx.setTransform(L.dpr, 0, 0, L.dpr, 0, 0);
    ctx.clearRect(0, 0, L.W, L.H);
    if (outdoors()) { drawGround(C); drawPhoto(C); drawHouse(C); } else drawFloorGrid(C);
    if (indoors()) { drawPlans(C); drawRooms(C); } else L.roomProj = [];
    L.proj = [];
    ctx.globalCompositeOperation = 'lighter';
    for (const it of L.data.items) {
      if (isHidden(it) || offFloor(it)) continue;
      const seg = segInfo(it);
      const n = Math.max(1, Math.min(2000, seg ? seg.stop - seg.start : 50));
      const pts = ledPositions(it, n);
      const sel = L.sel === it.id;
      const pp = [];
      const segStart = seg ? seg.start : 0;
      const painting = L.paint?.on;
      for (let k = 0; k < n; k++) {
        const p = project(C, pts[k]);
        if (!p) continue;
        p.key = `${it.deviceId}:${segStart + k}`;
        pp.push(p);
        const col = painting ? L.paint.color(p.key) : frameColor(it, k, n);
        const lit = col && col[0] + col[1] + col[2] > 8;
        const r = Math.max(1.1, Math.min(5, (C.fpx * 0.11) / p.z));
        if (lit) {
          ctx.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},0.18)`; ctx.beginPath(); ctx.arc(p.x, p.y, r * 3.2, 0, 7); ctx.fill();
          ctx.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 7); ctx.fill();
        } else {
          ctx.fillStyle = sel ? 'rgba(120,160,255,0.55)' : 'rgba(150,160,180,0.28)'; ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.8, 0, 7); ctx.fill();
        }
      }
      L.proj.push({ it, pp });
    }
    ctx.globalCompositeOperation = 'source-over';
    if (L.paint?.on) { L.paint.overlay?.(ctx); return; } // painting: no controller boxes, labels or handles

    // Controllers as small boxes, with dashed lines to their props when selected.
    for (const d of devices()) {
      if (ctlHidden(d.id)) continue;
      const cpos = L.data.controllers[d.id]?.pos;
      if (!cpos || offFloorPt(cpos)) continue;
      const p = project(C, cpos);
      if (!p) continue;
      const selC = L.sel === 'ctl:' + d.id;
      const relevant = selC || (L.sel && L.data.items.find(i => i.id === L.sel)?.deviceId === d.id);
      if (relevant) {
        ctx.setLineDash([4, 4]); ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        for (const it of L.data.items.filter(i => i.deviceId === d.id)) {
          const q = project(C, it.a || it.c);
          if (q) { ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke(); }
        }
        ctx.setLineDash([]);
      }
      const s = Math.max(6, Math.min(16, (C.fpx * 1.2) / p.z));
      ctx.fillStyle = selC ? 'rgba(79,140,255,0.9)' : 'rgba(30,34,44,0.85)';
      ctx.strokeStyle = selC ? '#fff' : 'rgba(255,255,255,0.5)';
      ctx.beginPath(); ctx.roundRect(p.x - s, p.y - s * 0.7, s * 2, s * 1.4, 3); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#7CFC9A'; ctx.beginPath(); ctx.arc(p.x + s * 0.6, p.y - s * 0.3, 1.6, 0, 7); ctx.fill();
      if (L.labels) { ctx.font = '600 11px system-ui'; ctx.fillStyle = '#e8ecf4'; ctx.fillText('⌁ ' + d.name, p.x + s + 4, p.y + 4); }
      L.proj.push({ ctl: d.id, pp: [p] });
    }

    // Labels and handles
    for (const { it, pp } of L.proj.filter(x => x.it)) {
      if (!pp.length) continue;
      const sel = L.sel === it.id;
      if (L.labels || sel) {
        const top = pp.reduce((a, p) => (p.y < a.y ? p : a), pp[0]);
        ctx.font = (sel ? '700 ' : '600 ') + '11px system-ui';
        const txt = it.name, w = ctx.measureText(txt).width;
        ctx.fillStyle = sel ? 'rgba(79,140,255,0.9)' : 'rgba(15,18,26,0.65)';
        ctx.beginPath(); ctx.roundRect(top.x - w / 2 - 6, top.y - 24, w + 12, 17, 8); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.fillText(txt, top.x, top.y - 12); ctx.textAlign = 'left';
      }
      if (sel || L.showData) drawDataIn(C, it, pp);
      if (sel) {
        const R = rotHandles(C, it);
        if (R) {
          const knob = (q, glyph, title) => {
            ctx.fillStyle = 'rgba(15,18,26,0.85)'; ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(q.x, q.y, 12, 0, 7); ctx.fill(); ctx.stroke(); ctx.lineWidth = 1;
            ctx.fillStyle = '#ffd166'; ctx.font = '700 14px system-ui'; ctx.textAlign = 'center'; ctx.fillText(glyph, q.x, q.y + 5); ctx.textAlign = 'left';
            if (L.hoverKnob === title || (L.drag?.mode === 'rotate' && L.drag.kind === title)) {
              ctx.font = '600 11px system-ui'; ctx.fillStyle = '#ffd166';
              const lab = title === 'tilt' ? 'Drag around to tilt' : 'Drag sideways to turn';
              ctx.fillText(L.drag?.mode === 'rotate' ? `${Math.round(((L.drag.ang || 0) * 180) / Math.PI)}°` : lab, q.x + 16, q.y - 10);
            }
          };
          ctx.setLineDash([2, 4]); ctx.strokeStyle = 'rgba(255,209,102,.5)';
          ctx.beginPath(); ctx.moveTo(R.pivot.x, R.pivot.y); ctx.lineTo(R.tilt.x, R.tilt.y); ctx.stroke(); ctx.setLineDash([]);
          knob(R.tilt, '⟳', 'tilt'); knob(R.turn, '↻', 'turn');
        }
        for (const [key, hp] of handlesOf(it)) {
          if (key[0] === 'm') { const p = project(C, hp); if (!p) continue; ctx.fillStyle = '#ffd166'; ctx.strokeStyle = '#1a1d26'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(p.x, p.y, 6, 0, 7); ctx.fill(); ctx.stroke(); ctx.lineWidth = 1; continue; }
          const p = project(C, hp); if (!p) continue;
          const g = project(C, v(hp.x, 0, hp.z));
          if (g && hp.y > 0.05) { ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(g.x, g.y); ctx.stroke(); ctx.setLineDash([]); }
          ctx.fillStyle = '#fff'; ctx.strokeStyle = '#4f8cff'; ctx.lineWidth = 3;
          ctx.beginPath(); ctx.arc(p.x, p.y, 7, 0, 7); ctx.fill(); ctx.stroke(); ctx.lineWidth = 1;
        }
      }
    }
  }

  // Where data enters: a green "IN" tag on the first LED and an arrow along the first stretch.
  function drawDataIn(C, it, pp) {
    const seg = segInfo(it);
    const n = Math.max(1, Math.min(2000, seg ? seg.stop - seg.start : 50));
    const pts = ledPositions(it, n);
    const p0 = project(C, pts[0]);
    if (!p0) return;
    const k2 = Math.min(n - 1, Math.max(1, Math.round(n * 0.06)));
    const p1 = project(C, pts[k2]);
    const ctx = L.ctx;
    ctx.fillStyle = '#3ccf8e'; ctx.strokeStyle = '#0b2a1d'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(p0.x, p0.y, 7, 0, 7); ctx.fill(); ctx.stroke(); ctx.lineWidth = 1;
    ctx.font = '800 10px system-ui'; ctx.fillStyle = '#3ccf8e'; ctx.fillText('DATA IN', p0.x + 9, p0.y + 16);
    if (p1 && Math.hypot(p1.x - p0.x, p1.y - p0.y) > 6) {
      const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x), len = Math.min(60, Math.max(22, Math.hypot(p1.x - p0.x, p1.y - p0.y)));
      const ex = p0.x + Math.cos(ang) * len, ey = p0.y + Math.sin(ang) * len;
      ctx.strokeStyle = '#3ccf8e'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(ex, ey); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(ex - Math.cos(ang - 0.5) * 10, ey - Math.sin(ang - 0.5) * 10); ctx.lineTo(ex - Math.cos(ang + 0.5) * 10, ey - Math.sin(ang + 0.5) * 10); ctx.closePath(); ctx.fillStyle = '#3ccf8e'; ctx.fill(); ctx.lineWidth = 1;
    }
  }

  // ---------- bend points ----------
  function pathLen(it) { return window.Shapes.pathLength(it); }
  // Insert a bend point at world point q on the nearest stretch of the run (or in the middle of the longest one).
  function addBend(it, q) {
    if (it.shape === 'arc') convertShape(it, 'line');
    if (it.shape !== 'line') return;
    it.mid ||= [];
    const P = [it.a, ...it.mid, it.b];
    let best = 0, bd = Infinity;
    for (let i = 1; i < P.length; i++) {
      const ab = sub(P[i], P[i - 1]), l2 = dot(ab, ab) || 1e-9;
      if (!q) { const l = Math.sqrt(l2); if (-l < bd) { bd = -l; best = i; } continue; }
      const t = Math.max(0, Math.min(1, dot(sub(q, P[i - 1]), ab) / l2));
      const d = Math.hypot(...Object.values(sub(q, lerp(P[i - 1], P[i], t))));
      if (d < bd) { bd = d; best = i; }
    }
    const pt = q ? v(snapV(q.x), Math.max(0, snapV(q.y)), snapV(q.z)) : lerp(P[best - 1], P[best], 0.5);
    it.mid.splice(best - 1, 0, pt);
    markDirty(); renderInspector();
    return best - 1;
  }
  function removeBend(it, i) { it.mid.splice(i, 1); if (!it.mid.length) delete it.mid; markDirty(); renderInspector(); }
  // Turn a run into a closed rectangle at its current height (ceiling coves, window frames, around a room).
  function makeRectangle(it, w, d) {
    if (it.shape !== 'line') convertShape(it, 'line');
    const total = pathLen(it) || 20;
    w = w || Math.round(total * 0.3 * 2) / 2; d = d || Math.round((total / 2 - w) * 2) / 2;
    const a = { ...it.a }, y = a.y;
    it.mid = [v(a.x + w, y, a.z), v(a.x + w, y, a.z - d), v(a.x, y, a.z - d)];
    it.b = v(a.x, y, a.z + 0.01);
    markDirty(); renderInspector();
  }
  function onDblClick(e) {
    if (L.paint?.on) return;
    const r = L.canvas.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    const t = pick(sx, sy);
    if (!t?.it || t.rot) return;
    if (t.handle?.[0] === 'm') { removeBend(t.it, Number(t.handle.slice(1))); window.PanelApp.toast('Bend point removed'); return; }
    if (t.it.shape !== 'line' && t.it.shape !== 'arc') return;
    // World point under the cursor: the LED nearest the click.
    const C = camera(), n = (L.proj.find(x => x.it === t.it)?.pp || []);
    let bi = -1, bd = 1e9; n.forEach((p, i) => { const d = Math.hypot(p.x - sx, p.y - sy); if (d < bd) { bd = d; bi = i; } });
    const seg = segInfo(t.it), cnt = Math.max(1, Math.min(2000, seg ? seg.stop - seg.start : 50));
    const pts = ledPositions(t.it, cnt), key = n[bi]?.key;
    const k = key ? Number(key.split(':')[1]) - (seg?.start || 0) : Math.floor(cnt / 2);
    L.sel = t.it.id;
    addBend(t.it, pts[Math.max(0, Math.min(cnt - 1, k))]);
    window.PanelApp.toast('Bend point added. Drag the yellow dot to shape the run; double-click it to remove it.');
    void C;
  }

  function loop() { if (!L.open) return; draw(); requestAnimationFrame(loop); }

  // ---------- Picking & dragging ----------
  function pick(sx, sy) {
    const C = camera();
    // 1) handles of the selected item
    const selIt = L.data.items.find(i => i.id === L.sel);
    if (selIt) { const R = rotHandles(C, selIt); if (R) for (const k of ['tilt', 'turn']) if (Math.hypot(R[k].x - sx, R[k].y - sy) < 14) return { it: selIt, rot: k, R }; }
    if (selIt) for (const [key, hp] of handlesOf(selIt)) { const p = project(C, hp); if (p && Math.hypot(p.x - sx, p.y - sy) < 13) return { it: selIt, handle: key }; }
    const selRoom = L.roomProj.find(x => x.handle && 'room:' + x.room.id === L.sel);
    if (selRoom && Math.hypot(selRoom.handle.x - sx, selRoom.handle.y - sy) < 12) return { room: selRoom.room, resize: true };
    // 2) controller boxes
    for (const pr of L.proj) if (pr.ctl) { const p = pr.pp[0]; if (Math.hypot(p.x - sx, p.y - sy) < 14) return { ctl: pr.ctl }; }
    // 3) nearest LED of any item
    let best = null, bd = 12;
    for (const pr of L.proj) if (pr.it) for (const p of pr.pp) { const d = Math.hypot(p.x - sx, p.y - sy); if (d < bd) { bd = d; best = { it: pr.it }; } }
    if (best) return best;
    // 4) room name tags (drag to move the room)
    for (const rp of L.roomProj) if (Math.abs(rp.p.x - sx) < rp.w / 2 + 4 && Math.abs(rp.p.y - sy) < 12) return { room: rp.room };
    return null;
  }

  function pointsOf(target) {
    if (target.ctl) return [L.data.controllers[target.ctl].pos];
    if (target.handle) return [handlePoint(target.it, target.handle)];
    return handlesOf(target.it).map(h => h[1]);
  }

  function onDown(e) {
    L.canvas.setPointerCapture(e.pointerId);
    const r = L.canvas.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    if (L.paint?.on) { // Studio: left paints, right drag turns the view, Ctrl+drag pans
      if (e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey) { L.drag = { mode: 'paint' }; L.paint.stroke(sx, sy, true); return; }
      L.drag = { mode: e.ctrlKey || e.metaKey ? 'pan' : 'orbit', sx, sy, cam: { ...L.cam } };
      return;
    }
    const t = e.button === 0 ? pick(sx, sy) : null;
    if (t?.rot) {
      L.drag = { mode: 'rotate', kind: t.rot, it: t.it, snap: snapshotRot(t.it), pivot: t.R.pivot, sx, sy, a0: Math.atan2(sy - t.R.pivot.y, sx - t.R.pivot.x) };
      return;
    }
    if (t?.room) { // move a room (its lights and controller boxes come along), or resize it from its corner
      L.sel = 'room:' + t.room.id;
      const f = R.floorById(L.data, t.room.floor), C = camera();
      const inRoom = t.resize ? [] : L.data.items.filter(i => R.roomAt(L.data, anchorOf(i)) === t.room);
      const ctls = t.resize ? [] : Object.values(L.data.controllers).filter(c => c.pos && R.roomAt(L.data, c.pos) === t.room);
      const pts = [...inRoom.flatMap(i => handlesOf(i).map(h => h[1])), ...ctls.map(c => c.pos)];
      L.drag = { mode: 'room', room: t.room, resize: !!t.resize, fy: f.y, hit0: hitPlaneY(C, sx, sy, f.y), start: { x: t.room.x, z: t.room.z, w: t.room.w, d: t.room.d, pts: t.room.pts?.map(p => [...p]) }, pts, pts0: pts.map(p => ({ ...p })) };
      renderInspector();
      return;
    }
    if (t) {
      L.sel = t.ctl ? 'ctl:' + t.ctl : t.it.id;
      const pts = pointsOf(t);
      const C = camera();
      const ref = pts[0];
      const vertical = L.heightMode || e.shiftKey || e.altKey;
      // Looking from low down (front/photo views), dragging across the ground plane is unstable: the ray almost
      // runs along the ground and a small mouse move throws the prop far away. Move in the screen plane instead.
      const screenPlane = L.cam.pitch < 0.35;
      L.drag = { mode: 'move', vertical, screenPlane, t, start: pts.map(p => ({ ...p })), sx, sy, hit0: hitPlaneY(C, sx, sy, ref.y), refY: ref.y, depth: Math.max(1, project(C, ref)?.z || 30) };
      renderInspector();
    } else {
      L.drag = { mode: e.button === 2 || e.ctrlKey || e.metaKey ? 'pan' : 'orbit', sx, sy, cam: { ...L.cam } };
      if (e.button === 0 && !e.ctrlKey) { /* click on empty space keeps selection until moved */ L.drag.clickEmpty = true; }
    }
  }

  function onMove(e) {
    const r = L.canvas.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    const D = L.drag;
    if (L.paint?.on) { L.paint.hover = { sx, sy }; L.canvas.style.cursor = 'crosshair'; }
    if (D?.mode === 'paint') { L.paint.stroke(sx, sy, false); return; }
    if (!D && L.paint?.on) return;
    if (!D) { const pk = pick(sx, sy); L.hoverKnob = pk?.rot || null; L.canvas.style.cursor = pk?.rot ? 'alias' : pk?.resize ? 'nwse-resize' : pk ? 'grab' : 'default'; return; }
    const C = camera();
    if (D.mode === 'orbit') {
      if (Math.hypot(sx - D.sx, sy - D.sy) > 3) D.clickEmpty = false;
      L.cam.yaw = D.cam.yaw + (sx - D.sx) * 0.006;
      L.cam.pitch = Math.max(0.05, Math.min(1.5, D.cam.pitch + (sy - D.sy) * 0.005));
    } else if (D.mode === 'pan') {
      const k = L.cam.dist / C.fpx;
      const right = v(Math.cos(L.cam.yaw), 0, Math.sin(L.cam.yaw)), fwd = v(-Math.sin(L.cam.yaw), 0, Math.cos(L.cam.yaw));
      L.cam.tx = D.cam.tx - (sx - D.sx) * k * right.x + (sy - D.sy) * k * -fwd.x;
      L.cam.tz = D.cam.tz - (sx - D.sx) * k * right.z + (sy - D.sy) * k * -fwd.z;
    } else if (D.mode === 'rotate') {
      let ang;
      if (D.kind === 'tilt') { const a = Math.atan2(sy - D.pivot.y, sx - D.pivot.x); ang = -(a - D.a0); }
      else ang = (sx - D.sx) * 0.012;
      ang = snapAng(ang);
      applyRot(D.it, D.snap, D.kind, ang);
      D.ang = ang;
      markDirty(); renderInspector(true);
    } else if (D.mode === 'room') {
      const hit = D.hit0 && hitPlaneY(C, sx, sy, D.fy);
      if (!hit) return;
      const dx = snapV(hit.x - D.hit0.x), dz = snapV(hit.z - D.hit0.z), rm = D.room, s0 = D.start;
      if (Math.abs(dx) > 500 || Math.abs(dz) > 500) return; // the ray grazed the floor
      if (D.resize) { rm.w = Math.max(2, s0.w + dx); rm.d = Math.max(2, s0.d + dz); rm.x = s0.x + (rm.w - s0.w) / 2; rm.z = s0.z + (rm.d - s0.d) / 2; }
      else {
        if (s0.pts) rm.pts = s0.pts.map(([x, z]) => [x + dx, z + dz]); else { rm.x = s0.x + dx; rm.z = s0.z + dz; }
        D.pts.forEach((p, i) => { p.x = D.pts0[i].x + dx; p.z = D.pts0[i].z + dz; });
      }
      markDirty(); renderInspector(true);
    } else if (D.mode === 'move') {
      const pts = pointsOf(D.t);
      const k = D.depth / C.fpx;
      if (D.vertical) {
        const dy = -(sy - D.sy) * k;
        pts.forEach((p, i) => { p.y = snapV(D.start[i].y + dy); clampPt(p); });
      } else if (D.screenPlane || !D.hit0) {
        const d = add(mul(C.r, (sx - D.sx) * k), v(0, -(sy - D.sy) * k, 0)); // sideways and up/down, depth stays
        pts.forEach((p, i) => { p.x = snapV(D.start[i].x + d.x); p.y = snapV(D.start[i].y + d.y); p.z = snapV(D.start[i].z + d.z); clampPt(p); });
      } else {
        const hit = hitPlaneY(C, sx, sy, D.refY);
        if (!hit) return;
        const dx = hit.x - D.hit0.x, dz = hit.z - D.hit0.z;
        const B = bounds();
        if (Math.abs(dx) > B.x * 2 || Math.abs(dz) > B.z * 2) return; // the ray grazed the ground: ignore this move
        pts.forEach((p, i) => { p.x = snapV(D.start[i].x + dx); p.z = snapV(D.start[i].z + dz); clampPt(p); });
      }
      markDirty(); renderInspector(true);
    }
  }

  function onUp() {
    if (L.drag?.mode === 'paint') L.paint.end?.();
    if (L.drag?.clickEmpty) { L.sel = null; renderInspector(); }
    L.drag = null;
  }

  // Where a drop lands: on the photo plane when there is a photo, else on the ground.
  function dropPoint(sx, sy) {
    const C = camera(), rr = ray(C, sx, sy), ph = placeOf() !== 'inside' && L.data.photo;
    if (ph && L.photoImg) {
      const nrm = v(-Math.sin(ph.rotY || 0), 0, Math.cos(ph.rotY || 0));
      const den = dot(rr.d, nrm);
      if (Math.abs(den) > 1e-3) {
        const t = dot(sub(v(ph.x, 0, ph.z), rr.o), nrm) / den;
        if (t > 0) { const p = add(rr.o, mul(rr.d, t)); p.z += 0.4 * nrm.z; p.x += 0.4 * nrm.x; return p; } // just in front of the photo
      }
    }
    return hitPlaneY(C, sx, sy, indoors() ? activeFloor().y : 0);
  }
  function moveItemTo(it, p) {
    const a = anchorOf(it);
    const lift = it.shape === 'tree' || it.shape === 'arc' ? 0 : null;
    const onPhoto = placeOf() !== 'inside' && L.data.photo && L.photoImg;
    // Indoors a prop keeps its height above the floor (a ceiling run stays at the ceiling) on the floor you're on.
    const dy = indoors() && !onPhoto ? activeFloor().y + (a.y - R.floorAt(L.data, a.y).y) - a.y : lift === 0 && !onPhoto ? 0 : p.y - a.y;
    const d = v(snapV(p.x - a.x), snapV(dy), snapV(p.z - a.z));
    for (const [, hp] of handlesOf(it)) { hp.x += d.x; hp.y = Math.max(0, hp.y + d.y); hp.z += d.z; }
  }
  function onDrop(e) {
    e.preventDefault();
    const id = e.dataTransfer.getData('text/x-prop');
    const it = L.data.items.find(i => i.id === id);
    const r = L.canvas.getBoundingClientRect();
    const p = dropPoint(e.clientX - r.left, e.clientY - r.top);
    if (it && p && !isLost(p)) { moveItemTo(it, clampPt(p)); handlesOf(it).forEach(([, q]) => clampPt(q)); L.sel = it.id; markDirty(); renderInspector(); }
    else if (id.startsWith('ctl:') && p) { L.data.controllers[id.slice(4)].pos = v(snapV(p.x), Math.max(0, snapV(p.y)), snapV(p.z)); L.sel = id; markDirty(); renderInspector(); }
  }

  function onWheel(e) {
    e.preventDefault();
    L.cam.dist = Math.max(8, Math.min(400, L.cam.dist * Math.exp(e.deltaY * 0.001)));
  }

  // Two-finger pinch zoom on touch screens.
  const touches = new Map();
  function onTouch(e) {
    for (const t of e.changedTouches) {
      if (e.type === 'touchend' || e.type === 'touchcancel') touches.delete(t.identifier); else touches.set(t.identifier, { x: t.clientX, y: t.clientY });
    }
    if (touches.size === 2) {
      if (L.drag?.mode === 'paint') L.paint.end?.();
      const [a, b] = [...touches.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (L.pinch) L.cam.dist = Math.max(8, Math.min(400, L.cam.dist * (L.pinch / d)));
      L.pinch = d; L.drag = null; e.preventDefault();
    } else L.pinch = null;
  }

  // ---------- Inspector ----------
  function markDirty() {
    L.dirty = true;
    clearTimeout(L.saveTimer);
    L.saveTimer = setTimeout(save, 700);
    $('#layoutSaved').textContent = 'Saving...';
  }
  async function save() {
    try {
      await fetch('api/layout', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(L.data) });
      L.dirty = false; $('#layoutSaved').textContent = 'Saved';
    } catch { $('#layoutSaved').textContent = 'Not saved (offline?)'; }
  }

  const num = (val, onChange, step = 0.5) => {
    const i = document.createElement('input'); i.type = 'number'; i.step = step; i.value = Math.round(val * 100) / 100; i.className = 'num';
    i.addEventListener('change', () => { onChange(Number(i.value) || 0); markDirty(); renderInspector(); });
    return i;
  };
  // A length box: shows feet or meters, always saves feet.
  const lenBox = (val, onChange, step = 0.5) => num(U.show(val), x => onChange(U.toFeet(x)), U.step(step));
  const row = (label, ...kids) => { const d = document.createElement('div'); d.className = 'lrow'; const s = document.createElement('span'); s.textContent = label; d.append(s, ...kids); return d; };
  const xyz = (label, p) => row(label, lenBox(p.x, x => { p.x = x; }), lenBox(p.y, y => { p.y = Math.max(0, y); }), lenBox(p.z, z => { p.z = z; }));

  function eye(checked, title, onChange) {
    const c = document.createElement('input'); c.type = 'checkbox'; c.checked = checked; c.title = title; c.className = 'eye';
    c.addEventListener('click', e => e.stopPropagation());
    c.addEventListener('change', () => { onChange(c.checked); markDirty(); if (!c.checked && L.sel && (L.sel === c.dataset.sel)) L.sel = null; renderInspector(); });
    return c;
  }

  function renderList() {
    const list = $('#layoutList');
    const groups = devices().map(d => ({ d, items: L.data.items.filter(i => i.deviceId === d.id) }));
    const orphans = L.data.items.filter(i => !devOf(i.deviceId));
    const bar = document.createElement('div'); bar.className = 'lrow';
    const showAll = document.createElement('button'); showAll.className = 'btn ghost'; showAll.textContent = 'Show all';
    showAll.onclick = () => { L.data.items.forEach(i => { i.hidden = false; }); Object.values(L.data.controllers).forEach(c => { c.hidden = false; }); markDirty(); renderInspector(); };
    const hideAll = document.createElement('button'); hideAll.className = 'btn ghost'; hideAll.textContent = 'Hide all';
    hideAll.onclick = () => { L.data.items.forEach(i => { i.hidden = true; }); L.sel = null; markDirty(); renderInspector(); };
    const hidden = L.data.items.filter(isHidden).length;
    const note = document.createElement('span'); note.className = 'sub'; note.textContent = hidden ? `${hidden} hidden` : '';
    bar.append(showAll, hideAll, note);
    list.replaceChildren(bar, ...groups.map(({ d, items }) => {
      const box = document.createElement('div'); box.className = 'lgroup' + (ctlHidden(d.id) ? ' off' : '');
      const head = document.createElement('div'); head.className = 'lhead';
      const ce = eye(!ctlHidden(d.id), 'Show this controller and all its props', on => { L.data.controllers[d.id].hidden = !on; });
      ce.dataset.sel = 'ctl:' + d.id;
      const h = document.createElement('button'); h.className = 'lctl' + (L.sel === 'ctl:' + d.id ? ' active' : ''); h.textContent = '⌁ ' + d.name;
      h.title = 'Controller box: select to move where it is mounted';
      h.onclick = () => { if (ctlHidden(d.id)) return; L.sel = 'ctl:' + d.id; renderInspector(); };
      h.draggable = true; h.ondragstart = e => e.dataTransfer.setData('text/x-prop', 'ctl:' + d.id);
      const cr = document.createElement('button'); cr.className = 'icon-btn reset-btn'; cr.textContent = '↺'; cr.title = 'Put this controller box back by the house';
      cr.onclick = e => { e.stopPropagation(); resetController(d.id); L.sel = 'ctl:' + d.id; renderInspector(); };
      head.append(ce, h, cr);
      box.append(head, ...items.map(it => {
        const rowEl = document.createElement('div'); rowEl.className = 'lhead sub-item' + (it.hidden ? ' off' : '');
        const ie = eye(!it.hidden, 'Show this prop', on => { it.hidden = !on; });
        ie.dataset.sel = it.id; ie.disabled = ctlHidden(d.id);
        const b = document.createElement('button'); b.className = 'litem' + (L.sel === it.id ? ' active' : '');
        const seg = segInfo(it);
        b.innerHTML = `<span></span><small></small>`;
        b.firstChild.textContent = it.name; b.lastChild.textContent = `${SHAPES[it.shape] || it.shape}${seg ? ` · ${seg.stop - seg.start} LEDs` : ' · segment missing'}`;
        b.onclick = () => { if (isHidden(it)) { it.hidden = false; L.data.controllers[d.id].hidden = false; markDirty(); } if (handlesOf(it).some(([, p]) => isLost(p))) resetItem(it); L.sel = it.id; focusOn(it); renderInspector(); };
        b.draggable = true; b.title = 'Drag onto the yard or your house photo';
        b.ondragstart = e => { e.dataTransfer.setData('text/x-prop', it.id); e.dataTransfer.effectAllowed = 'move'; };
        const rb = document.createElement('button'); rb.className = 'icon-btn reset-btn'; rb.textContent = '↺'; rb.title = 'Reset: bring this prop back into the yard';
        rb.onclick = e => { e.stopPropagation(); resetItem(it); L.sel = it.id; zoomTo(it); renderInspector(); window.PanelApp.toast(`${it.name} is back in the yard. Drag it where it belongs.`); };
        rowEl.append(ie, b, rb);
        return rowEl;
      }));
      return box;
    }), ...(orphans.length ? [Object.assign(document.createElement('div'), { className: 'hint', textContent: `${orphans.length} prop(s) belong to controllers that are no longer in the panel.` })] : []));
  }

  // Collapsible sections in the side panel; open/closed is remembered on this device.
  const foldState = () => { try { return JSON.parse(localStorage.getItem('wledpanel.layoutFolds')) || {}; } catch { return {}; } };
  function fold(key, title, open, ...kids) {
    const d = document.createElement('details'); d.className = 'lfold';
    const st = foldState(); d.open = key in st ? st[key] : open;
    const sm = document.createElement('summary'); sm.textContent = title;
    d.append(sm, ...kids.filter(Boolean));
    d.addEventListener('toggle', () => localStorage.setItem('wledpanel.layoutFolds', JSON.stringify({ ...foldState(), [key]: d.open })));
    return d;
  }
  const hint = (t, html) => { const p = document.createElement('p'); p.className = 'hint'; if (html) p.innerHTML = t; else p.textContent = t; return p; };

  function focusOn(it) { const a = anchorOf(it); L.cam.tx = a.x; L.cam.tz = a.z; L.cam.ty = Math.max(2, a.y); }

  function renderInspector(quick) {
    renderList();
    $('#lvPhoto')?.classList.toggle('hidden', placeOf() === 'inside'); // no house photo indoors
    let box = $('#layoutInspector');
    if (quick && document.activeElement && box.contains(document.activeElement)) return;
    box.replaceChildren();
    const h = document.createElement('h3');
    if (!L.sel) {
      const hs = L.data.house;
      const show = document.createElement('input'); show.type = 'checkbox'; show.checked = hs.show; show.onchange = () => { hs.show = show.checked; markDirty(); };
      const steps = document.createElement('ol'); steps.className = 'lsteps';
      steps.innerHTML = placeOf() === 'inside'
        ? '<li><b>Add your rooms</b> below with their size and ceiling height. Rough is fine, or trace a floor plan picture.</li><li><b>Drag each light</b> into its room, or tap it and use <b>Put it in a room</b> for coves, cabinets and TVs.</li><li>Press <b>▶ Big show</b> and pick <b>Around the room</b> to chase effects around the walls.</li>'
        : '<li><b>Size the house</b> below, or upload a photo of it. Rough is fine.</li><li><b>Drag each light</b> from the list onto the yard or photo, then stretch its ends to fit.</li><li>Press <b>▶ Big show</b> to see one effect flow across the whole house.</li>';
      const where = document.createElement('div'); where.className = 'seg-toggle';
      [['outside', '🏠 Outside'], ['inside', '🛋 Inside'], ['both', 'Both']].forEach(([k, lab]) => {
        const b = document.createElement('button'); b.textContent = lab; b.classList.toggle('active', placeOf() === k); b.onclick = () => setPlace(k); where.append(b);
      });
      box.append(
        fold('start', 'Getting started', true, hint('Set this up once. Day-to-day control happens on Home; this page is only needed for Big show, Create and Map lights.'),
          row('Where are your lights?', where), steps),
        fold('move', 'How to move things', false, hint('<b>Turn the view:</b> drag empty space. <b>Zoom:</b> scroll or pinch. <b>Slide the view:</b> right-drag or Ctrl-drag.<br><b>Move a light:</b> tap it, then drag. Drag the white dots to move each end.<br><b>Lift it:</b> hold Shift or turn on ↕ Height.', true),
          hint(U.metric ? 'Lengths are in meters. You can switch to feet in Look and feel.' : 'Lengths are in feet. You can switch to meters in Look and feel.')));
      if (indoors()) box.append(fold('rooms', 'Rooms and floors', true, ...roomControls()), fold('plan', activeFloor().plan ? 'Floor plan picture' : 'Floor plan picture (optional)', false, planControls(activeFloor())));
      if (outdoors()) box.append(
        fold('house', 'House and yard size', false,
          row('Show the house box', show),
          row(`House width / depth / wall height (${U.short})`, lenBox(hs.w, x => { hs.w = Math.max(4, x); }, 1), lenBox(hs.d, x => { hs.d = Math.max(4, x); }, 1), lenBox(hs.h, x => { hs.h = Math.max(4, x); }, 1)),
          row(`Roof rise (${U.short})`, lenBox(hs.roof, x => { hs.roof = Math.max(0, x); }, 1)),
          row('House position X / Z', lenBox(hs.x, x => { hs.x = x; }, 1), lenBox(hs.z, x => { hs.z = x; }, 1)),
          row(`Yard width / depth (${U.short})`, lenBox(L.data.ground.w, x => { L.data.ground.w = Math.max(20, x); }, 5), lenBox(L.data.ground.d, x => { L.data.ground.d = Math.max(20, x); }, 5))),
        fold('photo', L.data.photo ? 'House photo' : 'House photo (optional)', false, photoControls()));
      return;
    }
    const back = document.createElement('button'); back.className = 'btn ghost xs lback'; back.textContent = '← All lights';
    back.onclick = () => { L.sel = null; renderInspector(); };
    box.append(back);
    if (L.sel.startsWith('ctl:')) {
      const id = L.sel.slice(4), d = devOf(id), c = L.data.controllers[id];
      h.textContent = '⌁ ' + (d?.name || id);
      const p = document.createElement('p'); p.className = 'hint'; p.textContent = 'Where this controller box is mounted. Dashed lines show which props it drives.';
      const rb = document.createElement('button'); rb.className = 'btn ghost'; rb.textContent = 'Reset position';
      rb.onclick = () => { resetController(id); renderInspector(); };
      box.append(h, p, xyz(`X / Y / Z (${U.short})`, c.pos), row('', rb));
      return;
    }
    if (L.sel.startsWith('room:')) return roomInspector(box, L.sel.slice(5));
    const it = L.data.items.find(i => i.id === L.sel);
    if (!it) { L.sel = null; return renderInspector(); }
    const d = devOf(it.deviceId), seg = segInfo(it);
    const name = document.createElement('input'); name.type = 'text'; name.value = it.name; name.className = 'search';
    name.onchange = () => { it.name = name.value.trim() || it.name; markDirty(); renderList(); };
    const shape = document.createElement('select');
    Object.entries(SHAPES).forEach(([k, lab]) => { if (k !== 'mapped' || it.pts) shape.append(new Option(lab, k)); });
    shape.value = it.shape;
    shape.onchange = () => { convertShape(it, shape.value); markDirty(); renderInspector(); };
    const rev = document.createElement('input'); rev.type = 'checkbox'; rev.checked = !!it.reverse; rev.onchange = () => { it.reverse = rev.checked; markDirty(); };
    const sub = document.createElement('p'); sub.className = 'hint';
    sub.textContent = `${d?.name || 'Unknown controller'} · segment ${it.segId}${seg ? ` · LEDs ${seg.start}-${seg.stop - 1} (${seg.stop - seg.start})` : ' · this segment no longer exists'}`;
    h.textContent = 'Light';
    // Quick actions first, then the common settings, with exact numbers folded away.
    const act = document.createElement('div'); act.className = 'lrow lacts';
    const open = document.createElement('button'); open.className = 'btn ghost xs'; open.textContent = 'Control this';
    open.title = 'Go to its colors and effects';
    open.onclick = () => { closeLayout(); window.PanelApp.openSheet('device', it.deviceId).then(() => { window.PanelApp.selectSegment(it.segId); }); };
    const find = document.createElement('button'); find.className = 'btn ghost xs'; find.textContent = '⌖ Zoom to it';
    find.onclick = () => zoomTo(it);
    const dup = document.createElement('button'); dup.className = 'btn ghost xs'; dup.textContent = '↺ Reset position';
    dup.title = 'Bring it back into the yard if it got lost';
    dup.onclick = () => { resetItem(it); zoomTo(it); renderInspector(); };
    act.append(open, find, dup);
    box.append(h, name, sub, act, row('Shape', shape));
    if (indoors() && R.roomsOf(L.data).length && ['line', 'arc', 'point'].includes(it.shape)) box.append(fold('spot', 'Put it in a room', true, ...spotControls(it)));
    const realBox = box;
    const pos = fold('pos', U.metric ? 'Exact position (meters)' : 'Exact position (feet)', false);
    if (it.shape === 'line' || it.shape === 'arc') {
      box = pos;
      box.append(hint('Most people just drag. Type numbers here only when you want it exact. Y is height off the ground.'));
      box.append(xyz('Start X/Y/Z', it.a));
      (it.mid || []).forEach((p, i) => {
        const x = document.createElement('button'); x.className = 'btn ghost xs'; x.textContent = '✕'; x.title = 'Remove this bend';
        x.onclick = () => removeBend(it, i);
        const r = xyz(`Bend ${i + 1} X/Y/Z`, p); r.append(x); box.append(r);
      });
      box.append(xyz('End X/Y/Z', it.b));
      box = realBox;
      const bend = document.createElement('button'); bend.className = 'btn ghost xs'; bend.textContent = '+ Bend point';
      bend.title = 'Add a corner you can drag (or double-click the run where it bends)';
      bend.onclick = () => addBend(it);
      const rect = document.createElement('button'); rect.className = 'btn ghost xs'; rect.textContent = '▭ Make a rectangle';
      rect.title = 'Run it around a rectangle at this height, like a ceiling cove';
      rect.onclick = () => {
        const tot = pathLen(it) || 20;
        const w0 = Math.round(tot * 0.3);
        const w = U.toFeet(Number(prompt(`Rectangle width (${U.short}), side to side`, U.round(U.show(w0), 1)))); if (!w) return;
        const d = U.toFeet(Number(prompt(`Rectangle depth (${U.short}), front to back`, U.round(U.show(Math.max(1, Math.round(tot / 2 - w))), 1)))); if (!d) return;
        makeRectangle(it, w, d);
        window.PanelApp.toast('Made a rectangle. Drag a corner, or set the LED type below to size it.');
      };
      const straight = document.createElement('button'); straight.className = 'btn ghost xs'; straight.textContent = 'Straighten';
      straight.onclick = () => { delete it.mid; markDirty(); renderInspector(); };
      if (it.shape === 'arc') box.append(row(`Arch height (${U.short})`, lenBox(it.height || 6, x => { it.height = x; })));
      box.append(fold('size', 'Size to match the real thing', true, ...sizeControls(it, seg)));
      box.append(fold('bends', 'Corners and bends' + (it.mid?.length ? ` (${it.mid.length})` : ''), !!it.mid?.length,
        hint('For lights that turn a corner, like a roofline around the garage. Double-click the run to add a bend; double-click a yellow bend to remove it.'),
        row('', bend, rect, it.mid?.length ? straight : '')));
      box.append(pos);
    } else {
      pos.append(xyz(it.shape === 'tree' ? 'Base X/Y/Z' : 'Center X/Y/Z', it.c));
      if (it.shape === 'tree') box.append(row(`Height / radius (${U.short})`, lenBox(it.height, x => { it.height = Math.max(1, x); }), lenBox(it.radius, x => { it.radius = Math.max(0.5, x); })), row('Strings', num(it.strings, x => { it.strings = Math.max(1, Math.round(x)); }, 1)));
      if (it.shape === 'circle' || it.shape === 'star') box.append(row(`Radius (${U.short})`, lenBox(it.radius, x => { it.radius = Math.max(0.2, x); })));
      if (it.shape === 'circle') box.append(...sizeControls(it, seg));
      if (it.shape === 'mapped') {
        const sc = f => () => { it.pts = it.pts.map(q => (q ? [Math.round(q[0] * f * 100) / 100, Math.round(q[1] * f * 100) / 100] : q)); markDirty(); };
        const bt = (t, f) => { const b = document.createElement('button'); b.className = 'btn ghost xs'; b.textContent = t; b.onclick = sc(f); return b; };
        box.append(row('Size', bt('− 10%', 1 / 1.1), bt('+ 10%', 1.1)));
        const hint = document.createElement('p'); hint.className = 'hint'; hint.textContent = 'Placed by the camera mapper: each LED sits where the camera saw it. Move, turn or resize it as one piece. Map again to update it.';
        box.append(hint);
      }
      if (it.shape === 'matrix') box.append(row(`Width / height (${U.short})`, lenBox(it.width, x => { it.width = Math.max(0.5, x); }), lenBox(it.height, x => { it.height = Math.max(0.5, x); })), row('Columns (0 = auto)', num(it.cols || 0, x => { it.cols = Math.max(0, Math.round(x)); }, 1)));
      if (it.shape !== 'point') pos.append(row('Turn ° / spin ° / lay back °', num(((it.rotY || 0) * 180) / Math.PI, x => { it.rotY = (x * Math.PI) / 180; }, 15), ...(it.shape !== 'tree' ? [num(((it.roll || 0) * 180) / Math.PI, x => { it.roll = (x * Math.PI) / 180; }, 15), num(((it.tilt || 0) * 180) / Math.PI, x => { it.tilt = (x * Math.PI) / 180; }, 15)] : [])));
      if (it.shape === 'matrix') {
        const start = document.createElement('select');
        [['tl', 'Top left'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['br', 'Bottom right']].forEach(([k, l]) => start.append(new Option(l, k)));
        start.value = it.start || 'tl'; start.onchange = () => { it.start = start.value; markDirty(); };
        const wiring = document.createElement('select');
        [['rows', 'Rows, zig-zag'], ['rows-straight', 'Rows, all same way'], ['cols', 'Columns, zig-zag'], ['cols-straight', 'Columns, all same way']].forEach(([k, l]) => wiring.append(new Option(l, k)));
        wiring.value = it.wiring || 'rows'; wiring.onchange = () => { it.wiring = wiring.value; markDirty(); };
        box.append(fold('wire', 'Matrix wiring', false, row('Data comes in at', start), row('Wired in', wiring)));
      }
      box.append(pos);
    }
    if (it.shape !== 'point') {
      const turn = document.createElement('button'); turn.className = 'btn ghost xs'; turn.textContent = '↻ Turn 90°'; turn.title = 'Spin it around (as seen from above)';
      turn.onclick = () => rotateBy(it, 'turn', Math.PI / 2);
      const tilt = document.createElement('button'); tilt.className = 'btn ghost xs'; tilt.textContent = '⟳ Stand up / lay down 90°'; tilt.title = 'Rotate in the view you are looking at: horizontal to vertical and back';
      tilt.onclick = () => rotateBy(it, 'tilt', Math.PI / 2);
      box.append(row('Rotate (or drag the yellow knobs)', turn, tilt));
    }
    const flip = document.createElement('button'); flip.className = 'btn ghost xs'; flip.textContent = '⇄ Flip';
    flip.onclick = () => { it.reverse = !it.reverse; markDirty(); renderInspector(); };
    const dirTxt = document.createElement('span'); dirTxt.className = 'hint';
    dirTxt.textContent = it.shape === 'matrix' ? (it.reverse ? 'last LED first' : 'as set above') : it.shape === 'tree' ? (it.reverse ? 'enters at the last string' : 'enters at the top of string 1') : it.reverse ? 'enters at the End point' : 'enters at the Start point';
    box.append(fold('data', 'Which end the data comes in', false,
      hint('Only matters if an effect runs the wrong way. The green arrow shows where the first LED is.'), row('Data in (green arrow)', dirTxt, flip)));
  }

  // ---------- Rooms and floors (side panel) ----------
  const btn = (txt, cls, fn, title) => { const b = document.createElement('button'); b.className = cls; b.textContent = txt; if (title) b.title = title; b.onclick = fn; return b; };
  const floorLabel = f => (multiFloor() ? ` (${f.name})` : '');
  function setPlace(k) {
    const was = placeOf();
    L.data.place = k;
    if (k !== 'outside') {
      ensureFloors();
      if (!R.roomsOf(L.data).length) L.data.rooms.push({ id: newId('r'), name: 'Living room', floor: activeFloor().id, x: 0, z: 0, w: 16, d: 14 });
      if (was === 'outside') { lookAtFloor(); L.cam.pitch = 0.75; window.PanelApp.toast('Now add your rooms, then drag each light into its room. Tap a light for one-click spots like around the ceiling.'); }
    }
    markDirty(); renderInspector();
  }
  function setFloor(id) { L.floor = id; L.sel = null; lookAtFloor(); renderInspector(); }
  function addFloor() {
    ensureFloors();
    const top = floors()[floors().length - 1], n = floors().length + 1;
    const f = { id: newId('f'), name: n === 2 ? 'Upstairs' : `Floor ${n}`, y: Math.round((top.y + (top.h || 8) + 1) * 2) / 2, h: 8 };
    L.data.floors.push(f);
    markDirty(); setFloor(f.id);
    window.PanelApp.toast(`Added ${f.name}. Add its rooms, then drag its lights in while it is the floor you're on.`);
  }
  // Raise or lower a whole floor: its rooms stay put on the plan, its lights and controller boxes move with it.
  function moveFloor(f, y) {
    y = Math.max(0, y);
    const dy = y - f.y;
    if (!dy) return;
    const on = p => R.floorAt(L.data, p.y).id === f.id;
    const items = L.data.items.filter(i => on(anchorOf(i))), ctls = Object.values(L.data.controllers).filter(c => c.pos && on(c.pos));
    for (const i of items) for (const [, hp] of handlesOf(i)) hp.y = Math.max(0, Math.round((hp.y + dy) * 100) / 100);
    for (const c of ctls) c.pos.y = Math.max(0, c.pos.y + dy);
    f.y = y;
  }
  function deleteFloor(f) {
    if (floors().length < 2) return;
    L.data.floors = L.data.floors.filter(x => x.id !== f.id);
    L.data.rooms = L.data.rooms.filter(r => r.floor !== f.id);
    if (f.plan) fetch('api/layout/plan/' + encodeURIComponent(f.id), { method: 'DELETE' }).catch(() => {});
    L.planImgs.delete(f.id);
    markDirty(); setFloor(floors()[0].id);
  }
  function addRoom() {
    ensureFloors();
    const f = activeFloor(), list = floorRooms(f);
    let x = 0, z = 0;
    if (list.length) { const b = floorBox(f); x = b.x + b.w / 2 + 7; z = b.z; }
    else if (f.plan) { x = f.plan.x; z = f.plan.z; }
    const r = { id: newId('r'), name: `Room ${R.roomsOf(L.data).length + 1}`, floor: f.id, x: Math.round(x * 2) / 2, z: Math.round(z * 2) / 2, w: 12, d: 12 };
    L.data.rooms.push(r);
    L.sel = 'room:' + r.id;
    markDirty(); renderInspector();
  }
  function roomControls() {
    ensureFloors();
    const f = activeFloor(), out = [];
    const pickF = document.createElement('select');
    floors().forEach(x => pickF.append(new Option(x.name, x.id)));
    pickF.value = f.id; pickF.onchange = () => setFloor(pickF.value);
    out.push(row('Floor you are working on', pickF, btn('+ Floor', 'btn ghost xs', addFloor, 'Add another floor above the top one')));
    const nm = document.createElement('input'); nm.type = 'text'; nm.className = 'search'; nm.value = f.name;
    nm.onchange = () => { f.name = nm.value.trim() || f.name; markDirty(); renderInspector(); };
    out.push(row('Floor name', nm));
    out.push(row(`Floor level / ceiling height (${U.short})`, lenBox(f.y, x => moveFloor(f, x), 1), lenBox(f.h || 8, x => { f.h = Math.max(4, x); }, 0.5)));
    if (floors().length > 1) {
      const only = document.createElement('input'); only.type = 'checkbox'; only.checked = L.floorOnly;
      only.onchange = () => { L.floorOnly = only.checked; };
      out.push(row('Only show this floor', only), row('', btn('Delete this floor', 'btn danger xs', () => deleteFloor(f), 'Removes the floor and its rooms. Its lights stay in the list.')));
    }
    const list = document.createElement('div'); list.className = 'lroom-list';
    for (const r of floorRooms(f)) {
      const b = document.createElement('button'); b.className = 'litem';
      b.innerHTML = '<span></span><small></small>';
      b.firstChild.textContent = r.name || 'Room';
      b.lastChild.textContent = r.pts ? 'From a floor plan' : `${U.fmt(r.w)} × ${U.fmt(r.d)}`;
      b.onclick = () => { L.sel = 'room:' + r.id; zoomToRoom(r); renderInspector(); };
      list.append(b);
    }
    out.push(list, row('', btn('+ Add room', 'btn primary xs', addRoom), importButton()));
    out.push(hint('Drag a room by its name to move it, and its lights come along. Drag the white square to resize it. Upstairs rooms sit at their floor level.'));
    return out;
  }
  // Bring floors and rooms in from a Sweet Home 3D plan (public/sh3d.js). Read in the browser, so big files are fine.
  function importButton() {
    const file = document.createElement('input'); file.type = 'file'; file.accept = '.sh3d'; file.style.display = 'none';
    const b = btn('⇪ Import Sweet Home 3D', 'btn ghost xs', () => file.click(), 'Bring in the floors and rooms of a plan you drew in Sweet Home 3D (.sh3d)');
    file.onchange = async () => {
      const f = file.files[0]; file.value = '';
      if (!f) return;
      const had = R.roomsOf(L.data).length;
      if (had > 1 && !confirm(`Replace your ${had} rooms and your floors with the ones in ${f.name}? Your lights stay where they are.`)) return;
      b.textContent = 'Reading...';
      try {
        const read = async (off, len) => new Uint8Array(await f.slice(off, off + len).arrayBuffer());
        const inflate = async bytes => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
        const got = await window.Sh3d.importSh3d(read, f.size, inflate);
        for (const fl of L.data.floors || []) if (fl.plan) fetch('api/layout/plan/' + encodeURIComponent(fl.id), { method: 'DELETE' }).catch(() => {});
        L.planImgs.clear();
        L.data.floors = got.floors; L.data.rooms = got.rooms;
        if (placeOf() === 'outside') L.data.place = 'inside';
        L.floor = floors()[0].id; L.sel = null;
        // Lights named after a room and a spot ("Kitchen cabinets") go straight there.
        let placed = 0;
        for (const it of L.data.items) {
          const room = R.guessRoom(L.data, it.name), where = R.guessSpot(it.name), sp = room && where && R.spot(L.data, room, where, null);
          if (!sp) continue;
          if (it.shape !== 'line') convertShape(it, 'line');
          it.a = sp.a; it.b = sp.b; if (sp.mid) it.mid = sp.mid; else delete it.mid;
          placed++;
        }
        markDirty(); lookAtFloor(); L.cam.pitch = 0.9; renderInspector();
        const T = (t, ...a) => (window.I18N?.t ? window.I18N.t(t, ...a) : t.replace(/\{(\d+)\}/g, (m, n) => a[n]));
        window.PanelApp.toast([T('Imported {0} floor(s) and {1} room(s).', got.floors.length, got.rooms.length), placed ? T('Placed {0} light(s) by their names.', placed) : '', got.fromWalls ? T('The plan had no rooms, so each floor is one room around its walls.') : ''].filter(Boolean).join(' '));
      } catch (e) { window.PanelApp.toast(e.message || 'Could not read that file', true); }
      b.textContent = '⇪ Import Sweet Home 3D';
    };
    const wrap = document.createElement('span'); wrap.append(file, b);
    return wrap;
  }
  function zoomToRoom(r) {
    const P = R.outline(r), c = R.centroid(P), f = R.floorById(L.data, r.floor);
    const span = Math.max(...P.map(p => Math.hypot(p.x - c.x, p.z - c.z))) * 2;
    Object.assign(L.cam, { tx: c.x, tz: c.z, ty: f.y + 3, dist: Math.max(20, Math.min(200, span * 2.2)) });
  }
  function roomInspector(box, id) {
    const r = R.roomsOf(L.data).find(x => x.id === id);
    if (!r) { L.sel = null; return renderInspector(); }
    const f = R.floorById(L.data, r.floor);
    const h = document.createElement('h3'); h.textContent = 'Room';
    const nm = document.createElement('input'); nm.type = 'text'; nm.className = 'search'; nm.value = r.name || '';
    nm.onchange = () => { r.name = nm.value.trim() || r.name; markDirty(); renderInspector(); };
    const fs = document.createElement('select');
    floors().forEach(x => fs.append(new Option(x.name, x.id)));
    fs.value = f.id; fs.onchange = () => { r.floor = fs.value; L.floor = fs.value; markDirty(); renderInspector(); };
    const inRoom = L.data.items.filter(i => R.roomAt(L.data, anchorOf(i)) === r);
    const cnt = hint(inRoom.length ? `${inRoom.length} light(s) in this room: ${inRoom.map(i => i.name).join(', ')}` : 'No lights in this room yet. Drag them in, or tap a light and use Put it in a room.');
    box.append(h, nm);
    if (floors().length > 1) box.append(row('Floor', fs));
    if (!r.pts) box.append(
      row(`Width / depth (${U.short})`, lenBox(r.w, x => { r.w = Math.max(2, x); }), lenBox(r.d, x => { r.d = Math.max(2, x); })),
      row(`Middle X / Z (${U.short})`, lenBox(r.x, x => { r.x = x; }), lenBox(r.z, x => { r.z = x; })));
    else box.append(hint('This room came from a floor plan file, so its walls keep their real shape. Drag its name to move it.'));
    box.append(row(`Ceiling height (${U.short})`, lenBox(R.ceilingOf(L.data, r), x => { r.h = Math.max(4, x); })), cnt,
      row('', btn('⌖ Zoom to it', 'btn ghost xs', () => zoomToRoom(r)), btn('Delete room', 'btn danger xs', () => { L.data.rooms = L.data.rooms.filter(x => x !== r); L.sel = null; markDirty(); renderInspector(); }, 'Its lights stay where they are')));
  }
  const WALLS = { back: 'Back wall', right: 'Right wall', front: 'Front wall', left: 'Left wall' };
  // One-click spots in a room for a light: around the ceiling, under the cabinets, behind the TV, up the stairs...
  function spotControls(it) {
    const rooms = R.roomsOf(L.data);
    const cur = R.roomAt(L.data, anchorOf(it)) || R.guessRoom(L.data, it.name) || floorRooms(activeFloor())[0] || rooms[0];
    const rs = document.createElement('select');
    rooms.forEach(r => rs.append(new Option((r.name || 'Room') + floorLabel(R.floorById(L.data, r.floor)), r.id)));
    rs.value = cur.id;
    const ws = document.createElement('select');
    Object.entries(R.SPOTS).forEach(([k, x]) => ws.append(new Option(x.label, k)));
    ws.value = R.guessSpot(it.name) || L.lastSpot || 'ceiling';
    const wall = document.createElement('select');
    const wallRow = row('Which wall', wall);
    const refresh = () => {
      const room = rooms.find(r => r.id === rs.value), cur2 = wall.value;
      wall.replaceChildren(...R.walls(room).map(w => new Option(`${WALLS[w.name] || w.name} (${U.fmt(w.len)})`, w.name)));
      if ([...wall.options].some(o => o.value === cur2)) wall.value = cur2;
      wallRow.classList.toggle('hidden', !R.SPOTS[ws.value].wall);
    };
    rs.onchange = refresh; ws.onchange = refresh; refresh();
    const go = btn('Place it', 'btn primary xs', () => {
      const room = rooms.find(r => r.id === rs.value), sp = R.spot(L.data, room, ws.value, wall.value);
      if (!sp) return;
      if (it.shape !== 'line') convertShape(it, 'line');
      it.a = sp.a; it.b = sp.b;
      if (sp.mid) it.mid = sp.mid; else delete it.mid;
      L.lastSpot = ws.value; L.floor = room.floor;
      markDirty(); zoomTo(it); renderInspector();
      window.PanelApp.toast('Placed. Its LEDs are spread evenly along the run. Drag a corner or end to fine-tune it.');
    });
    return [row('Room', rs), row('Where', ws), wallRow, row('', go), hint('Moves this light to that spot at the right height. Use ⇄ Flip below if effects run the wrong way round.')];
  }
  function planControls(f) {
    const wrap = document.createElement('div');
    const file = document.createElement('input'); file.type = 'file'; file.accept = 'image/jpeg,image/png,image/webp'; file.style.display = 'none';
    const up = btn(f.plan ? 'Replace floor plan' : 'Upload a floor plan picture', 'btn primary', () => file.click());
    file.onchange = async () => {
      const fl = file.files[0]; if (!fl) return;
      up.textContent = 'Uploading...';
      const r = await fetch('api/layout/plan/' + encodeURIComponent(f.id), { method: 'POST', headers: { 'Content-Type': fl.type }, body: fl });
      if (!r.ok) { window.PanelApp.toast((await r.json()).error || 'Upload failed', true); up.textContent = 'Upload a floor plan picture'; return; }
      const img = await loadPlan(f.id);
      const b = floorBox(f);
      f.plan = { w: f.plan?.w || Math.round(Math.max(30, b.w * 1.2)), x: b.x, z: b.z, opacity: 0.8, rotY: 0, aspect: img ? img.naturalWidth / img.naturalHeight : 1.4 };
      markDirty(); setView('top'); renderInspector();
      window.PanelApp.toast(U.metric ? 'Floor plan added. Set its width in meters, then move and resize your rooms over it.' : 'Floor plan added. Set its width in feet, then move and resize your rooms over it.');
    };
    wrap.append(hint('A picture of this floor seen from above: a drawing, a scan or a screenshot from a floor plan app. Set its width to the real width it shows, then line your rooms up on it.'), file, up);
    const pl = f.plan;
    if (pl) {
      const op = document.createElement('input'); op.type = 'range'; op.min = 0.2; op.max = 1; op.step = 0.05; op.value = pl.opacity ?? 0.8;
      op.oninput = () => { pl.opacity = Number(op.value); markDirty(); };
      const rm = btn('Remove floor plan', 'btn danger', async () => { await fetch('api/layout/plan/' + encodeURIComponent(f.id), { method: 'DELETE' }); delete f.plan; L.planImgs.delete(f.id); markDirty(); renderInspector(); });
      wrap.append(
        row(`Plan width (${U.short})`, lenBox(pl.w, x => { pl.w = Math.max(2, x); }, 1)),
        row('Middle X / Z', lenBox(pl.x, x => { pl.x = x; }), lenBox(pl.z, x => { pl.z = x; })),
        row('Rotation °', num(((pl.rotY || 0) * 180) / Math.PI, x => { pl.rotY = (x * Math.PI) / 180; }, 15)),
        row('See-through', op), row('', btn('Look from above', 'btn ghost', () => setView('top')), rm));
    }
    return wrap;
  }
  function loadPlan(id) {
    return new Promise(res => {
      const img = new Image();
      img.onload = () => { L.planImgs.set(id, img); res(img); };
      img.onerror = () => { L.planImgs.delete(id); res(null); };
      img.src = 'api/layout/plan/' + encodeURIComponent(id) + '?t=' + Date.now();
    });
  }

  function photoControls() {
    const wrap = document.createElement('div');
    const file = document.createElement('input'); file.type = 'file'; file.accept = 'image/jpeg,image/png,image/webp'; file.style.display = 'none';
    const up = document.createElement('button'); up.className = 'btn primary'; up.textContent = L.data.photo ? 'Replace photo' : 'Upload a photo of your house';
    up.onclick = () => file.click();
    file.onchange = async () => {
      const f = file.files[0]; if (!f) return;
      up.textContent = 'Uploading...';
      const r = await fetch('api/layout/photo', { method: 'POST', headers: { 'Content-Type': f.type }, body: f });
      if (!r.ok) { window.PanelApp.toast((await r.json()).error || 'Upload failed', true); up.textContent = 'Upload a photo of your house'; return; }
      await loadPhoto();
      const hs = L.data.house;
      L.data.photo = { w: L.data.photo?.w || Math.round(hs.w * 1.3), x: hs.x, y: 0, z: hs.z + hs.d / 2, opacity: 0.9, rotY: 0, aspect: L.photoImg.naturalWidth / L.photoImg.naturalHeight };
      hs.show = false;
      markDirty(); setView('photo'); renderInspector();
      window.PanelApp.toast(U.metric ? 'Photo added. Set its width in meters so props come out the right size, then drag props onto it.' : 'Photo added. Set its width in feet so props come out the right size, then drag props onto it.');
    };
    const p = document.createElement('p'); p.className = 'hint';
    p.textContent = 'A straight-on daytime photo of the front works best. Set the photo width to the real width it shows (for example the width of the house plus some yard), then drag props from the list onto it.';
    wrap.append(p, file, up);
    const ph = L.data.photo;
    if (ph) {
      const op = document.createElement('input'); op.type = 'range'; op.min = 0.2; op.max = 1; op.step = 0.05; op.value = ph.opacity ?? 0.9;
      op.oninput = () => { ph.opacity = Number(op.value); markDirty(); };
      const line = document.createElement('button'); line.className = 'btn ghost'; line.textContent = 'Look at the photo straight on';
      line.onclick = () => setView('photo');
      const rm = document.createElement('button'); rm.className = 'btn danger'; rm.textContent = 'Remove photo';
      rm.onclick = async () => { await fetch('api/layout/photo', { method: 'DELETE' }); L.data.photo = null; L.photoImg = null; L.data.house.show = true; markDirty(); renderInspector(); };
      wrap.append(
        row(`Photo width (${U.short})`, lenBox(ph.w, x => { ph.w = Math.max(2, x); }, 1)),
        row('Bottom-center X/Y/Z', lenBox(ph.x, x => { ph.x = x; }), lenBox(ph.y, x => { ph.y = x; }), lenBox(ph.z, x => { ph.z = x; })),
        row('Rotation °', num(((ph.rotY || 0) * 180) / Math.PI, x => { ph.rotY = (x * Math.PI) / 180; }, 15)),
        row('See-through', op), row('', line, rm));
    }
    return wrap;
  }

  async function loadPhoto() {
    return new Promise(res => {
      const img = new Image();
      img.onload = () => { L.photoImg = img; res(true); };
      img.onerror = () => { L.photoImg = null; res(false); };
      img.src = 'api/layout/photo?t=' + Date.now();
    });
  }

  // Length / density controls so a prop matches its real size.
  function sizeControls(it, seg) {
    const out = [];
    const n = seg ? seg.stop - seg.start : 0;
    const isLine = it.shape === 'line' || it.shape === 'arc';
    const curLen = () => (isLine ? (it.shape === 'line' ? pathLen(it) : Math.hypot(it.b.x - it.a.x, it.b.y - it.a.y, it.b.z - it.a.z)) : it.shape === 'circle' ? 2 * Math.PI * it.radius : 0);
    if (!isLine && it.shape !== 'circle') return out;
    const setLen = len => {
      len = Math.max(0.5, len);
      if (isLine && it.mid?.length) { const k = len / (curLen() || 1); for (const [key, hp] of handlesOf(it)) if (key !== 'a') { const q = add(it.a, mul(sub(hp, it.a), k)); hp.x = q.x; hp.y = Math.max(0, q.y); hp.z = q.z; } }
      else if (isLine) { const d = norm(sub(it.b, it.a)); it.b = add(it.a, mul(d, len)); }
      else it.radius = len / (2 * Math.PI);
      markDirty(); renderInspector();
    };
    const cur = curLen();
    const lenIn = lenBox(cur, x => setLen(x), 0.5);
    lenIn.onchange = () => setLen(U.toFeet(Number(lenIn.value)) || cur);
    const perFt = n && cur ? n / cur : 0;
    const dens = num(U.perShow(perFt), x => { if (x > 0 && n) setLen(n / U.perToFeet(x)); }, 0.1);
    dens.onchange = () => { const x = U.perToFeet(Number(dens.value)); if (x > 0 && n) setLen(n / x); };
    const preset = document.createElement('select');
    preset.append(new Option('LED type preset...', ''));
    DENSITIES.forEach(([lab, d]) => preset.append(new Option(`${lab}${n ? ` = ${U.fmt(n / d)}` : ''}`, d)));
    preset.onchange = () => { if (preset.value && n) setLen(n / Number(preset.value)); };
    out.push(row(it.shape === 'circle' ? `Around (${U.short})` : `Length (${U.short})`, lenIn), row(U.metric ? 'LEDs per meter' : 'LEDs per ft', dens), row('Size from', preset));
    const tip = document.createElement('p'); tip.className = 'hint';
    tip.textContent = `${n || '?'} LEDs over ${U.fmt(cur)}${it.mid?.length ? ` (${it.mid.length + 1} straight stretches)` : ''}. Drag the end handles to stretch or shrink it, or pick the LED type to size it exactly.${it.mid?.length ? ' Bends keep their shape when resized.' : ''}`;
    out.push(tip);
    return out;
  }

  function convertShape(it, shape) {
    const anchor = anchorOf(it);
    const ground = v(anchor.x, it.shape === 'tree' ? anchor.y : Math.max(0, anchor.y), anchor.z);
    delete it.a; delete it.b; delete it.c; delete it.mid; delete it.roll; delete it.tilt;
    it.shape = shape;
    if (shape === 'line') { it.a = v(ground.x - 4, ground.y, ground.z); it.b = v(ground.x + 4, ground.y, ground.z); }
    else if (shape === 'arc') { it.a = v(ground.x - 4, 0, ground.z); it.b = v(ground.x + 4, 0, ground.z); it.height = it.height || 6; }
    else if (shape === 'tree') { it.c = v(ground.x, 0, ground.z); it.height = 16; it.radius = 5; it.strings = 16; }
    else if (shape === 'matrix') { it.c = v(ground.x, Math.max(1, ground.y), ground.z); it.width = 6; it.height = 4; it.cols = 0; }
    else { it.c = v(ground.x, Math.max(1, ground.y), ground.z); it.radius = it.radius || 2; }
  }

  // ---------- Open / close ----------
  async function openLayout() {
    if (!L.canvas) init();
    try { const r = await fetch('api/layout'); const d = await r.json(); L.data = d && d.items ? d : defaultLayout(); }
    catch { L.data = defaultLayout(); }
    L.data.controllers ||= {}; L.data.house ||= defaultLayout().house; L.data.ground ||= defaultLayout().ground;
    ensureFloors();
    if (L.data.photo) await loadPhoto();
    await Promise.all(floors().filter(f => f.plan).map(f => loadPlan(f.id)));
    // Make sure we know every device's segments before placing them.
    await window.PanelApp.refreshStates();
    // A controller marked as a sound source has no lights: drop props placed for it before it was marked.
    const sound = new Set((window.PanelApp?.S.devices || []).filter(d => d.role === 'sound').map(d => d.id));
    const before = L.data.items.length;
    L.data.items = L.data.items.filter(i => !sound.has(i.deviceId));
    for (const id of sound) delete L.data.controllers[id];
    if (L.data.items.length !== before) markDirty();
    const added = reconcile();
    const rescued = rescueLost();
    if (rescued) window.PanelApp.toast(`Brought ${rescued} lost prop(s) back into the yard.`);
    setView('default');
    if (added) window.PanelApp.toast(`Placed ${added} new prop(s). Drag them where they really are.`);
    L.open = true; L.sel = null;
    $('#layoutView').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    resize();
    window.PanelApp.liveWatch(devices().filter(d => d.online !== false).map(d => d.id));
    renderInspector();
    loop();
  }
  function closeLayout() {
    L.open = false;
    if (L.dirty) save();
    $('#layoutView').classList.add('hidden');
    document.body.style.overflow = '';
  }

  function setView(kind) {
    if (['3d', 'top', 'front', 'photo'].includes(kind) && (kind !== 'photo' || L.data.photo)) {
      for (const k of ['3d', 'top', 'front', 'photo']) $('#lv' + (k === '3d' ? '3d' : k[0].toUpperCase() + k.slice(1)))?.classList.toggle('active', k === kind);
    }
    if (kind === 'default') {
      const dv = L.data.defaultView;
      Object.assign(L.cam, dv && Object.values(dv).every(Number.isFinite) ? dv : CAM0);
      return;
    }
    if (kind === 'top') Object.assign(L.cam, { pitch: 1.5, yaw: 0 });
    if (kind === 'front') Object.assign(L.cam, { pitch: 0.12, yaw: 0, ty: 6 });
    if (kind === '3d') Object.assign(L.cam, { pitch: 0.42, yaw: -0.6, ty: 4 });
    if (placeOf() === 'inside' && ['top', 'front', '3d'].includes(kind)) { const p = L.cam.pitch, y = L.cam.yaw; lookAtFloor(); Object.assign(L.cam, { pitch: p, yaw: y }); }
    if (kind === 'photo' && L.data.photo) {
      const ph = L.data.photo, h = ph.w / (ph.aspect || 1.5);
      Object.assign(L.cam, { yaw: -(ph.rotY || 0), pitch: 0.02, tx: ph.x, ty: ph.y + h / 2, tz: ph.z });
      L.cam.dist = Math.max(h, ph.w / ((L.W / L.H) || 1.5)) / (2 * Math.tan(L.cam.fov / 2)) * 1.08;
      return;
    }
    if (kind === 'fit') {
      const pts = L.data.items.flatMap(i => handlesOf(i).map(h => h[1]));
      if (pts.length) {
        const xs = pts.map(p => p.x), zs = pts.map(p => p.z);
        L.cam.tx = (Math.min(...xs) + Math.max(...xs)) / 2; L.cam.tz = (Math.min(...zs) + Math.max(...zs)) / 2;
        L.cam.dist = Math.max(30, Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) * 1.4);
      }
    }
  }

  function init() {
    L.canvas = $('#layoutCanvas'); L.ctx = L.canvas.getContext('2d');
    L.canvas.addEventListener('pointerdown', onDown);
    L.canvas.addEventListener('pointermove', onMove);
    L.canvas.addEventListener('pointerup', onUp);
    L.canvas.addEventListener('pointercancel', onUp);
    L.canvas.addEventListener('wheel', onWheel, { passive: false });
    L.canvas.addEventListener('contextmenu', e => e.preventDefault());
    L.canvas.addEventListener('dragover', e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; });
    L.canvas.addEventListener('drop', onDrop);
    L.canvas.addEventListener('dblclick', onDblClick);
    for (const t of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) L.canvas.addEventListener(t, onTouch, { passive: false });
    window.addEventListener('resize', () => L.open && resize());
    $('#layoutClose').addEventListener('click', closeLayout);
    // Side panel: collapse with the button, resize by dragging its edge. Remembered on this device.
    const side = $('.layout-side'), grip = $('#sideGrip');
    const applySide = () => {
      const st = JSON.parse(localStorage.getItem('wledpanel.layoutSide') || '{}');
      side.classList.toggle('collapsed', !!st.collapsed); grip.classList.toggle('hidden', !!st.collapsed);
      if (st.width) side.style.width = st.width + 'px';
      $('#lvSide').textContent = st.collapsed ? '⇤ Show panel' : 'Hide panel ⇥';
      requestAnimationFrame(() => L.open && resize());
    };
    const saveSide = patch => { localStorage.setItem('wledpanel.layoutSide', JSON.stringify({ ...JSON.parse(localStorage.getItem('wledpanel.layoutSide') || '{}'), ...patch })); applySide(); };
    $('#lvSide').addEventListener('click', () => saveSide({ collapsed: !side.classList.contains('collapsed') }));
    grip.addEventListener('pointerdown', e => {
      grip.setPointerCapture(e.pointerId);
      const x0 = e.clientX, w0 = side.getBoundingClientRect().width;
      const mv = ev => { side.style.width = Math.max(220, Math.min(560, w0 - (ev.clientX - x0))) + 'px'; resize(); };
      const up = () => { grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', up); saveSide({ width: Math.round(side.getBoundingClientRect().width) }); };
      grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', up);
    });
    applySide();
    $('#lvTop').addEventListener('click', () => setView('top'));
    $('#lvFront').addEventListener('click', () => setView('front'));
    $('#lv3d').addEventListener('click', () => setView('3d'));
    $('#lvFit').addEventListener('click', () => setView('fit'));
    $('#lvHome').addEventListener('click', () => setView('default'));
    $('#lvSetHome').addEventListener('click', () => {
      const { yaw, pitch, dist, tx, ty, tz, fov } = L.cam;
      L.data.defaultView = { yaw, pitch, dist, tx, ty, tz, fov };
      markDirty();
      window.PanelApp.toast('Saved this as the default view. The layout opens here, and ⌂ comes back to it.');
    });
    $('#lvMap')?.addEventListener('click', () => window.PanelMapper?.open());
    const more = $('#lvMoreMenu');
    $('#lvMore').addEventListener('click', e => { e.stopPropagation(); more.classList.toggle('hidden'); });
    document.addEventListener('click', e => { if (!more.contains(e.target) || e.target.closest('button')) more.classList.add('hidden'); });
    $('#lvPhoto').addEventListener('click', () => (L.data.photo ? setView('photo') : (L.sel = null, renderInspector(), window.PanelApp.toast('Upload a house photo in the panel on the right first'))));
    $('#lvSnap').addEventListener('change', e => { L.snap = e.target.checked; });
    const snapTxt = () => { const t = $('#lvSnapTxt'); if (t) t.textContent = U.metric ? 'Snap moves to 10 cm' : 'Snap moves to ½ ft'; };
    snapTxt();
    window.addEventListener('unitschange', () => { snapTxt(); if (L.open) renderInspector(); });
    $('#lvLabels').addEventListener('change', e => { L.labels = e.target.checked; });
    $('#lvData').addEventListener('change', e => { L.showData = e.target.checked; });
    $('#lvHeight').addEventListener('click', e => { L.heightMode = !L.heightMode; e.currentTarget.classList.toggle('primary', L.heightMode); });
    document.addEventListener('keydown', e => {
      if (!L.open || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
      if (e.key === 'Escape') { if (L.sel) { L.sel = null; renderInspector(); } else closeLayout(); }
    });
  }

  // ---------- Big show (layout-wide matrix effects) ----------
  // mode: where the effect runs. 'native' = each controller runs the WLED version itself (light on WiFi), 'stream' = the
  // panel draws every pixel and streams it. Remembered on this device.
  const SH = { source: 'builtin', view: 'front', status: null, themes: null, mode: localStorage.getItem('wledpanel.showMode') || 'native' };
  // Would the current pick run natively? (Mirrors nativeSupport in lib/show.js.)
  const canNative = () => SH.source === 'builtin' && (SH.status?.nativeEffects || []).includes($('#showFx').value);
  function renderMode() {
    setToggle('showMode', SH.mode);
    const native = SH.mode === 'native' && canNative();
    const why = SH.source === 'custom' ? 'your own Create effects are painted LED by LED across the layout'
      : SH.source === 'master' ? 'following a master copies its live picture to the others'
        : (SH.status?.audioEffects || []).includes($('#showFx').value) ? 'the ♪ sound effects are drawn by the panel (for sound on the controllers themselves, use ♫ PC audio with "⚡ Native")'
          : 'this effect has no WLED version yet';
    $('#showModeHint').textContent = SH.mode === 'native'
      ? (native ? '⚡ Each controller runs the WLED version of this effect on its own lights, sized to fit. Almost no WiFi use and keeps going if the panel is off. Each prop runs its own copy, kept in step by the panel.'
        : `📡 This one will be streamed anyway: ${why}.`)
      : '📡 The panel draws one picture across the whole house and sends every pixel 30 times a second, so effects flow from prop to prop. Heavy on WiFi; the panel has to stay on.';
    $('#showModeHint').classList.toggle('warn', SH.mode === 'native' && !native);
    // Size and front/top only matter when the panel draws the picture.
    $('#showScaleRow').classList.toggle('hidden', SH.source !== 'builtin' || native);
    $('#showView').classList.toggle('hidden', native);
  }
  const showVal = () => {
    const pal = SH.themes?.[$('#showPal').value];
    return {
      source: SH.source, effect: $('#showFx').value, paletteId: $('#showPal').value || undefined, masterId: $('#showMaster').value, customId: $('#showCustom').value || undefined, view: SH.view,
      speed: Number($('#showSpeed').value), intensity: Number($('#showInt').value), scale: Number($('#showScale').value), brightness: Number($('#showBri').value),
      palette: pal ? pal.colors : undefined, mode: SH.mode,
    };
  };
  async function showCall(path, body) {
    const r = await fetch('api/show' + path, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Show error');
    return j;
  }
  // "Which lights" (issue #36): controllers every Big show leaves alone unless a scene picks its own lights.
  // Saved on the panel (not this device), so schedules and other screens follow it too.
  function renderLights(st) {
    const skip = new Set(st.leftOut || []), devs = devices();
    const on = devs.filter(d => !skip.has(d.id)).length;
    $('#showLightsSum').textContent = !devs.length ? '' : on === devs.length ? 'All lights' : `${on} of ${devs.length} lights`;
    const list = $('#showLightsList');
    if (list.contains(document.activeElement)) return; // don't redraw under a click
    const key = devs.map(d => d.id + (skip.has(d.id) ? '-' : '+') + d.name).join('|');
    if (list.dataset.key === key) return;
    list.dataset.key = key;
    list.replaceChildren(...devs.map(d => {
      const c = document.createElement('input'); c.type = 'checkbox'; c.checked = !skip.has(d.id); c.dataset.id = d.id;
      c.addEventListener('change', saveLights);
      const lab = document.createElement('label'); lab.className = 'chk block'; lab.append(c, ' ' + d.name);
      return lab;
    }));
  }
  async function saveLights() {
    const skip = [...document.querySelectorAll('#showLightsList input')].filter(c => !c.checked).map(c => c.dataset.id);
    try {
      const st = await showCall('/lights', { skip });
      $('#showLightsList').dataset.key = ''; renderShowStatus(st);
      if (st.note) window.PanelApp.toast(st.note, true);
      else if (st.results) window.PanelResults?.showStarted(st);
    } catch (e) { window.PanelApp.toast(e.message, true); }
  }
  function renderShowStatus(st) {
    SH.status = st;
    renderLights(st);
    const nat = st.running && st.run === 'native';
    $('#showState').textContent = !st.running ? 'Stopped' : nat ? '⚡ Native' : '📡 Streaming';
    $('#showState').className = 'badge' + (st.running ? ' on' : '');
    $('#showState').title = !st.running ? '' : nat ? 'Each controller is running the effect itself' : 'The panel is sending every pixel';
    const okN = (st.native || []).filter(n => n.ok);
    $('#showInfo').textContent = !st.running
      ? (SH.lastStopNative ? 'Stopped. The controllers keep showing the effect until you change them.' : 'Streamed shows: controllers go back to their own effects a few seconds after you stop.')
      : nat
        ? `⚡ Running on ${okN.length} controller(s) by themselves: ${okN.map(n => n.name).join(', ')}. Network use: a few bytes per change, timing re-synced every minute.${st.lastError ? ' ' + st.lastError + '.' : ''}`
        : `📡 Streaming to ${st.targets.length} controller(s): ${st.targets.map(t => t.name).join(', ')} (about ${Math.round((st.bytesPerSec || 0) / 1000)} KB/s).${st.opts.source === 'master' && !st.masterLive ? ' Waiting for the master\'s live picture...' : ''}${st.lastError ? ' Last error: ' + st.lastError : ''}`;
    $('#showResync').classList.toggle('hidden', !nat);
    const sndFx = SH.source === 'builtin' && (st.audioEffects || []).includes($('#showFx')?.value);
    if (sndFx && !st.soundLive) $('#showInfo').textContent += ' ♪ This effect follows sound: start ♫ PC audio (on the panel computer) and pick "📡 Streamed".';
    if (st.running && st.playlist) {
      const p = st.playlist;
      $('#showInfo').textContent = `Playlist "${p.name}": now ${p.current?.name || '...'} (${p.remaining}s left)${p.shuffle ? ', shuffled' : ''}. ` + $('#showInfo').textContent;
    }
    $('#showSkip').classList.toggle('hidden', !st.playlist);
    if (st.intensityLabels) SH.intLabels = st.intensityLabels;
    showLabels();
    $('#lvShow').textContent = st.running ? '■ Big show' : '▶ Big show';
    window.PanelApp?.refreshDrive?.();
    $('#quickShow')?.classList.toggle('hidden', !st.running);
  }
  async function openShow() {
    $('#showPanel').classList.remove('hidden');
    const st = await showCall('');
    if (!$('#showFx').options.length) {
      Object.entries(st.effects).forEach(([k, n]) => $('#showFx').append(new Option(n, k)));
      try {
        SH.themes = await window.PanelThemes.fillSelect($('#showPal')); // grouped by category, in-season first
      } catch { /* offline */ }
    }
    // Indoor layouts get the "floor by floor" and "around the room" views, and start on one of them.
    const inside = !!L.data && indoors();
    document.querySelectorAll('#showView .indoor-only').forEach(b => b.classList.toggle('hidden', !inside));
    if (inside && !SH.viewPicked && SH.view === 'front') SH.view = multiFloor() ? 'floors' : 'around';
    if (!inside && ['floors', 'around'].includes(SH.view)) SH.view = 'front';
    setToggle('showView', SH.view);
    $('#showMaster').replaceChildren(...devices().map(d => new Option(d.name, d.id)));
    if (st.opts?.masterId) $('#showMaster').value = st.opts.masterId;
    if (st.running && !st.playlist) applyOpts(st.opts); // show what is actually running
    renderShowStatus(st);
  }
  // Value read-outs next to the sliders, and the effect's own name for "Intensity".
  function showLabels() {
    const sp = Number($('#showSpeed').value);
    $('#showSpeedVal').textContent = sp < 0.995 || sp > 1.005 ? `${sp.toFixed(2)}x ${sp < 1 ? 'slower' : 'faster'}` : '1x normal';
    $('#showIntVal').textContent = Math.round(Number($('#showInt').value) * 100) + '%';
    $('#showBriVal').textContent = Math.round(Number($('#showBri').value) * 100) + '%';
    $('#showScaleVal').textContent = Number($('#showScale').value).toFixed(2) + 'x';
    const lab = SH.source === 'builtin' ? SH.intLabels?.[$('#showFx').value] : null;
    $('#showIntName').textContent = lab ? `Intensity (${lab.toLowerCase()})` : 'Intensity';
    $('#showIntRow').classList.toggle('hidden', SH.source !== 'builtin');
    $('#showScaleRow').classList.toggle('hidden', SH.source !== 'builtin');
    renderMode();
  }
  async function loadCustomList() {
    try {
      const fx = await (await fetch('api/studio/effects')).json();
      const cur = $('#showCustom').value;
      $('#showCustom').replaceChildren(...(fx.length ? fx.map(e => new Option(e.name, e.id)) : [new Option('No saved effects yet: make one in Create', '')]));
      if (cur && fx.some(e => e.id === cur)) $('#showCustom').value = cur;
    } catch { /* offline */ }
  }
  function setSource(v) {
    SH.source = v; setToggle('showSource', SH.source);
    $('#showFxRow').classList.toggle('hidden', SH.source !== 'builtin');
    $('#showPalRow').classList.toggle('hidden', SH.source !== 'builtin');
    $('#showMasterRow').classList.toggle('hidden', SH.source !== 'master');
    $('#showCustomRow').classList.toggle('hidden', SH.source !== 'custom');
    if (SH.source === 'custom') loadCustomList();
    showLabels();
  }
  // Load a saved preset's settings into the panel.
  function applyOpts(o) {
    if (!o) return;
    setSource(o.source || 'builtin');
    if (o.effect) $('#showFx').value = o.effect;
    if (o.masterId) $('#showMaster').value = o.masterId;
    if (o.customId) { if (![...$('#showCustom').options].some(x => x.value === o.customId)) $('#showCustom').append(new Option('(saved effect)', o.customId)); $('#showCustom').value = o.customId; }
    if (o.speed != null) $('#showSpeed').value = o.speed;
    if (o.intensity != null) $('#showInt').value = o.intensity;
    if (o.scale != null) $('#showScale').value = o.scale;
    if (o.brightness != null) $('#showBri').value = o.brightness;
    if (o.view) { SH.view = o.view; setToggle('showView', SH.view); }
    SH.mode = o.mode === 'stream' || !o.mode ? 'stream' : 'native'; // presets saved before native mode existed were streamed
    if (o.paletteId && SH.themes?.[o.paletteId]) $('#showPal').value = o.paletteId;
    showLabels();
  }
  function setToggle(id, val) { document.querySelectorAll(`#${id} button`).forEach(b => b.classList.toggle('active', b.dataset.v === val)); }
  let showTimer;
  function liveUpdate() {
    if (!SH.status?.running) return;
    clearTimeout(showTimer);
    showTimer = setTimeout(async () => { try { renderShowStatus(await showCall('/update', showVal())); } catch (e) { window.PanelApp.toast(e.message, true); } }, 150);
  }
  function initShow() {
    $('#lvShow').addEventListener('click', () => ($('#showPanel').classList.contains('hidden') ? openShow() : $('#showPanel').classList.add('hidden')));
    $('#showHide').addEventListener('click', () => $('#showPanel').classList.add('hidden'));
    document.querySelectorAll('#showSource button').forEach(b => b.addEventListener('click', () => {
      setSource(b.dataset.v);
      if (SH.status?.running) start();
    }));
    document.querySelectorAll('#showMode button').forEach(b => b.addEventListener('click', () => {
      SH.mode = b.dataset.v; localStorage.setItem('wledpanel.showMode', SH.mode); renderMode(); liveUpdate();
    }));
    $('#showResync').addEventListener('click', async () => { try { renderShowStatus(await showCall('/resync', {})); window.PanelApp.toast('Timing lined up on every controller'); } catch (e) { window.PanelApp.toast(e.message, true); } });
    document.querySelectorAll('#showView button').forEach(b => b.addEventListener('click', () => { SH.view = b.dataset.v; SH.viewPicked = true; setToggle('showView', SH.view); liveUpdate(); }));
    ['#showFx', '#showPal', '#showSpeed', '#showInt', '#showScale', '#showBri'].forEach(q => $(q).addEventListener('input', () => { showLabels(); liveUpdate(); }));
    $('#showCustom').addEventListener('change', () => SH.status?.running && start());
    $('#showSpeedReset').addEventListener('click', () => { $('#showSpeed').value = 1; showLabels(); liveUpdate(); });
    $('#showSkip').addEventListener('click', async () => { try { renderShowStatus(await showCall('/skip', {})); } catch (e) { window.PanelApp.toast(e.message, true); } });
    $('#showSavePreset').addEventListener('click', async () => {
      const o = showVal();
      if (o.source === 'custom' && !o.customId) return window.PanelApp.toast('Pick one of your effects first', true);
      const fxName = o.source === 'builtin' ? $('#showFx').selectedOptions[0]?.text : o.source === 'custom' ? $('#showCustom').selectedOptions[0]?.text : 'Follow ' + ($('#showMaster').selectedOptions[0]?.text || 'master');
      const palName = o.source === 'builtin' ? $('#showPal').selectedOptions[0]?.text?.replace(/ \(in season\)/, '') : '';
      o.paletteId = $('#showPal').value;
      // "Each controller" lets the panel decide (native whenever the effect allows); "Panel streams" stays streamed.
      o.mode = SH.mode === 'stream' ? 'stream' : 'auto';
      const pal = SH.themes?.[o.paletteId];
      await window.PanelScenes.saveDraft({ name: [fxName, palName].filter(Boolean).join(' · '), icon: o.source === 'custom' ? '🖌' : '🏠', colors: pal?.hex || (o.palette || []).map(c => '#' + c.slice(0, 3).map(v => Math.round(v).toString(16).padStart(2, '0')).join('')), targets: { all: true }, look: { kind: 'show', opts: o } });
    });
    $('#showMaster').addEventListener('change', () => SH.status?.running && start());
    const start = async () => {
      if (L.dirty) await save();
      try { const r = await showCall('/start', showVal()); renderShowStatus(r); window.PanelResults?.showStarted(r); } catch (e) { window.PanelApp.toast(e.message, true); }
    };
    $('#showStart').addEventListener('click', start);
    const stop = async () => { const r = await showCall('/stop', {}); SH.lastStopNative = !!r.native; renderShowStatus(await showCall('')); };
    $('#showStop').addEventListener('click', stop);
    $('#quickShow')?.addEventListener('click', stop);
    showLabels();
    showCall('').then(renderShowStatus).catch(() => {});
    // Keep the status fresh while the panel is visible.
    setInterval(() => { if (!$('#showPanel').classList.contains('hidden') || SH.status?.running) showCall('').then(renderShowStatus).catch(() => {}); }, 2500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initShow); else initShow();

  window.PanelLayout = { applyShowOpts: o => applyOpts(o), showVal: () => showVal(), openShow: () => openShow(), open: openLayout, close: closeLayout, ledPositions, setView, save: () => (L.dirty ? save() : null), showCall, refreshShow: async () => renderShowStatus(await showCall('')), _L: L };
})();
