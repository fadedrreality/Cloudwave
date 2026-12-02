// Builds the Windows installer: `npm run dist` (local only) or `npm run release` (also uploads
// it to GitHub Releases, which is what installed copies update from).
//
// The installer tool (NSIS) can't open files whose full path is over 260 characters, so when the
// project sits in a deep folder, this maps it to a temporary drive letter (subst) for the build.
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const publish = process.argv.includes('--publish');
const root = path.resolve(__dirname, '..');
const builderCli = path.join(root, 'node_modules', 'electron-builder', 'cli.js');
const args = [builderCli, '--win', '--publish', publish ? 'always' : 'never'];

if (publish && !process.env.GH_TOKEN) {
  console.error('Set GH_TOKEN to a GitHub token that can create releases first (see README → Releasing updates).');
  process.exit(1);
}

let drive = null;
if (process.platform === 'win32' && root.length > 100) {
  drive = 'WXYVUTSRQP'.split('').map((l) => `${l}:`).find((d) => !fs.existsSync(d + '/'));
  if (!drive) throw new Error('No free drive letter for the short build path.');
  execFileSync('subst', [drive, root]);
  console.log(`Building through ${drive} (short path for the installer tool)`);
}
try {
  const cwd = drive ? drive + '/' : root;
  const r = spawnSync(process.execPath, args.map((a) => (drive ? a.replace(root, drive) : a)), {
    cwd,
    stdio: 'inherit',
    env: process.env,
  });
  process.exitCode = r.status ?? 1;
} finally {
  if (drive) execFileSync('subst', [drive, '/d']);
}
