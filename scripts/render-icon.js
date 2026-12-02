// Renders assets/icon.svg to PNGs (1024/512/256) using Electron's own browser engine.
// Run: node_modules/electron/dist/electron.exe scripts/render-icon.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const assets = path.join(__dirname, '..', 'assets');
const SIZE = 1024;

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({
      width: SIZE,
      height: SIZE,
      show: false,
      frame: false,
      transparent: true,
      useContentSize: true,
      webPreferences: { offscreen: true },
    });
    await win.loadFile(path.join(assets, 'icon.svg'));
    await new Promise((r) => setTimeout(r, 400));
    const img = (await win.webContents.capturePage({ x: 0, y: 0, width: SIZE, height: SIZE })).resize({ width: SIZE });
    fs.writeFileSync(path.join(assets, 'icon.png'), img.toPNG());
    for (const s of [512, 256]) {
      fs.writeFileSync(path.join(assets, `icon-${s}.png`), img.resize({ width: s, quality: 'best' }).toPNG());
    }
    console.log('rendered icon.png (1024), icon-512.png, icon-256.png');
  } catch (e) {
    console.error('render failed:', e);
  } finally {
    app.quit();
  }
});
