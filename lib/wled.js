// Thin client for the WLED JSON API (https://kno.wled.ge/interfaces/json-api/).
const DEFAULT_TIMEOUT = 2500;

function base(ip) {
  return ip.startsWith('http') ? ip.replace(/\/$/, '') : `http://${ip}`;
}

// WLED answers 503 ("busy") when another JSON request holds its single JSON buffer, which happens easily when
// several requests arrive at once. Wait a moment and try again instead of failing.
async function request(ip, path, { method = 'GET', body, timeout = DEFAULT_TIMEOUT, retries = 3 } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(base(ip) + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout),
    });
    if (res.status === 503 && attempt < retries) { await res.arrayBuffer().catch(() => {}); await new Promise(r => setTimeout(r, 150 + attempt * 250)); continue; }
    if (!res.ok) throw new Error(`${ip}${path} -> HTTP ${res.status}${res.status === 503 ? ' (controller busy)' : ''}`);
    return res.json();
  }
}

/** Returns /json/info if the host looks like WLED, else null. */
async function probe(ip, timeout = 900) {
  try {
    const info = await request(ip, '/json/info', { timeout });
    if (info && typeof info === 'object' && info.ver && info.leds) return info;
  } catch { /* not WLED or offline */ }
  return null;
}

/** Full snapshot: state, info, effects, palettes. */
function getAll(ip) { return request(ip, '/json'); }

/** POST a partial state; returns the new full state (v:true). */
function setState(ip, state) { return request(ip, '/json/state', { method: 'POST', body: { ...state, v: true } }); }

// WLED keeps a name in two places, and most people only set one of them:
//  - "Server description" (Config > User Interface) -> info.name, defaults to "WLED"
//  - "mDNS address" (Config > WiFi Setup)           -> cfg.id.mdns, e.g. "wled-roofline", also the mDNS instance name
const DEFAULT_NAMES = new Set(['wled', 'wled-ap', '']);

function prettyMdns(mdns) {
  if (!mdns) return null;
  let s = String(mdns).replace(/\.local\.?$/i, '').trim();
  if (/^wled[-_]?[0-9a-f]{6}$/i.test(s)) return null;   // auto-generated "wled-1a2b3c": not a real name
  s = s.replace(/^wled[-_ ]+/i, '').replace(/[-_]+/g, ' ').trim();
  if (!s || DEFAULT_NAMES.has(s.toLowerCase())) return null;
  return s.replace(/\b\w/g, c => c.toUpperCase());
}

/** Pick the best display name. */
function pickName(ip, info, mdnsName) {
  const desc = String(info?.name || '').trim();
  if (desc && !DEFAULT_NAMES.has(desc.toLowerCase())) return desc;
  return prettyMdns(mdnsName) || `WLED ${ip}`;
}

/** Reads cfg.id.mdns (may fail if the settings are PIN-protected). */
async function mdnsNameOf(ip) {
  try { return (await request(ip, '/json/cfg', { timeout: 2500 }))?.id?.mdns || null; } catch { return null; }
}

/** Build a device record from /json/info (+ the mDNS name when known). */
function deviceFromInfo(ip, info, source, mdnsName) {
  return {
    ip,
    mac: info.mac || undefined,
    name: pickName(ip, info, mdnsName),
    description: info.name,
    mdnsName: mdnsName || undefined,
    version: info.ver,
    ledCount: info.leds?.count,
    rgbw: !!info.leds?.rgbw,
    arch: info.arch,
    ddpPort: info.ddpPort || undefined,
    source,
    lastSeen: Date.now(),
    online: true,
  };
}

/** Probe + name lookup in one go. */
async function describe(ip, info, source, mdnsHint) {
  const needsMdns = DEFAULT_NAMES.has(String(info.name || '').trim().toLowerCase());
  const mdns = (needsMdns ? await mdnsNameOf(ip) : null) || mdnsHint || null;
  return deviceFromInfo(ip, info, source, mdns);
}

module.exports = { request, probe, getAll, setState, deviceFromInfo, describe, pickName, prettyMdns, mdnsNameOf };
