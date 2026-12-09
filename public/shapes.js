// LED positions for each prop shape, shared by the browser layout view and the server's show engine.
(function (root) {
  const v = (x = 0, y = 0, z = 0) => ({ x, y, z });
  const lerp = (a, b, t) => v(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
  // A line can bend: a -> mid[0] -> mid[1] ... -> b. LEDs are spread evenly along the whole path.
  function pathOf(it) { return [it.a, ...(Array.isArray(it.mid) ? it.mid : []), it.b]; }
  function pathLength(it) { const P = pathOf(it); let L = 0; for (let i = 1; i < P.length; i++) L += Math.hypot(P[i].x - P[i - 1].x, P[i].y - P[i - 1].y, P[i].z - P[i - 1].z); return L; }
  function alongPath(P, cum, total, t) {
    const d = t * total;
    let i = 1;
    while (i < P.length - 1 && cum[i] < d) i++;
    const segLen = cum[i] - cum[i - 1];
    return lerp(P[i - 1], P[i], segLen > 1e-9 ? (d - cum[i - 1]) / segLen : 0);
  }
  // Matrix wiring: which corner the data enters, rows or columns first, zig-zag or not.
  function matrixCell(k, cols, rows, it) {
    const byCol = it.wiring === 'cols' || it.wiring === 'cols-straight';
    const zig = !(it.wiring === 'rows-straight' || it.wiring === 'cols-straight');
    const along = byCol ? rows : cols;
    const line = Math.floor(k / along), q0 = k % along, q = zig && line % 2 ? along - 1 - q0 : q0;
    let r = byCol ? q : line, c = byCol ? line : q;
    const start = it.start || 'tl';
    if (start[0] === 'b') r = rows - 1 - r;
    if (start[1] === 'r') c = cols - 1 - c;
    return [r, c];
  }
  function nearestPt(pts, j) {
    for (let d = 1; d < pts.length; d++) { if (pts[j - d]) return pts[j - d]; if (pts[j + d]) return pts[j + d]; }
    return null;
  }
  function ledPositions(it, n) {
    const out = new Array(n);
    const rot = it.rotY || 0, cs = Math.cos(rot), sn = Math.sin(rot);
    const tilt = it.tilt || 0, ct = Math.cos(tilt), st = Math.sin(tilt);
    const roll = it.roll || 0, cr = Math.cos(roll), sr = Math.sin(roll);
    // Flat shapes live in a plane: roll spins it in place, tilt leans it back (90° = lying flat, like a ceiling),
    // rotY turns it to face another direction.
    const inPlane = (c, dx0, dy0) => {
      const dx = dx0 * cr - dy0 * sr, dy = dx0 * sr + dy0 * cr;
      const up = dy * ct, depth = -dy * st;
      return v(c.x + dx * cs - depth * sn, c.y + up, c.z + dx * sn + depth * cs);
    };
    let P, cum, total;
    if (it.shape === 'line') {
      P = pathOf(it); cum = [0];
      for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i].x - P[i - 1].x, P[i].y - P[i - 1].y, P[i].z - P[i - 1].z));
      total = cum[cum.length - 1];
    }
    for (let k = 0; k < n; k++) {
      const t = n === 1 ? 0.5 : k / (n - 1);
      let p;
      switch (it.shape) {
        case 'line': p = P.length === 2 ? lerp(it.a, it.b, t) : alongPath(P, cum, total, t); break;
        case 'arc': p = lerp(it.a, it.b, t); p.y += (it.height || 6) * Math.sin(Math.PI * t); break;
        case 'tree': {
          const strings = Math.max(1, it.strings || 16), per = Math.ceil(n / strings);
          const j = Math.floor(k / per), q = (k % per) / Math.max(1, per - 1);
          const tt = j % 2 ? 1 - q : q; // zig-zag down and up like real mega trees
          const a = (j / strings) * Math.PI * 2 + rot;
          p = v(it.c.x + Math.cos(a) * it.radius * tt, it.c.y + it.height * (1 - tt), it.c.z + Math.sin(a) * it.radius * tt);
          break;
        }
        case 'circle': { const a = t * Math.PI * 2 * (n / (n + 0.0001)) - Math.PI / 2; p = inPlane(it.c, Math.cos(a) * it.radius, -Math.sin(a) * it.radius); break; }
        case 'star': {
          const pts = []; for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i / 10) * Math.PI * 2; const r = i % 2 ? it.radius * 0.42 : it.radius; pts.push([Math.cos(a) * r, -Math.sin(a) * r]); }
          pts.push(pts[0]);
          const seg = t * 10, i = Math.min(9, Math.floor(seg)), f = seg - i;
          p = inPlane(it.c, pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f);
          break;
        }
        case 'matrix': {
          const cols = it.cols || Math.max(1, Math.round(Math.sqrt(n * (it.width / Math.max(0.1, it.height)))));
          const rows = Math.ceil(n / cols), [r, c] = matrixCell(k, cols, rows, it);
          p = inPlane({ ...it.c, y: it.c.y + it.height / 2 }, -it.width / 2 + (cols === 1 ? it.width / 2 : (c / (cols - 1)) * it.width), it.height / 2 - (rows === 1 ? it.height / 2 : (r / (rows - 1)) * it.height));
          break;
        }
        case 'mapped': { // positions found by the camera mapper: per-LED [dx, dy] in feet around c, in the prop's plane
          const pts = it.pts || [], m = pts.length;
          let q = null;
          if (m) { const j = m === n ? k : Math.round(t * (m - 1)); q = pts[j] || nearestPt(pts, j); }
          p = q ? inPlane(it.c, q[0], q[1]) : v(it.c.x, it.c.y, it.c.z);
          break;
        }
        default: p = v(it.c.x, it.c.y, it.c.z);
      }
      out[it.reverse ? n - 1 - k : k] = p;
    }
    return out;
  }


  const api = { ledPositions, pathOf, pathLength };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Shapes = api;
})(typeof window !== 'undefined' ? window : globalThis);
