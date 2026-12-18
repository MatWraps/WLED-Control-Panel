// Indoor layouts: floors and rooms, one-click spots for indoor lights, and the "floor by floor" and "around the
// room" show views. Shared by the browser layout view and the server's show engine. Lengths are feet.
//
// layout.place   'outside' (default) | 'inside' | 'both'
// layout.floors  [{ id, name, y, h, plan? }]   y = floor level, h = ceiling height above it
// layout.rooms   [{ id, name, floor, x, z, w, d, h?, pts? }]
//                A room is a rectangle centered on x/z (w side to side, d front to back), or a polygon in pts
//                ([[x, z], ...], for rooms brought in from a floor-plan file). h overrides the floor's ceiling height.
(function (root) {
  const v = (x = 0, y = 0, z = 0) => ({ x, y, z });
  const r2 = n => Math.round(n * 100) / 100;
  const DEFAULT_FLOOR = { id: 'f1', name: 'Ground floor', y: 0, h: 8 };

  const floorsOf = L => {
    const f = Array.isArray(L?.floors) && L.floors.length ? L.floors.filter(x => x && Number.isFinite(x.y)) : [];
    return (f.length ? f : [DEFAULT_FLOOR]).slice().sort((a, b) => a.y - b.y);
  };
  const roomsOf = L => (Array.isArray(L?.rooms) ? L.rooms.filter(r => r && (Array.isArray(r.pts) ? r.pts.length >= 3 : r.w > 0 && r.d > 0)) : []);
  const floorById = (L, id) => floorsOf(L).find(f => f.id === id) || floorsOf(L)[0];
  // The floor something sits on: the highest floor at or below it (half a foot of slack for things on the floor).
  function floorAt(L, y) {
    const fl = floorsOf(L);
    let best = fl[0];
    for (const f of fl) if (f.y <= y + 0.5) best = f;
    return best;
  }
  const nextFloor = (L, f) => floorsOf(L).find(x => x.y > f.y + 0.5) || null;
  const ceilingOf = (L, room) => room.h || floorById(L, room.floor).h || 8;

  // Corners as seen from above, going clockwise on screen (back-left, back-right, front-right, front-left).
  function outline(room) {
    if (Array.isArray(room.pts) && room.pts.length >= 3) return room.pts.map(([x, z]) => ({ x, z }));
    const x0 = room.x - room.w / 2, x1 = room.x + room.w / 2, z0 = room.z - room.d / 2, z1 = room.z + room.d / 2;
    return [{ x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 }];
  }
  function centroid(P) { return { x: P.reduce((a, p) => a + p.x, 0) / P.length, z: P.reduce((a, p) => a + p.z, 0) / P.length }; }
  function area(P) { let s = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; s += a.x * b.z - b.x * a.z; } return Math.abs(s) / 2; }
  function distToEdge(p, a, b) {
    const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1e-9;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2));
    return Math.hypot(p.x - (a.x + dx * t), p.z - (a.z + dz * t));
  }
  // Inside the room's outline, or within tol feet of a wall (lights sit on the walls, sometimes just outside).
  function contains(room, x, z, tol = 0) {
    const P = outline(room);
    let inside = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      if ((P[i].z > z) !== (P[j].z > z) && x < ((P[j].x - P[i].x) * (z - P[i].z)) / (P[j].z - P[i].z) + P[i].x) inside = !inside;
    }
    if (inside || !tol) return inside;
    for (let i = 0; i < P.length; i++) if (distToEdge({ x, z }, P[i], P[(i + 1) % P.length]) <= tol) return true;
    return false;
  }
  // The room a point is in (smallest match wins when rooms overlap), on the floor it belongs to.
  function roomAt(L, p, tol = 1.5) {
    const f = floorAt(L, p.y);
    let best = null, ba = Infinity;
    for (const r of roomsOf(L)) {
      if (floorById(L, r.floor).id !== f.id || !contains(r, p.x, p.z, tol)) continue;
      const a = area(outline(r));
      if (a < ba) { ba = a; best = r; }
    }
    return best;
  }

  // Walls with the direction pointing into the room.
  function walls(room) {
    const P = outline(room), c = centroid(P), names = Array.isArray(room.pts) ? null : ['back', 'right', 'front', 'left'];
    return P.map((a, i) => {
      const b = P[(i + 1) % P.length], len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      let n = { x: -(b.z - a.z) / len, z: (b.x - a.x) / len };
      const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
      if ((c.x - mid.x) * n.x + (c.z - mid.z) * n.z < 0) n = { x: -n.x, z: -n.z };
      return { a, b, len, n, name: names ? names[i] : `wall ${i + 1}` };
    });
  }
  // The outline pulled in by d feet (corners mitred), so a ceiling run sits just inside the walls.
  function inset(room, d) {
    const W = walls(room), P = outline(room);
    return P.map((p, i) => {
      const n1 = W[(i - 1 + W.length) % W.length].n, n2 = W[i].n;
      const k = 1 + n1.x * n2.x + n1.z * n2.z;
      const s = k > 0.2 ? d / k : d;
      return { x: p.x + (n1.x + n2.x) * s, z: p.z + (n1.z + n2.z) * s };
    });
  }

  // One-click spots for indoor lights. Returns { a, mid, b } for a line prop.
  const SPOTS = {
    ceiling: { label: 'Around the ceiling (cove)', wall: false },
    floor: { label: 'Around the floor (toe kick / baseboard)', wall: false },
    cabinets: { label: 'Under the cabinets', wall: true },
    tv: { label: 'Behind the TV', wall: true },
    stairs: { label: 'Up the stairs', wall: true },
  };
  function spot(L, room, where, wallName) {
    const f = floorById(L, room.floor), ceil = ceilingOf(L, room);
    if (where === 'ceiling' || where === 'floor') {
      const y = r2(f.y + (where === 'ceiling' ? ceil - 0.25 : 0.3));
      const P = inset(room, 0.25).map(p => v(r2(p.x), y, r2(p.z)));
      // Closed loop: start in the first corner, go all the way round, end just short of the start.
      const last = P[P.length - 1], first = P[0], back = Math.hypot(first.x - last.x, first.z - last.z) || 1;
      const end = v(r2(first.x + ((last.x - first.x) / back) * 0.05), y, r2(first.z + ((last.z - first.z) / back) * 0.05));
      return { a: P[0], mid: P.slice(1), b: end };
    }
    const W = walls(room);
    const w = W.find(x => x.name === wallName) || W.slice().sort((p, q) => q.len - p.len)[0];
    const dir = { x: (w.b.x - w.a.x) / w.len, z: (w.b.z - w.a.z) / w.len };
    const at = (along, off, y) => v(r2(w.a.x + dir.x * along + w.n.x * off), r2(y), r2(w.a.z + dir.z * along + w.n.z * off));
    if (where === 'cabinets') {
      const end = Math.max(0.5, Math.min(1, w.len / 4));
      return { a: at(end, 1, f.y + 4.5), b: at(w.len - end, 1, f.y + 4.5) };
    }
    if (where === 'tv') {
      const tw = Math.min(4, w.len * 0.8), th = 2.5, c = w.len / 2, y0 = f.y + 4.5 - th / 2;
      return { a: at(c - tw / 2, 0.3, y0), mid: [at(c + tw / 2, 0.3, y0), at(c + tw / 2, 0.3, y0 + th), at(c - tw / 2, 0.3, y0 + th)], b: at(c - tw / 2, 0.3, y0 + 0.05) };
    }
    if (where === 'stairs') {
      const up = nextFloor(L, f), rise = up ? up.y - f.y : ceil, run = Math.min(w.len - 0.5, Math.max(4, rise * 1.35));
      return { a: at(0.25, 0.3, f.y + 0.3), b: at(0.25 + run, 0.3, f.y + rise + 0.3) };
    }
    return null;
  }
  // Guess a spot (and a room) from a segment's name, like "Kitchen cabinets" or "Bedroom cove".
  function guessSpot(name) {
    const n = String(name || '').toLowerCase();
    if (/cove|ceiling|crown|tray/.test(n)) return 'ceiling';
    if (/toe ?kick|kick|baseboard|skirting|floor/.test(n)) return 'floor';
    if (/cabinet|counter|kitchen/.test(n)) return 'cabinets';
    if (/\btv\b|television|monitor|desk|bias/.test(n)) return 'tv';
    if (/stair|step/.test(n)) return 'stairs';
    return null;
  }
  function guessRoom(L, name) {
    const n = String(name || '').toLowerCase();
    let best = null;
    for (const r of roomsOf(L)) { const rn = String(r.name || '').toLowerCase().trim(); if (rn && n.includes(rn) && (!best || rn.length > best.name.length)) best = r; }
    return best;
  }

  // Show views. 'floors': every floor seen from above, side by side, so upstairs doesn't land on downstairs.
  // 'around': effects chase around each room's walls (u = how far around, v = how high up the wall).
  // Returns [[u, v], ...] in 0..1, or null for the outdoor views (front / top).
  function mapUV(view, L, pts) {
    if (!pts.length || (view !== 'floors' && view !== 'around')) return null;
    const fl = floorsOf(L), fIdx = p => fl.indexOf(floorAt(L, p.y));
    if (view === 'floors') {
      const box = fl.map(() => ({ x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity }));
      pts.forEach(p => { const b = box[fIdx(p)]; b.x0 = Math.min(b.x0, p.x); b.x1 = Math.max(b.x1, p.x); b.z0 = Math.min(b.z0, p.z); b.z1 = Math.max(b.z1, p.z); });
      const used = box.filter(b => b.x1 >= b.x0);
      const depth = Math.max(0.01, ...used.map(b => b.z1 - b.z0));
      const gap = Math.max(1, ...used.map(b => b.x1 - b.x0)) * 0.15;
      let off = 0;
      const offs = box.map(b => { if (b.x1 < b.x0) return 0; const o = off; off += (b.x1 - b.x0) + gap; return o; });
      const total = Math.max(0.01, off - gap);
      return pts.map(p => { const i = fIdx(p), b = box[i]; return [(p.x - b.x0 + offs[i]) / total, (p.z - b.z0) / depth]; });
    }
    // around: the center of the room each LED is in, else the middle of everything on that floor
    const mids = fl.map(() => ({ x: 0, z: 0, n: 0 }));
    pts.forEach(p => { const m = mids[fIdx(p)]; m.x += p.x; m.z += p.z; m.n++; });
    const centers = new Map();
    const T0 = (3 * Math.PI) / 4; // start at the back-left corner and go clockwise, as seen from above
    return pts.map(p => {
      const f = floorAt(L, p.y), room = roomAt(L, p);
      let c, h;
      if (room) {
        if (!centers.has(room)) centers.set(room, centroid(outline(room)));
        c = centers.get(room); h = ceilingOf(L, room);
      } else { const m = mids[fIdx(p)]; c = { x: m.x / (m.n || 1), z: m.z / (m.n || 1) }; h = f.h || 8; }
      const a = Math.atan2(-(p.z - c.z), p.x - c.x);
      const u = ((((T0 - a) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) / (2 * Math.PI);
      const vv = 1 - Math.max(0, Math.min(1, (p.y - f.y) / Math.max(1, h)));
      return [u, vv];
    });
  }

  const api = { DEFAULT_FLOOR, SPOTS, floorsOf, roomsOf, floorById, floorAt, nextFloor, ceilingOf, outline, centroid, area, contains, roomAt, walls, inset, spot, guessSpot, guessRoom, mapUV };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Rooms = api;
})(typeof window !== 'undefined' ? window : globalThis);
