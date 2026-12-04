// Preload for the SoundCloud view.
//  - watches SoundCloud's player bar and reports "now playing" to the main process
//  - runs player commands from the title bar
//  - exposes `window.cloudwave`, the API extensions get
const { contextBridge, ipcRenderer } = require('electron');

// The equalizer has to hook into Web Audio before SoundCloud's own scripts build their audio
// chain, so it's installed here, at document start, rather than with the rest of the shell.
try {
  const eq = ipcRenderer.sendSync('eq:boot');
  if (eq) contextBridge.executeInMainWorld({ func: (code) => (0, eval)(code), args: [eq] });
} catch (e) {
  console.error('[cloudwave] equalizer failed to start', e);
}

const VERSION = '0.7.0';
const $ = (sel) => document.querySelector(sel);

// SoundCloud's player bar selectors. If SoundCloud changes its markup, fix them here.
const SEL = {
  title: '.playbackSoundBadge__titleLink',
  artist: '.playbackSoundBadge__lightLink',
  artwork: '.playbackSoundBadge .image span, .playbackSoundBadge__avatar span',
  play: '.playControls__play',
  next: '.skipControl__next',
  prev: '.skipControl__previous',
  like: '.playbackSoundBadge__like',
  passed: '.playbackTimeline__timePassed span[aria-hidden="true"]',
  duration: '.playbackTimeline__duration span[aria-hidden="true"]',
  logo: '.header__logo a, a.header__logoLink',
  shuffle: '.shuffleControl',
  repeat: '.repeatControl',
  timeline: '.playbackTimeline__progressWrapper',
  volume: '.playControls .volume',
  mute: '.playControls .volume__speakerIcon',
  queueBtn: '.playbackSoundBadge__showQueue',
  queue: '.playControls .queue',
  userLink: '.header__userNavUsernameButton',
  userName: '.header__userNavUsernameButton .profileMenu__username, .header__userNavUsernameButton .header__userNavUsername',
  userAvatar: '.header__userNavUsernameButton span[style*="background-image"]',
};

// Which window layout is active. "classic" keeps SoundCloud's interface; the others hide it
// and nymori's shell (src/shell/shell.js) draws its own. Asked synchronously so the very
// first paint already has the right classes (no flash of SoundCloud's header).
let layout = 'classic';
try {
  layout = ipcRenderer.sendSync('shell:getLayout') || 'classic';
} catch {}
const LAYOUT_CLASSES = ['cw-shell', 'cw-layout-dock', 'cw-layout-float', 'cw-layout-panel'];

// Themes scope SoundCloud rules under html.cw-sc. SoundCloud rewrites <html>'s class
// attribute as it boots, so keep putting ours back.
function markRoot() {
  const root = document.documentElement;
  if (!root) return;
  const want = ['cw-sc'];
  if (layout !== 'classic') want.push('cw-shell', `cw-layout-${layout}`);
  for (const c of LAYOUT_CLASSES) if (!want.includes(c) && root.classList.contains(c)) root.classList.remove(c);
  for (const c of want) if (!root.classList.contains(c)) root.classList.add(c);
}
function watchRoot() {
  markRoot();
  if (document.documentElement) {
    new MutationObserver(markRoot).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  }
}
if (document.documentElement) watchRoot();
else document.addEventListener('DOMContentLoaded', watchRoot, { once: true });

// ---------------------------------------------------------------- reading the player

function parseTime(text) {
  if (!text) return 0;
  return text
    .replace(/[^\d:]/g, '')
    .split(':')
    .reduce((acc, part) => acc * 60 + (parseInt(part, 10) || 0), 0);
}

function readState() {
  const titleEl = $(SEL.title);
  if (!titleEl) return null;
  const title = (titleEl.getAttribute('title') || titleEl.textContent || '').trim();
  if (!title) return null;

  const artistEl = $(SEL.artist);
  const artist = artistEl ? (artistEl.getAttribute('title') || artistEl.textContent || '').trim() : '';

  const href = titleEl.getAttribute('href') || '';
  let url = '';
  try {
    url = href ? new URL(href.split('?')[0], 'https://soundcloud.com').href : '';
  } catch {}

  let artwork = '';
  const art = $(SEL.artwork);
  const m = art && /url\(["']?(.*?)["']?\)/.exec(art.style.backgroundImage || '');
  if (m) artwork = m[1].replace(/-t\d+x\d+\./, '-t500x500.');

  const playBtn = $(SEL.play);
  const repeatCls = $(SEL.repeat)?.className || '';
  const vol = $(SEL.volume);
  const level = vol ? parseInt(vol.dataset.level, 10) : 10;
  return {
    title,
    artist,
    url,
    artwork,
    playing: !!playBtn && playBtn.classList.contains('playing'),
    position: parseTime($(SEL.passed)?.textContent),
    duration: parseTime($(SEL.duration)?.textContent),
    artistUrl: artistEl?.getAttribute('href') || '',
    liked: !!$(`${SEL.like}.sc-button-selected`),
    shuffle: !!$(SEL.shuffle)?.classList.contains('m-shuffling'),
    repeat: /\bm-one\b/.test(repeatCls) ? 'one' : /\bm-all\b/.test(repeatCls) ? 'all' : 'none',
    volume: Number.isFinite(level) ? Math.max(0, Math.min(10, level)) / 10 : 1,
    muted: !!vol && (vol.classList.contains('muted') || level === 0),
  };
}

// ---------------------------------------------------------------- events for extensions

const listeners = new Map(); // event -> Set<fn>
function on(event, fn) {
  if (typeof fn !== 'function') return () => {};
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  return () => listeners.get(event)?.delete(fn);
}
function emit(event, data) {
  for (const fn of listeners.get(event) || []) {
    try {
      fn(data);
    } catch (e) {
      console.error(`[cloudwave] listener for "${event}" threw:`, e);
    }
  }
}

const trackKey = (s) => (s ? `${s.url}|${s.title}` : '');
let last = null;
let lastJson = 'null';

function poll() {
  const s = readState();
  const json = JSON.stringify(s);
  if (json === lastJson) return;
  if (trackKey(s) !== trackKey(last)) emit('track', s);
  if (s && last && s.playing !== last.playing) emit(s.playing ? 'play' : 'pause', s);
  emit('state', s);
  checkVolume();
  ipcRenderer.send('np:update', s);
  last = s;
  lastJson = json;
}
setInterval(poll, 500);

// ---------------------------------------------------------------- player commands

function click(sel) {
  const el = $(sel);
  if (!el) return false;
  el.click();
  return true;
}

// Seek by "clicking" SoundCloud's (hidden) timeline at a fraction of its width.
function seek(fraction) {
  const bar = $(SEL.timeline);
  if (!bar) return false;
  const r = bar.getBoundingClientRect();
  if (!r.width) return false;
  const f = Math.max(0, Math.min(1, Number(fraction) || 0));
  const opts = { bubbles: true, cancelable: true, button: 0, view: window, clientX: r.left + r.width * f, clientY: r.top + r.height / 2 };
  bar.dispatchEvent(new MouseEvent('mousedown', opts));
  document.dispatchEvent(new MouseEvent('mousemove', opts));
  document.dispatchEvent(new MouseEvent('mouseup', opts));
  return true;
}

// SoundCloud's volume works in steps of 10% (Shift+↑/↓), so step towards the target.
function volumeKey(up) {
  const key = up ? 'ArrowUp' : 'ArrowDown';
  const init = { key, code: key, keyCode: up ? 38 : 40, which: up ? 38 : 40, shiftKey: true, bubbles: true, cancelable: true };
  document.body.dispatchEvent(new KeyboardEvent('keydown', init));
  document.body.dispatchEvent(new KeyboardEvent('keyup', init));
}
function setVolume(v, retry = false) {
  const s = readState();
  const vol = $(SEL.volume);
  const cur = vol ? parseInt(vol.dataset.level, 10) || 0 : 10;
  const target = Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * 10);
  if (!retry && s?.muted && target > 0 && vol?.classList.contains('muted')) click(SEL.mute);
  for (let i = 0; i < Math.abs(target - cur); i++) volumeKey(target > cur);
  // SoundCloud sometimes swallows a step; check once and nudge.
  if (!retry) setTimeout(() => setVolume(v, true), 250);
  return true;
}

const player = {
  getState: () => readState(),
  toggle: () => click(SEL.play),
  play: () => (readState()?.playing ? true : click(SEL.play)),
  pause: () => (readState()?.playing ? click(SEL.play) : true),
  next: () => click(SEL.next),
  prev: () => click(SEL.prev),
  like: () => click(SEL.like),
  shuffle: () => click(SEL.shuffle),
  repeat: () => click(SEL.repeat),
  mute: () => click(SEL.mute),
  queue: () => click(SEL.queueBtn),
  seek,
  setVolume,
};

// Click SoundCloud's own "Sign in" button (its class names change, so match by text).
function openSignIn() {
  const all = [...document.querySelectorAll('button, a')].filter((el) => /^\s*sign in\s*$/i.test(el.textContent || ''));
  // Prefer a visible button; with a nymori layout SoundCloud's header is hidden, so fall back.
  const btn = all.find((el) => el.offsetParent !== null) || all[0];
  if (btn) btn.click();
  else toast('Already signed in, or the Sign in button isn’t on this page.');
}

ipcRenderer.on('player:cmd', (_e, cmd) => {
  if (cmd === 'signin') openSignIn();
  else if (cmd === 'openTrack') click(SEL.title); // SPA navigation keeps the music playing
  else if (cmd === 'home') click(SEL.logo) || (location.href = 'https://soundcloud.com/');
  else player[cmd]?.();
  setTimeout(poll, 150);
});

// What you actually hear, for extensions that play sound of their own (Music Video's YouTube
// player). level is the slider position (0..1); gain the loudness factor it stands for. Both
// SoundCloud's slider and nymori's 1% slider follow a level³ loudness curve.
let fineLevel = 1; // nymori's own slider (layouts); 1 in Classic
function getVolume() {
  const s = readState();
  const muted = !!s?.muted;
  const level = muted ? 0 : (s ? s.volume : 1) * fineLevel;
  return { level, gain: level ** 3, muted };
}
let lastVolume = '';
function checkVolume() {
  const v = getVolume();
  const json = JSON.stringify(v);
  if (json !== lastVolume) {
    lastVolume = json;
    emit('volume', v);
  }
}
player.getVolume = getVolume;

// ---------------------------------------------------------------- toasts

function toast(message, ms = 2600) {
  const host = document.body || document.documentElement;
  let box = document.getElementById('cw-toasts');
  if (!box) {
    box = document.createElement('div');
    box.id = 'cw-toasts';
    box.style.cssText =
      'position:fixed;right:calc(var(--cw-right,0px) + 20px);bottom:calc(var(--cw-bottom,52px) + 20px);z-index:2147483647;display:flex;flex-direction:column;gap:8px;pointer-events:none;';
    host.appendChild(box);
  }
  const el = document.createElement('div');
  el.textContent = String(message);
  el.style.cssText =
    'background:rgba(20,20,26,.94);color:#fff;font:500 13px system-ui,sans-serif;padding:10px 14px;border-radius:10px;' +
    'box-shadow:0 8px 24px rgba(0,0,0,.35);opacity:0;transform:translateY(6px);transition:all .18s ease;max-width:340px;';
  box.appendChild(el);
  requestAnimationFrame(() => {
    el.style.opacity = '1';
    el.style.transform = 'none';
  });
  setTimeout(() => {
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 250);
  }, ms);
}

// ---------------------------------------------------------------- keyboard shortcuts
// Settings → Shortcuts. Player shortcuts and the ones extensions register run here, in a capture
// listener on window. It runs before SoundCloud's own keyboard handling, so a key nymori uses
// never also triggers SoundCloud's version. (Key naming matches src/shortcuts.js.)

function keyName(code, key) {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock'].includes(key)) return '';
  code = String(code || '');
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  return /^[A-Za-z0-9]{1,24}$/.test(code) ? code : '';
}
function comboOf(e) {
  const name = keyName(e.code, e.key);
  if (!name) return '';
  return [(e.ctrlKey || e.metaKey) && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', name].filter(Boolean).join('+');
}
const COMBO = /^(?:(?:Ctrl|Alt|Shift)\+){0,3}[A-Za-z0-9]{1,24}$/;

let shortcutCfg = { player: [], overrides: {} };
try {
  shortcutCfg = ipcRenderer.sendSync('shortcuts:get') || shortcutCfg;
} catch {}
ipcRenderer.on('shortcuts:changed', (_e, overrides) => (shortcutCfg.overrides = overrides || {}));
const keysOf = (def) => (Object.hasOwn(shortcutCfg.overrides, def.id) ? shortcutCfg.overrides[def.id] : def.keys);

// SoundCloud's own keys for these actions. nymori handles them itself, so once one is moved
// to other keys or turned off, the old key stops doing anything.
const SC_KEYS = new Set(['Space', 'Shift+ArrowRight', 'Shift+ArrowLeft', 'Shift+ArrowUp', 'Shift+ArrowDown', 'L', 'M']);

// In nymori's layouts the shell owns the volume (1% steps); in Classic it's SoundCloud's.
function volumeStep(up) {
  if (layout !== 'classic' && listeners.get('shortcut')?.size) emit('shortcut', up ? 'volUp' : 'volDown');
  else volumeKey(up);
}
const PLAYER_RUN = {
  'player.toggle': () => player.toggle(),
  'player.next': () => player.next(),
  'player.prev': () => player.prev(),
  'player.like': () => player.like(),
  'player.mute': () => player.mute(),
  'player.shuffle': () => player.shuffle(),
  'player.repeat': () => player.repeat(),
  'player.volUp': () => volumeStep(true),
  'player.volDown': () => volumeStep(false),
};

const extShortcuts = new Map(); // "extId/id" -> { id, title, keys, ext, run }
function publishShortcuts() {
  ipcRenderer.send('shortcuts:ext', [...extShortcuts.values()].map(({ id, title, keys, ext }) => ({ id, title, keys, ext })));
}
function registerShortcut(extId, def) {
  if (!def || typeof def.run !== 'function') throw new Error('registerShortcut needs { id, title, keys, run() }');
  const id = `${extId}/${String(def.id || 'main').replace(/[^a-z0-9._-]/gi, '').slice(0, 40)}`;
  const keys = COMBO.test(String(def.keys || '')) ? String(def.keys) : '';
  extShortcuts.set(id, { id, title: String(def.title || id).slice(0, 60), keys, ext: extId, run: def.run });
  publishShortcuts();
  return () => {
    extShortcuts.delete(id);
    publishShortcuts();
  };
}

function runShortcut(id) {
  try {
    if (PLAYER_RUN[id]) PLAYER_RUN[id]();
    else extShortcuts.get(id)?.run();
  } catch (e) {
    console.error(`[cloudwave] shortcut ${id} failed:`, e);
  }
  setTimeout(poll, 150);
}
ipcRenderer.on('shortcuts:run', (_e, id) => runShortcut(String(id)));

const isEditable = (el) => !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName || ''));
function shortcutFor(e) {
  if (!e.isTrusted) return null; // e.g. the volume steps below, sent to SoundCloud on purpose
  // While typing, plain keys (and Shift+arrows, which select text) belong to the text field.
  if (isEditable(e.composedPath()[0]) && !(e.ctrlKey || e.altKey || e.metaKey)) return null;
  const combo = comboOf(e);
  if (!combo) return null;
  const def = shortcutCfg.player.find((d) => keysOf(d) === combo) || [...extShortcuts.values()].find((d) => keysOf(d) === combo);
  return def || (SC_KEYS.has(combo) ? { id: '' } : null);
}
window.addEventListener(
  'keydown',
  (e) => {
    const def = shortcutFor(e);
    if (!def) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    // Holding a key repeats it; only the volume should follow that.
    if (def.id && (!e.repeat || /^player\.vol/.test(def.id))) runShortcut(def.id);
  },
  true
);
for (const type of ['keypress', 'keyup']) {
  window.addEventListener(
    type,
    (e) => {
      if (shortcutFor(e)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true
  );
}

// ---------------------------------------------------------------- extension pages
// Like Spicetify's custom apps: an extension registers a page, it gets a button in the
// title bar, and opening it covers SoundCloud's content area (between header and player).

const pages = new Map(); // id -> { id, title, icon, render, cleanup }
// Things extensions offer to the rest of the app, e.g. the lyrics extension's lookup,
// which the full-screen player uses. name -> object with functions.
const services = new Map();
let pageHost = null;
let openPageId = null;
let openedAt = '';
const ICON_PATH = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]{1,4000}$/;

const pageList = () => [...pages.values()].map(({ id, title, icon }) => ({ id, title, icon }));
function publishPages() {
  ipcRenderer.send('pages:update', pageList());
  emit('pages', { pages: pageList(), active: openPageId });
}

function registerPage(extId, def) {
  if (!def || typeof def.render !== 'function') throw new Error('registerPage needs { title, render(container) }');
  const id = `${extId}/${String(def.id || 'main').replace(/[^a-z0-9_-]/gi, '')}`;
  pages.set(id, {
    id,
    title: String(def.title || extId).slice(0, 40),
    icon: ICON_PATH.test(def.icon || '') ? def.icon : '',
    render: def.render,
  });
  publishPages();
  return () => {
    if (openPageId === id) closePage();
    pages.delete(id);
    publishPages();
  };
}

function layoutPageHost() {
  if (!pageHost) return;
  if (layout !== 'classic') {
    // Cover the content area the shell leaves free (its edges are CSS variables on <html>).
    pageHost.style.top = 'var(--cw-top, 0px)';
    pageHost.style.bottom = 'var(--cw-bottom, 0px)';
    pageHost.style.left = 'var(--cw-left, 0px)';
    pageHost.style.right = 'var(--cw-right, 0px)';
    return;
  }
  pageHost.style.left = pageHost.style.right = '0px';
  const header = $('.header');
  const controls = $('.playControls');
  const top = header ? Math.max(0, header.getBoundingClientRect().bottom) : 0;
  const bottomEdge = controls ? controls.getBoundingClientRect().top : innerHeight;
  pageHost.style.top = `${top}px`;
  pageHost.style.bottom = `${Math.max(0, innerHeight - bottomEdge)}px`;
}

function openPage(id) {
  const page = pages.get(id);
  if (!page) return;
  closePage();
  pageHost = document.createElement('div');
  pageHost.id = 'cw-page';
  pageHost.style.cssText =
    'position:fixed;left:0;right:0;z-index:999;overflow-y:auto;' +
    'background:var(--background-surface-color,#121212);color:var(--font-primary-color,#fff);' +
    'font-family:var(--font-sans-serif-family,system-ui,sans-serif);';
  const container = document.createElement('div');
  container.className = 'cw-page-content';
  container.style.cssText = 'max-width:1240px;margin:0 auto;padding:28px 32px 48px;';
  pageHost.appendChild(container);
  document.body.appendChild(pageHost);
  layoutPageHost();
  openPageId = id;
  openedAt = location.href;
  ipcRenderer.send('pages:active', id);
  emit('pages', { pages: pageList(), active: id });
  try {
    const cleanup = page.render(container);
    if (typeof cleanup === 'function') page.cleanup = cleanup;
  } catch (e) {
    console.error(`[cloudwave] page ${id} failed to render:`, e);
    container.textContent = `This page crashed: ${e && e.message}`;
  }
}

function closePage() {
  if (!pageHost) return;
  const page = pages.get(openPageId);
  if (page && page.cleanup) {
    try {
      page.cleanup();
    } catch {}
    page.cleanup = null;
  }
  pageHost.remove();
  pageHost = null;
  openPageId = null;
  ipcRenderer.send('pages:active', null);
  emit('pages', { pages: pageList(), active: null });
}

ipcRenderer.on('page:open', (_e, id) => (openPageId === id ? closePage() : openPage(id)));
window.addEventListener('resize', layoutPageHost);
window.addEventListener('keydown', (e) => e.key === 'Escape' && pageHost && closePage());
// Clicking a SoundCloud link navigates underneath the page; close it so you see where you went.
setInterval(() => {
  if (pageHost && location.href !== openedAt) closePage();
  else layoutPageHost();
}, 400);

// Network access for extensions goes through the main process (SoundCloud's CSP blocks most hosts).
// The token says which extension is asking; the main process checks that extension's "network" list.
function extFetch(token, url, as = 'json') {
  return ipcRenderer.invoke('ext:fetch', token, String(url), as === 'text' ? 'text' : 'json');
}

// ---------------------------------------------------------------- the extension API

function forExtension(rawId, rawToken) {
  const id = String(rawId);
  const token = String(rawToken || '');
  const ns = `cloudwave:ext:${id}:`;
  return {
    id,
    version: VERSION,
    player,
    on,
    storage: {
      get(key, fallback) {
        try {
          const v = localStorage.getItem(ns + key);
          return v == null ? fallback : JSON.parse(v);
        } catch {
          return fallback;
        }
      },
      set(key, value) {
        try {
          localStorage.setItem(ns + key, JSON.stringify(value));
        } catch {}
      },
      remove(key) {
        try {
          localStorage.removeItem(ns + key);
        } catch {}
      },
    },
    toast,
    registerPage: (def) => registerPage(id, def),
    registerShortcut: (def) => registerShortcut(id, def),
    provide(name, impl) {
      if (!/^[a-z0-9-]{1,32}$/.test(String(name)) || !impl || typeof impl !== 'object') return;
      services.set(String(name), impl);
      emit('services', [...services.keys()]);
    },
    openPage: (pageId) => openPage(`${id}/${pageId || 'main'}`),
    closePage,
    fetch: (url, as) => extFetch(token, url, as),
    addStyle(css) {
      const st = document.createElement('style');
      st.dataset.cloudwaveExt = id;
      st.textContent = String(css);
      (document.head || document.documentElement).appendChild(st);
      return () => st.remove();
    },
    log: (...args) => console.log(`[${id}]`, ...args),
  };
}

contextBridge.exposeInMainWorld('cloudwave', { version: VERSION, forExtension });

// ---------------------------------------------------------------- the shell bridge
// Used by nymori's own layouts (src/shell/shell.js, injected by the main process).

let winState = { maximized: false };
ipcRenderer.on('win:state', (_e, st) => {
  winState = st;
  emit('win', st);
});
let updateState = { status: 'idle' };
ipcRenderer.invoke('update:state').then((s) => s && (updateState = s), () => {});
ipcRenderer.on('update:state', (_e, s) => {
  updateState = s;
  emit('update', s);
});
ipcRenderer.on('shell:layout', (_e, next) => {
  layout = next || 'classic';
  markRoot();
  layoutPageHost();
  emit('layout', layout);
});

// SoundCloud is a single-page app: clicking a real link lets its router navigate without
// reloading, so the music keeps playing.
function navigate(href) {
  let u;
  try {
    u = new URL(String(href), location.origin);
  } catch {
    return;
  }
  if (u.origin !== location.origin) return;
  const a = document.createElement('a');
  a.href = u.pathname + u.search;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function readUser() {
  const link = $(SEL.userLink);
  if (!link) return null;
  const href = link.getAttribute('href') || '';
  const avatarEl = $(SEL.userAvatar);
  // The avatar's label reads "<name>’s avatar" (wrapped in bidi marks); it's the only place the name is.
  const label = (avatarEl?.getAttribute('aria-label') || '').replace(/[\u200e\u200f\u2066-\u2069]/g, '');
  const name = label.replace(/[’']s avatar$/i, '').trim() || href.replace(/^\//, '');
  const m = /url\(["']?(.*?)["']?\)/.exec(avatarEl?.style.backgroundImage || '');
  return { href, name, avatar: m ? m[1].replace(/-t\d+x\d+\./, '-t200x200.') : '' };
}

// Profiles and friends (the shell's Friends view). The main process decides what each request
// may do (src/social.js); arguments are copied to plain data on the way.
const SOCIAL_OPS = new Set(['account', 'signIn', 'cancelSignIn', 'me', 'profile', 'saveProfile', 'saveFavorites', 'friends', 'search', 'addFriend', 'removeFriend', 'report', 'scLink', 'scStart', 'scCheck', 'scShow', 'scUnlink', 'scLookup', 'uploadBanner', 'removeBanner']);
let socialAccount = null;
ipcRenderer.on('social:account', (_e, a) => {
  socialAccount = a;
  emit('account', a);
});
const social = {
  call: (op, ...args) =>
    SOCIAL_OPS.has(op) ? ipcRenderer.invoke('social:call', op, JSON.parse(JSON.stringify(args))) : Promise.reject(new Error('Unknown request')),
  account: () => socialAccount,
};

const SHELL_CMDS = new Set(['toggle', 'next', 'prev', 'like', 'shuffle', 'repeat', 'mute', 'queue']);
contextBridge.exposeInMainWorld('cloudwaveShell', {
  layout: () => layout,
  state: () => readState(),
  user: () => readUser(),
  window: () => winState,
  on: (ev, fn) => (['state', 'track', 'pages', 'layout', 'win', 'services', 'update', 'shortcut', 'account'].includes(ev) ? on(ev, fn) : () => {}),
  social,
  update: () => updateState,
  installUpdate: () => ipcRenderer.send('update:install'),
  service: (name) => services.get(String(name)) || null,
  reportLyrics: (r) => ipcRenderer.send('lyrics:report', r && typeof r === 'object' ? { ...r } : null),
  reportVolume(level) {
    fineLevel = Math.max(0, Math.min(1, Number(level) || 0));
    checkVolume();
  },
  cmd(name, arg) {
    if (name === 'seek') seek(arg);
    else if (name === 'volume') setVolume(arg);
    else if (name === 'openTrack') click(SEL.title);
    else if (SHELL_CMDS.has(name)) player[name]();
    setTimeout(poll, 120);
  },
  navigate,
  search: (q) => q && navigate(`/search?q=${encodeURIComponent(String(q).slice(0, 200))}`),
  signIn: () => openSignIn(),
  pages: () => ({ pages: pageList(), active: openPageId }),
  openPage: (id) => (openPageId === id ? closePage() : openPage(String(id))),
  closePage,
  win: (action) => {
    if (['minimize', 'maximize', 'close'].includes(action)) ipcRenderer.send(`win:${action}`);
  },
  nav: (action) => ['back', 'forward', 'reload'].includes(action) && ipcRenderer.send('nav', action),
  settings: () => ipcRenderer.send('settings:open'),
  swapUi: () => ipcRenderer.send('ui:swap'),
});
