// In-app updates: checks GitHub Releases for a newer panel and, for the installed app
// (Windows, Mac, Linux / Raspberry Pi), downloads and installs it in one click.
// Home Assistant, Docker and source installs get a notice that points to the right place.
//
// Every download is checked against the SHA256SUMS file published with the same release.
// Overrides (mostly for tests): WLED_PANEL_UPDATE_API (releases API base),
// WLED_PANEL_INSTALL (force the install kind), WLED_PANEL_UPDATE_CHECK=0 (no automatic checks).
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const store = require('./store');

const REPO = 'MatWraps/WLED-Control-Panel';
const API = (process.env.WLED_PANEL_UPDATE_API || `https://api.github.com/repos/${REPO}`).replace(/\/$/, '');
const RELEASES_PAGE = `https://github.com/${REPO}/releases`;
const APP_DIR = path.join(__dirname, '..'); // the folder holding server.js
const CHECK_EVERY = 12 * 3600e3;
const VERSION = () => require('../package.json').version;
// Home Assistant names a store add-on <first 8 hex of sha1(lowercased repository URL)>_<slug>.
const HA_SLUG = crypto.createHash('sha1').update('https://github.com/matwraps/wled-control-panel').digest('hex').slice(0, 8) + '_wled_control_panel';

let latest = null;      // last good check: { version, name, notes, url, publishedAt, assets, checkedAt }
let lastError = null;   // why the last check failed, in plain words
let lastErrorAt = 0;
let checking = null;
let job = { state: 'idle' }; // idle | downloading | verifying | installing | restarting | error
let timer = null;

// ---------- Versions ----------
function parseVer(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(String(v || '').trim());
  return m ? { n: [+m[1], +m[2], +m[3]], pre: m[4] || '' } : null;
}
function compare(a, b) { // >0 when a is newer than b
  const x = parseVer(a), y = parseVer(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x.n[i] !== y.n[i]) return x.n[i] - y.n[i];
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1; // 2.6.0 is newer than 2.6.0-beta
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

// ---------- How this copy was installed ----------
function installInfo() {
  const forced = process.env.WLED_PANEL_INSTALL;
  const packaged = process.env.WLED_PANEL_APP === '1';
  let kind;
  if (forced) kind = forced;
  else if (packaged && process.platform === 'win32') kind = 'windows';
  else if (packaged && process.platform === 'darwin') kind = 'mac';
  else if (packaged && process.platform === 'linux') kind = 'linux';
  else if (fs.existsSync('/.dockerenv') || fs.existsSync('/run/.containerenv')) kind = 'docker';
  else if (fs.existsSync(path.join(APP_DIR, '.git'))) kind = 'git';
  else kind = 'source';

  const info = { kind, canApply: false, why: '' };
  const arch = process.arch;
  if (kind === 'windows') {
    info.root = path.resolve(APP_DIR, '..');
    if (arch !== 'x64' && arch !== 'arm64') info.why = 'This kind of Windows PC has no ready-made download.';
    else info.canApply = true;
  } else if (kind === 'mac') {
    info.root = path.resolve(APP_DIR, '..', '..', '..'); // .../WLED Panel.app
    info.flavor = arch === 'arm64' ? 'apple-silicon' : 'intel';
    if (!/\.app$/.test(info.root)) info.why = 'The panel is not running from WLED Panel.app.';
    else if (/AppTranslocation/.test(info.root)) info.why = 'Move WLED Panel to your Applications folder first, then open it from there. Mac runs apps from Downloads in a locked copy that cannot be updated.';
    else if (!writable(path.dirname(info.root)) || !writable(info.root)) info.why = `This Mac account cannot change ${info.root}. Sign in as an administrator, or download the new version yourself.`;
    else info.canApply = true;
  } else if (kind === 'linux') {
    info.root = path.resolve(APP_DIR, '..'); // holds node, app/, wled-panel, install.sh
    info.flavor = arch === 'arm64' ? 'arm64' : arch === 'x64' ? 'x64' : null;
    info.service = !!process.env.INVOCATION_ID; // started by systemd (install.sh --service)
    if (!info.flavor) info.why = `There is no ready-made download for this processor (${arch}). Use the Docker or source install instead.`;
    else if (!fs.existsSync(path.join(info.root, 'node')) || !fs.existsSync(path.join(info.root, 'wled-panel'))) info.why = 'The panel files are not laid out like the Linux download, so it cannot update itself.';
    else if (!writable(info.root)) info.why = `This user cannot change ${info.root}.`;
    else info.canApply = true;
  } else if (kind === 'ha-addon') {
    info.haSlug = HA_SLUG;
  }
  return info;
}
function writable(p) { try { fs.accessSync(p, fs.constants.W_OK); return true; } catch { return false; } }

function assetName(info, v) {
  if (info.kind === 'windows') return `WLED-Panel-Setup-${v}.exe`;
  if (info.kind === 'mac') return `WLED-Panel-${v}-mac-${info.flavor}.zip`;
  if (info.kind === 'linux') return `wled-panel-${v}-linux-${info.flavor}.tar.gz`;
  return null;
}

// ---------- HTTP ----------
function get(url, { json = false, toFile = null, onProgress = null, redirects = 5, timeout = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https:') ? https : http;
    const req = lib.get(url, { headers: { 'User-Agent': `WLED-Control-Panel/${VERSION()}`, Accept: json ? 'application/vnd.github+json' : '*/*' }, timeout }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        return resolve(get(new URL(res.headers.location, url).toString(), { json, toFile, onProgress, redirects: redirects - 1, timeout }));
      }
      if (res.statusCode !== 200) {
        res.resume();
        const e = new Error(`HTTP ${res.statusCode}`); e.status = res.statusCode;
        e.rateLimited = res.statusCode === 403 && res.headers['x-ratelimit-remaining'] === '0';
        return reject(e);
      }
      if (toFile) {
        const total = Number(res.headers['content-length']) || 0;
        const hash = crypto.createHash('sha256');
        const out = fs.createWriteStream(toFile);
        let got = 0;
        res.on('data', c => { got += c.length; hash.update(c); if (onProgress) onProgress(got, total); });
        res.pipe(out);
        out.on('finish', () => resolve({ sha256: hash.digest('hex'), bytes: got }));
        out.on('error', reject);
        res.on('error', reject);
        return;
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => { body += c; if (body.length > 5e6) req.destroy(new Error('Answer too large')); });
      res.on('end', () => { try { resolve(json ? JSON.parse(body) : body); } catch (e) { reject(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('Timed out')));
    req.on('error', reject);
  });
}

// ---------- Checking ----------
async function check({ force = false } = {}) {
  if (checking) return checking;
  if (!force && latest && Date.now() - latest.checkedAt < CHECK_EVERY / 2) return status();
  checking = (async () => {
    try {
      const r = await get(`${API}/releases/latest`, { json: true });
      latest = {
        version: String(r.tag_name || '').replace(/^v/, ''),
        name: r.name || r.tag_name,
        notes: String(r.body || '').slice(0, 20000),
        url: r.html_url || RELEASES_PAGE,
        publishedAt: r.published_at,
        assets: (r.assets || []).map(a => ({ name: a.name, url: a.browser_download_url, size: a.size })),
        checkedAt: Date.now(),
      };
      lastError = null;
    } catch (e) {
      lastError = e.status === 404 ? 'No releases are visible on GitHub (the repository may be private, or nothing is released yet).'
        : e.rateLimited ? 'GitHub asked to slow down. The panel tries again later.'
        : e.status ? `GitHub answered with an error (${e.status}).`
        : `Could not reach GitHub (${e.code || e.message}). Is this computer online?`;
      lastErrorAt = Date.now();
    } finally { checking = null; }
    return status();
  })();
  return checking;
}

function settings() { return { autoCheck: store.get().settings?.updateCheck !== false && process.env.WLED_PANEL_UPDATE_CHECK !== '0' }; }
function setSettings(body) {
  const s = store.get().settings || (store.get().settings = {});
  if (typeof body.autoCheck === 'boolean') s.updateCheck = body.autoCheck;
  if (typeof body.skip === 'string') s.updateSkip = body.skip;
  store.save();
  return status();
}

function status() {
  const current = VERSION();
  const info = installInfo();
  const available = !!(latest && compare(latest.version, current) > 0);
  const out = {
    current, install: { kind: info.kind, canApply: info.canApply, why: info.why || undefined, service: info.service || undefined, haSlug: info.haSlug },
    available, latest: latest && { version: latest.version, name: latest.name, notes: latest.notes, url: latest.url, publishedAt: latest.publishedAt },
    checkedAt: latest?.checkedAt || null, error: lastError, errorAt: lastError ? lastErrorAt : null,
    skipped: store.get().settings?.updateSkip || null,
    releasesPage: RELEASES_PAGE, job, ...settings(),
  };
  if (available && info.canApply) {
    const want = assetName(info, latest.version);
    if (!latest.assets.some(a => a.name === want)) { out.install.canApply = false; out.install.why = `The ${latest.version} release has no ${want} download yet.`; }
  }
  return out;
}

// ---------- Installing ----------
function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => execFile(cmd, args, { timeout: 120000, ...opts }, (e, so, se) => (e ? reject(new Error(`${cmd}: ${(se || e.message).toString().trim().slice(0, 300)}`)) : resolve(so))));
}
function rmrf(p) { try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* ignore */ } }

// restart(): called once the new files are in place. The server passes a function that closes it and exits.
async function apply({ restart } = {}) {
  if (['downloading', 'verifying', 'installing', 'restarting'].includes(job.state)) throw new Error('An update is already running.');
  await check({ force: true });
  const info = installInfo();
  if (!latest || compare(latest.version, VERSION()) <= 0) throw new Error('You already have the newest version.');
  if (!info.canApply) throw new Error(info.why || 'This install updates from somewhere else. See the notes in the update window.');
  const v = latest.version;
  const name = assetName(info, v);
  const asset = latest.assets.find(a => a.name === name);
  const sums = latest.assets.find(a => a.name === `SHA256SUMS-${v}.txt`);
  if (!asset) throw new Error(`The ${v} release has no ${name} download.`);
  if (!sums) throw new Error(`The ${v} release has no checksum file, so it cannot be checked. Download it yourself from GitHub.`);

  job = { state: 'downloading', version: v, progress: 0 };
  (async () => {
    const dir = path.join(store.DATA_DIR, 'updates');
    try {
      rmrf(dir); fs.mkdirSync(dir, { recursive: true });
      const sumText = await get(sums.url);
      const want = (sumText.split(/\r?\n/).map(l => l.trim().split(/\s+\*?/)).find(p => p[1] === name) || [])[0];
      if (!/^[0-9a-f]{64}$/i.test(want || '')) throw new Error(`The checksum file does not list ${name}.`);
      const file = path.join(dir, name);
      const got = await get(asset.url, { toFile: file, timeout: 60000, onProgress: (n, t) => { job.progress = t ? Math.round((n / t) * 100) : 0; job.bytes = n; } });
      job = { state: 'verifying', version: v };
      if (got.sha256.toLowerCase() !== want.toLowerCase()) throw new Error('The download did not match its checksum, so it was not installed. Try again later.');
      job = { state: 'installing', version: v };
      console.log(`Update: installing ${v} (${name}, checksum OK).`);
      if (info.kind === 'windows') await installWindows(info, file, dir, { download: asset.url, version: v });
      else if (info.kind === 'mac') await installMac(info, file);
      else if (info.kind === 'linux') await installLinux(info, file);
      if (job.state !== 'error') job = { state: 'restarting', version: v };
      if (info.kind !== 'windows' && restart) setTimeout(() => restart(info), 500);
    } catch (e) {
      console.error('Update failed:', e.message);
      job = { state: 'error', version: v, error: e.message };
    }
  })();
  return status();
}

// Windows: run the new installer silently. Windows asks for permission (UAC) on this PC first.
// The installer stops this panel itself, and the helper script starts the panel again afterwards
// (also when the permission is refused, in which case the old version simply keeps running).
//
// The permission box often does not pop up: a request from a background program only makes a
// shield icon flash on the taskbar, and a standard (non-administrator) account must type an
// administrator's password into it. So the helper writes down when the installer was refused or
// failed, and the panel stops waiting after a while. Both end with a direct installer download.
const WIN_SLOW_MS = 60e3;       // after this, the Updates window says where to look for the permission box
const WIN_GIVE_UP_MS = 5 * 60e3; // after this, stop waiting and offer the download instead
let winWatch = null;
function stopWinWatch() { if (winWatch) { clearInterval(winWatch); winWatch = null; } }

function winFail(v, download, error) {
  stopWinWatch();
  console.error('Update failed:', error);
  job = { state: 'error', version: v, error, download };
}

// What the helper wrote in result.txt -> a plain message.
function winResultMessage(text) {
  const t = String(text || '').trim();
  if (/^refused/i.test(t)) {
    return /cancel/i.test(t)
      ? 'Windows did not get permission to install it (the permission box was closed or said No).'
      : `Windows would not start the installer (${t.replace(/^refused\s*/i, '').slice(0, 200)}).`;
  }
  const code = /^exit\s+(-?\d+)/i.exec(t);
  if (code) return `The installer stopped with an error (code ${code[1]}).`;
  return `The installer did not finish (${t.slice(0, 200)}).`;
}

async function installWindows(info, exe, dir, { download, version } = {}) {
  const ps1 = path.join(dir, 'update.ps1');
  const result = path.join(dir, 'result.txt');
  const starter = path.join(info.root, 'WLED Panel.exe');
  const q = s => `'${String(s).replace(/'/g, "''")}'`;
  rmrf(result);
  fs.writeFileSync(ps1, [
    `$result = ${q(result)}`,
    'try {',
    `  $p = Start-Process -FilePath ${q(exe)} -ArgumentList '/S' -Verb RunAs -Wait -PassThru -ErrorAction Stop`,
    '  if ($p -and $p.ExitCode -ne 0) { Set-Content -LiteralPath $result -Value ("exit " + $p.ExitCode) }',
    '} catch { Set-Content -LiteralPath $result -Value ("refused " + $_.Exception.Message) }',
    'Start-Sleep -Seconds 2',
    `Start-Process -FilePath ${q(starter)} -ArgumentList '--no-open'`,
  ].join('\r\n'));
  const c = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', ps1], { detached: true, stdio: 'ignore', windowsHide: true });
  c.on('error', e => winFail(version, download, `Could not start the installer (${e.message}).`));
  c.unref();

  // While this panel is still running, the installer has not taken over yet. Keep an eye on it.
  const started = Date.now();
  stopWinWatch();
  winWatch = setInterval(() => {
    if (job.state !== 'restarting') return stopWinWatch();
    let text = null;
    try { text = fs.readFileSync(result, 'utf8'); } catch { /* not written (yet) */ }
    if (text !== null) return winFail(version, download, winResultMessage(text));
    const waited = Date.now() - started;
    if (waited > WIN_GIVE_UP_MS) return winFail(version, download, 'The installer did not start. Windows may still be waiting for permission behind other windows.');
    if (waited > WIN_SLOW_MS && !job.slow) job = { ...job, slow: true, download };
  }, 2000);
  winWatch.unref();
}

// Mac: unpack the new WLED Panel.app next to the old one and swap them.
async function installMac(info, zip) {
  const parent = path.dirname(info.root);
  const stage = path.join(parent, '.wled-panel-update');
  rmrf(stage); fs.mkdirSync(stage);
  await run('/usr/bin/ditto', ['-x', '-k', zip, stage]);
  const fresh = path.join(stage, 'WLED Panel.app');
  if (!fs.existsSync(path.join(fresh, 'Contents', 'Resources', 'app', 'server.js'))) throw new Error('The download does not contain WLED Panel.app.');
  const old = path.join(stage, 'old.app');
  fs.renameSync(info.root, old);
  try { fs.renameSync(fresh, info.root); } catch (e) { fs.renameSync(old, info.root); throw e; }
  info.starter = [path.join(info.root, 'Contents', 'MacOS', 'WLED Panel'), '--no-open'];
}

// Linux / Raspberry Pi: unpack next to the running copy and swap the files in.
async function installLinux(info, tgz) {
  const stage = path.join(info.root, '.update-new'), old = path.join(info.root, '.update-old');
  rmrf(stage); rmrf(old); fs.mkdirSync(stage); fs.mkdirSync(old);
  await run('tar', ['-xzf', tgz, '-C', stage]);
  const top = fs.readdirSync(stage).find(n => fs.existsSync(path.join(stage, n, 'app', 'server.js')));
  if (!top) throw new Error('The download does not look like a WLED Panel Linux bundle.');
  const src = path.join(stage, top);
  const moved = [];
  try {
    for (const n of fs.readdirSync(src)) {
      const dst = path.join(info.root, n);
      if (fs.existsSync(dst)) { fs.renameSync(dst, path.join(old, n)); moved.push(n); }
      fs.renameSync(path.join(src, n), dst);
    }
  } catch (e) { // put the old files back
    for (const n of moved) { rmrf(path.join(info.root, n)); try { fs.renameSync(path.join(old, n), path.join(info.root, n)); } catch { /* ignore */ } }
    throw e;
  }
  info.starter = [path.join(info.root, 'wled-panel'), '--no-open'];
}

// Start the new version once this one has let go of the port, then exit.
// Under systemd (install.sh --service) the service restarts it: exit with an error code on purpose.
function restartInto(info, exit = code => process.exit(code)) {
  if (info.kind === 'linux' && info.service) { console.log('Update: restarting through the system service.'); return exit(75); }
  if (info.starter) {
    const [cmd, ...args] = info.starter;
    const c = spawn('/bin/sh', ['-c', 'sleep 2; exec "$0" "$@"', cmd, ...args], { detached: true, stdio: 'ignore' });
    c.unref();
  }
  console.log('Update: restarting into the new version.');
  exit(0);
}

// Remove what an earlier update left behind, and start the automatic checks.
function start() {
  const info = installInfo();
  if (info.kind === 'linux' && info.root) { rmrf(path.join(info.root, '.update-new')); rmrf(path.join(info.root, '.update-old')); }
  if (info.kind === 'mac' && info.root && info.canApply) rmrf(path.join(path.dirname(info.root), '.wled-panel-update'));
  rmrf(path.join(store.DATA_DIR, 'updates'));
  const tick = () => { if (settings().autoCheck) check().catch(() => {}); };
  clearInterval(timer);
  setTimeout(tick, 60e3).unref();
  timer = setInterval(tick, CHECK_EVERY); timer.unref();
}

module.exports = { check, status, apply, start, setSettings, restartInto, compare, installInfo, HA_SLUG,
  _test: { installWindows, winResultMessage, setJob: j => { job = j; }, job: () => job } }; // for test/updater.js
