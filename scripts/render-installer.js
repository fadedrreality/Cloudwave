// Renders the installer's bitmaps from build/installer-art.html with Electron's browser engine.
// Run: node_modules/electron/dist/electron.exe scripts/render-installer.js
// NSIS wants 24-bit BMPs: build/installerSidebar.bmp (164x314, welcome/finish pages),
// build/uninstallerSidebar.bmp, and build/installerHeader.bmp (150x57, top-right of other pages).
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const build = path.join(__dirname, '..', 'build');

// nativeImage bitmap (BGRA, top-down) -> 24-bit BMP (BGR, bottom-up, rows padded to 4 bytes).
function toBmp(img) {
  const { width: w, height: h } = img.getSize();
  const src = img.toBitmap();
  const row = Math.ceil((w * 3) / 4) * 4;
  const out = Buffer.alloc(54 + row * h);
  out.write('BM', 0);
  out.writeUInt32LE(out.length, 2);
  out.writeUInt32LE(54, 10);
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(w, 18);
  out.writeInt32LE(h, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(24, 28);
  out.writeUInt32LE(row * h, 34);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4;
      const d = 54 + (h - 1 - y) * row + x * 3;
      out[d] = src[s];
      out[d + 1] = src[s + 1];
      out[d + 2] = src[s + 2];
    }
  }
  return out;
}

async function render(kind, width, height) {
  const win = new BrowserWindow({ width, height, show: false, frame: false, useContentSize: true, webPreferences: { offscreen: true } });
  // A spurious ERR_FAILED can fire even when the page loads; the capture below is what matters.
  await win.loadFile(path.join(build, 'installer-art.html'), { query: { kind } }).catch(() => {});
  await new Promise((r) => setTimeout(r, 500));
  const img = (await win.webContents.capturePage({ x: 0, y: 0, width, height })).resize({ width, height, quality: 'best' });
  win.destroy();
  fs.writeFileSync(path.join(build, `${kind}-preview.png`), img.toPNG());
  return toBmp(img);
}

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {}); // keep going between renders
app.whenReady().then(async () => {
  try {
    const sidebar = await render('sidebar', 164, 314);
    fs.writeFileSync(path.join(build, 'installerSidebar.bmp'), sidebar);
    fs.writeFileSync(path.join(build, 'uninstallerSidebar.bmp'), sidebar);
    fs.writeFileSync(path.join(build, 'installerHeader.bmp'), await render('header', 150, 57));
    console.log('rendered installerSidebar.bmp, uninstallerSidebar.bmp, installerHeader.bmp');
  } catch (e) {
    console.error('render failed:', e);
  } finally {
    app.quit();
  }
});
