// nymori main process.
// Window layout: a frameless BaseWindow holding two views —
//   bar: our own title bar (local HTML, themeable, player controls)
//   sc:  soundcloud.com, with a preload that exposes the extension API
const { app, BaseWindow, BrowserWindow, WebContentsView, ipcMain, shell, nativeTheme, dialog, screen } = require('electron');
const path = require('path');
// The app used to be called Cloudwave, and Electron names the data folder after the app. Keep using
// the old folder so settings, themes, extensions and the SoundCloud login carry over.
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'Cloudwave'));
const store = require('./store');
const content = require('./content');
const rpc = require('./rpc');
const adblock = require('./adblock');
const marketplace = require('./marketplace');
const updater = require('./updater');
const vault = require('./token-vault');
const cloud = require('./cloud');
const shortcuts = require('./shortcuts');
const social = require('./social');
const fs = require('fs');
const crypto = require('crypto');

const SC_HOME = 'https://soundcloud.com/';
const BAR_HEIGHT = 44;
const DEV = process.argv.includes('--dev');
const APP_ICON = path.join(__dirname, '..', 'assets', 'icon-256.png');
const SHELL_DIR = path.join(__dirname, 'shell');

// `npm run dev`: lets scripts/inspect.js drive the app over the DevTools protocol (localhost only).
if (DEV) app.commandLine.appendSwitch('remote-debugging-port', '9229');

// Look like a normal Chrome so sign-in providers don't reject the embedded browser.
app.userAgentFallback = app.userAgentFallback.replace(/\s(cloudwave|nymori|Electron)\/\S+/gi, '');

let win = null;
let bar = null;
let sc = null;
let settingsWin = null;
let nowPlaying = null;
const scCssKeys = []; // insertCSS keys for the current SoundCloud page load
let scLoadFailed = false; // offline / error page: show our own title bar so the window stays usable

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(start);
}

async function start() {
  // Installed app: splash + update check first (an update restarts the app from here), unless
  // automatic updates are off.
  updater.setAuto(store.get('updates')?.auto !== false);
  const splash = await updater.runLaunchCheck();
  await waitForWidevine();
  store.load();
  content.ensureDirs();
  const updatedExt = marketplace.updateGalleryExtensions();
  if (DEV && updatedExt.length) console.log('[marketplace] updated', updatedExt.join(', '));
  rpc.on('status', (s) => {
    if (DEV) console.log(`[discord] ${s}`);
    broadcastUi('rpc:status', s);
  });
  rpc.configure(store.get('rpc'));
  cloud.on('state', (s) => {
    broadcastUi('account:state', s);
    if (sc && !sc.webContents.isDestroyed()) sc.webContents.send('social:account', social.account());
  });
  cloud.init({ store, collect: collectBackup, apply: applyBackup }).catch(() => {});
  nativeTheme.themeSource = content.getTheme(store.get('theme'))?.scheme || 'dark'; // dark before first paint
  createMainWindow({ hidden: !!splash });
  if (splash) {
    // Swap the splash for the main window once SoundCloud has painted (or after 8s regardless).
    const reveal = () => {
      if (win && !win.isVisible()) win.show();
      if (!splash.isDestroyed()) splash.close();
    };
    sc.webContents.once('dom-ready', () => setTimeout(reveal, 400));
    setTimeout(reveal, 8000);
  }
  updater.on('state', (s) => broadcastUpdate(s));
  updater.startBackgroundChecks();
}

function broadcastUpdate(s) {
  broadcastUi('update:state', s);
  if (sc && !sc.webContents.isDestroyed()) sc.webContents.send('update:state', s);
}

// Some SoundCloud tracks (mostly major labels) are DRM-protected with Widevine.
// The castlabs Electron build ships Widevine as a component that downloads on first run;
// stock Electron has no `components` export and can't play those tracks.
async function waitForWidevine() {
  const { components } = require('electron');
  if (!components) {
    console.warn('[cloudwave] Widevine not available: DRM-protected tracks will not play (see README).');
    return;
  }
  try {
    await components.whenReady();
    console.log('[cloudwave] Widevine ready:', components.status());
  } catch (e) {
    console.error('[cloudwave] Widevine failed to load:', e);
  }
}

// ---------------------------------------------------------------- windows

function createMainWindow({ hidden = false } = {}) {
  const ws = store.get('window');
  win = new BaseWindow({
    show: !hidden,
    width: ws.width,
    height: ws.height,
    x: ws.x,
    y: ws.y,
    minWidth: 960,
    minHeight: 600,
    frame: false,
    backgroundColor: '#101014',
    title: 'nymori',
    icon: APP_ICON,
  });
  if (ws.maximized) win.maximize();

  bar = new WebContentsView({
    webPreferences: { preload: path.join(__dirname, 'preload-ui.js'), contextIsolation: true, sandbox: true },
  });
  sc = new WebContentsView({
    webPreferences: { preload: path.join(__dirname, 'preload-sc.js'), contextIsolation: true, sandbox: true },
  });
  sc.setBackgroundColor('#101014');
  win.contentView.addChildView(sc);
  win.contentView.addChildView(bar);
  layout();

  win.on('resize', layout);
  const sendWinState = () => {
    const st = { maximized: win.isMaximized() };
    for (const v of [bar, sc]) if (v && !v.webContents.isDestroyed()) v.webContents.send('win:state', st);
  };
  win.on('maximize', sendWinState);
  win.on('unmaximize', sendWinState);
  win.on('close', saveWindowState);
  win.on('closed', () => {
    for (const v of [bar, sc]) if (v && !v.webContents.isDestroyed()) v.webContents.close();
    win = bar = sc = null;
    if (settingsWin && !settingsWin.isDestroyed()) settingsWin.close();
  });

  bar.webContents.loadFile(path.join(__dirname, 'ui', 'titlebar.html'));
  setupSoundCloudView();
  // Before the first request: ad blocker on (so no ads slip through) and the login restored from
  // the encrypted vault.
  const ses = sc.webContents.session;
  Promise.allSettled([
    adblock.setEnabled(ses, store.get('adblock')),
    vault.init(ses).catch((e) => console.error('[vault]', e)),
  ]).finally(() => sc && sc.webContents.loadURL(SC_HOME));

  for (const wc of [bar.webContents, sc.webContents]) wc.on('before-input-event', handleShortcuts);
}

// ---------------------------------------------------------------- layouts
// "classic": our title bar on top of SoundCloud's own interface.
// "dock" / "float" / "panel": SoundCloud's header and player are hidden and nymori's own
// shell (src/shell) draws the navigation, player and window controls inside the page.

function currentLayout() {
  const chosen = store.get('layout');
  if (content.LAYOUTS.includes(chosen)) return chosen;
  return content.getTheme(store.get('theme'))?.layout || 'classic';
}

function usesShell() {
  return currentLayout() !== 'classic' && !scLoadFailed;
}

function layout() {
  if (!win) return;
  const [width, height] = win.getContentSize();
  const top = usesShell() ? 0 : BAR_HEIGHT;
  bar.setVisible(top > 0);
  bar.setBounds({ x: 0, y: 0, width, height: BAR_HEIGHT });
  sc.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) });
}

async function applyLayout() {
  layout();
  sc?.webContents.send('shell:layout', usesShell() ? currentLayout() : 'classic');
}

ipcMain.on('shell:getLayout', (e) => {
  e.returnValue = usesShell() ? currentLayout() : 'classic';
});

const readShell = (f) => require('fs').readFileSync(path.join(SHELL_DIR, f), 'utf8');

// The equalizer (src/shell/eq.js) runs in every layout; it hooks into SoundCloud's audio output.
// preload-sc.js asks for it at document start (it must be in place before SoundCloud's scripts).
// perf.js comes along: it slows SoundCloud's playback-position updates (see that file).
const eqCode = () =>
  `${readShell('perf.js')}
${readShell('eq.js')}
window.__cwEq.set(${JSON.stringify(store.get('eq'))});
window.__cwEq.setOutput(${JSON.stringify(store.get('audio')?.output || null)});
//# sourceURL=cloudwave-shell://eq.js`;
ipcMain.on('eq:boot', (e) => {
  e.returnValue = sc && e.sender === sc.webContents ? eqCode() : null;
});

function pushEq() {
  sc?.webContents.executeJavaScript(`window.__cwEq && window.__cwEq.set(${JSON.stringify(store.get('eq'))})`).catch(() => {});
}

// Only well-formed equalizer settings get stored: 10 bands and a preamp, each within ±12 dB.
function cleanEq(v) {
  if (!v || typeof v !== 'object' || !Array.isArray(v.bands) || v.bands.length !== 10) return null;
  const db = (x) => Math.round(Math.max(-12, Math.min(12, Number(x) || 0)) * 10) / 10;
  return {
    enabled: !!v.enabled,
    preset: typeof v.preset === 'string' && /^[a-z0-9-]{1,24}$/.test(v.preset) ? v.preset : 'custom',
    preamp: db(v.preamp),
    bands: v.bands.map(db),
  };
}

async function injectShell() {
  const wc = sc.webContents;
  // The page-level rules only act while <html> has the cw-shell class, so they're inert in classic.
  scCssKeys.push({ kind: 'shell', key: await wc.insertCSS(readShell('page.css')) });
  const code =
    `(function(css){
${readShell('shell.js')}
${readShell('views.js')}
${readShell('social.js')}
})(${JSON.stringify(readShell('shell.css') + readShell('views.css') + readShell('social.css'))});
` +
    '//# sourceURL=cloudwave-shell://shell.js';
  // Not awaited: executeJavaScript can wait for the whole page to finish loading.
  wc.executeJavaScript(code).catch((e) => console.error('[shell]', e));
}

function saveWindowState() {
  if (!win) return;
  const maximized = win.isMaximized();
  const b = win.getNormalBounds();
  store.set('window', { width: b.width, height: b.height, x: b.x, y: b.y, maximized });
  store.flush();
}

function setupSoundCloudView() {
  const wc = sc.webContents;

  // Settings → General → "Now playing notifications": whether the page may show Windows
  // notifications (SoundCloud's own and extensions'). Everything else keeps Electron's default (allowed).
  const notificationsOn = () => store.get('notifications')?.nowPlaying !== false;
  wc.session.setPermissionCheckHandler((_wc, permission) => (permission === 'notifications' ? notificationsOn() : true));
  wc.session.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'notifications' ? notificationsOn() : true));

  wc.on('did-fail-load', (_e, code, _desc, _url, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // -3 = aborted (normal during navigation)
    scLoadFailed = true;
    layout();
  });
  wc.on('did-start-loading', () => {
    if (!scLoadFailed) return;
    scLoadFailed = false;
    layout();
  });

  wc.on('dom-ready', async () => {
    scCssKeys.length = 0;
    extPages = []; // the page reloaded, so extensions register their pages again
    activePage = null;
    broadcastUi('pages', extPages, activePage);
    await applyThemeToSoundCloud();
    await injectShell();
    await injectExtensions();
  });

  wc.on('page-title-updated', () => updateWindowTitle());

  // Track pages load in a same-site iframe (soundcloud.com/n/...); give it the theme too.
  wc.on('did-frame-finish-load', (_e, isMainFrame, processId, routingId) => {
    if (isMainFrame) return;
    const { webFrameMain } = require('electron');
    const frame = webFrameMain.fromId(processId, routingId);
    if (!frame || !/^https:\/\/soundcloud\.com\/n\//.test(frame.url)) return;
    themeFrame(frame);
    // It redraws its player on every screen refresh while music plays; perf.js slows that down.
    frame.executeJavaScript(`${readShell('perf.js')}\n//# sourceURL=cloudwave-shell://perf.js`).catch(() => {});
  });

  if (DEV) {
    // `npm run dev`: print the page's warnings/errors and failed media/API requests.
    wc.on('console-message', (e) => {
      if (e.level === 'warning' || e.level === 'error') console.log(`[sc:${e.level}] ${e.message}`);
    });
    wc.session.webRequest.onErrorOccurred(
      { urls: ['*://*.sndcdn.com/*', '*://*.soundcloud.com/*', '*://*.soundcloud.cloud/*'] },
      (d) => {
        if (d.error === 'net::ERR_ABORTED' || /\/audio-ads\b|deploy-health/.test(d.url)) return;
        console.log(`[net] ${d.error} ${d.method} ${d.url.slice(0, 160)}`);
      }
    );
    // Requests that reached a server but were refused (e.g. a DRM licence denied).
    wc.session.webRequest.onCompleted({ urls: ['<all_urls>'] }, (d) => {
      if (d.statusCode >= 400) console.log(`[http ${d.statusCode}] ${d.method} ${d.url.slice(0, 160)}`);
    });
  }

  wc.setWindowOpenHandler(popupRules(wc, true));
  wc.on('did-create-window', (child) => watchAuthPopup(child));
}

// ---------------------------------------------------------------- sign-in
// SoundCloud's own sign-in (email, Apple, Facebook) runs in a normal in-app popup.
// Google refuses sign-in inside embedded browsers by design, so when the popup heads
// to Google we close it and explain the options instead of showing Google's error.

const GOOGLE = /(^|\.)google\.com$/;
const AUTH_HOSTS = /(^|\.)(soundcloud\.com|apple\.com|facebook\.com)$/;
const POPUP = {
  action: 'allow',
  overrideBrowserWindowOptions: { autoHideMenuBar: true, width: 520, height: 720, backgroundColor: '#ffffff' },
};

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

function popupRules(wc, isMainView) {
  return ({ url, disposition }) => {
    // The sign-in popup opens blank and is navigated afterwards.
    if (!url || url === 'about:blank') return POPUP;
    const host = hostOf(url);
    if (!host) return { action: 'deny' };
    if (GOOGLE.test(host)) {
      showSignInHelp();
      return { action: 'deny' };
    }
    const isPopup = disposition === 'new-window'; // window.open with features, not a target=_blank link
    if (AUTH_HOSTS.test(host) && (isPopup || !/^(www\.|m\.)?soundcloud\.com$/.test(host))) return POPUP;
    // Plain soundcloud.com links opening "in a new tab": show them in the main view.
    if (isMainView && /^(www\.|m\.)?soundcloud\.com$/.test(host)) {
      wc.loadURL(url);
      return { action: 'deny' };
    }
    if (url.startsWith('https:') || url.startsWith('http:')) shell.openExternal(url);
    return { action: 'deny' };
  };
}

function watchAuthPopup(child) {
  const wc = child.webContents;
  const toGoogle = (url) => {
    if (!GOOGLE.test(hostOf(url))) return false;
    if (!child.isDestroyed()) child.close();
    showSignInHelp();
    return true;
  };
  wc.on('will-navigate', (e) => toGoogle(e.url) && e.preventDefault());
  wc.on('will-redirect', (e) => toGoogle(e.url) && e.preventDefault());
  wc.on('did-start-navigation', (e) => toGoogle(e.url));
  wc.setWindowOpenHandler(popupRules(wc, false));
  wc.on('did-create-window', (grandchild) => watchAuthPopup(grandchild));
}

let signinWin = null;

function showSignInHelp() {
  if (signinWin && !signinWin.isDestroyed()) {
    signinWin.focus();
    return;
  }
  signinWin = new BrowserWindow({
    width: 560,
    height: 640,
    ...overMainWindow(560, 640),
    resizable: false,
    parent: win || undefined,
    frame: false,
    backgroundColor: '#101014',
    title: 'Sign in to SoundCloud',
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload-ui.js'), contextIsolation: true, sandbox: true },
  });
  signinWin.loadFile(path.join(__dirname, 'ui', 'signin.html'));
  signinWin.once('ready-to-show', () => signinWin.show());
  signinWin.on('closed', () => (signinWin = null));
}

// Open SoundCloud's own sign-in dialog inside the app.
ipcMain.on('auth:open', () => {
  if (signinWin && !signinWin.isDestroyed()) signinWin.close();
  sc?.webContents.send('player:cmd', 'signin');
  win?.focus();
});
ipcMain.on('auth:browser', () => shell.openExternal('https://soundcloud.com/'));
ipcMain.on('auth:help', showSignInHelp);

// Pull the token out of whatever got pasted: the bare value, "oauth_token=...",
// a whole copied DevTools row (tab-separated), quotes, URL-encoding, stray whitespace.
function extractToken(raw) {
  let text = String(raw || '');
  try {
    text = decodeURIComponent(text);
  } catch {}
  // Newer SoundCloud tokens are JWTs (eyJ...); older ones look like 2-123456-123456789-AbCdEf
  const jwt = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/.exec(text);
  if (jwt) return jwt[0];
  const legacy = /\b\d-\d+-\d+-[A-Za-z0-9]+\b/.exec(text);
  if (legacy) return legacy[0];
  // Otherwise take the longest token-ish chunk after removing the cookie name.
  const parts = text
    .replace(/oauth_token/gi, ' ')
    .split(/[\s"'=:;,]+/)
    .filter((p) => /^[A-Za-z0-9._~+/-]{16,4096}$/.test(p) && !/soundcloud\.com$/i.test(p));
  return parts.sort((a, b) => b.length - a.length)[0] || null;
}

ipcMain.handle('auth:setToken', async (_e, raw) => {
  const token = extractToken(raw);
  if (!token) {
    return { ok: false, error: "Couldn't find a token in that. Copy only the Value cell of the oauth_token row." };
  }
  await vault.setToken(token); // stored encrypted, given to SoundCloud in memory only
  sc.webContents.loadURL(SC_HOME);
  setTimeout(() => signinWin && !signinWin.isDestroyed() && signinWin.close(), 600);
  return { ok: true };
});

ipcMain.handle('auth:signOut', async () => {
  await vault.clear();
  sc.webContents.loadURL(SC_HOME);
});

// Centered over the main window, so Settings opens on the screen the app is on (not the primary one).
function overMainWindow(width, height) {
  if (!win || win.isDestroyed()) return {};
  const b = win.getBounds();
  const area = screen.getDisplayMatching(b).workArea;
  const w = Math.min(width, area.width);
  const h = Math.min(height, area.height);
  const x = Math.round(Math.min(Math.max(b.x + (b.width - w) / 2, area.x), area.x + area.width - w));
  const y = Math.round(Math.min(Math.max(b.y + (b.height - h) / 2, area.y), area.y + area.height - h));
  return { x, y, width: w, height: h };
}

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    if (settingsWin.isMinimized()) settingsWin.restore();
    // Left on another screen: bring it over to the app.
    if (win && screen.getDisplayMatching(settingsWin.getBounds()).id !== screen.getDisplayMatching(win.getBounds()).id) {
      const [w, h] = settingsWin.getSize();
      settingsWin.setBounds(overMainWindow(w, h));
    }
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 880,
    height: 640,
    ...overMainWindow(880, 640),
    minWidth: 720,
    minHeight: 480,
    parent: win || undefined,
    frame: false,
    backgroundColor: '#101014',
    title: 'nymori Settings',
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload-ui.js'), contextIsolation: true, sandbox: true },
  });
  settingsWin.loadFile(path.join(__dirname, 'ui', 'settings.html'));
  settingsWin.once('ready-to-show', () => settingsWin.show());
  settingsWin.webContents.on('before-input-event', (e, input) => {
    if (!recordingShortcut) return handleShortcuts(e, input);
    // Settings is recording a new shortcut: every key goes to it (even Ctrl+R, which the
    // default menu would otherwise grab), and nothing else happens.
    if (input.type !== 'keyDown') return;
    e.preventDefault();
    settingsWin.webContents.send('shortcuts:key', shortcuts.comboOf(input));
  });
  settingsWin.on('closed', () => {
    settingsWin = null;
    recordingShortcut = false;
  });
}

// App shortcuts (Settings → Shortcuts). Caught here, before any page sees the keys.
const APP_ACTIONS = {
  'app.settings': () => openSettings(),
  'app.reload': () => sc?.webContents.reload(),
  'app.back': () => sc?.webContents.navigationHistory.goBack(),
  'app.forward': () => sc?.webContents.navigationHistory.goForward(),
  'app.devtools': () => sc?.webContents.openDevTools({ mode: 'detach' }),
};
// Electron's default menu also reloads on Ctrl+R and opens DevTools on Ctrl+Shift+I. If those
// actions were moved to other keys or turned off, the old keys must stop doing it.
const MENU_KEYS = { 'Ctrl+R': 1, 'Ctrl+Shift+R': 1, 'Ctrl+Shift+I': 1 };
let recordingShortcut = false;
let extShortcuts = []; // [{ id, title, keys, ext }] registered by extensions in SoundCloud's page

function handleShortcuts(event, input) {
  if (input.type !== 'keyDown') return;
  const combo = shortcuts.comboOf(input);
  if (!combo) return;
  const overrides = store.get('shortcuts') || {};
  for (const def of shortcuts.APP) {
    if (shortcuts.effective(def, overrides) !== combo) continue;
    event.preventDefault();
    APP_ACTIONS[def.id]();
    return;
  }
  // A player or extension shortcut: normally SoundCloud's page handles it. The title bar has no
  // text fields, so from there it's sent over; keys the default menu would grab are sent over too.
  const page = [...shortcuts.PLAYER, ...extShortcuts].find((def) => shortcuts.effective(def, overrides) === combo);
  const fromBar = bar && this === bar.webContents;
  if (page && (fromBar || MENU_KEYS[combo])) {
    event.preventDefault();
    sc?.webContents.send('shortcuts:run', page.id);
    return;
  }
  if (MENU_KEYS[combo]) {
    event.preventDefault();
    // Until the user changes the DevTools shortcut, Ctrl+Shift+I opens them too (as it always did).
    if (combo === 'Ctrl+Shift+I' && !Object.hasOwn(overrides, 'app.devtools')) APP_ACTIONS['app.devtools']();
  }
}

ipcMain.on('shortcuts:get', (e) => {
  e.returnValue = { player: shortcuts.PLAYER, overrides: store.get('shortcuts') || {} };
});
ipcMain.on('shortcuts:ext', (e, list) => {
  if (!sc || e.sender !== sc.webContents || !Array.isArray(list)) return;
  extShortcuts = list
    .slice(0, 200)
    .filter((d) => d && /^[a-z0-9._-]{1,40}\/[a-z0-9._-]{1,40}$/i.test(d.id) && shortcuts.validCombo(d.keys))
    .map((d) => ({ id: d.id, title: String(d.title || d.id).slice(0, 60), keys: d.keys, ext: String(d.ext || '').slice(0, 60) }));
  broadcastUi('shortcuts:list');
});
ipcMain.handle('shortcuts:list', () => ({
  player: shortcuts.PLAYER,
  app: shortcuts.APP,
  ext: extShortcuts,
  overrides: store.get('shortcuts') || {},
}));
ipcMain.on('shortcuts:recording', (e, on) => {
  if (settingsWin && e.sender === settingsWin.webContents) recordingShortcut = !!on;
});

// ---------------------------------------------------------------- themes & extensions

function currentThemeCss() {
  const theme = content.getTheme(store.get('theme'));
  return theme ? theme.css : '';
}

// Same-origin SoundCloud iframes (track pages): insertCSS only reaches the main frame, so add a
// <style> there. The theme's rules are scoped to html.cw-sc, so mark that frame's root as well.
function themeFrame(frame) {
  const css = `${currentThemeCss()}
${readShell('frame.css')}`;
  const code =
    `(function(css){var r=document.documentElement;if(!r)return;r.classList.add('cw-sc');` +
    `var s=document.getElementById('cw-frame-theme');if(!s){s=document.createElement('style');s.id='cw-frame-theme';` +
    `(document.head||r).appendChild(s);}s.textContent=css;})(${JSON.stringify(css)});`;
  frame.executeJavaScript(code).catch(() => {});
}

function themeAllFrames() {
  if (!sc) return;
  for (const frame of sc.webContents.mainFrame.framesInSubtree) {
    if (frame !== sc.webContents.mainFrame && /^https:\/\/soundcloud\.com\/n\//.test(frame.url)) themeFrame(frame);
  }
}

async function applyThemeToSoundCloud() {
  // SoundCloud follows prefers-color-scheme, so this switches its native dark/light mode.
  nativeTheme.themeSource = content.getTheme(store.get('theme'))?.scheme || 'dark';
  if (!sc) return;
  const wc = sc.webContents;
  const old = scCssKeys.find((k) => k.kind === 'theme');
  if (old) {
    await wc.removeInsertedCSS(old.key).catch(() => {});
    scCssKeys.splice(scCssKeys.indexOf(old), 1);
  }
  const css = currentThemeCss();
  if (DEV) console.log(`[theme] ${store.get('theme')} (${css.length} chars, layout ${currentLayout()})`);
  if (css) scCssKeys.push({ kind: 'theme', key: await wc.insertCSS(css) });
  themeAllFrames();
}

function isExtensionEnabled(ext) {
  const v = store.get('extensions')[ext.id];
  return typeof v === 'boolean' ? v : ext.enabledByDefault;
}

// Each running extension gets a secret token with its API, so the main process knows which
// extension is asking (other code on the page can't pose as it) and what it declared it may do.
const extTokens = new Map(); // token -> { id, network }

async function injectExtensions() {
  const wc = sc.webContents;
  extTokens.clear(); // the page reloaded: old tokens went with it
  for (const ext of content.listExtensions()) {
    if (!isExtensionEnabled(ext)) continue;
    if (ext.css) scCssKeys.push({ kind: 'ext', key: await wc.insertCSS(ext.css) });
    if (ext.js) {
      const id = JSON.stringify(ext.id);
      const token = crypto.randomBytes(18).toString('hex');
      extTokens.set(token, { id: ext.id, network: ext.network });
      const code =
        `(function(){try{(function(cloudwave){\n${ext.js}\n})(window.cloudwave.forExtension(${id}, ${JSON.stringify(token)}));}` +
        `catch(e){console.error('[cloudwave] extension ' + ${id} + ' crashed:', e);}})();\n` +
        `//# sourceURL=cloudwave-ext://${ext.id}/${ext.main}`;
      wc.executeJavaScript(code).catch((e) => console.error(`[extensions] ${ext.id}:`, e));
    }
  }
}

function broadcastUi(channel, ...args) {
  for (const w of [bar?.webContents, settingsWin?.webContents]) {
    if (w && !w.isDestroyed()) w.send(channel, ...args);
  }
}

function updateWindowTitle() {
  if (!win) return;
  win.setTitle(nowPlaying?.title ? `${nowPlaying.title} · ${nowPlaying.artist} — nymori` : 'nymori');
}

// ---------------------------------------------------------------- IPC

ipcMain.on('win:minimize', () => win?.minimize());
ipcMain.on('win:maximize', () => (win?.isMaximized() ? win.unmaximize() : win?.maximize()));
ipcMain.on('win:close', (e) => {
  const sender = BrowserWindow.fromWebContents(e.sender);
  if (sender && (sender === settingsWin || sender === signinWin)) sender.close();
  else win?.close();
});

ipcMain.on('nav', (_e, action) => {
  if (!sc) return;
  const h = sc.webContents.navigationHistory;
  if (action === 'back' && h.canGoBack()) h.goBack();
  else if (action === 'forward' && h.canGoForward()) h.goForward();
  else if (action === 'reload') sc.webContents.reload();
  else if (action === 'home') sc.webContents.send('player:cmd', 'home');
  else if (action === 'devtools') sc.webContents.openDevTools({ mode: 'detach' });
});

const PLAYER_CMDS = new Set(['toggle', 'play', 'pause', 'next', 'prev', 'like', 'openTrack', 'signin']);
ipcMain.on('player:cmd', (_e, cmd) => {
  if (PLAYER_CMDS.has(cmd)) sc?.webContents.send('player:cmd', cmd);
});

ipcMain.on('np:update', (e, data) => {
  if (!sc || e.sender !== sc.webContents) return;
  nowPlaying = data;
  rpc.update(data);
  social.onPlayer(data);
  broadcastUi('np', data);
  updateWindowTitle();
});

// ---- extension pages (registered inside the SoundCloud view, buttons live in the title bar)
let extPages = [];
let activePage = null;

ipcMain.on('pages:update', (e, list) => {
  if (!sc || e.sender !== sc.webContents || !Array.isArray(list)) return;
  extPages = list.slice(0, 20).map((p) => ({ id: String(p.id), title: String(p.title), icon: String(p.icon || '') }));
  broadcastUi('pages', extPages, activePage);
});
ipcMain.on('pages:active', (e, id) => {
  if (!sc || e.sender !== sc.webContents) return;
  activePage = id || null;
  broadcastUi('pages', extPages, activePage);
});
ipcMain.handle('pages:get', () => ({ pages: extPages, active: activePage }));
ipcMain.on('page:open', (_e, id) => sc?.webContents.send('page:open', String(id)));

// ---- network access for extensions: HTTPS GET only, size- and time-limited
ipcMain.handle('ext:fetch', async (e, token, url, as) => {
  if (!sc || e.sender !== sc.webContents) throw new Error('not allowed');
  const ext = extTokens.get(String(token));
  if (!ext) throw new Error('not allowed');
  // Only https, and only the sites the extension lists under "network" in its manifest.
  const check = (raw, base) => {
    let u;
    try {
      u = new URL(raw, base);
    } catch {
      throw new Error('invalid URL');
    }
    if (u.protocol !== 'https:') throw new Error('only https:// URLs are allowed');
    if (!content.hostAllowed(ext.network, u.hostname)) {
      throw new Error(`${u.hostname} isn't in this extension's "network" list (manifest.json)`);
    }
    return u;
  };
  let u = check(url);
  // Redirects are followed by hand, so a listed site can't send the request on to one that isn't.
  const signal = AbortSignal.timeout(10000);
  let res;
  for (let hops = 0; ; hops++) {
    res = await fetch(u, {
      headers: { 'User-Agent': 'nymori/0.1 (desktop SoundCloud client)' },
      redirect: 'manual',
      signal,
    });
    if (res.status < 300 || res.status > 399) break;
    const next = res.headers.get('location');
    if (!next) break;
    if (hops >= 5) throw new Error('too many redirects');
    res.body?.cancel().catch(() => {});
    u = check(next, u);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  if (text.length > 2_000_000) throw new Error('response too large');
  return as === 'text' ? text : JSON.parse(text);
});

// ---- nymori account (Discord sign-in through nymori's server: backup, publishing, review)
const errText = (e) => String(e?.message || e);
const extId = (id) => {
  const s = String(id || '');
  if (!/^[a-z0-9-]{2,40}$/.test(s)) throw new Error('Invalid extension id');
  return s;
};
// "Wrong lyrics?" in the full-screen player: tell nymori's server (no account needed).
ipcMain.on('lyrics:report', (e, r) => {
  if (!sc || e.sender !== sc.webContents || !r || typeof r !== 'object') return;
  const data = {
    url: String(r.url || '').slice(0, 300),
    title: String(r.title || '').slice(0, 200),
    artist: String(r.artist || '').slice(0, 120),
    duration: Number(r.duration) || 0,
    lrclibId: Number.isInteger(r.lrclibId) ? r.lrclibId : null,
  };
  cloud.api('POST', '/lyrics/report', data, { anonymous: true }).catch((err) => DEV && console.log('[lyrics report]', err.message));
});

// Profiles and friends: the Friends view in the page asks through here (src/social.js checks it all).
ipcMain.handle('social:call', (e, op, args) => {
  if (!sc || e.sender !== sc.webContents) throw new Error('not allowed');
  return social.call(String(op), args);
});
app.on('before-quit', () => social.stop());

ipcMain.handle('account:get', () => {
  cloud.refresh();
  return cloud.state();
});
ipcMain.handle('account:signIn', () => cloud.signIn());
ipcMain.handle('account:cancel', () => cloud.cancel());
ipcMain.handle('account:reopen', () => cloud.reopenSignIn());
ipcMain.handle('account:signOut', () => cloud.signOut());
ipcMain.handle('account:backup', () => cloud.backup());
ipcMain.handle('account:restore', () => cloud.restore());
ipcMain.handle('account:autoBackup', (_e, on) => cloud.setAutoBackup(!!on));
ipcMain.handle('account:publish', async (_e, id) => {
  const { manifest, files, source } = marketplace.extensionFiles(String(id));
  if (source) throw new Error('This one came from the marketplace. Only your own extensions can be published.');
  if (!files.some((f) => f.path === 'manifest.json')) throw new Error('The extension needs a manifest.json');
  const payload = {};
  for (const f of files) payload[f.path] = f.content.toString('base64');
  return cloud.api('POST', '/extensions', { manifest, files: payload });
});
ipcMain.handle('account:myExtensions', () => cloud.api('GET', '/me/extensions'));
ipcMain.handle('account:unpublish', (_e, id) => cloud.api('DELETE', `/extensions/${extId(id)}`));
ipcMain.handle('account:report', (_e, id, reason) => cloud.api('POST', `/extensions/${extId(id)}/report`, { reason: String(reason || '').slice(0, 500) }));
ipcMain.handle('account:queue', () => cloud.api('GET', '/admin/queue'));
ipcMain.handle('account:decide', (_e, id, decision, note) =>
  cloud.api('POST', `/admin/extensions/${extId(id)}/${decision === 'approve' ? 'approve' : 'reject'}`, { note: String(note || '').slice(0, 300) })
);
// Admins: mark an extension's author as a verified publisher (or take it back).
ipcMain.handle('account:verify', (_e, userId, verified) => {
  if (!/^\d{5,25}$/.test(String(userId))) throw new Error('Invalid user');
  return cloud.api('POST', `/admin/users/${userId}/${verified ? 'verify' : 'unverify'}`, {});
});
// The code of an extension under review, as text, for reading before approving.
ipcMain.handle('account:viewExt', async (_e, id) => {
  // Anyone may read an approved extension's code before installing it; admins also see pending ones.
  const r = await cloud.api('GET', `/extensions/${extId(id)}`, undefined, { anonymous: !cloud.signedIn });
  const files = Object.entries(r.files || {}).map(([p, b64]) => ({ path: p, text: Buffer.from(b64, 'base64').toString('utf8').slice(0, 200_000) }));
  return { manifest: r.manifest, files };
});

// What a backup holds: your settings, your own themes, and which marketplace extensions you use.
async function collectBackup() {
  const s = store.get();
  const themes = [];
  const dir = content.userDir('themes');
  for (const f of fs.readdirSync(dir).filter((x) => x.toLowerCase().endsWith('.css'))) {
    const css = fs.readFileSync(path.join(dir, f), 'utf8');
    if (css.length < 200_000) themes.push({ file: f, css });
  }
  const extensions = Object.values(marketplace.installedExtensions())
    .map((x) => x.source)
    .filter((src) => src && (src.source === 'gallery' || src.source === 'community'))
    .map(({ source, id, remote }) => ({ source, id, remote }));
  return {
    settings: {
      theme: s.theme,
      layout: s.layout,
      adblock: s.adblock,
      extensions: s.extensions,
      rpc: { enabled: s.rpc.enabled, showPaused: s.rpc.showPaused, showButton: s.rpc.showButton },
      eq: s.eq,
      shortcuts: s.shortcuts,
    },
    themes,
    extensions,
  };
}

async function applyBackup(data) {
  const dir = content.userDir('themes');
  for (const t of Array.isArray(data.themes) ? data.themes : []) {
    const file = `${marketplace.safeId(String(t.file || '').replace(/\.css$/i, ''))}.css`;
    if (typeof t.css === 'string' && t.css.length < 200_000 && !/<\s*(script|html)/i.test(t.css)) fs.writeFileSync(path.join(dir, file), t.css);
  }
  const have = marketplace.installedExtensions();
  for (const x of Array.isArray(data.extensions) ? data.extensions : []) {
    if (!x || have[String(x.id).toLowerCase()]) continue;
    await marketplace.installExtension({ source: String(x.source), id: String(x.id), remote: x.remote && String(x.remote) }).catch(() => {});
  }
  const s = data.settings || {};
  if (typeof s.theme === 'string' && content.getTheme(s.theme)) store.set('theme', s.theme);
  if (s.layout === 'auto' || content.LAYOUTS.includes(s.layout)) store.set('layout', s.layout);
  if (typeof s.adblock === 'boolean') store.set('adblock', s.adblock);
  for (const [k, v] of Object.entries(s.extensions || {})) if (/^[a-z0-9._-]+$/.test(k) && typeof v === 'boolean') store.set(`extensions.${k}`, v);
  for (const k of ['enabled', 'showPaused', 'showButton']) if (typeof s.rpc?.[k] === 'boolean') store.set(`rpc.${k}`, s.rpc[k]);
  if (cleanEq(s.eq)) store.set('eq', cleanEq(s.eq));
  if (s.shortcuts) store.set('shortcuts', shortcuts.clean(s.shortcuts));
  rpc.configure(store.get('rpc'));
  await applyThemeToSoundCloud();
  broadcastUi('theme:changed', currentThemeCss());
  await applyLayout();
  broadcastUi('settings:changed', store.get());
  sc?.webContents.reload(); // load the restored extensions
}

// ---- extension marketplace
ipcMain.handle('market:extGallery', () => marketplace.extGallery());
ipcMain.handle('market:extCommunity', () => marketplace.extCommunity());
ipcMain.handle('market:extInstall', async (_e, item) => {
  if (!item || typeof item !== 'object') throw new Error('bad request');
  const id = await marketplace.installExtension({
    source: String(item.source),
    id: String(item.id || ''),
    remote: item.remote && String(item.remote),
    // What the install dialog showed: the download must match it.
    network: Array.isArray(item.network) ? item.network.map(String) : undefined,
  });
  cloud.noteChange();
  sc?.webContents.reload();
  return id;
});
ipcMain.handle('market:extUninstall', async (_e, id) => {
  marketplace.uninstallExtension(String(id));
  cloud.noteChange();
  sc?.webContents.reload();
});

// ---- theme marketplace
ipcMain.handle('market:gallery', () => marketplace.gallery());
ipcMain.handle('market:community', (_e, refresh) => marketplace.community({ refresh: !!refresh }));
ipcMain.handle('market:install', async (_e, item) => {
  if (!item || typeof item !== 'object') throw new Error('bad request');
  return marketplace.install({
    source: String(item.source),
    id: String(item.id || ''),
    name: String(item.name || ''),
    url: String(item.url || ''),
  });
});
ipcMain.handle('market:uninstall', async (_e, themeId) => {
  marketplace.uninstall(themeId);
  if (store.get('theme') === themeId) {
    store.set('theme', 'builtin:midnight');
    await applyThemeToSoundCloud();
    broadcastUi('theme:changed', currentThemeCss());
    await applyLayout();
  }
  return store.get();
});
ipcMain.handle('rpc:info', () => ({ hasDefaultId: rpc.hasDefaultId() }));

ipcMain.on('settings:open', openSettings);

// ---- Settings → General
const installDir = () => path.dirname(process.execPath);
ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  installed: updater.enabled(), // the installed app (not a dev run)
  installDir: app.isPackaged ? installDir() : '',
  openAtLogin: app.isPackaged ? app.getLoginItemSettings().openAtLogin : false,
  autoUpdates: store.get('updates')?.auto !== false,
  notifications: store.get('notifications')?.nowPlaying !== false,
  update: updater.state(),
}));
ipcMain.on('app:checkUpdates', () => updater.check());
ipcMain.on('app:showInstall', () => app.isPackaged && shell.openPath(installDir()));
ipcMain.on('app:showData', () => shell.openPath(app.getPath('userData')));
ipcMain.handle('app:uninstall', async () => {
  const exe = path.join(installDir(), `Uninstall ${app.getName()}.exe`);
  if (!app.isPackaged || !fs.existsSync(exe)) return { ok: false, error: 'Only the installed app can uninstall itself.' };
  const { response } = await dialog.showMessageBox(settingsWin || win, {
    type: 'warning',
    buttons: ['Uninstall', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    title: 'Uninstall nymori',
    message: 'Uninstall nymori?',
    detail: 'nymori will close and its uninstaller will start. Your themes, extensions and settings stay in your user folder unless the uninstaller removes them.',
  });
  if (response !== 0) return { ok: false };
  require('child_process').spawn(exe, [], { detached: true, stdio: 'ignore' }).unref();
  setTimeout(() => app.quit(), 300);
  return { ok: true };
});
ipcMain.handle('np:get', () => nowPlaying);
ipcMain.handle('settings:get', () => store.get());
ipcMain.handle('theme:css', () => currentThemeCss());
ipcMain.handle('rpc:status', () => rpc.status());

// Settings → Audio output. Device ids only mean something inside SoundCloud's page, so the list
// comes from there.
// Asking for devices makes Chromium start its camera service (~60 MB) for as long as the page that
// asked stays open, so ask from a short-lived hidden page on soundcloud.com (same ids as SoundCloud's
// page) and close it straight after.
ipcMain.handle('audio:outputs', async () => {
  if (!sc) return [];
  const probe = new BrowserWindow({ show: false, webPreferences: { session: sc.webContents.session, sandbox: true, contextIsolation: true } });
  try {
    await probe.loadURL('https://soundcloud.com/robots.txt');
    const list = await probe.webContents.executeJavaScript(
      `navigator.mediaDevices.enumerateDevices().then((l) => l.filter((d) => d.kind === 'audiooutput').map((d) => ({ id: d.deviceId, label: d.label })))`
    );
    return (Array.isArray(list) ? list : []).filter((d) => d.id !== 'default' && d.id !== 'communications');
  } catch {
    return [];
  } finally {
    probe.destroy();
  }
});

ipcMain.handle('layout:get', () => ({ chosen: store.get('layout'), effective: currentLayout() }));

// The swap button (title bar in Classic, top bar in the others): SoundCloud's interface <-> nymori's.
// Going to Classic remembers the layout you had, so swapping back restores it.
ipcMain.on('ui:swap', async () => {
  if (currentLayout() !== 'classic') {
    store.set('uiSwapBack', store.get('layout'));
    store.set('layout', 'classic');
  } else {
    const back = store.get('uiSwapBack');
    const themeLayout = content.getTheme(store.get('theme'))?.layout;
    const resolved = back === 'auto' ? themeLayout : back;
    store.set('layout', resolved && resolved !== 'classic' && content.LAYOUTS.includes(resolved) ? back : 'float');
  }
  await applyLayout();
  broadcastUi('settings:changed', store.get());
});
ipcMain.handle('themes:list', () =>
  content.listThemes().map(({ css, ...t }) => t) // the UI doesn't need the CSS itself
);
ipcMain.handle('extensions:list', () => {
  const installed = marketplace.installedExtensions();
  return content.listExtensions().map(({ js, css, ...ext }) => ({
    ...ext,
    enabled: isExtensionEnabled(ext),
    hasCss: !!css,
    hasJs: !!js,
    origin: ext.builtin ? 'builtin' : installed[ext.id]?.source?.source || 'local', // gallery | community | local
    repo: installed[ext.id]?.source?.repo || '',
  }));
});

ipcMain.handle('settings:set', async (_e, key, value) => {
  if (key === 'theme' && typeof value === 'string') {
    store.set('theme', value);
    await applyThemeToSoundCloud();
    broadcastUi('theme:changed', currentThemeCss());
    await applyLayout();
  } else if (key === 'layout' && (value === 'auto' || content.LAYOUTS.includes(value))) {
    store.set('layout', value);
    await applyLayout();
  } else if (key === 'adblock' && typeof value === 'boolean') {
    store.set('adblock', value);
    if (sc) {
      await adblock.setEnabled(sc.webContents.session, value);
      sc.webContents.reload();
    }
  } else if (/^extensions\.[a-z0-9._-]+$/.test(key) && typeof value === 'boolean') {
    store.set(key, value);
  } else if (/^rpc\.(enabled|showPaused|showButton)$/.test(key) && typeof value === 'boolean') {
    store.set(key, value);
    rpc.configure(store.get('rpc'));
  } else if (key === 'eq' && cleanEq(value)) {
    store.set('eq', cleanEq(value));
    pushEq();
  } else if (key === 'shortcuts' && value && typeof value === 'object') {
    store.set('shortcuts', shortcuts.clean(value));
    sc?.webContents.send('shortcuts:changed', store.get('shortcuts'));
  } else if (key === 'updates.auto' && typeof value === 'boolean') {
    store.set('updates.auto', value);
    updater.setAuto(value);
    if (value) updater.check(); // turned back on: catch up now
  } else if (key === 'audio.output' && (value === null || (value && typeof value === 'object'))) {
    const out = value && value.id ? { id: String(value.id).slice(0, 200), label: String(value.label || '').slice(0, 200) } : null;
    store.set('audio.output', out);
    sc?.webContents.executeJavaScript(`window.__cwEq && window.__cwEq.setOutput(${JSON.stringify(out)})`).catch(() => {});
  } else if (key === 'notifications.nowPlaying' && typeof value === 'boolean') {
    store.set(key, value);
  } else if (key === 'openAtLogin' && typeof value === 'boolean') {
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: value });
  } else if (key === 'rpc.clientId' && typeof value === 'string') {
    store.set(key, value.trim());
    rpc.configure(store.get('rpc'));
  } else {
    throw new Error(`Unknown setting: ${key}`);
  }
  cloud.noteChange();
  return store.get();
});

ipcMain.handle('folder:open', (_e, kind) => {
  if (kind === 'themes' || kind === 'extensions') return shell.openPath(content.userDir(kind));
});

ipcMain.handle('content:reload', async (_e, kind) => {
  if (kind === 'themes') {
    await applyThemeToSoundCloud();
    broadcastUi('theme:changed', currentThemeCss());
    await applyLayout();
  } else if (kind === 'extensions') {
    sc?.webContents.reload(); // simplest way to unload old extension code
  }
});

ipcMain.on('open-external', (_e, url) => {
  if (typeof url === 'string' && /^https:\/\//.test(url)) shell.openExternal(url);
});

// ---------------------------------------------------------------- lifecycle

app.on('window-all-closed', () => {
  rpc.shutdown();
  store.flush();
  app.quit();
});

if (DEV) app.on('ready', () => console.log('[cloudwave] dev mode'));
