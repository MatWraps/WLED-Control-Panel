// Holiday / event palette suggestions. Colors are [r,g,b]. Effects are WLED effect NAMES,
// resolved against each device's own effect list (IDs differ between WLED versions).
// The full ready-to-go library (categories, themes, looks, sports teams) lives in themes.js.
const themes = require('./themes');

function nthWeekday(year, month, weekday, n) { // month 0-based, n=1..5, n=-1 for last
  if (n > 0) {
    const d = new Date(year, month, 1);
    const offset = (weekday - d.getDay() + 7) % 7;
    return new Date(year, month, 1 + offset + (n - 1) * 7);
  }
  const d = new Date(year, month + 1, 0);
  const offset = (d.getDay() - weekday + 7) % 7;
  return new Date(year, month, d.getDate() - offset);
}

function easter(year) { // Anonymous Gregorian algorithm
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31) - 1;
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month, day);
}

const fixed = (m, d) => y => new Date(y, m, d);

// Hanukkah and Diwali follow lunar calendars; table of known first nights.
const HANUKKAH = { 2025: [11, 14], 2026: [11, 4], 2027: [11, 24], 2028: [11, 12], 2029: [11, 1], 2030: [11, 20] };
const DIWALI = { 2025: [9, 20], 2026: [10, 8], 2027: [9, 29], 2028: [9, 17], 2029: [10, 5], 2030: [9, 26] };
const table = t => y => (t[y] ? new Date(y, t[y][0], t[y][1]) : null);

const HOLIDAYS = [
  { id: 'newyear', name: "New Year's", date: fixed(0, 1), lead: 5,
    colors: [[255, 215, 0], [255, 255, 255], [192, 192, 192]], effects: ['Fireworks Starburst', 'Fireworks', 'Twinkle'] },
  { id: 'valentines', name: "Valentine's Day", date: fixed(1, 14), lead: 10,
    colors: [[255, 0, 40], [255, 105, 180], [255, 255, 255]], effects: ['Breathe', 'Twinklefox', 'Heartbeat'] },
  { id: 'mardigras', name: 'Mardi Gras', date: y => new Date(easter(y).getTime() - 47 * 864e5), lead: 7,
    colors: [[128, 0, 128], [0, 160, 0], [255, 200, 0]], effects: ['Chase 3', 'Colortwinkles', 'Running'] },
  { id: 'stpatricks', name: "St. Patrick's Day", date: fixed(2, 17), lead: 10,
    colors: [[0, 200, 0], [255, 255, 255], [255, 140, 0]], effects: ['Twinkle', 'Running', 'Colorwaves'] },
  { id: 'easter', name: 'Easter', date: easter, lead: 10,
    colors: [[255, 182, 193], [173, 216, 230], [255, 255, 150], [190, 160, 255]], effects: ['Colortwinkles', 'Pacifica', 'Breathe'] },
  { id: 'cincodemayo', name: 'Cinco de Mayo', date: fixed(4, 5), lead: 5,
    colors: [[0, 160, 0], [255, 255, 255], [220, 0, 0]], effects: ['Chase 3', 'Running', 'Twinkle'] },
  { id: 'mothersday', name: "Mother's Day", date: y => nthWeekday(y, 4, 0, 2), lead: 5,
    colors: [[255, 105, 180], [230, 190, 255], [255, 255, 255]], effects: ['Breathe', 'Colortwinkles'] },
  { id: 'memorial', name: 'Memorial Day', date: y => nthWeekday(y, 4, 1, -1), lead: 7,
    colors: [[255, 0, 0], [255, 255, 255], [0, 40, 255]], effects: ['Chase 3', 'Running', 'Twinkle'] },
  { id: 'pride', name: 'Pride Month', date: fixed(5, 1), lead: 3, season: 30,
    colors: [[228, 3, 3], [255, 140, 0], [255, 237, 0], [0, 128, 38], [0, 77, 255], [117, 7, 135]], effects: ['Rainbow', 'Colorloop', 'Rainbow Runner'] },
  { id: 'july4', name: '4th of July', date: fixed(6, 4), lead: 14,
    colors: [[255, 0, 0], [255, 255, 255], [0, 40, 255]], effects: ['Fireworks', 'Chase 3', 'Fireworks Starburst'] },
  { id: 'labor', name: 'Labor Day', date: y => nthWeekday(y, 8, 1, 1), lead: 5,
    colors: [[255, 0, 0], [255, 255, 255], [0, 40, 255]], effects: ['Running', 'Twinkle'] },
  { id: 'halloween', name: 'Halloween', date: fixed(9, 31), lead: 31,
    colors: [[255, 80, 0], [130, 0, 200], [0, 255, 40]], effects: ['Halloween Eyes', 'Fire 2012', 'Lightning'] },
  { id: 'diwali', name: 'Diwali', date: table(DIWALI), lead: 7, season: 5,
    colors: [[255, 160, 0], [255, 50, 0], [255, 0, 120], [255, 215, 0]], effects: ['Candle Multi', 'Twinkle', 'Fireworks'] },
  { id: 'veterans', name: 'Veterans Day', date: fixed(10, 11), lead: 5,
    colors: [[255, 0, 0], [255, 255, 255], [0, 40, 255]], effects: ['Breathe', 'Running'] },
  { id: 'thanksgiving', name: 'Thanksgiving', date: y => nthWeekday(y, 10, 4, 4), lead: 14,
    colors: [[200, 80, 0], [255, 170, 0], [140, 40, 0], [255, 220, 120]], effects: ['Candle Multi', 'Fire 2012', 'Breathe'] },
  { id: 'hanukkah', name: 'Hanukkah', date: table(HANUKKAH), lead: 10, season: 8,
    colors: [[0, 60, 255], [255, 255, 255], [180, 200, 255]], effects: ['Candle Multi', 'Twinkle', 'Breathe'] },
  { id: 'christmas', name: 'Christmas', date: fixed(11, 25), lead: 35, season: 1,
    colors: [[255, 0, 0], [0, 200, 0], [255, 255, 255]], effects: ['Chase 3', 'Twinklefox', 'Running', 'Theater'] },
  { id: 'winter', name: 'Winter / Snow', date: fixed(0, 15), lead: 25, season: 45,
    colors: [[200, 230, 255], [255, 255, 255], [0, 120, 255]], effects: ['Twinkle', 'Sparkle', 'Pacifica'] },
];

// Always-available event themes (not date-bound).
const EVENTS = [
  { id: 'gameday', name: 'Game day (pick team colors)', colors: [[0, 50, 160], [255, 120, 0], [255, 255, 255]], effects: ['Chase 3', 'Running'] },
  { id: 'birthday', name: 'Birthday party', colors: [[255, 0, 160], [0, 200, 255], [255, 220, 0], [120, 0, 255]], effects: ['Colortwinkles', 'Fireworks', 'Rainbow'] },
  { id: 'wedding', name: 'Wedding / elegant', colors: [[255, 240, 220], [255, 215, 160], [255, 255, 255]], effects: ['Twinkle', 'Breathe'] },
  { id: 'gender-boy', name: 'Gender reveal (blue)', colors: [[0, 120, 255], [150, 200, 255], [255, 255, 255]], effects: ['Fireworks', 'Twinkle'] },
  { id: 'gender-girl', name: 'Gender reveal (pink)', colors: [[255, 80, 160], [255, 180, 210], [255, 255, 255]], effects: ['Fireworks', 'Twinkle'] },
  { id: 'cozy', name: 'Cozy warm white', colors: [[255, 160, 60], [255, 120, 30], [255, 190, 110]], effects: ['Candle Multi', 'Solid'] },
];

const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const hex = c => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');

/** Holidays sorted by relevance to `now`: active ones first, then upcoming. Plus the full theme catalog. */
function suggest(now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const out = [];
  const when = {};
  for (const h of [...HOLIDAYS, ...themes.CATS.filter(c => c.date && !HOLIDAYS.some(x => x.id === c.id))]) {
    let best = null;
    for (const y of [today.getFullYear() - 1, today.getFullYear(), today.getFullYear() + 1]) {
      const d = h.date(y);
      if (!d) continue;
      const days = Math.round((d - today) / 864e5);
      const end = h.season ?? 0;
      if (days < -end) continue; // already over
      if (!best || days < best.days) best = { date: d, days };
    }
    if (!best) continue;
    const active = best.days <= h.lead;
    when[h.id] = { date: ymd(best.date), daysAway: best.days, inSeason: active };
    if (!HOLIDAYS.includes(h)) continue;
    out.push({
      id: h.id, name: h.name, colors: h.colors, hex: h.colors.map(hex), effects: h.effects,
      date: ymd(best.date), daysAway: best.days, inSeason: active,
    });
  }
  out.sort((a, b) => (b.inSeason - a.inSeason) || (a.daysAway - b.daysAway));
  const cats = themes.CATS.map(c => {
    const { date, lead, season, ...rest } = c;
    return { ...rest, ...(when[c.id] || {}), count: themes.THEMES.filter(t => t.cat === c.id).length };
  });
  return {
    holidays: out,
    events: EVENTS.map(e => ({ ...e, hex: e.colors.map(hex) })),
    catalog: { groups: themes.GROUPS, cats, looks: themes.LOOKS, themes: themes.THEMES, nights: themes.NIGHTS },
  };
}

module.exports = { suggest, HOLIDAYS, EVENTS };
