// Camera mapper decoding, shared by the browser and the tests.
// Input: grayscale frames (Uint8Array, w*h) taken while the panel showed: off, on, then for each bit b the pattern and
// its inverse. LED number i (1..total) is lit in pattern b when bit b of gray(i) is 1. Every pixel that changes with
// the patterns spells out the number of the LED lighting it; each LED's position is the middle of its pixels.
(function (root) {
  const grayDecode = g => { let n = 0; for (; g; g >>= 1) n ^= g; return n; };

  function percentile(arr, q, max = 255) {
    const hist = new Uint32Array(max + 1);
    let n = 0;
    for (let i = 0; i < arr.length; i++) { const v = arr[i]; if (v > 0) { hist[Math.min(max, v)]++; n++; } }
    if (!n) return 0;
    let need = n * q, acc = 0;
    for (let v = 0; v <= max; v++) { acc += hist[v]; if (acc >= need) return v; }
    return max;
  }

  function weightedMedian(vals, ws) {
    const idx = vals.map((_, i) => i).sort((a, b) => vals[a] - vals[b]);
    const half = ws.reduce((a, b) => a + b, 0) / 2;
    let acc = 0;
    for (const i of idx) { acc += ws[i]; if (acc >= half) return vals[i]; }
    return vals[idx[idx.length - 1]];
  }

  // devices: [{ first, count }] in LED-number order. Returns points per LED number - 1 ([x, y] or null), and stats.
  function decode({ w, h, off, on, pats, total, bits, devices }) {
    const N = w * h;
    const D = new Uint8Array(N);
    for (let p = 0; p < N; p++) { const d = on[p] - off[p]; D[p] = d > 0 ? d : 0; }
    const top = percentile(D, 0.999);
    const Tmask = Math.max(12, top * 0.22);
    const acc = new Map(); // id -> { xs, ys, ws }
    let lit = 0;
    for (let p = 0; p < N; p++) {
      if (D[p] < Tmask) continue;
      lit++;
      let code = 0, conf = 255;
      for (let b = 0; b < bits; b++) {
        const d = pats[2 * b][p] - pats[2 * b + 1][p];
        const a = d < 0 ? -d : d;
        if (a < conf) conf = a;
        if (d > 0) code |= 1 << b;
      }
      if (conf < 4 || conf < D[p] * 0.12) continue;
      const id = grayDecode(code);
      if (id < 1 || id > total) continue;
      let e = acc.get(id);
      if (!e) acc.set(id, (e = { xs: [], ys: [], ws: [] }));
      e.xs.push(p % w); e.ys.push((p / w) | 0); e.ws.push(conf);
    }
    const raw = new Array(total).fill(null);
    for (const [id, e] of acc) {
      const mx = weightedMedian(e.xs, e.ws), my = weightedMedian(e.ys, e.ws);
      // average the pixels close to the median, so a stray reflection of the same code doesn't pull it away
      let sx = 0, sy = 0, sw = 0;
      for (let i = 0; i < e.xs.length; i++) if (Math.abs(e.xs[i] - mx) <= 6 && Math.abs(e.ys[i] - my) <= 6) { sx += e.xs[i] * e.ws[i]; sy += e.ys[i] * e.ws[i]; sw += e.ws[i]; }
      raw[id - 1] = sw ? [sx / sw, sy / sw] : [mx, my];
    }
    // Clean up along each strip: drop points far from their neighbours, then fill the gaps.
    const points = raw.slice();
    const found = raw.map(Boolean);
    const stats = [];
    for (const d of devices) {
      const a = d.first - 1, b = a + d.count;
      const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
      const steps = [];
      for (let i = a; i < b - 1; i++) if (points[i] && points[i + 1]) steps.push(dist(points[i], points[i + 1]));
      steps.sort((x, y) => x - y);
      const s = steps.length ? steps[steps.length >> 1] : 4;
      let dropped = 0;
      for (let i = a; i < b; i++) {
        if (!points[i]) continue;
        const nb = [];
        for (let j = Math.max(a, i - 3); j <= Math.min(b - 1, i + 3); j++) if (j !== i && raw[j]) nb.push(raw[j]);
        if (nb.length < 2) continue;
        const mx = nb.map(q => q[0]).sort((x, y) => x - y)[nb.length >> 1], my = nb.map(q => q[1]).sort((x, y) => x - y)[nb.length >> 1];
        if (Math.hypot(points[i][0] - mx, points[i][1] - my) > 4 * s + 6) { points[i] = null; found[i] = false; dropped++; }
      }
      const seen = [];
      for (let i = a; i < b; i++) if (points[i]) seen.push(i);
      let filled = 0;
      if (seen.length) {
        for (let i = a; i < b; i++) {
          if (points[i]) continue;
          let lo = -1, hi = -1;
          for (const j of seen) { if (j < i) lo = j; else { hi = j; break; } }
          if (lo >= 0 && hi >= 0) { const f = (i - lo) / (hi - lo); points[i] = [points[lo][0] + (points[hi][0] - points[lo][0]) * f, points[lo][1] + (points[hi][1] - points[lo][1]) * f]; }
          else points[i] = (points[lo >= 0 ? lo : hi]).slice();
          filled++;
        }
      }
      stats.push({ first: d.first, count: d.count, found: seen.length, dropped, filled, spacing: Math.round(s * 10) / 10 });
    }
    return { points, found, stats, litPixels: lit, threshold: Tmask };
  }

  // Grayscale from RGBA (brightest channel, so colored LEDs still count). Optionally average into an existing sum.
  function toGray(rgba, out) {
    const n = rgba.length >> 2, g = out || new Uint8Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) { const r = rgba[j], gg = rgba[j + 1], b = rgba[j + 2]; g[i] = r > gg ? (r > b ? r : b) : gg > b ? gg : b; }
    return g;
  }

  const api = { decode, grayDecode, toGray, percentile };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MapDecode = api;
})(typeof window !== 'undefined' ? window : globalThis);
