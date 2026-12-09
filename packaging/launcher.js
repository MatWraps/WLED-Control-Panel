// Desktop launcher used by the installed app (Windows installer, Mac app, Linux bundle).
// It keeps settings in the user's own app-data folder, writes a log there, starts the panel once,
// and opens it in the browser. Starting it again while it runs just opens the browser.
//   node launcher.js            start (or reuse) the panel and open the browser
//   node launcher.js --no-open  start without opening the browser (used for "start when I sign in")
//   node launcher.js --stop     stop a running panel
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const args = process.argv.slice(2);
const APP_DIR = path.join(__dirname, '..');
const PORT = Number(process.env.PORT || 8790);

function defaultDataDir() {
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'WLED Panel');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'WLED Panel');
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'wled-panel');
}

const DATA = process.env.WLED_PANEL_DATA || defaultDataDir();
fs.mkdirSync(DATA, { recursive: true });
process.env.WLED_PANEL_DATA = DATA;
process.env.WLED_PANEL_APP = '1';
process.env.PORT = String(PORT);

// Log to a file next to the settings (the installed app has no console window). Keep the last run only, plus one older log.
const LOG = path.join(DATA, 'panel.log');
try { if (fs.existsSync(LOG) && fs.statSync(LOG).size > 2e6) fs.renameSync(LOG, LOG + '.old'); } catch { /* ignore */ }
const logStream = fs.createWriteStream(LOG, { flags: 'a' });
for (const k of ['log', 'info', 'warn', 'error']) {
  const orig = console[k].bind(console);
  console[k] = (...a) => {
    const line = `[${new Date().toISOString()}] ${a.map(x => (typeof x === 'string' ? x : x instanceof Error ? x.stack : JSON.stringify(x))).join(' ')}\n`;
    logStream.write(line);
    try { orig(...a); } catch { /* no console */ }
  };
}
process.on('uncaughtException', e => console.error('Uncaught:', e));
process.on('unhandledRejection', e => console.error('Unhandled:', e));

function request(method, p, timeout = 1500) {
  return new Promise(resolve => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method, timeout }, res => {
      let body = '';
      res.on('data', c => (body += c));
      res.on('end', () => { try { resolve({ status: res.statusCode, json: JSON.parse(body) }); } catch { resolve({ status: res.statusCode, json: null }); } });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
    req.end();
  });
}

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { const c = spawn(cmd[0], cmd[1], { detached: true, stdio: 'ignore', windowsHide: true }); c.on('error', e => console.error(`Could not open the browser (${e.message}). Open ${url} yourself.`)); c.unref(); } catch (e) { console.error('Could not open the browser:', e.message); }
}

async function main() {
  const url = `http://localhost:${PORT}/`;
  const running = await request('GET', '/api/health');

  if (args.includes('--stop')) {
    if (!running) { console.log('Stop: the panel is not running.'); return process.exit(0); }
    const r = await request('POST', '/api/app/quit');
    console.log(r && r.status === 200 ? 'Stop: the panel is shutting down.' : 'Stop: the panel did not accept the request.');
    return process.exit(0);
  }

  if (running) { // something answers on our port: it is the panel (maybe password protected), so just open it
    console.log(`The panel is already running${running.json && running.json.version ? ` (version ${running.json.version})` : ''}. Opening it.`);
    if (!args.includes('--no-open')) openBrowser(url);
    return setTimeout(() => process.exit(0), 500);
  }

  console.log(`Starting WLED Panel. Settings and backups: ${DATA}`);
  const { server, start } = require(path.join(APP_DIR, 'server.js'));
  server.on('error', e => {
    if (e.code === 'EADDRINUSE') console.error(`Port ${PORT} is used by another program. Close it, or set the PORT environment variable to another number.`);
    else console.error('Server error:', e);
    process.exit(1);
  });
  start(() => { if (!args.includes('--no-open')) openBrowser(url); });
}

main();
