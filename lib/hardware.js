// Reads each controller's LED outputs (cfg.json hw.led.ins) so the preview can look like the real hardware.
// Type codes from WLED 0.15 wled00/const.h.
const wled = require('./wled');

const TYPES = {
  18: { name: 'White-only (1ch)', ch: 'W' }, 19: { name: 'White-only (3ch)', ch: 'W' }, 20: { name: 'CCT (WW/CW)', ch: 'CCT' },
  21: { name: 'WS2812 WWA', ch: 'WWA' }, 22: { name: 'WS281x', ch: 'RGB' }, 23: { name: 'GS8608', ch: 'RGB' },
  24: { name: 'WS2811 (400kHz)', ch: 'RGB' }, 25: { name: 'TM1829', ch: 'RGB' }, 26: { name: 'UCS8903', ch: 'RGB' },
  27: { name: 'APA106 / PL9823', ch: 'RGB' }, 28: { name: 'FW1906', ch: 'RGBCCT' }, 29: { name: 'UCS8904', ch: 'RGBW' },
  30: { name: 'SK6812 RGBW', ch: 'RGBW' }, 31: { name: 'TM1814', ch: 'RGBW' }, 32: { name: 'WS2805', ch: 'RGBCCT' },
  33: { name: 'TM1914', ch: 'RGB' }, 34: { name: 'SM16825', ch: 'RGBCCT' },
  40: { name: 'On/Off relay', ch: 'ONOFF' }, 41: { name: 'PWM single color', ch: 'W' }, 42: { name: 'PWM CCT', ch: 'CCT' },
  43: { name: 'PWM RGB', ch: 'RGB' }, 44: { name: 'PWM RGBW', ch: 'RGBW' }, 45: { name: 'PWM RGB+CCT', ch: 'RGBCCT' }, 46: { name: 'PWM RGB+A+CCT', ch: 'RGBCCT' },
  50: { name: 'WS2801', ch: 'RGB' }, 51: { name: 'APA102 / SK9822', ch: 'RGB' }, 52: { name: 'LPD8806', ch: 'RGB' },
  53: { name: 'P9813', ch: 'RGB' }, 54: { name: 'LPD6803', ch: 'RGB' },
  80: { name: 'DDP network', ch: 'RGB' }, 81: { name: 'E1.31 network', ch: 'RGB' }, 82: { name: 'Art-Net network', ch: 'RGB' },
  88: { name: 'DDP network', ch: 'RGBW' }, 89: { name: 'Art-Net network', ch: 'RGBW' },
};

// Looks the preview can draw.
const STYLES = {
  'strip-5050': 'LED strip (5050 chips)',
  'strip-dense': 'LED strip (dense / 2020 chips)',
  'bullet': 'Bullet pixels (12mm nodes)',
  'square': 'Square pixels (modules)',
  'cob': 'COB / analog strip (seamless)',
  'bulb': 'C9 / large bulbs',
  'dot': 'Simple dots',
  'puck': 'Permanent / soffit lights (pucks in a track)',
  'fairy': 'Fairy / seed lights (copper wire)',
  'matrix': 'Matrix / panel (2D)',
};

/** Best guess at the physical form from the chip type and settings. */
function guessStyle(type, out) {
  if (type >= 40 && type <= 47) return 'cob';
  if (type >= 80) return 'dot';
  if (type === 24 || type === 27) return 'bullet';          // WS2811 400kHz and APA106 are almost always nodes/bulbs
  if (out.ledma === 30 || out.ledma === 12) return 'bullet'; // 12V setting: most 12V addressable in shows are bullet nodes
  if (type === 33 || type === 32 || type === 34) return 'strip-dense';
  return 'strip-5050';
}

function describeOutput(o, i) {
  const t = TYPES[o.type] || { name: `Type ${o.type}`, ch: 'RGB' };
  return {
    index: i, start: o.start | 0, len: o.len | 0, pins: o.pin || [], type: o.type, typeName: t.name, channels: t.ch,
    rgbw: /W/.test(t.ch) && t.ch !== 'W', reversed: !!o.rev, ledma: o.ledma, order: o.order,
    guess: guessStyle(o.type, o),
  };
}

async function read(dev) {
  let outputs = null, source = 'cfg';
  try {
    const cfg = await wled.request(dev.ip, '/json/cfg', { timeout: 3000 });
    const ins = cfg?.hw?.led?.ins;
    if (Array.isArray(ins) && ins.length) outputs = ins.map(describeOutput);
  } catch { /* settings PIN or old firmware */ }
  if (!outputs) {
    // Fallback: one output from /json/info.
    source = 'info';
    const info = await wled.request(dev.ip, '/json/info');
    outputs = [describeOutput({ start: 0, len: info.leds?.count || 0, type: info.leds?.rgbw ? 30 : 22 }, 0)];
  }
  const overrides = dev.ledStyle || {};
  outputs.forEach(o => { o.style = overrides[o.index] || o.guess; o.styleOverridden = !!overrides[o.index]; });
  return { source, outputs, styles: STYLES };
}

module.exports = { read, TYPES, STYLES, guessStyle };
