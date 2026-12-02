// Updates, Discord-style:
//  1. On launch a small splash checks for an update. If there is one it downloads it (with
//     progress) and restarts straight into the new version. No prompts.
//  2. While the app runs it checks again every 30 minutes. A downloaded update is installed the
//     next time Cloudwave closes, or right away from the "Update ready" button in the top bar.
// Updates come from GitHub Releases (see "publish" in package.json). Only the installed app
// updates itself; `npm start` / `npm run dev` skip all of this.
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const { EventEmitter } = require('events');

const events = new EventEmitter();
const CHECK_EVERY_MS = 30 * 60 * 1000;
const LAUNCH_CHECK_TIMEOUT_MS = 6000; // offline or GitHub slow: don't hold the app hostage

let autoUpdater = null;
let state = { status: 'idle', version: null, percent: 0 };

function setState(next) {
  state = { ...state, ...next };
  events.emit('state', state);
}

function load() {
  if (autoUpdater) return autoUpdater;
  ({ autoUpdater } = require('electron-updater'));
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = null;
  autoUpdater.on('checking-for-update', () => setState({ status: 'checking' }));
  autoUpdater.on('update-available', (info) => setState({ status: 'downloading', version: info.version, percent: 0 }));
  autoUpdater.on('update-not-available', () => setState({ status: 'idle' }));
  autoUpdater.on('download-progress', (p) => setState({ status: 'downloading', percent: Math.round(p.percent || 0) }));
  autoUpdater.on('update-downloaded', (info) => setState({ status: 'ready', version: info.version, percent: 100 }));
  autoUpdater.on('error', (e) => {
    console.warn('[update]', e?.message || e);
    setState({ status: state.status === 'ready' ? 'ready' : 'idle' });
  });
  return autoUpdater;
}

const enabled = () => app.isPackaged && process.platform === 'win32';

// ---------------------------------------------------------------- launch splash

function createSplash() {
  const win = new BrowserWindow({
    width: 300,
    height: 340,
    frame: false,
    resizable: false,
    show: false,
    center: true,
    skipTaskbar: false,
    backgroundColor: '#0e0e12',
    title: 'Cloudwave',
    icon: path.join(__dirname, '..', 'assets', 'icon-256.png'),
    webPreferences: { preload: path.join(__dirname, 'preload-splash.js'), contextIsolation: true, sandbox: true },
  });
  win.loadFile(path.join(__dirname, 'ui', 'splash.html'));
  win.once('ready-to-show', () => win.show());
  return win;
}

// Resolves when the app should continue starting. If an update got installed, the app is
// restarting instead and this never resolves.
function runLaunchCheck() {
  if (!enabled()) return Promise.resolve();
  const updater = load();
  const splash = createSplash();
  const send = (msg) => !splash.isDestroyed() && splash.webContents.send('splash', msg);

  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      events.off('state', onState);
      clearTimeout(timer);
      send({ text: 'Starting…' });
      resolve(splash); // main closes it once the window is up
    };
    const onState = (s) => {
      if (s.status === 'checking') send({ text: 'Checking for updates…' });
      else if (s.status === 'downloading') {
        clearTimeout(timer); // a download is happening: wait for it
        send({ text: `Downloading update ${s.version ? 'v' + s.version : ''}`, percent: s.percent });
      } else if (s.status === 'ready') {
        send({ text: 'Installing update…', percent: 100 });
        done = true;
        // Silent reinstall, then launch the new version.
        setTimeout(() => updater.quitAndInstall(true, true), 600);
      } else if (s.status === 'idle') finish();
    };
    events.on('state', onState);
    const timer = setTimeout(finish, LAUNCH_CHECK_TIMEOUT_MS);
    send({ text: 'Checking for updates…' });
    updater.checkForUpdates().catch(() => finish());
  });
}

// ---------------------------------------------------------------- while running

function startBackgroundChecks() {
  if (!enabled()) return;
  const updater = load();
  setInterval(() => {
    if (state.status === 'idle') updater.checkForUpdates().catch(() => {});
  }, CHECK_EVERY_MS);
}

ipcMain.handle('update:state', () => state);
ipcMain.on('update:install', () => {
  if (state.status === 'ready' && autoUpdater) autoUpdater.quitAndInstall(true, true);
});

module.exports = {
  runLaunchCheck,
  startBackgroundChecks,
  on: (ev, fn) => events.on(ev, fn),
  state: () => state,
};
