// Ready-to-go theme library: categories (holidays, seasons, occasions, sports leagues), the themes in each, and
// "looks" (a WLED effect + speed + intensity) that each theme offers. Colors are hex here; they are made LED-friendly
// when served (dark team colors are brightened so navy still reads as blue on a strip, true black stays "off").
// Effect names are WLED names with fallbacks, resolved against each controller's own list.

// ---------- looks ----------
const LOOKS = {
  chase: { name: 'Chase', fx: ['Chase 3', 'Running'], sx: 110, ix: 128 },
  marquee: { name: 'Marquee', fx: ['Theater', 'Running'], sx: 90, ix: 128 },
  stripes: { name: 'Stripes', fx: ['Solid Pattern Tri', 'Solid Pattern'], sx: 0, ix: 40 },
  candycane: { name: 'Candy cane', fx: ['Running', 'Chase 2'], sx: 60, ix: 40 },
  twinkle: { name: 'Twinkle', fx: ['Twinklefox', 'Twinkle'], sx: 80, ix: 150 },
  sparkle: { name: 'Sparkle', fx: ['Colortwinkles', 'Twinkle'], sx: 100, ix: 170 },
  glitter: { name: 'Glitter', fx: ['Solid Glitter', 'Glitter'], sx: 128, ix: 70 },
  breathe: { name: 'Breathe', fx: ['Breathe'], sx: 60, ix: 128 },
  fade: { name: 'Slow fade', fx: ['Tri Fade', 'Fade'], sx: 50, ix: 128 },
  wave: { name: 'Color wave', fx: ['Colorwaves', 'Palette'], sx: 90, ix: 128 },
  wipe: { name: 'Color wipe', fx: ['Tri Wipe', 'Wipe'], sx: 100, ix: 128 },
  fireworks: { name: 'Fireworks', fx: ['Fireworks Starburst', 'Fireworks'], sx: 140, ix: 160 },
  meteor: { name: 'Shooting stars', fx: ['Meteor Smooth', 'Meteor'], sx: 120, ix: 100 },
  candle: { name: 'Candlelight', fx: ['Candle Multi', 'Candle'], sx: 96, ix: 200 },
  flicker: { name: 'Flicker', fx: ['Fire Flicker', 'Candle Multi'], sx: 110, ix: 180 },
  lightning: { name: 'Lightning', fx: ['Lightning'], sx: 150, ix: 200 },
  eyes: { name: 'Spooky eyes', fx: ['Halloween Eyes'], sx: 128, ix: 128 },
  drip: { name: 'Drip', fx: ['Drip', 'Rain'], sx: 90, ix: 100 },
  snow: { name: 'Falling snow', fx: ['Rain', 'Drip'], sx: 60, ix: 80 },
  heartbeat: { name: 'Heartbeat', fx: ['Heartbeat'], sx: 80, ix: 128 },
  celebrate: { name: 'Celebrate!', fx: ['Chase Flash', 'Strobe Mega'], sx: 180, ix: 128 },
  juggle: { name: 'Juggle', fx: ['Juggle', 'Sinelon'], sx: 110, ix: 100 },
  pulse: { name: 'Party pulse', fx: ['Bpm', 'Juggle'], sx: 140, ix: 128 },
  aurora: { name: 'Northern lights', fx: ['Aurora', 'Colorwaves'], sx: 60, ix: 150 },
  ocean: { name: 'Ocean', fx: ['Pacifica', 'Lake'], sx: 90, ix: 128 },
  shimmer: { name: 'Shimmer', fx: ['Lake', 'Colorwaves'], sx: 80, ix: 128 },
  popcorn: { name: 'Confetti pop', fx: ['Popcorn', 'Colortwinkles'], sx: 120, ix: 128 },
  bounce: { name: 'Bouncing balls', fx: ['Bouncing Balls'], sx: 128, ix: 128 },
  scanner: { name: 'Scanner', fx: ['Scanner Dual', 'Scanner'], sx: 140, ix: 128 },
  dissolve: { name: 'Dissolve', fx: ['Dissolve'], sx: 100, ix: 128 },
  solid: { name: 'Solid', fx: ['Solid'], sx: 128, ix: 128 },
  rainbow: { name: 'Rainbow', fx: ['Rainbow', 'Colorloop'], sx: 100, ix: 128, pal: 'Default' },
};
// look sets
const L = {
  xmas: ['candycane', 'twinkle', 'chase', 'stripes', 'glitter', 'snow', 'marquee'],
  cozy: ['candle', 'twinkle', 'breathe', 'fade', 'solid'],
  spooky: ['eyes', 'lightning', 'flicker', 'drip', 'chase', 'breathe'],
  party: ['pulse', 'celebrate', 'juggle', 'popcorn', 'sparkle', 'fireworks', 'wave'],
  patriotic: ['chase', 'stripes', 'fireworks', 'twinkle', 'wipe', 'wave'],
  gentle: ['breathe', 'twinkle', 'fade', 'shimmer', 'sparkle'],
  festive: ['twinkle', 'chase', 'sparkle', 'wave', 'glitter', 'fireworks'],
  sports: ['chase', 'stripes', 'wave', 'celebrate', 'fireworks', 'twinkle', 'scanner', 'breathe'],
};

// ---------- dates ----------
function nthWeekday(year, month, weekday, n) { // month 0-based, n=1..5, n=-1 for last
  if (n > 0) { const d = new Date(year, month, 1); return new Date(year, month, 1 + ((weekday - d.getDay() + 7) % 7) + (n - 1) * 7); }
  const d = new Date(year, month + 1, 0);
  return new Date(year, month, d.getDate() - ((d.getDay() - weekday + 7) % 7));
}
function easter(year) { // Anonymous Gregorian algorithm
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  return new Date(year, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1);
}
const fixed = (m, d) => y => new Date(y, m, d);
const table = t => y => (t[y] ? new Date(y, t[y][0], t[y][1]) : null);
// Lunar-calendar holidays: known first days.
const HANUKKAH = { 2025: [11, 14], 2026: [11, 4], 2027: [11, 24], 2028: [11, 12], 2029: [11, 1], 2030: [11, 20] };
const DIWALI = { 2025: [9, 20], 2026: [10, 8], 2027: [9, 29], 2028: [9, 17], 2029: [10, 5], 2030: [9, 26] };
const LUNAR_NY = { 2025: [0, 29], 2026: [1, 17], 2027: [1, 6], 2028: [0, 26], 2029: [1, 13], 2030: [1, 3] };

// ---------- categories ----------
// group: holidays | seasons | occasions | sports. Date-bound ones carry date/lead/season (days it lasts after).
const CATS = [
  { id: 'christmas', group: 'holidays', name: 'Christmas', icon: '🎄', date: fixed(11, 25), lead: 35, season: 1, show: 'diagonal-stripes' },
  { id: 'hanukkah', group: 'holidays', name: 'Hanukkah', icon: '🕎', date: table(HANUKKAH), lead: 10, season: 8, show: 'sparkle' },
  { id: 'kwanzaa', group: 'holidays', name: 'Kwanzaa', icon: '🕯️', date: fixed(11, 26), lead: 5, season: 6, show: 'palette-wave' },
  { id: 'newyear', group: 'holidays', name: "New Year's", icon: '🎆', date: fixed(0, 1), lead: 5, show: 'sparkle' },
  { id: 'lunarnewyear', group: 'holidays', name: 'Lunar New Year', icon: '🏮', date: table(LUNAR_NY), lead: 7, season: 3, show: 'fire' },
  { id: 'valentines', group: 'holidays', name: "Valentine's Day", icon: '💘', date: fixed(1, 14), lead: 10, show: 'ripple' },
  { id: 'mardigras', group: 'holidays', name: 'Mardi Gras', icon: '🎭', date: y => new Date(easter(y).getTime() - 47 * 864e5), lead: 7, show: 'diagonal-stripes' },
  { id: 'stpatricks', group: 'holidays', name: "St. Patrick's Day", icon: '☘️', date: fixed(2, 17), lead: 10, show: 'palette-wave' },
  { id: 'easter', group: 'holidays', name: 'Easter', icon: '🐣', date: easter, lead: 10, show: 'sparkle' },
  { id: 'cincodemayo', group: 'holidays', name: 'Cinco de Mayo', icon: '🪅', date: fixed(4, 5), lead: 5, show: 'diagonal-stripes' },
  { id: 'mothersday', group: 'holidays', name: "Mother's Day", icon: '💐', date: y => nthWeekday(y, 4, 0, 2), lead: 5, show: 'sparkle' },
  { id: 'memorial', group: 'holidays', name: 'Memorial Day', icon: '🇺🇸', date: y => nthWeekday(y, 4, 1, -1), lead: 7, show: 'wipe' },
  { id: 'fathersday', group: 'holidays', name: "Father's Day", icon: '👔', date: y => nthWeekday(y, 5, 0, 3), lead: 5, show: 'palette-wave' },
  { id: 'juneteenth', group: 'holidays', name: 'Juneteenth', icon: '✊', date: fixed(5, 19), lead: 5, show: 'palette-wave' },
  { id: 'pride', group: 'holidays', name: 'Pride Month', icon: '🏳️‍🌈', date: fixed(5, 1), lead: 3, season: 30, show: 'rainbow-sweep' },
  { id: 'july4', group: 'holidays', name: '4th of July', icon: '🎇', date: fixed(6, 4), lead: 14, show: 'diagonal-stripes' },
  { id: 'labor', group: 'holidays', name: 'Labor Day', icon: '🛠️', date: y => nthWeekday(y, 8, 1, 1), lead: 5, show: 'wipe' },
  { id: 'halloween', group: 'holidays', name: 'Halloween', icon: '🎃', date: fixed(9, 31), lead: 31, show: 'fire' },
  { id: 'diwali', group: 'holidays', name: 'Diwali', icon: '🪔', date: table(DIWALI), lead: 7, season: 5, show: 'sparkle' },
  { id: 'veterans', group: 'holidays', name: 'Veterans Day', icon: '🎖️', date: fixed(10, 11), lead: 5, show: 'wipe' },
  { id: 'thanksgiving', group: 'holidays', name: 'Thanksgiving', icon: '🦃', date: y => nthWeekday(y, 10, 4, 4), lead: 14, show: 'fire' },

  { id: 'winter', group: 'seasons', name: 'Winter', icon: '❄️', date: fixed(11, 21), lead: 0, season: 88, show: 'snowfall' },
  { id: 'spring', group: 'seasons', name: 'Spring', icon: '🌸', date: fixed(2, 20), lead: 0, season: 92, show: 'sparkle' },
  { id: 'summer', group: 'seasons', name: 'Summer', icon: '☀️', date: fixed(5, 21), lead: 0, season: 93, show: 'palette-wave' },
  { id: 'fall', group: 'seasons', name: 'Fall', icon: '🍂', date: fixed(8, 22), lead: 0, season: 89, show: 'fire' },

  { id: 'party', group: 'occasions', name: 'Party', icon: '🪩', show: 'plasma' },
  { id: 'birthday', group: 'occasions', name: 'Birthday', icon: '🎂', show: 'sparkle' },
  { id: 'romantic', group: 'occasions', name: 'Romantic evening', icon: '🌹', show: 'palette-wave' },
  { id: 'wedding', group: 'occasions', name: 'Wedding', icon: '💍', show: 'sparkle' },
  { id: 'baby', group: 'occasions', name: 'Baby & reveal', icon: '🍼', show: 'ripple' },
  { id: 'graduation', group: 'occasions', name: 'Graduation', icon: '🎓', show: 'sparkle' },
  { id: 'everyday', group: 'occasions', name: 'Everyday & relax', icon: '🏡', show: 'palette-wave' },

  { id: 'nfl', group: 'sports', name: 'NFL', icon: '🏈', show: 'diagonal-stripes' },
  { id: 'college', group: 'sports', name: 'College', icon: '🎓', show: 'diagonal-stripes' },
  { id: 'nba', group: 'sports', name: 'NBA', icon: '🏀', show: 'diagonal-stripes' },
  { id: 'mlb', group: 'sports', name: 'MLB', icon: '⚾', show: 'diagonal-stripes' },
  { id: 'nhl', group: 'sports', name: 'NHL', icon: '🏒', show: 'diagonal-stripes' },
];
const GROUPS = [
  { id: 'holidays', name: 'Holidays' }, { id: 'seasons', name: 'Seasons' }, { id: 'occasions', name: 'Occasions' }, { id: 'sports', name: 'Sports teams' },
];

// ---------- themes ----------
// [category, id, name, colors (hex, up to 6; the first three go to WLED), looks (set name or list), Big show effect?]
const T = [
  // Christmas
  ['christmas', 'christmas', 'Classic red & green', ['#ff0000', '#00c800', '#ffffff'], L.xmas],
  ['christmas', 'xmas-candycane', 'Candy cane', ['#ff0000', '#ffffff', '#ff0000'], ['candycane', 'stripes', 'chase', 'marquee', 'glitter']],
  ['christmas', 'xmas-warmwhite', 'Warm white classic', ['#ffb060', '#ff9a40', '#ffd0a0'], ['twinkle', 'solid', 'candle', 'glitter', 'breathe'], 'sparkle'],
  ['christmas', 'xmas-icy', 'Icy white & blue', ['#a0d8ff', '#ffffff', '#0060ff'], ['twinkle', 'snow', 'meteor', 'glitter', 'shimmer'], 'snowfall'],
  ['christmas', 'xmas-multi', 'Old-fashioned C9 colors', ['#ff0000', '#00b000', '#0030ff', '#ffa000', '#ff40a0'], ['twinkle', 'chase', 'sparkle', 'marquee', 'solid'], 'sparkle'],
  ['christmas', 'xmas-northpole', 'North Pole gold', ['#ff0000', '#ffc020', '#ffffff'], ['glitter', 'twinkle', 'chase', 'wave']],
  ['christmas', 'xmas-grinch', 'Grinch', ['#40ff00', '#ff0000', '#00a000'], ['sparkle', 'chase', 'lightning', 'wave']],
  ['christmas', 'xmas-silentnight', 'Silent night', ['#ffc070', '#2040ff', '#ffffff'], ['breathe', 'twinkle', 'fade', 'snow'], 'snowfall'],
  ['christmas', 'xmas-gingerbread', 'Gingerbread & frosting', ['#ff7a10', '#ffffff', '#ff2a40'], ['stripes', 'twinkle', 'chase']],
  // Hanukkah
  ['hanukkah', 'hanukkah', 'Blue & white', ['#003cff', '#ffffff', '#b4c8ff'], L.cozy],
  ['hanukkah', 'hanukkah-menorah', 'Menorah candles', ['#ffb040', '#003cff', '#ffffff'], ['candle', 'flicker', 'twinkle', 'wipe']],
  ['hanukkah', 'hanukkah-silver', 'Silver & sapphire', ['#c8d2ff', '#1840ff', '#ffffff'], ['glitter', 'shimmer', 'sparkle']],
  // Kwanzaa
  ['kwanzaa', 'kwanzaa', 'Red, black & green', ['#e00000', '#000000', '#00a000'], ['candle', 'chase', 'wave', 'twinkle']],
  ['kwanzaa', 'kwanzaa-kinara', 'Kinara candles', ['#e00000', '#00a000', '#ffb040'], ['candle', 'flicker', 'fade']],
  // New Year's
  ['newyear', 'newyear', 'Gold & silver', ['#ffd700', '#ffffff', '#c0c0c0'], ['fireworks', 'glitter', 'twinkle', 'celebrate', 'meteor']],
  ['newyear', 'newyear-midnight', 'Midnight countdown', ['#ffffff', '#ffd700', '#1e3cff'], ['fireworks', 'celebrate', 'meteor', 'scanner']],
  ['newyear', 'newyear-champagne', 'Champagne toast', ['#ffd9a0', '#ffffff', '#ffcc66'], ['glitter', 'sparkle', 'twinkle', 'breathe']],
  // Lunar New Year
  ['lunarnewyear', 'lunarnewyear', 'Red & gold', ['#ff0000', '#ffc000', '#ff6000'], ['fireworks', 'candle', 'wave', 'glitter']],
  ['lunarnewyear', 'lunar-lanterns', 'Lantern glow', ['#ff2000', '#ff8000', '#ffd060'], ['flicker', 'breathe', 'fade'], 'fire'],
  // Valentine's
  ['valentines', 'valentines', 'Hearts', ['#ff0028', '#ff69b4', '#ffffff'], ['heartbeat', 'breathe', 'twinkle', 'sparkle']],
  ['valentines', 'valentines-potion', 'Love potion', ['#ff0040', '#b000ff', '#ff66cc'], ['wave', 'sparkle', 'fade', 'juggle'], 'plasma'],
  ['valentines', 'valentines-rosegold', 'Rose & gold', ['#ff3050', '#ffb080', '#ffd700'], ['glitter', 'twinkle', 'breathe']],
  // Mardi Gras
  ['mardigras', 'mardigras', 'Carnival', ['#8000c0', '#00a000', '#ffc800'], ['chase', 'sparkle', 'wave', 'celebrate', 'marquee']],
  ['mardigras', 'mardigras-beads', 'Bead toss', ['#ffc800', '#8000c0', '#00a000'], ['popcorn', 'glitter', 'juggle']],
  // St. Patrick's
  ['stpatricks', 'stpatricks', 'Shamrock greens', ['#00c000', '#80ff00', '#ffffff'], ['twinkle', 'wave', 'glitter', 'chase']],
  ['stpatricks', 'stpatricks-irish', 'Irish flag', ['#00a000', '#ffffff', '#ff8000'], ['stripes', 'chase', 'wipe', 'wave']],
  ['stpatricks', 'stpatricks-gold', 'Pot of gold', ['#00c000', '#ffc000', '#00ff40'], ['glitter', 'sparkle', 'meteor']],
  // Easter
  ['easter', 'easter', 'Pastel eggs', ['#ffb6c1', '#add8e6', '#ffff96', '#bea0ff'], L.gentle],
  ['easter', 'easter-spring', 'Spring morning', ['#ffd0e0', '#a0ffa0', '#fff0a0'], ['sparkle', 'wave', 'breathe']],
  // Cinco de Mayo
  ['cincodemayo', 'cincodemayo', 'Fiesta', ['#00a000', '#ffffff', '#dc0000'], ['chase', 'stripes', 'celebrate', 'twinkle']],
  ['cincodemayo', 'cinco-papel', 'Papel picado', ['#ff2080', '#00c0ff', '#ffd000', '#00d060', '#ff6000'], ['popcorn', 'juggle', 'sparkle'], 'plasma'],
  // Mother's / Father's Day
  ['mothersday', 'mothersday', 'Bouquet', ['#ff69b4', '#e6beff', '#ffffff'], L.gentle],
  ['fathersday', 'fathersday', 'Navy & sky', ['#0030a0', '#60b0ff', '#ffffff'], ['wave', 'chase', 'breathe', 'twinkle']],
  // Patriotic
  ['memorial', 'memorial', 'Remember & honor', ['#ff0000', '#ffffff', '#0028ff'], ['breathe', 'wipe', 'twinkle', 'stripes']],
  ['july4', 'july4', 'Stars & stripes', ['#ff0000', '#ffffff', '#0028ff'], L.patriotic],
  ['july4', 'july4-finale', 'Fireworks finale', ['#ff0000', '#ffffff', '#0028ff'], ['fireworks', 'celebrate', 'meteor', 'popcorn'], 'ripple'],
  ['july4', 'july4-sparkler', 'Sparklers', ['#ffffff', '#ffd700', '#0028ff'], ['glitter', 'sparkle', 'twinkle']],
  ['labor', 'labor', 'Red, white & blue', ['#ff0000', '#ffffff', '#0028ff'], ['chase', 'twinkle', 'wave']],
  ['veterans', 'veterans', 'Salute', ['#ff0000', '#ffffff', '#0028ff'], ['breathe', 'wipe', 'stripes']],
  ['juneteenth', 'juneteenth', 'Freedom colors', ['#e00000', '#ffc000', '#00a000'], ['wave', 'chase', 'twinkle', 'fireworks']],
  // Pride
  ['pride', 'pride', 'Rainbow flag', ['#e40303', '#ff8c00', '#ffed00', '#008026', '#004dff', '#750787'], ['rainbow', 'wave', 'chase', 'sparkle'], 'rainbow-sweep'],
  ['pride', 'pride-progress', 'Progress', ['#5bcefa', '#f5a9b8', '#ffffff', '#a0522d'], ['wave', 'stripes', 'twinkle']],
  // Halloween
  ['halloween', 'halloween', 'Classic orange & purple', ['#ff5000', '#8200c8', '#00ff28'], L.spooky],
  ['halloween', 'halloween-haunted', 'Haunted green', ['#40ff00', '#8000ff', '#003000'], ['lightning', 'eyes', 'drip', 'shimmer'], 'plasma'],
  ['halloween', 'halloween-candycorn', 'Candy corn', ['#ffa000', '#ff4000', '#ffffff'], ['stripes', 'chase', 'marquee']],
  ['halloween', 'halloween-bloodmoon', 'Blood moon', ['#ff0000', '#600000', '#ff3000'], ['drip', 'breathe', 'heartbeat', 'lightning']],
  ['halloween', 'halloween-jackolantern', "Jack-o'-lantern flicker", ['#ff6000', '#ff3000', '#ffa040'], ['flicker', 'candle', 'eyes'], 'fire'],
  ['halloween', 'halloween-witch', 'Witches brew', ['#9000ff', '#00ff60', '#ff00c0'], ['sparkle', 'shimmer', 'juggle', 'drip'], 'plasma'],
  // Diwali
  ['diwali', 'diwali', 'Festival of lights', ['#ffa000', '#ff3200', '#ff0078', '#ffd700'], ['candle', 'twinkle', 'fireworks', 'glitter']],
  ['diwali', 'diwali-diya', 'Diya lamps', ['#ffb040', '#ff7a00', '#ffd080'], ['candle', 'flicker', 'fade']],
  // Thanksgiving
  ['thanksgiving', 'thanksgiving', 'Harvest', ['#c85000', '#ffaa00', '#8c2800', '#ffdc78'], ['candle', 'flicker', 'breathe', 'wave']],
  ['thanksgiving', 'thanksgiving-pumpkin', 'Pumpkin spice', ['#ff7000', '#ffb060', '#a04000'], ['twinkle', 'fade', 'candle']],
  // Seasons
  ['winter', 'winter', 'Snow & ice', ['#c8e6ff', '#ffffff', '#0078ff'], ['snow', 'twinkle', 'shimmer', 'glitter', 'meteor'], 'snowfall'],
  ['winter', 'winter-aurora', 'Northern lights', ['#00ff80', '#00a0ff', '#a000ff'], ['aurora', 'wave', 'fade'], 'plasma'],
  ['winter', 'winter-frost', 'Frosty morning', ['#e0f4ff', '#80c8ff', '#ffffff'], ['glitter', 'breathe', 'sparkle'], 'snowfall'],
  ['spring', 'spring', 'Cherry blossom', ['#ffb0d0', '#ffffff', '#ff70a0'], ['sparkle', 'twinkle', 'breathe', 'wave']],
  ['spring', 'spring-garden', 'Garden bloom', ['#ff60a0', '#ffe040', '#60ff60', '#a080ff'], ['popcorn', 'sparkle', 'wave'], 'palette-wave'],
  ['spring', 'spring-rain', 'April showers', ['#60a0ff', '#a0ffa0', '#ffffff'], ['drip', 'shimmer', 'twinkle']],
  ['summer', 'summer', 'Tropical sunset', ['#ff4000', '#ff0080', '#ffb000'], ['wave', 'fade', 'shimmer', 'breathe']],
  ['summer', 'summer-ocean', 'Ocean breeze', ['#0080ff', '#00ffd0', '#ffffff'], ['ocean', 'shimmer', 'wave']],
  ['summer', 'summer-citrus', 'Citrus pop', ['#ffe000', '#ff8000', '#80ff00'], ['popcorn', 'chase', 'juggle']],
  ['summer', 'summer-fireflies', 'Fireflies', ['#c0ff40', '#ffe060', '#40ff40'], ['twinkle', 'sparkle'], 'sparkle'],
  ['fall', 'fall', 'Autumn leaves', ['#ff5000', '#c02000', '#ffb000'], ['twinkle', 'wave', 'drip', 'fade']],
  ['fall', 'fall-harvestmoon', 'Harvest moon', ['#ffa040', '#ff6000', '#ffe0a0'], ['breathe', 'candle', 'shimmer'], 'fire'],
  ['fall', 'fall-cozy', 'Cozy flannel', ['#c01010', '#ff9020', '#ffd090'], ['candle', 'stripes', 'fade']],
  // Occasions
  ['party', 'party-neon', 'Neon rave', ['#ff00ff', '#00ffff', '#ffff00'], L.party, 'plasma'],
  ['party', 'party-disco', 'Disco', ['#ff0000', '#00ff00', '#0000ff', '#ff00ff', '#ffff00', '#00ffff'], ['rainbow', 'pulse', 'celebrate', 'popcorn', 'sparkle'], 'rainbow-sweep'],
  ['party', 'party-glow', 'Glow party', ['#8000ff', '#ff00c0', '#00a0ff'], ['pulse', 'juggle', 'shimmer', 'wave'], 'plasma'],
  ['party', 'party-luau', 'Luau', ['#ff6000', '#ff0060', '#00e0a0'], ['wave', 'flicker', 'juggle'], 'fire'],
  ['party', 'party-pool', 'Pool party', ['#00c0ff', '#00ffc0', '#ffffff'], ['ocean', 'popcorn', 'shimmer']],
  ['birthday', 'birthday', 'Confetti', ['#ff00a0', '#00c8ff', '#ffdc00', '#7800ff'], ['popcorn', 'sparkle', 'celebrate', 'fireworks', 'rainbow']],
  ['birthday', 'birthday-blue', 'Birthday boy', ['#0060ff', '#00c0ff', '#ffffff'], ['popcorn', 'chase', 'fireworks', 'sparkle']],
  ['birthday', 'birthday-pink', 'Birthday girl', ['#ff40a0', '#c060ff', '#ffffff'], ['popcorn', 'chase', 'fireworks', 'sparkle']],
  ['birthday', 'birthday-gold', 'Milestone gold', ['#ffd700', '#ffffff', '#000000'], ['glitter', 'fireworks', 'twinkle']],
  ['romantic', 'romantic-candle', 'Candlelight', ['#ff8a2a', '#ff5a10', '#ffb060'], ['candle', 'breathe', 'fade'], 'fire'],
  ['romantic', 'romantic-roses', 'Red roses', ['#ff0020', '#ff4060', '#a00010'], ['breathe', 'twinkle', 'heartbeat', 'shimmer']],
  ['romantic', 'romantic-moonlight', 'Moonlight', ['#4060ff', '#a0b0ff', '#ffffff'], ['breathe', 'twinkle', 'shimmer']],
  ['romantic', 'romantic-rosegold', 'Rose gold', ['#ffb09a', '#ff8080', '#ffd8c0'], ['glitter', 'fade', 'breathe']],
  ['wedding', 'wedding', 'Elegant ivory', ['#fff0dc', '#ffd7a0', '#ffffff'], ['twinkle', 'breathe', 'glitter', 'solid']],
  ['wedding', 'wedding-blush', 'Blush & gold', ['#ffb0c0', '#ffd700', '#ffffff'], ['twinkle', 'glitter', 'fade']],
  ['wedding', 'wedding-blue', 'Something blue', ['#ffffff', '#80b0ff', '#2050ff'], ['twinkle', 'shimmer', 'breathe']],
  ['baby', 'gender-boy', "It's a boy!", ['#0078ff', '#96c8ff', '#ffffff'], ['fireworks', 'twinkle', 'popcorn', 'wipe']],
  ['baby', 'gender-girl', "It's a girl!", ['#ff50a0', '#ffb4d2', '#ffffff'], ['fireworks', 'twinkle', 'popcorn', 'wipe']],
  ['baby', 'baby-shower', 'Baby shower pastels', ['#ffd0e0', '#c0e0ff', '#fff6b0'], ['breathe', 'twinkle', 'shimmer']],
  ['graduation', 'grad-gold', 'Gold & black', ['#ffc000', '#ffffff', '#000000'], ['fireworks', 'chase', 'glitter', 'celebrate']],
  ['graduation', 'grad-silver', 'Silver & blue', ['#c0d0ff', '#0040ff', '#ffffff'], ['fireworks', 'chase', 'glitter']],
  ['everyday', 'cozy', 'Cozy warm white', ['#ffa03c', '#ff781e', '#ffbe6e'], ['candle', 'solid', 'breathe']],
  ['everyday', 'everyday-movie', 'Movie night', ['#200080', '#4000ff', '#000040'], ['breathe', 'shimmer', 'solid']],
  ['everyday', 'everyday-spa', 'Spa calm', ['#00c0a0', '#60ffe0', '#ffffff'], ['ocean', 'breathe', 'fade']],
  ['everyday', 'everyday-welcome', 'Welcome home', ['#ffc080', '#ffffff', '#ffe0b0'], ['wipe', 'solid', 'twinkle']],
  ['everyday', 'everyday-bright', 'Bright white', ['#ffffff', '#ffffff', '#ffffff'], ['solid']],
];

// Sports teams: name, colors. Colors are approximate official team colors.
const TEAMS = {
  nfl: [['Arizona Cardinals', '#97233F', '#FFB612', '#000000'], ['Atlanta Falcons', '#A71930', '#A5ACAF', '#000000'], ['Baltimore Ravens', '#241773', '#9E7C0C', '#000000'],
    ['Buffalo Bills', '#00338D', '#C60C30', '#FFFFFF'], ['Carolina Panthers', '#0085CA', '#BFC0BF', '#101820'], ['Chicago Bears', '#0B162A', '#C83803', '#FFFFFF'],
    ['Cincinnati Bengals', '#FB4F14', '#000000', '#FFFFFF'], ['Cleveland Browns', '#FF3C00', '#311D00', '#FFFFFF'], ['Dallas Cowboys', '#003594', '#869397', '#FFFFFF'],
    ['Denver Broncos', '#FB4F14', '#002244', '#FFFFFF'], ['Detroit Lions', '#0076B6', '#B0B7BC', '#FFFFFF'], ['Green Bay Packers', '#203731', '#FFB612', '#FFFFFF'],
    ['Houston Texans', '#03202F', '#A71930', '#FFFFFF'], ['Indianapolis Colts', '#002C5F', '#A2AAAD', '#FFFFFF'], ['Jacksonville Jaguars', '#006778', '#D7A22A', '#101820'],
    ['Kansas City Chiefs', '#E31837', '#FFB81C', '#FFFFFF'], ['Las Vegas Raiders', '#A5ACAF', '#000000', '#FFFFFF'], ['Los Angeles Chargers', '#0080C6', '#FFC20E', '#FFFFFF'],
    ['Los Angeles Rams', '#003594', '#FFA300', '#FFFFFF'], ['Miami Dolphins', '#008E97', '#FC4C02', '#FFFFFF'], ['Minnesota Vikings', '#4F2683', '#FFC62F', '#FFFFFF'],
    ['New England Patriots', '#002244', '#C60C30', '#B0B7BC'], ['New Orleans Saints', '#D3BC8D', '#101820', '#FFFFFF'], ['New York Giants', '#0B2265', '#A71930', '#FFFFFF'],
    ['New York Jets', '#125740', '#FFFFFF', '#000000'], ['Philadelphia Eagles', '#004C54', '#A5ACAF', '#FFFFFF'], ['Pittsburgh Steelers', '#FFB612', '#101820', '#FFFFFF'],
    ['San Francisco 49ers', '#AA0000', '#B3995D', '#FFFFFF'], ['Seattle Seahawks', '#002244', '#69BE28', '#A5ACAF'], ['Tampa Bay Buccaneers', '#D50A0A', '#FF7900', '#34302B'],
    ['Tennessee Titans', '#0C2340', '#4B92DB', '#C8102E'], ['Washington Commanders', '#5A1414', '#FFB612', '#FFFFFF']],
  nba: [['Atlanta Hawks', '#E03A3E', '#C1D32F', '#FFFFFF'], ['Boston Celtics', '#007A33', '#BA9653', '#FFFFFF'], ['Brooklyn Nets', '#FFFFFF', '#000000', '#777D84'],
    ['Charlotte Hornets', '#1D1160', '#00788C', '#A1A1A4'], ['Chicago Bulls', '#CE1141', '#000000', '#FFFFFF'], ['Cleveland Cavaliers', '#860038', '#FDBB30', '#041E42'],
    ['Dallas Mavericks', '#00538C', '#B8C4CA', '#002B5E'], ['Denver Nuggets', '#0E2240', '#FEC524', '#8B2131'], ['Detroit Pistons', '#C8102E', '#1D42BA', '#FFFFFF'],
    ['Golden State Warriors', '#1D428A', '#FFC72C', '#FFFFFF'], ['Houston Rockets', '#CE1141', '#C4CED4', '#000000'], ['Indiana Pacers', '#002D62', '#FDBB30', '#BEC0C2'],
    ['LA Clippers', '#C8102E', '#1D428A', '#FFFFFF'], ['Los Angeles Lakers', '#552583', '#FDB927', '#FFFFFF'], ['Memphis Grizzlies', '#5D76A9', '#12173F', '#F5B112'],
    ['Miami Heat', '#98002E', '#F9A01B', '#000000'], ['Milwaukee Bucks', '#00471B', '#EEE1C6', '#0077C0'], ['Minnesota Timberwolves', '#0C2340', '#236192', '#78BE20'],
    ['New Orleans Pelicans', '#0C2340', '#C8102E', '#85714D'], ['New York Knicks', '#006BB6', '#F58426', '#FFFFFF'], ['Oklahoma City Thunder', '#007AC1', '#EF3B24', '#FDBB30'],
    ['Orlando Magic', '#0077C0', '#C4CED4', '#000000'], ['Philadelphia 76ers', '#006BB6', '#ED174C', '#FFFFFF'], ['Phoenix Suns', '#1D1160', '#E56020', '#F9AD1B'],
    ['Portland Trail Blazers', '#E03A3E', '#000000', '#FFFFFF'], ['Sacramento Kings', '#5A2D81', '#63727A', '#FFFFFF'], ['San Antonio Spurs', '#C4CED4', '#000000', '#FFFFFF'],
    ['Toronto Raptors', '#CE1141', '#000000', '#A1A1A4'], ['Utah Jazz', '#002B5C', '#F9A01B', '#00471B'], ['Washington Wizards', '#002B5C', '#E31837', '#C4CED4']],
  mlb: [['Arizona Diamondbacks', '#A71930', '#E3D4AD', '#000000'], ['Atlanta Braves', '#CE1141', '#13274F', '#FFFFFF'], ['Baltimore Orioles', '#DF4601', '#000000', '#FFFFFF'],
    ['Boston Red Sox', '#BD3039', '#0C2340', '#FFFFFF'], ['Chicago Cubs', '#0E3386', '#CC3433', '#FFFFFF'], ['Chicago White Sox', '#C4CED4', '#27251F', '#FFFFFF'],
    ['Cincinnati Reds', '#C6011F', '#000000', '#FFFFFF'], ['Cleveland Guardians', '#00385D', '#E50022', '#FFFFFF'], ['Colorado Rockies', '#33006F', '#C4CED4', '#000000'],
    ['Detroit Tigers', '#0C2340', '#FA4616', '#FFFFFF'], ['Houston Astros', '#002D62', '#EB6E1F', '#FFFFFF'], ['Kansas City Royals', '#004687', '#BD9B60', '#FFFFFF'],
    ['Los Angeles Angels', '#BA0021', '#003263', '#C4CED4'], ['Los Angeles Dodgers', '#005A9C', '#FFFFFF', '#EF3E42'], ['Miami Marlins', '#00A3E0', '#EF3340', '#000000'],
    ['Milwaukee Brewers', '#12284B', '#FFC52F', '#FFFFFF'], ['Minnesota Twins', '#002B5C', '#D31145', '#FFFFFF'], ['New York Mets', '#002D72', '#FF5910', '#FFFFFF'],
    ['New York Yankees', '#003087', '#FFFFFF', '#C4CED4'], ['Athletics', '#003831', '#EFB21E', '#FFFFFF'], ['Philadelphia Phillies', '#E81828', '#002D72', '#FFFFFF'],
    ['Pittsburgh Pirates', '#FDB827', '#27251F', '#FFFFFF'], ['San Diego Padres', '#2F241D', '#FFC425', '#FFFFFF'], ['San Francisco Giants', '#FD5A1E', '#27251F', '#FFFFFF'],
    ['Seattle Mariners', '#0C2C56', '#005C5C', '#C4CED4'], ['St. Louis Cardinals', '#C41E3A', '#0C2340', '#FEDB00'], ['Tampa Bay Rays', '#092C5C', '#8FBCE6', '#F5D130'],
    ['Texas Rangers', '#003278', '#C0111F', '#FFFFFF'], ['Toronto Blue Jays', '#134A8E', '#E8291C', '#FFFFFF'], ['Washington Nationals', '#AB0003', '#14225A', '#FFFFFF']],
  nhl: [['Anaheim Ducks', '#F47A38', '#B9975B', '#000000'], ['Boston Bruins', '#FFB81C', '#000000', '#FFFFFF'], ['Buffalo Sabres', '#003087', '#FFB81C', '#FFFFFF'],
    ['Calgary Flames', '#C8102E', '#F1BE48', '#FFFFFF'], ['Carolina Hurricanes', '#CE1126', '#A4A9AD', '#000000'], ['Chicago Blackhawks', '#CF0A2C', '#000000', '#FFFFFF'],
    ['Colorado Avalanche', '#6F263D', '#236192', '#A2AAAD'], ['Columbus Blue Jackets', '#002654', '#CE1126', '#FFFFFF'], ['Dallas Stars', '#006847', '#8F8F8C', '#FFFFFF'],
    ['Detroit Red Wings', '#CE1126', '#FFFFFF', '#CE1126'], ['Edmonton Oilers', '#041E42', '#FF4C00', '#FFFFFF'], ['Florida Panthers', '#C8102E', '#041E42', '#B9975B'],
    ['Los Angeles Kings', '#A2AAAD', '#111111', '#FFFFFF'], ['Minnesota Wild', '#154734', '#A6192E', '#DDCBA4'], ['Montreal Canadiens', '#AF1E2D', '#192168', '#FFFFFF'],
    ['Nashville Predators', '#FFB81C', '#041E42', '#FFFFFF'], ['New Jersey Devils', '#CE1126', '#000000', '#FFFFFF'], ['New York Islanders', '#00539B', '#F47D30', '#FFFFFF'],
    ['New York Rangers', '#0038A8', '#CE1126', '#FFFFFF'], ['Ottawa Senators', '#DA1A32', '#B79257', '#000000'], ['Philadelphia Flyers', '#F74902', '#000000', '#FFFFFF'],
    ['Pittsburgh Penguins', '#FCB514', '#000000', '#FFFFFF'], ['San Jose Sharks', '#006D75', '#EA7200', '#000000'], ['Seattle Kraken', '#001628', '#99D9D9', '#E9072B'],
    ['St. Louis Blues', '#002F87', '#FCB514', '#FFFFFF'], ['Tampa Bay Lightning', '#002868', '#FFFFFF', '#002868'], ['Toronto Maple Leafs', '#00205B', '#FFFFFF', '#00205B'],
    ['Utah Mammoth', '#6CACE4', '#000000', '#FFFFFF'], ['Vancouver Canucks', '#00205B', '#00843D', '#FFFFFF'], ['Vegas Golden Knights', '#B4975A', '#333F42', '#C8102E'],
    ['Washington Capitals', '#C8102E', '#041E42', '#FFFFFF'], ['Winnipeg Jets', '#041E42', '#004C97', '#AC162C']],
  college: [['Alabama', '#9E1B32', '#FFFFFF', '#828A8F'], ['Arkansas', '#9D2235', '#FFFFFF', '#000000'], ['Auburn', '#0C2340', '#E87722', '#FFFFFF'],
    ['Clemson', '#F56600', '#522D80', '#FFFFFF'], ['Duke', '#003087', '#FFFFFF', '#003087'], ['Florida', '#0021A5', '#FA4616', '#FFFFFF'],
    ['Florida State', '#782F40', '#CEB888', '#FFFFFF'], ['Georgia', '#BA0C2F', '#000000', '#FFFFFF'], ['Iowa', '#FFCD00', '#000000', '#FFFFFF'],
    ['Kansas', '#0051BA', '#E8000D', '#FFFFFF'], ['Kentucky', '#0033A0', '#FFFFFF', '#0033A0'], ['LSU', '#461D7C', '#FDD023', '#FFFFFF'],
    ['Miami', '#F47321', '#005030', '#FFFFFF'], ['Michigan', '#00274C', '#FFCB05', '#FFFFFF'], ['Missouri', '#F1B82D', '#000000', '#FFFFFF'],
    ['Nebraska', '#E41C38', '#FFFFFF', '#E41C38'], ['North Carolina', '#7BAFD4', '#FFFFFF', '#13294B'], ['Notre Dame', '#0C2340', '#C99700', '#FFFFFF'],
    ['Ohio State', '#BB0000', '#666666', '#FFFFFF'], ['Oklahoma', '#841617', '#FDF9D8', '#FFFFFF'], ['Ole Miss', '#CE1126', '#14213D', '#FFFFFF'],
    ['Oregon', '#154733', '#FEE123', '#FFFFFF'], ['Penn State', '#041E42', '#FFFFFF', '#041E42'], ['Purdue', '#CEB888', '#000000', '#FFFFFF'],
    ['Tennessee', '#FF8200', '#FFFFFF', '#FF8200'], ['Texas', '#BF5700', '#FFFFFF', '#BF5700'], ['Texas A&M', '#500000', '#FFFFFF', '#500000'],
    ['USC', '#990000', '#FFC72C', '#FFFFFF'], ['Virginia Tech', '#630031', '#CF4420', '#FFFFFF'], ['Wisconsin', '#C5050C', '#FFFFFF', '#C5050C']],
};


// ---------- Holiday effects pack (2.17.0) ----------
// Extra looks for the existing color choices. All of them are marked "New" in the Themes browser. Each one also has a
// version for permanent/soffit pucks (see public/lookseg.js): pucks are about a foot apart, so smooth effects (noise,
// long comet tails) are swapped for bulb-by-bulb ones and things move slower. `puckOnly` looks are made for pucks.
// order: theme colors for WLED's 3 color slots (null = off). Effects that fade to color 2 get null there.
const K = [0, null, 2];
Object.assign(LOOKS, {
  // Christmas
  fairy: { name: 'Fairy lights', fx: ['Fairytwinkle', 'Fairy', 'Twinklefox'], sx: 70, ix: 120, order: K, puck: { fx: ['Twinklefox', 'Twinkle'], sx: 45, ix: 90, order: null } },
  sleigh: { name: "Santa's sleigh", fx: ['Multi Comet', 'Meteor'], sx: 150, ix: 90, pal: 'Color 1', order: [1, null, 0], dir: 'ltr', puck: { fx: ['Meteor', 'Meteor Smooth'], sx: 90, ix: 70 } },
  presents: { name: 'Stacking presents', fx: ['Tetrix', 'Popcorn'], sx: 120, ix: 40, order: K },
  blinker: { name: 'Old blinker string', fx: ['Railway', 'Chase 2'], sx: 80, ix: 128, pal: 'Colors 1&2', puck: { sx: 55, ix: 60 } },
  grinch: { name: 'The Grinch sneaks by', fx: ['Sinelon', 'Scanner'], sx: 90, ix: 40, pal: 'Color 1', puck: { sx: 55, ix: 20 } },
  bells: { name: 'Jingle bells', fx: ['Ripple', 'Spots Fade'], sx: 100, ix: 140, order: K, puck: { sx: 60, ix: 90 } },
  ornaments: { name: 'Ornaments', fx: ['Spots Fade', 'Spots'], sx: 100, ix: 128, order: K, puck: { sx: 70, ix: 60 } },
  snowball: { name: 'Snowball fight', fx: ['Bouncing Balls', 'Popcorn'], sx: 128, ix: 100, order: K, puck: { sx: 100, ix: 60 } },
  giftwrap: { name: 'Gift wrap', fx: ['Chase', 'Chase 2'], sx: 40, ix: 8, pal: 'Colors 1&2', puckOnly: true },
  // New Year's
  countdown: { name: 'Countdown bar', fx: ['Loading', 'Percent'], sx: 60, ix: 16, pal: 'Color 1', order: [1, 2, 0], dir: 'ltr' },
  flashes: { name: 'Camera flashes', fx: ['Sparkle Dark', 'Sparkle+'], sx: 200, ix: 128, pal: 'Color 1', puck: { sx: 150, ix: 90 } },
  bubbles: { name: 'Champagne bubbles', fx: ['Twinkleup', 'Twinklecat', 'Twinklefox'], sx: 90, ix: 160, order: K, puck: { sx: 60, ix: 110 } },
  rockets: { name: 'Rocket launch', fx: ['Fireworks 1D', 'Fireworks Starburst'], sx: 150, ix: 128, order: K, dir: 'ltr', puck: { sx: 110 } },
  balldrop: { name: 'Ball drop', fx: ['Meteor Smooth', 'Meteor'], sx: 110, ix: 140, pal: 'Color 1', dir: 'rtl', puck: { fx: ['Meteor', 'Meteor Smooth'], sx: 80, ix: 70 } },
  strike: { name: 'Midnight strike', fx: ['Chase Flash', 'Sparkle Dark'], sx: 60, ix: 128, order: [1, 0, 2], puckOnly: true },
  // Halloween
  bats: { name: 'Bats', fx: ['Chunchun', 'Juggle'], sx: 140, ix: 100, order: K, puck: { sx: 100, ix: 160 } },
  ghosts: { name: 'Ghosts drifting', fx: ['Dancing Shadows', 'Twinklefox'], sx: 60, ix: 128, puck: { fx: ['Twinklefox', 'Twinkle'], sx: 35, ix: 70 } },
  cauldron: { name: 'Bubbling cauldron', fx: ['Fill Noise', 'Noise 1', 'Colorwaves'], sx: 80, ix: 128, puck: { fx: ['Candle Multi', 'Candle'], sx: 110, ix: 220 } },
  march: { name: 'Trick-or-treat march', fx: ['Chase 3', 'Chase 2'], sx: 120, ix: 32, pal: 'Color 1', order: [0, 1, 1], dir: 'ltr', puck: { sx: 60, ix: 16 } },
  watcher: { name: 'The watcher', fx: ['Scanner', 'Sinelon'], sx: 60, ix: 128, pal: 'Color 1', order: K, puck: { sx: 40, ix: 60 } },
  fog: { name: 'Creeping fog', fx: ['Phased', 'Breathe'], sx: 50, ix: 128, puck: { fx: ['Railway', 'Breathe'], sx: 40, ix: 128, pal: 'Colors 1&2' } },
  pumpkins: { name: 'Pumpkin patch', fx: ['Chase 3', 'Chase 2'], sx: 0, ix: 0, pal: 'Color 1', order: [0, 1, 1], dir: 'ltr', puckOnly: true },
  windows: { name: 'Haunted windows', fx: ['Twinklefox', 'Twinkle'], sx: 50, ix: 60, pal: 'Color 1', order: [0, null, 0], puckOnly: true },
  // For the other holidays and Game day
  ripples: { name: 'Ripples', fx: ['Ripple', 'Spots Fade'], sx: 90, ix: 120, order: K, puck: { sx: 60, ix: 80 } },
  swirl: { name: 'Color swirl', fx: ['Fill Noise', 'Colorwaves'], sx: 70, ix: 128, puck: { fx: ['Candle Multi', 'Candle'], sx: 90, ix: 200 } },
  rise: { name: 'Rising sparkles', fx: ['Twinkleup', 'Twinklefox'], sx: 80, ix: 140, order: K, puck: { sx: 55, ix: 100 } },
  comets: { name: 'Comets', fx: ['Multi Comet', 'Meteor'], sx: 140, ix: 90, order: K, dir: 'ltr', puck: { fx: ['Meteor', 'Meteor Smooth'], sx: 90, ix: 70, order: null } },
  spots: { name: 'Glowing spots', fx: ['Spots Fade', 'Spots'], sx: 90, ix: 128, order: K, puck: { sx: 60, ix: 60 } },
  teammarch: { name: 'Team march', fx: ['Chase 2', 'Running'], sx: 100, ix: 60, dir: 'ltr', puck: { sx: 60, ix: 30 } },
});
const PACK_LOOKS = Object.keys(LOOKS).slice(Object.keys(LOOKS).indexOf('fairy'));
for (const k of PACK_LOOKS) LOOKS[k].isNew = true;
L.sports.push('teammarch', 'rockets', 'comets', 'blinker'); // "Game day" looks for every team

// New color choices.
T.push(
  ['halloween', 'halloween-ghostly', 'Ghostly', ['#f0f0ff', '#b090ff', '#4020a0'], ['ghosts', 'fog', 'march', 'windows', 'twinkle', 'breathe'], 'sparkle', true],
  ['halloween', 'halloween-slime', 'Toxic slime', ['#80ff00', '#d0ff20', '#000000'], ['cauldron', 'bats', 'drip', 'fog', 'pumpkins'], 'plasma', true],
);
// Which pack looks each existing theme gets (added after its own looks).
const PACK = {
  // Christmas
  christmas: ['fairy', 'presents', 'blinker', 'giftwrap'],
  'xmas-candycane': ['blinker', 'giftwrap'],
  'xmas-warmwhite': ['fairy'],
  'xmas-icy': ['sleigh', 'bells', 'snowball'],
  'xmas-multi': ['fairy', 'presents', 'ornaments'],
  'xmas-northpole': ['sleigh'],
  'xmas-grinch': ['grinch', 'blinker'],
  'xmas-silentnight': ['fairy', 'bells'],
  'xmas-gingerbread': ['presents'],
  // New Year's
  newyear: ['flashes', 'rockets', 'balldrop', 'popcorn', 'pulse'],
  'newyear-midnight': ['countdown', 'rockets', 'balldrop', 'strike', 'popcorn', 'pulse'],
  'newyear-champagne': ['bubbles', 'rockets', 'popcorn', 'pulse'],
  // Halloween
  halloween: ['bats', 'march', 'pumpkins'],
  'halloween-haunted': ['ghosts', 'fog', 'windows'],
  'halloween-candycorn': ['march', 'pumpkins'],
  'halloween-bloodmoon': ['bats', 'watcher'],
  'halloween-jackolantern': ['windows'],
  'halloween-witch': ['ghosts', 'cauldron'],
  // Other holidays
  valentines: ['fairy', 'ripples', 'blinker'],
  'valentines-potion': ['swirl', 'rise'],
  'valentines-rosegold': ['fairy', 'spots'],
  stpatricks: ['blinker', 'spots', 'fairy'],
  'stpatricks-irish': ['teammarch', 'comets'],
  'stpatricks-gold': ['rise', 'spots'],
  easter: ['spots', 'fairy', 'rise'],
  'easter-spring': ['ripples', 'spots'],
  july4: ['rockets', 'comets', 'blinker'],
  'july4-finale': ['rockets', 'flashes'],
  'july4-sparkler': ['flashes', 'rise'],
  thanksgiving: ['swirl', 'spots', 'fairy'],
  'thanksgiving-pumpkin': ['fairy', 'blinker'],
  hanukkah: ['fairy', 'ripples', 'rise'],
  'hanukkah-menorah': ['blinker'],
  'hanukkah-silver': ['ripples', 'flashes'],
};
// Ready-made nights: one scene that changes look every few minutes. Steps are [theme id, look id].
const NIGHTS = [
  { id: 'night-christmas', cat: 'christmas', name: 'Christmas night', icon: '🎄', minutes: 5, steps: [['christmas', 'fairy'], ['xmas-northpole', 'sleigh'], ['christmas', 'presents'], ['xmas-candycane', 'candycane'], ['xmas-silentnight', 'bells'], ['xmas-multi', 'twinkle'], ['xmas-grinch', 'grinch']] },
  { id: 'night-newyear', cat: 'newyear', name: "New Year's Eve night", icon: '🎆', minutes: 5, steps: [['newyear', 'flashes'], ['newyear-champagne', 'bubbles'], ['newyear-midnight', 'countdown'], ['newyear', 'rockets'], ['newyear-midnight', 'balldrop'], ['newyear', 'popcorn']] },
  { id: 'night-halloween', cat: 'halloween', name: 'Halloween night', icon: '🎃', minutes: 5, steps: [['halloween', 'bats'], ['halloween-haunted', 'ghosts'], ['halloween', 'march'], ['halloween-bloodmoon', 'watcher'], ['halloween-witch', 'cauldron'], ['halloween', 'eyes'], ['halloween-haunted', 'lightning']] },
];

// ---------- building the catalog ----------
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const hex = c => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
// LED-friendly: near-black stays off (it shows as gaps, like on a jersey), dark colors are brightened keeping their hue.
function ledColor(c) {
  const m = Math.max(...c);
  if (m < 40) return [0, 0, 0];
  if (m >= 200) return c;
  const k = 230 / m;
  return c.map(v => Math.min(255, Math.round(v * k)));
}
const slug = s => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function build() {
  const themes = T.map(([cat, id, name, cols, looks, show, isNew]) => ({ id, cat, name, hex: cols, colors: cols.map(rgb).map(ledColor), looks: [...new Set([...looks, ...(PACK[id] || [])])], show: show || CATS.find(c => c.id === cat).show, ...(isNew ? { isNew: true } : {}) }));
  for (const [league, list] of Object.entries(TEAMS)) {
    for (const [name, ...cols] of list) {
      themes.push({ id: `${league}-${slug(name)}`, cat: league, name, hex: cols, colors: cols.map(rgb).map(ledColor), looks: L.sports, show: 'diagonal-stripes', team: true });
    }
  }
  return themes;
}
const THEMES = build();

const segFor = require('../public/lookseg').segFor;

module.exports = { LOOKS, CATS, GROUPS, THEMES, NIGHTS, PACK_LOOKS, segFor, ledColor, hex, rgb };
