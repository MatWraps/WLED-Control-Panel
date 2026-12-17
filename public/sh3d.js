// Sweet Home 3D import: turns a .sh3d file's levels and rooms into the layout's floors and rooms.
// A .sh3d file is a zip. Since Sweet Home 3D 5.3 it holds "Home.xml" next to the binary "Home" entry; only the
// XML is read. Lengths in the file are centimeters; the layout uses feet. The plan's y axis points to the front of
// the house, which is the layout's +z, so the two line up as seen from above.
// Shared by the browser (My house) and the tests. Unzipping needs an inflateRaw(bytes) -> Promise<bytes>.
(function (root) {
  const CM = 1 / 30.48;
  const r2 = n => Math.round(n * 100) / 100;

  // ---- zip: find one entry and return its bytes -------------------------------------------------
  // read(offset, length) -> Promise<Uint8Array> lets the browser read only the parts of a big file it needs.
  async function zipEntry(read, size, name, inflateRaw) {
    const tailLen = Math.min(size, 65557);
    const tail = await read(size - tailLen, tailLen);
    const dv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('This is not a Sweet Home 3D file (it is not a zip).');
    const count = dv.getUint16(eocd + 10, true), cdSize = dv.getUint32(eocd + 12, true), cdOff = dv.getUint32(eocd + 16, true);
    if (cdOff === 0xffffffff) throw new Error('This file is too big to read here. Save a copy without furniture and try that.');
    const cd = await read(cdOff, cdSize);
    const cv = new DataView(cd.buffer, cd.byteOffset, cd.byteLength), dec = new TextDecoder();
    let p = 0;
    for (let n = 0; n < count && p + 46 <= cd.length; n++) {
      if (cv.getUint32(p, true) !== 0x02014b50) break;
      const method = cv.getUint16(p + 10, true), csize = cv.getUint32(p + 20, true);
      const nameLen = cv.getUint16(p + 28, true), extraLen = cv.getUint16(p + 30, true), commentLen = cv.getUint16(p + 32, true);
      const local = cv.getUint32(p + 42, true), entry = dec.decode(cd.subarray(p + 46, p + 46 + nameLen));
      p += 46 + nameLen + extraLen + commentLen;
      if (entry !== name) continue;
      const lh = await read(local, 30), lv = new DataView(lh.buffer, lh.byteOffset, lh.byteLength);
      if (lv.getUint32(0, true) !== 0x04034b50) throw new Error('The file looks damaged.');
      const start = local + 30 + lv.getUint16(26, true) + lv.getUint16(28, true);
      const data = await read(start, csize);
      if (method === 0) return data;
      if (method === 8) return inflateRaw(data);
      throw new Error('The file uses a kind of compression the panel cannot read.');
    }
    return null;
  }

  // ---- Home.xml -> levels, rooms, walls --------------------------------------------------------------
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  const unescape = s => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e] ?? m));
  function attrs(tag) {
    const out = {};
    for (const m of tag.matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) out[m[1]] = unescape(m[3] ?? m[4]);
    return out;
  }
  const num = (x, d = 0) => (x == null || x === '' || !Number.isFinite(Number(x)) ? d : Number(x));
  function parseHomeXml(xml) {
    const home = attrs((xml.match(/<home\b[^>]*>/) || [''])[0]);
    const levels = [...xml.matchAll(/<level\b[^>]*>/g)].map(m => attrs(m[0]));
    const rooms = [...xml.matchAll(/<room\b([^>]*?)(\/>|>([\s\S]*?)<\/room>)/g)].map(m => ({
      ...attrs('<room ' + m[1] + '>'),
      points: [...(m[3] || '').matchAll(/<point\b[^>]*>/g)].map(q => attrs(q[0])).map(a => [num(a.x), num(a.y)]),
    }));
    const walls = [...xml.matchAll(/<wall\b[^>]*>/g)].map(m => attrs(m[0]));
    return { home, levels, rooms, walls };
  }

  // A floor-plan room that is really a rectangle becomes an ordinary (resizable) room.
  function asRect(pts) {
    if (pts.length !== 4) return null;
    const xs = [...new Set(pts.map(p => r2(p[0])))], zs = [...new Set(pts.map(p => r2(p[1])))];
    if (xs.length !== 2 || zs.length !== 2) return null;
    const ok = pts.every((p, i) => { const q = pts[(i + 1) % 4]; return r2(p[0]) === r2(q[0]) || r2(p[1]) === r2(q[1]); });
    if (!ok) return null;
    const [x0, x1] = xs.sort((a, b) => a - b), [z0, z1] = zs.sort((a, b) => a - b);
    return { x: r2((x0 + x1) / 2), z: r2((z0 + z1) / 2), w: r2(x1 - x0), d: r2(z1 - z0) };
  }

  // Floors and rooms in layout terms, centered on the middle of the plan.
  function toLayout(parsed) {
    const { home, levels, rooms, walls } = parsed;
    const wallH = num(home.wallHeight, 250);
    // Levels at the same height (a mezzanine shown as its own level) share one floor.
    const byElev = new Map();
    const floors = [];
    const lvlFloor = new Map();
    levels.filter(l => l.viewable !== 'false').sort((a, b) => num(a.elevation) - num(b.elevation) || num(a.elevationIndex, -1) - num(b.elevationIndex, -1)).forEach(l => {
      const key = Math.round(num(l.elevation));
      let f = byElev.get(key);
      if (!f) {
        f = { id: 'sh-' + String(l.id || floors.length).replace(/[^\w-]/g, '').slice(0, 30), name: l.name || `Floor ${floors.length + 1}`, y: num(l.elevation) * CM, h: r2(num(l.height, wallH) * CM) };
        byElev.set(key, f); floors.push(f);
      }
      lvlFloor.set(l.id, f);
    });
    if (!floors.length) floors.push({ id: 'f1', name: 'Ground floor', y: 0, h: r2(wallH * CM) });
    const floorOf = lvl => lvlFloor.get(lvl) || floors[0];

    let out = rooms.filter(r => r.points.length >= 3).map((r, i) => ({ name: r.name || `Room ${i + 1}`, floor: floorOf(r.level).id, pts: r.points.map(([x, y]) => [x * CM, y * CM]) }));
    // Plans drawn with walls only: one room per floor around all of its walls.
    let fromWalls = false;
    if (!out.length && walls.length) {
      fromWalls = true;
      const per = new Map();
      for (const w of walls) {
        const f = floorOf(w.level);
        if (!per.has(f)) per.set(f, []);
        per.get(f).push([num(w.xStart), num(w.yStart)], [num(w.xEnd), num(w.yEnd)]);
      }
      out = [...per].map(([f, P]) => {
        const xs = P.map(p => p[0] * CM), zs = P.map(p => p[1] * CM);
        const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
        return { name: f.name, floor: f.id, pts: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]] };
      });
    }
    if (!out.length) throw new Error('No rooms or walls found in this plan. Draw your rooms in Sweet Home 3D with Create rooms in the Plan menu, save, and import again.');
    // Center everything on the middle of the plan.
    const all = out.flatMap(r => r.pts), xs = all.map(p => p[0]), zs = all.map(p => p[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    const used = new Set(out.map(r => r.floor));
    const roomsOut = out.map((r, i) => {
      const pts = r.pts.map(([x, z]) => [r2(x - cx), r2(z - cz)]);
      const rect = asRect(pts);
      return { id: 'r' + i.toString(36) + Math.random().toString(36).slice(2, 6), name: r.name, floor: r.floor, ...(rect || { pts }) };
    });
    const keep = floors.filter(f => used.has(f.id)), lowest = Math.min(...keep.map(f => f.y));
    for (const f of keep) f.y = r2(f.y - lowest); // the lowest floor with rooms (a basement too) sits at 0
    return { floors: keep, rooms: roomsOut, fromWalls };
  }

  // The whole import: read the file, return { floors, rooms, fromWalls }.
  async function importSh3d(read, size, inflateRaw) {
    const xml = await zipEntry(read, size, 'Home.xml', inflateRaw);
    if (!xml) throw new Error('This plan was saved by an old Sweet Home 3D. Open it in Sweet Home 3D 5.3 or newer, save it again, and import that.');
    return toLayout(parseHomeXml(new TextDecoder().decode(xml)));
  }

  const api = { zipEntry, parseHomeXml, toLayout, importSh3d, asRect };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Sh3d = api;
})(typeof window !== 'undefined' ? window : globalThis);
