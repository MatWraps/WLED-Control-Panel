// Optional password for the panel, for when it is reachable from outside the home network (e.g. over Tailscale).
// HTTP Basic auth: the browser asks once and remembers it. Modes:
//   remote - only ask when the visitor is not on the local network (private LAN addresses skip the prompt)
//   always - ask everyone
// Passwords are stored as scrypt hashes in config.json (settings.auth). WLED_PANEL_PASSWORD sets one from the env.
const crypto = require('crypto');
const os = require('os');
const store = require('./store');

const fails = new Map(); // ip -> { n, until }

function hash(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(String(pw), salt, 32).toString('hex') };
}
function config() {
  if (process.env.WLED_PANEL_PASSWORD) return { enabled: true, mode: process.env.WLED_PANEL_AUTH_MODE === 'always' ? 'always' : 'remote', user: process.env.WLED_PANEL_USER || 'admin', env: true };
  const a = store.get().settings?.auth;
  return a?.enabled && a.hash ? a : { enabled: false, mode: 'remote', user: 'admin' };
}
function cleanIp(ip) { return String(ip || '').replace(/^::ffff:/, ''); }
function isLocal(ip) {
  ip = cleanIp(ip);
  if (ip === '::1' || ip.startsWith('127.') || ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) return true;
  const m = ip.match(/^172\.(\d+)\./); if (m && +m[1] >= 16 && +m[1] <= 31) return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(ip) || /^fe80:/i.test(ip)) return !/^fd7a:115c:a1e0:/i.test(ip); // Tailscale's IPv6 range counts as remote
  return false; // includes Tailscale 100.64.0.0/10 and the internet
}
function checkPassword(user, pw) {
  const c = config();
  if (c.env) return user === c.user && safeEq(pw, process.env.WLED_PANEL_PASSWORD);
  if (user !== c.user) return false;
  const h = hash(pw, c.salt).hash;
  return crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(c.hash, 'hex'));
}
function safeEq(a, b) { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); }

// Returns true if the request may go on; otherwise it has answered.
function gate(req, res) {
  const c = config();
  if (!c.enabled) return true;
  const ip = cleanIp(req.socket.remoteAddress);
  if (ip === '172.30.32.2' && req.headers['x-ingress-path']) return true; // Home Assistant ingress: HA already logged you in
  if (c.mode !== 'always' && isLocal(ip) && !req.headers['x-forwarded-for']) return true;
  const f = fails.get(ip);
  if (f && f.until > Date.now()) { res.writeHead(429, { 'Content-Type': 'text/plain', 'Retry-After': '300' }); res.end('Too many wrong passwords. Try again in a few minutes.'); return false; }
  const m = String(req.headers.authorization || '').match(/^Basic (.+)$/);
  if (m) {
    const [user, ...rest] = Buffer.from(m[1], 'base64').toString().split(':');
    if (checkPassword(user, rest.join(':'))) { fails.delete(ip); return true; }
    const n = (f?.n || 0) + 1;
    fails.set(ip, { n, until: n >= 8 ? Date.now() + 5 * 60e3 : 0 });
  }
  res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="WLED Panel", charset="UTF-8"', 'Content-Type': 'text/plain' });
  res.end('Password required');
  return false;
}

function status(req) {
  const c = config();
  const addrs = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) for (const a of list || []) {
    if (a.family !== 'IPv4' || a.internal) continue;
    const ts = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a.address) || /tailscale/i.test(name);
    addrs.push({ iface: name, address: a.address, tailscale: ts });
  }
  return { enabled: !!c.enabled, mode: c.mode, user: c.user, fromEnv: !!c.env, you: { ip: cleanIp(req.socket.remoteAddress), local: isLocal(req.socket.remoteAddress) }, addresses: addrs, port: Number(process.env.PORT || 8790) };
}

function set({ enabled, user, password, mode }) {
  if (config().env) throw new Error('The password is set by WLED_PANEL_PASSWORD on the server; change it there');
  const s = store.get().settings;
  const cur = s.auth || {};
  if (enabled === false) { s.auth = { ...cur, enabled: false }; store.save(); return; }
  const next = { ...cur, enabled: true, user: String(user || cur.user || 'admin').trim().slice(0, 40) || 'admin', mode: mode === 'always' ? 'always' : 'remote' };
  if (password) {
    if (String(password).length < 8) throw new Error('Use at least 8 characters');
    Object.assign(next, hash(password));
  }
  if (!next.hash) throw new Error('Set a password');
  s.auth = next;
  store.save();
}

module.exports = { gate, status, set, isLocal, hash, checkPassword };
