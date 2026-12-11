// Small GIF decoder + encoder with no dependencies. Used by the browser (uploads, previews) and by the server
// (picture packs, making GIFs that WLED's "Image" effect plays from the controller's own memory).
//   decode(bytes) -> { w, h, frames: [{ rgba: Uint8Array(w*h*4), ms }] }   (frames already composited)
//   encode(w, h, frames: [{ rgb: Uint8Array(w*h*3), ms }], { loop = 0 }) -> Uint8Array (GIF89a)
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PanelGif = factory();
})(typeof self !== 'undefined' ? self : this, () => {
  // ---------- decoder ----------
  function lzwDecode(minSize, data, pixelCount) {
    const out = new Uint8Array(pixelCount);
    const clear = 1 << minSize, eoi = clear + 1;
    let size = minSize + 1, mask = (1 << size) - 1, next = eoi + 1;
    const prefix = new Int16Array(4096), suffix = new Uint8Array(4096), firstOf = new Uint8Array(4096);
    for (let i = 0; i < clear; i++) { prefix[i] = -1; suffix[i] = i; firstOf[i] = i; }
    const stack = new Uint8Array(4097);
    let prev = -1, o = 0, bits = 0, acc = 0, p = 0;
    const put = c => { let sp = 0; while (c !== -1 && sp < 4097) { stack[sp++] = suffix[c]; c = prefix[c]; } while (sp && o < pixelCount) out[o++] = stack[--sp]; };
    while (o < pixelCount) {
      while (bits < size) { if (p >= data.length) return out; acc |= data[p++] << bits; bits += 8; }
      const code = acc & mask; acc >>>= size; bits -= size;
      if (code === clear) { size = minSize + 1; mask = (1 << size) - 1; next = eoi + 1; prev = -1; continue; }
      if (code === eoi) break;
      if (prev === -1) { if (code >= clear) break; put(code); prev = code; continue; }
      let first;
      if (code < next) { put(code); first = firstOf[code]; }
      else if (code === next) { first = firstOf[prev]; put(prev); if (o < pixelCount) out[o++] = first; }
      else break; // corrupt data
      if (next < 4096) {
        prefix[next] = prev; suffix[next] = first; firstOf[next] = firstOf[prev]; next++;
        if (next > mask && size < 12) { size++; mask = (1 << size) - 1; }
      }
      prev = code;
    }
    return out;
  }

  function decode(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const sig = String.fromCharCode(b[0], b[1], b[2]);
    if (sig !== 'GIF') throw new Error('Not a GIF file');
    const w = b[6] | (b[7] << 8), h = b[8] | (b[9] << 8);
    if (!w || !h || w > 4096 || h > 4096) throw new Error('GIF size is not supported');
    const flags = b[10];
    let p = 13, gct = null;
    const bgIndex = b[11];
    if (flags & 0x80) { const n = 2 << (flags & 7); gct = b.subarray(p, p + n * 3); p += n * 3; }
    const canvas = new Uint8Array(w * h * 4);
    const frames = [];
    let gce = { delay: 0, disposal: 0, transIndex: -1 };
    let saved = null;
    const maxFrames = 600;
    const readSub = () => {
      const parts = []; let total = 0;
      while (p < b.length) { const n = b[p++]; if (!n) break; parts.push(b.subarray(p, p + n)); total += n; p += n; }
      const out = new Uint8Array(total); let o = 0; for (const s of parts) { out.set(s, o); o += s.length; }
      return out;
    };
    while (p < b.length && frames.length < maxFrames) {
      const t = b[p++];
      if (t === 0x3b) break; // trailer
      if (t === 0x21) {
        const label = b[p++];
        if (label === 0xf9) {
          const n = b[p]; const f = b[p + 1];
          gce = { disposal: (f >> 2) & 7, delay: (b[p + 2] | (b[p + 3] << 8)) * 10, transIndex: f & 1 ? b[p + 4] : -1 };
          p += n + 1; while (p < b.length && b[p]) p += b[p] + 1; p++;
        } else readSub();
        continue;
      }
      if (t !== 0x2c) break; // unknown block: stop
      const x = b[p] | (b[p + 1] << 8), y = b[p + 2] | (b[p + 3] << 8), fw = b[p + 4] | (b[p + 5] << 8), fh = b[p + 6] | (b[p + 7] << 8), f = b[p + 8];
      p += 9;
      let ct = gct;
      if (f & 0x80) { const n = 2 << (f & 7); ct = b.subarray(p, p + n * 3); p += n * 3; }
      const interlaced = !!(f & 0x40);
      const minSize = b[p++];
      const idx = lzwDecode(minSize, readSub(), fw * fh);
      if (gce.disposal === 3) saved = canvas.slice();
      const rows = [];
      if (interlaced) { for (const [s, st] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let r = s; r < fh; r += st) rows.push(r); }
      else for (let r = 0; r < fh; r++) rows.push(r);
      if (ct) {
        for (let i = 0; i < fh; i++) {
          const ry = rows[i] + y; if (ry >= h) continue;
          for (let cx = 0; cx < fw; cx++) {
            const rx = cx + x; if (rx >= w) continue;
            const ci = idx[i * fw + cx];
            if (ci === gce.transIndex) continue;
            const d = (ry * w + rx) * 4;
            canvas[d] = ct[ci * 3]; canvas[d + 1] = ct[ci * 3 + 1]; canvas[d + 2] = ct[ci * 3 + 2]; canvas[d + 3] = 255;
          }
        }
      }
      frames.push({ rgba: canvas.slice(), ms: gce.delay >= 20 ? gce.delay : 100 });
      if (gce.disposal === 2) { // restore to background (transparent)
        for (let ry = y; ry < Math.min(h, y + fh); ry++) canvas.fill(0, (ry * w + x) * 4, (ry * w + Math.min(w, x + fw)) * 4);
      } else if (gce.disposal === 3 && saved) canvas.set(saved);
      gce = { delay: 0, disposal: 0, transIndex: -1 };
    }
    if (!frames.length) throw new Error('This GIF has no pictures in it');
    void bgIndex;
    return { w, h, frames };
  }

  // ---------- encoder ----------
  // Colors: exact when a frame has 256 or fewer, else a popularity palette on 5-bit buckets with nearest-color mapping.
  function quantize(rgb) {
    const n = rgb.length / 3;
    const exact = new Map();
    for (let i = 0; i < n && exact.size <= 256; i++) { const k = (rgb[i * 3] << 16) | (rgb[i * 3 + 1] << 8) | rgb[i * 3 + 2]; if (!exact.has(k)) exact.set(k, exact.size); }
    const idx = new Uint8Array(n);
    if (exact.size <= 256) {
      for (let i = 0; i < n; i++) idx[i] = exact.get((rgb[i * 3] << 16) | (rgb[i * 3 + 1] << 8) | rgb[i * 3 + 2]);
      const pal = []; for (const k of exact.keys()) pal.push([k >> 16, (k >> 8) & 255, k & 255]);
      return { pal, idx };
    }
    const counts = new Map(), sums = new Map();
    for (let i = 0; i < n; i++) {
      const r = rgb[i * 3], g = rgb[i * 3 + 1], bb = rgb[i * 3 + 2];
      const k = ((r >> 3) << 10) | ((g >> 3) << 5) | (bb >> 3);
      counts.set(k, (counts.get(k) || 0) + 1);
      const s = sums.get(k) || [0, 0, 0]; s[0] += r; s[1] += g; s[2] += bb; sums.set(k, s);
    }
    const top = [...counts.entries()].sort((a, c) => c[1] - a[1]).slice(0, 256);
    const pal = top.map(([k, c]) => { const s = sums.get(k); return [Math.round(s[0] / c), Math.round(s[1] / c), Math.round(s[2] / c)]; });
    const cache = new Map();
    for (let i = 0; i < n; i++) {
      const r = rgb[i * 3], g = rgb[i * 3 + 1], bb = rgb[i * 3 + 2];
      const k = ((r >> 2) << 12) | ((g >> 2) << 6) | (bb >> 2);
      let best = cache.get(k);
      if (best === undefined) {
        let bd = Infinity; best = 0;
        for (let j = 0; j < pal.length; j++) { const c = pal[j]; const d = (c[0] - r) ** 2 * 3 + (c[1] - g) ** 2 * 4 + (c[2] - bb) ** 2 * 2; if (d < bd) { bd = d; best = j; } }
        cache.set(k, best);
      }
      idx[i] = best;
    }
    return { pal, idx };
  }

  function lzwEncode(minSize, idx) {
    const out = []; let acc = 0, bits = 0;
    const clear = 1 << minSize, eoi = clear + 1;
    let size = minSize + 1, next = eoi + 1;
    let dict = new Map();
    const emit = c => { acc |= c << bits; bits += size; while (bits >= 8) { out.push(acc & 255); acc >>>= 8; bits -= 8; } };
    emit(clear);
    let cur = idx[0];
    for (let i = 1; i < idx.length; i++) {
      const k = idx[i], key = cur * 4096 + k;
      const hit = dict.get(key);
      if (hit !== undefined) { cur = hit; continue; }
      emit(cur);
      if (next < 4096) { dict.set(key, next++); if (next > (1 << size) && size < 12) size++; }
      else { emit(clear); dict = new Map(); size = minSize + 1; next = eoi + 1; }
      cur = k;
    }
    emit(cur); emit(eoi);
    if (bits > 0) out.push(acc & 255);
    return out;
  }

  function encode(w, h, frames, { loop = 0 } = {}) {
    const bytes = [];
    const u16 = v => bytes.push(v & 255, (v >> 8) & 255);
    for (const c of 'GIF89a') bytes.push(c.charCodeAt(0));
    u16(w); u16(h); bytes.push(0x70, 0, 0); // no global table, 8-bit color resolution
    if (frames.length > 1) { bytes.push(0x21, 0xff, 11); for (const c of 'NETSCAPE2.0') bytes.push(c.charCodeAt(0)); bytes.push(3, 1); u16(loop); bytes.push(0); }
    for (const f of frames) {
      const { pal, idx } = quantize(f.rgb);
      let bitsN = 1; while ((1 << bitsN) < pal.length) bitsN++;
      const tableSize = 1 << bitsN;
      bytes.push(0x21, 0xf9, 4, 0x04); u16(Math.max(2, Math.round((f.ms || 100) / 10))); bytes.push(0, 0); // keep frame (disposal 1)
      bytes.push(0x2c); u16(0); u16(0); u16(w); u16(h); bytes.push(0x80 | (bitsN - 1));
      for (let i = 0; i < tableSize; i++) { const c = pal[i] || [0, 0, 0]; bytes.push(c[0], c[1], c[2]); }
      const minSize = Math.max(2, bitsN);
      bytes.push(minSize);
      const data = lzwEncode(minSize, idx);
      for (let o = 0; o < data.length; o += 255) { const n = Math.min(255, data.length - o); bytes.push(n); for (let i = 0; i < n; i++) bytes.push(data[o + i]); }
      bytes.push(0);
    }
    bytes.push(0x3b);
    return Uint8Array.from(bytes);
  }

  // ---------- fitting a picture to a matrix ----------
  // fit: 'fill' (crop to fill), 'fit' (whole picture, black bars), 'stretch'. Area-averaged when shrinking.
  // src: { w, h, data (RGB or RGBA), ch: 3|4 } -> RGB Uint8Array(tw*th*3)
  function resample(src, tw, th, fit = 'fill') {
    const out = new Uint8Array(tw * th * 3);
    let sx0 = 0, sy0 = 0, sw = src.w, sh = src.h, dx0 = 0, dy0 = 0, dw = tw, dh = th;
    const ar = src.w / src.h, tr = tw / th;
    if (fit === 'fill') { if (ar > tr) { sw = src.h * tr; sx0 = (src.w - sw) / 2; } else { sh = src.w / tr; sy0 = (src.h - sh) / 2; } }
    else if (fit === 'fit') { if (ar > tr) { dh = Math.max(1, Math.round(tw / ar)); dy0 = Math.floor((th - dh) / 2); } else { dw = Math.max(1, Math.round(th * ar)); dx0 = Math.floor((tw - dw) / 2); } }
    const ch = src.ch || 3, d = src.data;
    for (let y = 0; y < dh; y++) {
      const ya = sy0 + (y / dh) * sh, yb = sy0 + ((y + 1) / dh) * sh;
      for (let x = 0; x < dw; x++) {
        const xa = sx0 + (x / dw) * sw, xb = sx0 + ((x + 1) / dw) * sw;
        let r = 0, g = 0, bl = 0, n = 0;
        const y1 = Math.floor(ya), y2 = Math.max(y1 + 1, Math.ceil(yb)), x1 = Math.floor(xa), x2 = Math.max(x1 + 1, Math.ceil(xb));
        for (let yy = y1; yy < y2 && yy < src.h; yy++) for (let xx = x1; xx < x2 && xx < src.w; xx++) {
          const i = (yy * src.w + xx) * ch;
          const a = ch === 4 ? d[i + 3] / 255 : 1;
          r += d[i] * a; g += d[i + 1] * a; bl += d[i + 2] * a; n++;
        }
        const o = ((y + dy0) * tw + (x + dx0)) * 3;
        if (n) { out[o] = r / n; out[o + 1] = g / n; out[o + 2] = bl / n; }
      }
    }
    return out;
  }

  return { decode, encode, resample, quantize };
});
