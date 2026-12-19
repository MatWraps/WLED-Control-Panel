// In-app updates on Windows (lib/updater.js): a refused or failed installer ends in a clear
// message with a download link, instead of "installing" forever (issue #34).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wled-upd-'));
process.env.WLED_PANEL_DATA = tmp;

// Pretend to be PowerShell: write what the helper writes when the permission box is closed.
let script = null;
cp.spawn = (cmd, args) => {
  script = fs.readFileSync(args[args.indexOf('-File') + 1], 'utf8');
  const result = /^\$result = '(.*)'$/m.exec(script)[1].replace(/''/g, "'");
  setTimeout(() => fs.writeFileSync(result, 'refused The operation was canceled by the user.\r\n'), 100);
  return { on() {}, unref() {} };
};
const { _test: t } = require('../lib/updater');

// Messages for what the helper can write.
assert.match(t.winResultMessage('refused The operation was canceled by the user.'), /did not get permission/);
assert.match(t.winResultMessage('refused This command cannot be run due to the error: blocked'), /would not start the installer \(This command/);
assert.match(t.winResultMessage('exit 2'), /code 2/);

(async () => {
  const dir = path.join(tmp, 'updates');
  fs.mkdirSync(dir, { recursive: true });
  const exe = path.join(dir, "WLED-Panel-Setup-9.9.9.exe");
  t.setJob({ state: 'installing', version: '9.9.9' });
  await t.installWindows({ root: 'C:\\Program Files\\WLED Panel' }, exe, dir, { download: 'https://example.invalid/setup.exe', version: '9.9.9' });
  t.setJob({ state: 'restarting', version: '9.9.9' });
  assert.match(script, /-Verb RunAs -Wait -PassThru/);
  assert.match(script, /WLED Panel.exe' -ArgumentList '--no-open'/);
  await new Promise(r => setTimeout(r, 2600));
  const j = t.job();
  assert.strictEqual(j.state, 'error');
  assert.match(j.error, /did not get permission/);
  assert.strictEqual(j.download, 'https://example.invalid/setup.exe');
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('updater ok');
})().catch(e => { console.error(e); process.exit(1); });
