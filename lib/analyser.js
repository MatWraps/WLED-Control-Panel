// Turns raw audio samples into the same numbers the browser capture page makes (public/pcaudio.js analyse()):
// 16 WLED GEQ bands, volume, beats and the dominant frequency. Used for audio that reaches the panel itself,
// such as music Music Assistant plays to the panel. The maths mirrors the Web Audio AnalyserNode the browser
// uses (Blackman window, magnitude / N, smoothing 0.15), so effects look the same whichever way the sound arrives.
const FFT_SIZE = 1024;
const EDGES = [43, 86, 129, 216, 301, 430, 560, 818, 1120, 1421, 1895, 2412, 3015, 3704, 4479, 7106, 9259];

const WINDOW = new Float64Array(FFT_SIZE);
for (let i = 0; i < FFT_SIZE; i++) {
  const a = (2 * Math.PI * i) / FFT_SIZE;
  WINDOW[i] = 0.42 - 0.5 * Math.cos(a) + 0.08 * Math.cos(2 * a);
}
const BITREV = new Uint16Array(FFT_SIZE);
for (let i = 0, bits = Math.log2(FFT_SIZE); i < FFT_SIZE; i++) {
  let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
  BITREV[i] = r;
}

// In-place radix-2 FFT; returns magnitudes of bins 0..N/2-1, scaled by 1/N like Web Audio.
function magnitudes(samples) {
  const N = FFT_SIZE, re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N; i++) re[BITREV[i]] = (samples[i] || 0) * WINDOW[i];
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = (-2 * Math.PI) / size;
    for (let start = 0; start < N; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = Math.cos(step * k), wi = Math.sin(step * k);
        const a = start + k, b = a + half;
        const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
  const out = new Float64Array(N / 2);
  for (let k = 0; k < N / 2; k++) out[k] = Math.hypot(re[k], im[k]) / N;
  return out;
}

function create({ gain = 1, autoGain = true } = {}) {
  const A = { smth: 0, agc: 0.02, bandRef: 0, bassAvg: 0, lastPeak: 0, bands: new Array(16).fill(0), prev: null, gain, autoGain };
  // samples: Float32Array of FFT_SIZE mono samples (-1..1), newest last. now: ms clock for beat spacing.
  function analyse(samples, sampleRate, now = Date.now()) {
    const hzPer = sampleRate / FFT_SIZE, N = FFT_SIZE / 2;
    let rms = 0; for (let i = 0; i < FFT_SIZE; i++) rms += samples[i] * samples[i]; rms = Math.sqrt(rms / FFT_SIZE);
    if (A.autoGain) A.agc = Math.max(rms, A.agc * 0.9985, 0.004); else A.agc = 0.25;
    const norm = Math.min(1, rms / A.agc) * A.gain;
    const raw = Math.min(255, norm * 255);
    A.smth = A.smth * 0.7 + raw * 0.3;
    const mag = magnitudes(samples);
    if (A.prev) for (let k = 0; k < N; k++) mag[k] = 0.15 * A.prev[k] + 0.85 * mag[k];
    A.prev = mag;
    let maxBin = 0, maxMag = 0;
    const avgs = [];
    for (let b = 0; b < 16; b++) {
      const i0 = Math.max(1, Math.floor(EDGES[b] / hzPer)), i1 = Math.max(i0 + 1, Math.floor(EDGES[b + 1] / hzPer));
      let sum = 0; for (let i = i0; i < i1 && i < N; i++) { const m = mag[i]; sum += m; if (m > maxMag && i * hzPer > 60) { maxMag = m; maxBin = i; } }
      avgs.push((sum / (i1 - i0)) * (1 + b * 0.18));
    }
    const loudest = Math.max(...avgs);
    A.bandRef = A.autoGain ? Math.max(loudest, A.bandRef * 0.998, 2e-4) : 0.02;
    for (let b = 0; b < 16; b++) {
      const v = Math.min(254, Math.max(0, (avgs[b] / A.bandRef) * 240 * A.gain));
      A.bands[b] = Math.round(A.bands[b] * 0.2 + v * 0.8);
    }
    const bass = (A.bands[0] + A.bands[1] + A.bands[2]) / 3;
    A.bassAvg = A.bassAvg * 0.94 + bass * 0.06;
    const peak = bass > 50 && bass > A.bassAvg * 1.35 && now - A.lastPeak > 140;
    if (peak) A.lastPeak = now;
    return { raw, smth: A.smth, peak, fft: A.bands.slice(), mag: Math.min(1e5, (maxMag / A.bandRef) * 2000 * A.gain), hz: Math.max(1, Math.min(11025, maxBin * hzPer)) };
  }
  function silence() { A.smth *= 0.7; A.bands = A.bands.map(v => Math.round(v * 0.6)); return { raw: 0, smth: A.smth, peak: false, fft: A.bands.slice(), mag: 0, hz: 1 }; }
  return { analyse, silence, state: A };
}

module.exports = { create, magnitudes, FFT_SIZE, EDGES };
