// electron-builder afterSign hook (runs after the .exe gets its icon/version stamped): VMP-sign the packaged app with castlabs EVS, so SoundCloud's
// DRM (Widevine) licence server accepts it. Same as `npm run sign`, but on the packaged folder
// (Cloudwave.exe), and before the installer is built around it.
// Needs Python with castlabs-evs installed and signed in (you did this once for `npm run sign`).
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

function findPython() {
  const candidates = [
    process.env.CLOUDWAVE_PYTHON,
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python312', 'python.exe'),
    'python',
    'py',
  ].filter(Boolean);
  for (const c of candidates) {
    if (c.includes(path.sep) && !fs.existsSync(c)) continue;
    try {
      execFileSync(c, ['-c', 'import castlabs_evs'], { stdio: 'ignore' });
      return c;
    } catch {}
  }
  return null;
}

exports.default = async function vmpSign(context) {
  if (context.electronPlatformName !== 'win32') return;
  const python = findPython();
  if (!python) {
    throw new Error(
      'castlabs-evs not found: install it (python -m pip install castlabs-evs) and sign in, ' +
        'or set CLOUDWAVE_PYTHON to the python.exe that has it. Without VMP signing, DRM tracks won’t play.'
    );
  }
  console.log(`  - VMP-signing ${context.appOutDir}`);
  execFileSync(python, ['-m', 'castlabs_evs.vmp', 'sign-pkg', context.appOutDir], { stdio: 'inherit' });
};
