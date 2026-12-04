// nymori shell: our own navigation, player and window controls, drawn over SoundCloud's page.
// Injected by the main process into the page (wrapped in a function that receives `css`).
// It lives in a shadow root so SoundCloud's styles can't reach it; themes style it through
// --cw-* variables and ::part(). It talks to the app only through window.cloudwaveShell.
const api = window.cloudwaveShell;
if (!api || document.getElementById('cw-shell')) return;

// ---------------------------------------------------------------- icons (24x24 path data)
const I = {
  home: 'M12 3 3 10.2V21h6.5v-6h5v6H21V10.2z',
  feed: 'M5 4h14a1 1 0 0 1 1 1v3H4V5a1 1 0 0 1 1-1m-1 6h16v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zm3 3v2h6v-2z',
  library: 'M4 4h3v16H4zm5 0h3v16H9zm5.6.6 2.9-.8 4.2 15.4-2.9.8z',
  heart: 'M12 20.6 10.6 19.3C5.6 14.8 2.3 11.8 2.3 8.1A4.9 4.9 0 0 1 7.2 3.2c1.9 0 3.6.9 4.8 2.3a6.4 6.4 0 0 1 4.8-2.3 4.9 4.9 0 0 1 4.9 4.9c0 3.7-3.3 6.7-8.3 11.2z',
  heartLine: 'M16.8 3.2A6.4 6.4 0 0 0 12 5.5a6.4 6.4 0 0 0-4.8-2.3 4.9 4.9 0 0 0-4.9 4.9c0 3.7 3.3 6.7 8.3 11.2L12 20.6l1.4-1.3c5-4.5 8.3-7.5 8.3-11.2a4.9 4.9 0 0 0-4.9-4.9m-4.7 14.6-.1.1-.1-.1C7.2 13.6 4.3 11 4.3 8.1c0-1.7 1.2-2.9 2.9-2.9 1.3 0 2.6.9 3.1 2h1.9c.5-1.1 1.8-2 3.1-2 1.7 0 2.9 1.2 2.9 2.9 0 2.9-2.9 5.5-7.6 9.7',
  playlist: 'M3 6h12v2H3zm0 4h12v2H3zm0 4h8v2H3zm14-4v6.2a3 3 0 1 0 2 2.8V12h3v-2z',
  album: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m0 14.5a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9m0-5.5a1 1 0 1 0 0 2 1 1 0 0 0 0-2',
  people: 'M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6m-8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6m0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13m8 0-.9.1c1.2.8 1.9 2 1.9 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5',
  history: 'M13 3a9 9 0 0 0-9 9H1l3.9 3.9L9 12H6a7 7 0 1 1 2.1 5l-1.4 1.4A9 9 0 1 0 13 3m-1 5v5l4.3 2.5.7-1.2-3.5-2.1V8z',
  search: 'M15.5 14h-.8l-.3-.3a6.5 6.5 0 1 0-.7.7l.3.3v.8l5 5 1.5-1.5zm-6 0a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9',
  back: 'M15.4 7.4 14 6l-6 6 6 6 1.4-1.4L10.8 12z',
  fwd: 'M8.6 16.6 10 18l6-6-6-6-1.4 1.4 4.6 4.6z',
  swap: 'M7 7h11.2l-2.6-2.6L17 3l5 5-5 5-1.4-1.4L18.2 9H7zm10 10H5.8l2.6 2.6L7 21l-5-5 5-5 1.4 1.4L5.8 15H17z',
  gear: 'M19.1 12.9a7 7 0 0 0 0-1.8l2-1.6a.5.5 0 0 0 .1-.6l-1.9-3.3a.5.5 0 0 0-.6-.2l-2.4 1a7 7 0 0 0-1.6-.9l-.4-2.6a.5.5 0 0 0-.5-.4h-3.8a.5.5 0 0 0-.5.4L9.2 5.5a7 7 0 0 0-1.6.9l-2.4-1a.5.5 0 0 0-.6.2L2.7 8.9a.5.5 0 0 0 .1.6l2 1.6a7 7 0 0 0 0 1.8l-2 1.6a.5.5 0 0 0-.1.6l1.9 3.3c.1.2.4.3.6.2l2.4-1c.5.4 1 .7 1.6.9l.4 2.6c0 .2.3.4.5.4h3.8c.2 0 .4-.2.5-.4l.4-2.6c.6-.2 1.1-.5 1.6-.9l2.4 1c.2.1.5 0 .6-.2l1.9-3.3a.5.5 0 0 0-.1-.6zM12 15.6a3.6 3.6 0 1 1 0-7.2 3.6 3.6 0 0 1 0 7.2',
  play: 'M8 5.1v13.8a1 1 0 0 0 1.5.9l10.6-6.9a1 1 0 0 0 0-1.7L9.5 4.2A1 1 0 0 0 8 5.1',
  pause: 'M7 4h3.5a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1m6.5 0H17a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1',
  next: 'M5.6 18.4 14.4 12 5.6 5.6zM16 6h2.4v12H16z',
  prev: 'M5.6 6H8v12H5.6zm2.8 6 8.8 6.4V5.6z',
  shuffle: 'M10.6 9.2 5.4 4 4 5.4l5.2 5.2zM14.5 4l2 2L4 18.6 5.4 20 18 7.5l2 2V4zm.3 9.4-1.4 1.4 3.1 3.1-2 2H20v-5.5l-2 2z',
  repeat: 'M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2z',
  repeatOne: 'M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2zm-4-2V9h-1l-2 1v1h1.5v4z',
  queue: 'M3 6h12v2H3zm0 4h12v2H3zm0 4h8v2H3zm13-1v8l6-4z',
  vol: 'M3 9v6h4l5 5V4L7 9zm13.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4M14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6',
  volLow: 'M5 9v6h4l5 5V4L9 9zm13.5 3A4.5 4.5 0 0 0 16 8v8a4.5 4.5 0 0 0 2.5-4',
  mute: 'M16.5 12A4.5 4.5 0 0 0 14 8v2.2l2.5 2.5zm2.5 0c0 .9-.2 1.8-.5 2.6l1.5 1.5A9 9 0 0 0 14 3.2v2.1a7 7 0 0 1 5 6.7M4.3 3 3 4.3 7.7 9H3v6h4l5 5v-6.7l4.3 4.3a7 7 0 0 1-2.3 1.2v2.1a9 9 0 0 0 3.7-1.8l2 2 1.3-1.3-9-9zM12 4 9.9 6.1 12 8.2z',
  expand: 'M4 4h6v2H6v4H4zm10 0h6v6h-2V6h-4zM4 14h2v4h4v2H4zm14 0h2v6h-6v-2h4z',
  collapse: 'M7.4 15.4 6 14l6-6 6 6-1.4 1.4-4.6-4.6z',
  min: 'M5 11.5h14v1H5z',
  max: 'M5.5 5.5h13v13h-13z',
  restore: 'M8 5h11v11h-2v2H5V7h3zm1 2h8v8h1V6H9zM6 8v9h10V8z',
  close: 'M6.4 5 5 6.4 10.6 12 5 17.6 6.4 19l5.6-5.6 5.6 5.6 1.4-1.4-5.6-5.6L19 6.4 17.6 5 12 10.6z',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8m0 2c-2.7 0-8 1.3-8 4v2h16v-2c0-2.7-5.3-4-8-4',
  lyrics: 'M4 5h11v2H4zm0 4h11v2H4zm0 4h7v2H4zm13-8v8.2a3 3 0 1 0 2 2.8V8h3V5z',
  download: 'M5 20h14v-2H5zM19 9h-4V3H9v6H5l7 7z',
  upload: 'M5 20h14v-2H5zM9 16h6v-6h4l-7-7-7 7h4z',
  playlistAdd: 'M3 6h12v2H3zm0 4h12v2H3zm0 4h8v2H3zm14-3h2v3h3v2h-3v3h-2v-3h-3v-2h3z',
  friends: 'M16.5 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6m7.5 3c-1.8 0-5.5.9-5.5 2.8V19h11v-2.2c0-1.9-3.7-2.8-5.5-2.8M9 13c-2.3 0-7 1.2-7 3.5V19h7v-2.2c0-.9.3-2.3 2.4-3.5C10.5 13.1 9.7 13 9 13',
  star: 'M12 17.3 18.2 21l-1.6-7L22 9.2l-7.2-.6L12 2 9.2 8.6 2 9.2 7.4 14l-1.6 7z',
  more: 'M6 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4m6 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4m6 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4',
  rows: 'M4 5h16v2H4zm0 6h16v2H4zm0 6h16v2H4z',
  grid: 'M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z',
  clock: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16m-1 3v6l5 3 1-1.7-4-2.3V7z',
  starLine: 'M22 9.2l-7.2-.6L12 2 9.2 8.6 2 9.2 7.4 14l-1.6 7L12 17.3 18.2 21l-1.6-7zM12 15.4l-3.8 2.3 1-4.3-3.3-2.9 4.4-.4L12 6.1l1.7 4 4.4.4-3.3 2.9 1 4.3z',
};
// Filled in by social.js (profiles and friends), which runs after this file in the same scope.
const socialHooks = { open: null, close: null, isOpen: () => false, badge: 0 };

// Home and Library; Liked songs, Playlists and Albums live inside the Library (views.js). In the
// top bar Library stays lit on those pages too (tabMatch); the sidebar lists them separately.
const NAV = [
  { id: 'home', label: 'Home', href: '/discover', icon: 'home', match: /^\/(discover)?$/ },
  { id: 'library', label: 'Library', href: '/you/library', icon: 'library', match: /^\/you\/library/, tabMatch: /^\/you\/(library|likes|sets|albums)\b/ },
];
const MINE = [
  { id: 'likes', label: 'Liked songs', href: '/you/likes', icon: 'heart', match: /^\/you\/likes/ },
  { id: 'sets', label: 'Playlists', href: '/you/sets', icon: 'playlist', match: /^\/you\/sets/ },
  { id: 'albums', label: 'Albums', href: '/you/albums', icon: 'album', match: /^\/you\/albums/ },
];

// ---------------------------------------------------------------- DOM helpers

const SVGNS = 'http://www.w3.org/2000/svg';
function icon(name) {
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVGNS, 'path');
  p.setAttribute('d', I[name] || name);
  svg.appendChild(p);
  return svg;
}
function setIcon(btn, name) {
  const p = btn.querySelector('svg path');
  if (p) p.setAttribute('d', I[name] || name);
}
function el(tag, cls, ...kids) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const k of kids) if (k != null) e.append(k);
  return e;
}
function btn(cls, iconName, title, onClick) {
  const b = el('button', `ib ${cls || ''}`.trim(), icon(iconName));
  b.type = 'button';
  if (title) b.title = title;
  if (onClick) b.addEventListener('click', onClick);
  return b;
}
const fmt = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

// ---------------------------------------------------------------- build

const host = document.createElement('div');
host.id = 'cw-shell';
host.style.cssText = 'position:fixed;inset:0;z-index:1000;pointer-events:none;display:block;';
const root = host.attachShadow({ mode: 'open' });
// Typing in the shell's text boxes (search, extension pages' inputs) must not reach SoundCloud's
// keyboard shortcuts. SoundCloud ignores keys typed into inputs, but from outside the shadow root
// every key looks like it came from a plain <div>, so it treated letters and Space as shortcuts
// (play/pause, like, mute…) and swallowed them. Keys stop at the shell when a text box has focus.
const isTyping = (e) => {
  const t = e.composedPath()[0];
  return !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''));
};
for (const type of ['keydown', 'keypress', 'keyup']) {
  host.addEventListener(type, (e) => {
    if (isTyping(e) && !(e.ctrlKey || e.metaKey || e.altKey)) e.stopPropagation();
  });
}
const style = document.createElement('style');
style.textContent = css;
root.appendChild(style);

const app = el('div', 'app');
app.setAttribute('part', 'app');
root.appendChild(app);

// --- top bar
const back = btn('', 'back', 'Back (Alt+←)', () => api.nav('back'));
const fwd = btn('', 'fwd', 'Forward (Alt+→)', () => api.nav('forward'));
const searchInput = el('input');
searchInput.type = 'search';
searchInput.placeholder = 'Search artists, tracks, playlists';
searchInput.spellcheck = false;
const searchForm = el('form', 'search', icon('search'), searchInput);
searchForm.setAttribute('part', 'search');
searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const q = searchInput.value.trim();
  if (q) api.search(q);
  searchInput.blur();
});
const tabs = el('nav', 'tabs');
tabs.setAttribute('part', 'tabs');
const maxBtn = btn('', 'max', 'Maximize', () => api.win('maximize'));
const winCtl = el(
  'div',
  'win',
  btn('', 'min', 'Minimize', () => api.win('minimize')),
  maxBtn,
  btn('close', 'close', 'Close', () => api.win('close'))
);
const brandTop = el('div', 'brand', el('i', 'logo'), el('span', '', 'nymori'));
// Discord-style "an update is ready" button; restarts into the new version.
const updateBtn = el('button', 'update', icon('download'), el('span', '', 'Update'));
updateBtn.type = 'button';
updateBtn.title = 'Restart to install the update';
updateBtn.addEventListener('click', () => api.installUpdate());
const top = el(
  'header',
  'top',
  brandTop,
  el('div', 'hist', back, fwd),
  tabs,
  searchForm,
  el('div', 'drag'),
  updateBtn,
  btn('swap', 'swap', "Switch to SoundCloud's interface", () => api.swapUi()),
  btn('settings', 'gear', 'Settings (Ctrl+,)', () => api.settings()),
  winCtl
);
top.setAttribute('part', 'top');

// --- sidebar
const navBox = el('nav', 'nav');
const userBox = el('div', 'user');
const side = el('aside', 'side', el('div', 'brand', el('i', 'logo'), el('span', '', 'nymori')), navBox, userBox);
side.setAttribute('part', 'side');

// --- player
const artImg = el('img');
artImg.alt = '';
const artBtn = el('button', 'art', artImg, el('span', 'artHint', icon('expand')));
artBtn.type = 'button';
artBtn.title = 'Now playing';
artBtn.setAttribute('part', 'art');
const titleEl = el('a', 'title');
const artistEl = el('a', 'artist');
titleEl.addEventListener('click', (e) => {
  e.preventDefault();
  api.cmd('openTrack');
});
artistEl.addEventListener('click', (e) => {
  e.preventDefault();
  if (state?.artistUrl) api.navigate(state.artistUrl);
});
const likeBtn = btn('like', 'heartLine', 'Like (L)', () => api.cmd('like'));
const shuffleBtn = btn('toggle', 'shuffle', 'Shuffle', () => api.cmd('shuffle'));
const prevBtn = btn('', 'prev', 'Previous', () => api.cmd('prev'));
const playBtn = btn('play', 'play', 'Play / Pause (Space)', () => api.cmd('toggle'));
const nextBtn = btn('', 'next', 'Next', () => api.cmd('next'));
const repeatBtn = btn('toggle', 'repeat', 'Repeat', () => api.cmd('repeat'));
const curEl = el('span', 'time cur', '0:00');
const durEl = el('span', 'time dur', '0:00');
const fill = el('div', 'fill');
const knob = el('div', 'knob-track', el('div', 'knob')); // moved with transform: see shell.css
const bar = el('div', 'bar', el('div', 'rail', fill), knob);
bar.setAttribute('part', 'progress');
const progress = el('div', 'progress', curEl, bar, durEl);
const muteBtn = btn('', 'vol', 'Mute (M)', () => api.cmd('mute'));
// ---------------------------------------------------------------- fine volume
// SoundCloud's own volume has only 11 steps (0, 10, …, 100%). nymori leaves SoundCloud at 100%
// and scales the audio itself in 1% steps: whatever volume SoundCloud gives an <audio> element is
// multiplied by ours. SoundCloud still reads back the value it set, so it never notices. Only
// active in nymori's layouts; in Classic, SoundCloud's own slider is in charge.
// Like SoundCloud's slider, the percentage follows a loudness curve (level³), so each step sounds
// like an even change instead of everything happening at the bottom of the slider.
const fineVol = (() => {
  const KEY = 'cw-volume';
  let level = 1; // slider position, 0..1
  let gain = 1; // what the audio is multiplied by: level³
  let active = true;
  try {
    const v = parseFloat(localStorage.getItem(KEY));
    if (v >= 0 && v <= 1) {
      level = v;
      gain = v ** 3;
    }
  } catch {}
  const desc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'volume');
  const asked = new WeakMap(); // element -> the volume SoundCloud set
  const seen = new Set(); // WeakRefs to the elements we've touched
  const apply = (el) => {
    try {
      desc.set.call(el, Math.max(0, Math.min(1, asked.get(el) * (active ? gain : 1))));
    } catch {}
  };
  const adopt = (el) => {
    if (asked.has(el)) return;
    asked.set(el, desc.get.call(el));
    seen.add(new WeakRef(el));
  };
  Object.defineProperty(HTMLMediaElement.prototype, 'volume', {
    configurable: true,
    enumerable: desc.enumerable,
    get() {
      return asked.has(this) ? asked.get(this) : desc.get.call(this);
    },
    set(v) {
      adopt(this);
      asked.set(this, Number(v));
      apply(this);
    },
  });
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    if (!asked.has(this)) {
      adopt(this);
      apply(this);
    }
    return play.apply(this, args);
  };
  const applyAll = () => {
    for (const ref of seen) {
      const el = ref.deref();
      if (el) apply(el);
      else seen.delete(ref);
    }
  };
  let saveTimer = 0;
  // Extensions (e.g. Music Video, whose YouTube player has its own sound) follow this volume.
  const report = () => api.reportVolume?.(active ? level : 1);
  report();
  return {
    get: () => level,
    set(v) {
      level = Math.max(0, Math.min(1, v));
      gain = level ** 3;
      applyAll();
      report();
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        try {
          localStorage.setItem(KEY, String(level));
        } catch {}
      }, 300);
    },
    setActive(on) {
      active = !!on;
      applyAll();
      report();
    },
  };
})();

const volRange = el('input', 'vol');
volRange.type = 'range';
volRange.min = '0';
volRange.max = '100';
volRange.step = '1';
volRange.title = 'Volume';
// SoundCloud has to sit at 100% (and unmuted) for our percentage to be the real one.
let scVolumeFixedAt = 0;
function setFineVolume(v) {
  v = Math.max(0, Math.min(1, v));
  if (v > 0 && state && (state.muted || state.volume < 1) && performance.now() - scVolumeFixedAt > 800) {
    scVolumeFixedAt = performance.now();
    api.cmd('volume', 1);
  }
  fineVol.set(v);
  volRange.value = String(Math.round(v * 100));
  volRange.title = `Volume ${volRange.value}%`;
  paintRange();
}
volRange.addEventListener('input', () => {
  volDragging = true;
  setFineVolume(Number(volRange.value) / 100); // live while dragging, not only on release
});
volRange.addEventListener('change', () => {
  setTimeout(() => (volDragging = false), 600);
});
// Scroll over the slider: 2% per notch (hold Shift for 1%).
volRange.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    volDragging = true;
    const step = (e.shiftKey ? 1 : 2) * (e.deltaY < 0 || e.deltaX < 0 ? 1 : -1);
    setFineVolume((Number(volRange.value) + step) / 100);
    clearTimeout(volRange.wheelTimer);
    volRange.wheelTimer = setTimeout(() => (volDragging = false), 600);
  },
  { passive: false }
);
// Volume shortcuts (Settings → Shortcuts): 5% a press.
api.on('shortcut', (action) => {
  if (action === 'volUp' || action === 'volDown') setFineVolume((Number(volRange.value) + (action === 'volUp' ? 5 : -5)) / 100);
});
const queueBtn = btn('', 'queue', 'Next up', () => api.cmd('queue'));
const fullBtn = btn('', 'expand', 'Now playing', () => openFull(true));

const player = el(
  'footer',
  'player empty',
  el('div', 'nowp', artBtn, el('div', 'meta', titleEl, artistEl), likeBtn),
  el('div', 'center', el('div', 'ctrls', shuffleBtn, prevBtn, playBtn, nextBtn, repeatBtn), progress),
  el('div', 'extra', queueBtn, el('div', 'volume', muteBtn, volRange), fullBtn),
  el('div', 'idle', 'Pick something to play')
);
player.setAttribute('part', 'player');
artBtn.addEventListener('click', () => openFull(true));

// --- full-screen now playing
const fullBg = el('div', 'fbg');
const fullArt = el('img', 'fart');
fullArt.alt = '';
const fullTitle = el('div', 'ftitle');
const fullArtist = el('a', 'fartist');
fullArtist.addEventListener('click', (e) => {
  e.preventDefault();
  if (state?.artistUrl) {
    openFull(false);
    api.navigate(state.artistUrl);
  }
});
const fPlay = btn('play big', 'play', 'Play / Pause', () => api.cmd('toggle'));
const fLike = btn('like', 'heartLine', 'Like', () => api.cmd('like'));
const fShuffle = btn('toggle', 'shuffle', 'Shuffle', () => api.cmd('shuffle'));
const fRepeat = btn('toggle', 'repeat', 'Repeat', () => api.cmd('repeat'));
const fCur = el('span', 'time cur', '0:00');
const fDur = el('span', 'time dur', '0:00');
const fFill = el('div', 'fill');
const fKnob = el('div', 'knob-track', el('div', 'knob'));
const fBar = el('div', 'bar', el('div', 'rail', fFill), fKnob);
// Lyrics (NetEase-style): the cover turns into a spinning record on the left and the synced
// lines scroll on the right, the current one big and bright, the rest fading and blurring with
// distance. Click a line to jump there. Needs the Lyrics extension (it does the lookup).
const fLyricsBtn = btn('toggle lyr', 'lyrics', 'Lyrics', () => setLyrics(!full.classList.contains('lyrics-on')));
const lyrList = el('div', 'lyrlist');
const lyrMsg = el('div', 'lyrmsg');
const lyrNote = el('div', 'lyrnote');
const lyrPlain = el('div', 'lyrplain');
const lyrWrap = el('div', 'lyrwrap', lyrList, lyrPlain);
// "Wrong lyrics?": shows on hover, quietly, at the bottom of the lyrics. It skips that match for
// this track (the next best one shows, if any) and reports it to nymori's server.
const lyrReport = el('button', 'lyrreport', 'Wrong lyrics?');
lyrReport.type = 'button';
lyrReport.title = 'These lyrics are for a different song';
lyrReport.addEventListener('click', reportWrongLyrics);
const lyrPanel = el('div', 'flyr', lyrNote, lyrWrap, lyrMsg, lyrReport);

const full = el(
  'div',
  'full',
  fullBg,
  btn('fclose', 'collapse', 'Close (Esc)', () => openFull(false)),
  el(
    'div',
    'fbody',
    el(
      'div',
      'fmain',
      el('div', 'disc', fullArt),
      el(
      'div',
      'finfo',
      fullTitle,
      fullArtist,
      el('div', 'progress', fCur, fBar, fDur),
      el('div', 'ctrls', fShuffle, btn('', 'prev', 'Previous', () => api.cmd('prev')), fPlay, btn('', 'next', 'Next', () => api.cmd('next')), fRepeat),
      el('div', 'frow', fLike, btn('', 'queue', 'Next up', () => {
        openFull(false); // the queue drawer lives in the page, under this view
        api.cmd('queue');
      }), fLyricsBtn)
    )
    ),
    lyrPanel
  )
);
full.setAttribute('part', 'now-playing');

app.append(top, side, player, full);
document.body.appendChild(host);

// ---------------------------------------------------------------- navigation

function navItem(item) {
  const b = el('button', 'item', icon(item.icon), el('span', 'lbl', item.label));
  b.type = 'button';
  b.title = item.label;
  b.dataset.id = item.id;
  b.setAttribute('part', 'nav-item');
  b.addEventListener('click', () => {
    socialHooks.close?.();
    api.closePage();
    api.navigate(item.href);
  });
  return b;
}
// Friends: nymori's own view (social.js), not a SoundCloud page.
const FRIENDS = { id: 'friends', label: 'Friends', icon: 'friends' };
function friendsItem() {
  const b = el('button', 'item', icon(FRIENDS.icon), el('span', 'lbl', FRIENDS.label));
  b.type = 'button';
  b.title = FRIENDS.label;
  b.dataset.id = FRIENDS.id;
  b.setAttribute('part', 'nav-item');
  b.addEventListener('click', () => (socialHooks.isOpen() ? socialHooks.close?.() : socialHooks.open?.()));
  return b;
}
let pageState = api.pages();

function renderNav() {
  navBox.replaceChildren(
    ...NAV.map(navItem),
    friendsItem(),
    el('div', 'sect', 'Your music'),
    ...MINE.map(navItem)
  );
  // Top bar: just Home, Library and Friends; extension pages go in the "More" menu.
  tabs.replaceChildren(...NAV.map(navItem), friendsItem());
  moreMenu.replaceChildren();
  closeMore();
  if (pageState.pages.length) {
    navBox.append(el('div', 'sect', 'Extensions'));
    for (const p of pageState.pages) {
      const make = () => {
        const b = el('button', 'item page', p.icon ? icon(p.icon) : el('b', 'letter', (p.title[0] || '?').toUpperCase()), el('span', 'lbl', p.title));
        b.type = 'button';
        b.title = p.title;
        b.dataset.page = p.id;
        b.setAttribute('part', 'nav-item');
        b.addEventListener('click', () => {
          closeMore();
          socialHooks.close?.();
          api.openPage(p.id);
        });
        return b;
      };
      navBox.append(make());
      moreMenu.append(make());
    }
    tabs.append(moreBtn);
  }
  markActive();
  fitTabs();
}

// "More": a small menu under its button, listing the extension pages.
const moreBtn = el('button', 'item more', icon('more'), el('span', 'lbl', 'More'));
moreBtn.type = 'button';
moreBtn.title = 'More';
moreBtn.dataset.id = 'more';
moreBtn.setAttribute('part', 'nav-item');
moreBtn.setAttribute('aria-haspopup', 'menu');
const moreMenu = el('div', 'menu');
moreMenu.setAttribute('role', 'menu');
moreMenu.setAttribute('part', 'more-menu');
moreMenu.hidden = true;
app.appendChild(moreMenu);
function closeMore() {
  moreMenu.hidden = true;
  moreBtn.classList.remove('open');
  moreBtn.setAttribute('aria-expanded', 'false');
}
moreBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!moreMenu.hidden) return closeMore();
  const r = moreBtn.getBoundingClientRect();
  moreMenu.style.top = `${Math.round(r.bottom + 8)}px`;
  moreMenu.style.left = `${Math.round(Math.max(8, Math.min(r.left, innerWidth - 248)))}px`;
  moreMenu.hidden = false;
  moreBtn.classList.add('open');
  moreBtn.setAttribute('aria-expanded', 'true');
});
root.addEventListener('pointerdown', (e) => {
  if (!moreMenu.hidden && !moreMenu.contains(e.target) && !moreBtn.contains(e.target)) closeMore();
});
document.addEventListener('pointerdown', (e) => {
  if (!moreMenu.hidden && e.target !== host) closeMore(); // a click on SoundCloud's page
});
window.addEventListener('keydown', (e) => e.key === 'Escape' && !moreMenu.hidden && closeMore());
window.addEventListener('blur', closeMore);

// Too many tabs for the window (extensions add their own): show icons only, then scroll.
function fitTabs() {
  tabs.classList.remove('compact');
  if (tabs.scrollWidth > tabs.clientWidth + 1) tabs.classList.add('compact');
}
new ResizeObserver(() => fitTabs()).observe(tabs);
window.addEventListener('resize', fitTabs);

function markActive() {
  const path = location.pathname;
  const active = pageState.active;
  const social = socialHooks.isOpen();
  for (const b of root.querySelectorAll('.item')) {
    let on;
    if (b.dataset.id === FRIENDS.id) {
      on = social;
      if (socialHooks.badge) b.dataset.badge = String(socialHooks.badge);
      else delete b.dataset.badge;
    } else if (b.dataset.id === 'more') on = !social && !!active; // an extension page is open
    else if (b.dataset.page) on = !social && b.dataset.page === active;
    else {
      const item = [...NAV, ...MINE].find((i) => i.id === b.dataset.id);
      const re = item && (b.closest('.tabs') && item.tabMatch) || item?.match;
      on = !social && !active && !!item && re.test(path);
    }
    b.classList.toggle('active', on);
  }
}

let lastPath = location.pathname;
setInterval(() => {
  if (location.pathname !== lastPath) {
    lastPath = location.pathname;
    markActive();
  }
}, 400);
api.on('pages', (p) => {
  pageState = p;
  renderNav();
});

// ---------------------------------------------------------------- user

let userKey = '';
function renderUser() {
  const u = api.user();
  const key = u ? `${u.href}|${u.name}|${u.avatar}` : 'none';
  if (key === userKey) return;
  userKey = key;
  if (!u) {
    const signIn = el('button', 'signin', icon('user'), el('span', 'lbl', 'Sign in'));
    signIn.type = 'button';
    signIn.addEventListener('click', () => api.signIn());
    userBox.replaceChildren(signIn);
    return;
  }
  const av = u.avatar ? el('img', 'av') : el('span', 'av', icon('user'));
  if (u.avatar) {
    av.src = u.avatar;
    av.alt = '';
  }
  const b = el('button', 'me', av, el('span', 'lbl', u.name || 'Profile'));
  b.type = 'button';
  b.title = 'Your profile';
  b.addEventListener('click', () => {
    api.closePage();
    api.navigate(u.href);
  });
  userBox.replaceChildren(b);
}
setInterval(renderUser, 2000);

// ---------------------------------------------------------------- player state

let state = null;
let stamp = 0; // when `state.position` was read
let dragging = null; // the bar being dragged, if any
let volDragging = false;

function position() {
  if (!state) return 0;
  const p = state.position + (state.playing ? (performance.now() - stamp) / 1000 : 0);
  return Math.min(p, state.duration || p);
}

function paintRange() {
  volRange.style.setProperty('--v', `${Number(volRange.value)}%`);
}

let lastArt = '';
function render(s) {
  const prevKey = state && `${state.url}|${state.title}`;
  state = s;
  stamp = performance.now();
  player.classList.toggle('empty', !s);
  app.classList.toggle('playing', !!s?.playing);
  if (!s) return;
  if (`${s.url}|${s.title}` !== prevKey) {
    titleEl.textContent = s.title;
    titleEl.title = s.title;
    titleEl.href = s.url || '#';
    artistEl.textContent = s.artist;
    artistEl.href = s.artistUrl || '#';
    fullTitle.textContent = s.title;
    fullArtist.textContent = s.artist;
  }
  if (s.artwork !== lastArt) {
    lastArt = s.artwork;
    for (const img of [artImg, fullArt]) {
      if (s.artwork) img.src = s.artwork;
      else img.removeAttribute('src');
    }
    fullBg.style.backgroundImage = s.artwork ? `url("${s.artwork.replace(/["\\]/g, '')}")` : '';
  }
  for (const b of [playBtn, fPlay]) setIcon(b, s.playing ? 'pause' : 'play');
  for (const b of [likeBtn, fLike]) {
    setIcon(b, s.liked ? 'heart' : 'heartLine');
    b.classList.toggle('on', !!s.liked);
  }
  for (const b of [shuffleBtn, fShuffle]) b.classList.toggle('on', !!s.shuffle);
  for (const b of [repeatBtn, fRepeat]) {
    b.classList.toggle('on', s.repeat !== 'none');
    setIcon(b, s.repeat === 'one' ? 'repeatOne' : 'repeat');
  }
  const vol = s.muted ? 0 : s.volume * fineVol.get();
  setIcon(muteBtn, s.muted || vol === 0 ? 'mute' : vol < 0.5 ? 'volLow' : 'vol');
  if (!volDragging) {
    volRange.value = String(Math.round(vol * 100));
    volRange.title = `Volume ${volRange.value}%`;
    paintRange();
  }
  durEl.textContent = fDur.textContent = fmt(s.duration);
  tick();
}

function tick() {
  if (!state) return;
  const dur = state.duration || 0;
  for (const [b, f, k, c] of [
    [bar, fill, knob, curEl],
    [fBar, fFill, fKnob, fCur],
  ]) {
    if (dragging === b) continue;
    const frac = dur ? position() / dur : 0;
    f.style.transform = `scaleX(${frac})`;
    k.style.transform = `translateX(${frac * 100}%)`;
    c.textContent = fmt(position());
  }
}
setInterval(tick, 250);

api.on('state', render);
render(api.state());

// Seeking: drag along either progress bar, release to jump.
function wireSeek(b, f, k, c) {
  const fracAt = (e) => {
    const r = b.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  };
  const show = (frac) => {
    f.style.transform = `scaleX(${frac})`;
    k.style.transform = `translateX(${frac * 100}%)`;
    c.textContent = fmt(frac * (state?.duration || 0));
  };
  b.addEventListener('pointerdown', (e) => {
    if (!state || e.button !== 0) return;
    dragging = b;
    b.classList.add('drag');
    b.setPointerCapture(e.pointerId);
    show(fracAt(e));
  });
  b.addEventListener('pointermove', (e) => dragging === b && show(fracAt(e)));
  b.addEventListener('pointerup', (e) => {
    if (dragging !== b) return;
    const frac = fracAt(e);
    dragging = null;
    b.classList.remove('drag');
    api.cmd('seek', frac);
    if (state) {
      state.position = frac * (state.duration || 0);
      stamp = performance.now();
    }
  });
}
wireSeek(bar, fill, knob, curEl);
wireSeek(fBar, fFill, fKnob, fCur);

// ---------------------------------------------------------------- full-screen view

function openFull(on) {
  app.classList.toggle('full-open', on);
  refreshLyricsButton();
  if (on && full.classList.contains('lyrics-on')) loadLyrics();
}

// ---------------------------------------------------------------- lyrics

const lyr = { url: null, lines: [], els: [], speed: 1, idx: -2, manualUntil: 0, offset: 0, loading: null };
const lyricsCache = new Map(); // track url -> lookup result

function lyricsService() {
  return api.service('lyrics');
}
// The Lyrics extension loads after the shell, so this runs again when it registers.
// The button's "on" class is the saved preference; lyrics mode needs the extension too.
function refreshLyricsButton() {
  const ok = !!lyricsService();
  fLyricsBtn.style.display = ok ? '' : 'none';
  full.classList.toggle('lyrics-on', ok && fLyricsBtn.classList.contains('on'));
  if (ok && full.classList.contains('lyrics-on') && app.classList.contains('full-open')) loadLyrics();
}
api.on('services', refreshLyricsButton);

// Switching modes moves the cover (big square ↔ record on the left) and the track info, and
// slides the lyrics in or out. The layout itself just switches; the movement is animated with
// FLIP: measure before, switch, measure after, then play the difference back as a transform.
const EASE = 'cubic-bezier(.22, .8, .24, 1)';
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let modeAnimating = false;

function rectsOf(els) {
  return els.map((e) => e.getBoundingClientRect());
}
function flip(els, before, opts) {
  const after = rectsOf(els);
  els.forEach((e, i) => {
    const a = before[i];
    const b = after[i];
    if (!a.width || !b.width) return;
    const dx = a.left + a.width / 2 - (b.left + b.width / 2);
    const dy = a.top + a.height / 2 - (b.top + b.height / 2);
    const sc = opts[i].scale ? a.width / b.width : 1;
    e.animate(
      [
        { transform: `translate(${dx}px, ${dy}px) scale(${sc})`, opacity: opts[i].fade ? 0.2 : 1 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: 620, easing: EASE }
    );
  });
}

async function switchLyricsMode(on) {
  const discEl = full.querySelector('.disc');
  const infoEl = full.querySelector('.finfo');
  const visible = app.classList.contains('full-open') && !reducedMotion();
  if (!visible || modeAnimating) {
    full.classList.toggle('lyrics-on', on);
    syncLyrics(true);
    return;
  }
  modeAnimating = true;
  try {
    if (!on) {
      // Lyrics leave first (they slide right and blur out), then the cover moves back.
      await lyrPanel.animate(
        [{ opacity: 1, transform: 'none', filter: 'blur(0)' }, { opacity: 0, transform: 'translateX(60px)', filter: 'blur(6px)' }],
        { duration: 220, easing: 'ease-in', fill: 'forwards' }
      ).finished;
    }
    const before = rectsOf([discEl, infoEl]);
    full.classList.toggle('lyrics-on', on);
    lyrPanel.getAnimations().forEach((an) => an.cancel());
    syncLyrics(true); // place the current line before the lyrics slide in
    flip([discEl, infoEl], before, [{ scale: true }, { fade: true }]);
    if (on) {
      lyrPanel.animate(
        [{ opacity: 0, transform: 'translateX(80px)', filter: 'blur(8px)' }, { opacity: 1, transform: 'none', filter: 'blur(0)' }],
        { duration: 560, delay: 140, easing: EASE, fill: 'backwards' }
      );
      staggerLines();
    }
    await new Promise((r) => setTimeout(r, 640));
  } finally {
    modeAnimating = false;
  }
}

// The lines near the current one rise in one after another.
function staggerLines() {
  const from = Math.max(0, lyr.idx - 3);
  lyr.els.slice(from, from + 10).forEach((ln, i) =>
    ln.animate([{ opacity: 0, translate: '0 28px' }, { opacity: getComputedStyle(ln).opacity, translate: '0 0' }], {
      duration: 520,
      delay: 200 + i * 45,
      easing: EASE,
      fill: 'backwards',
    })
  );
}

function setLyrics(on) {
  fLyricsBtn.classList.toggle('on', on);
  switchLyricsMode(on && !!lyricsService());
  try {
    localStorage.setItem('cloudwave:shell:lyrics', on ? '1' : '0');
  } catch {}
  if (on) loadLyrics();
}

function lyricsMessage(text) {
  lyrMsg.textContent = text || '';
  lyrMsg.style.display = text ? '' : 'none';
}

async function reportWrongLyrics() {
  const s = state;
  const svc = lyricsService();
  if (!s?.url || !svc?.reportWrong || lyrReport.disabled) return;
  lyrReport.disabled = true;
  lyrReport.textContent = 'Thanks! Looking for the right ones…';
  const track = { title: s.title, artist: s.artist, url: s.url, duration: s.duration };
  let out = null;
  try {
    out = await svc.reportWrong(track);
  } catch {}
  api.reportLyrics?.({ ...track, lrclibId: out?.id ?? null });
  lyricsCache.delete(s.url);
  if (out?.result && !out.result.error) lyricsCache.set(s.url, out.result);
  lyr.url = ''; // draw again with the new match
  await loadLyrics();
  lyrReport.textContent = 'Reported. Thanks!';
  setTimeout(() => {
    lyrReport.textContent = 'Wrong lyrics?';
    lyrReport.disabled = false;
  }, 4000);
}

async function loadLyrics() {
  const s = state;
  if (!s || !lyricsService()) return;
  if (lyr.url === s.url && lyr.loading !== 'failed') return;
  lyr.url = s.url;
  lyr.lines = [];
  lyr.els = [];
  lyr.idx = -2;
  lyr.speed = 1;
  lyrList.replaceChildren();
  lyrPlain.textContent = '';
  lyrNote.textContent = '';
  lyrList.style.transform = 'translateY(0)';
  lyricsMessage('Looking for lyrics…');
  lyrPanel.classList.remove('has-lyrics');
  lyr.loading = 'busy';

  let res = lyricsCache.get(s.url);
  if (!res) {
    try {
      res = await lyricsService().lookup({ title: s.title, artist: s.artist, url: s.url, duration: s.duration });
    } catch {
      res = { error: true };
    }
    if (!res?.error) lyricsCache.set(s.url, res);
  }
  if (lyr.url !== s.url) return; // the track changed meanwhile
  lyr.loading = res?.error ? 'failed' : 'done';

  lyrPanel.classList.toggle('has-lyrics', !!(res && !res.error && !res.instrumental && (res.synced?.length || res.plain)));
  if (!res || res.error) return lyricsMessage("Couldn't reach the lyrics service.");
  if (res.instrumental) return lyricsMessage('Instrumental  ♪');
  if (res.synced && res.synced.length) {
    lyricsMessage('');
    lyr.lines = res.synced;
    lyr.speed = res.speed || 1;
    if (lyr.speed !== 1) lyrNote.textContent = `Timing adjusted for this ${lyr.speed > 1 ? 'sped-up' : 'slowed'} version`;
    lyr.els = lyr.lines.map((l, i) => {
      const ln = el('div', 'ln', l.text || '♪');
      if (!l.text) ln.classList.add('gap');
      ln.addEventListener('click', () => {
        if (!state?.duration) return;
        api.cmd('seek', Math.min(1, l.t / lyr.speed / state.duration));
        lyr.manualUntil = 0;
        if (state) {
          state.position = l.t / lyr.speed;
          stamp = performance.now();
        }
        syncLyrics(true);
      });
      return lyrList.appendChild(ln);
    });
    syncLyrics(true);
    if (app.classList.contains('full-open') && !reducedMotion()) staggerLines();
  } else if (res.plain) {
    lyricsMessage('');
    lyrPlain.textContent = res.plain;
  } else {
    lyricsMessage('No lyrics found for this track.');
  }
}

// Which line is playing, and slide the list so it sits a bit above the middle.
function syncLyrics(force) {
  if (!lyr.lines.length || !full.classList.contains('lyrics-on') || !app.classList.contains('full-open')) return;
  const pos = position() * lyr.speed + 0.25;
  let idx = -1;
  for (let i = 0; i < lyr.lines.length && lyr.lines[i].t <= pos; i++) idx = i;
  if (idx === lyr.idx && !force) return;
  lyr.idx = idx;
  lyr.els.forEach((e, i) => {
    e.classList.toggle('now', i === idx);
    e.style.setProperty('--d', String(Math.min(Math.abs(i - Math.max(idx, 0)), 6)));
  });
  if (performance.now() < lyr.manualUntil) return;
  const cur = lyr.els[Math.max(idx, 0)];
  lyr.offset = cur.offsetTop + cur.offsetHeight / 2 - lyrWrap.clientHeight * 0.42;
  lyrList.classList.remove('manual');
  lyrList.style.transform = `translateY(${-lyr.offset}px)`;
}
setInterval(() => syncLyrics(false), 100);

// Scroll through the lyrics by hand; it snaps back to the current line a few seconds later.
lyrWrap.addEventListener(
  'wheel',
  (e) => {
    if (!lyr.lines.length) return;
    e.preventDefault();
    lyr.manualUntil = performance.now() + 3000;
    lyr.offset = Math.max(-lyrWrap.clientHeight * 0.4, Math.min(lyrList.scrollHeight - lyrWrap.clientHeight * 0.5, lyr.offset + e.deltaY));
    lyrList.classList.add('manual');
    lyrList.style.transform = `translateY(${-lyr.offset}px)`;
    clearTimeout(lyr.snap);
    lyr.snap = setTimeout(() => syncLyrics(true), 3050);
  },
  { passive: false }
);

api.on('track', () => {
  if (app.classList.contains('full-open') && full.classList.contains('lyrics-on')) setTimeout(loadLyrics, 300);
  else lyr.url = null; // fetch when the view opens
});

try {
  if (localStorage.getItem('cloudwave:shell:lyrics') === '1') {
    full.classList.add('lyrics-on');
    fLyricsBtn.classList.add('on');
  }
} catch {}
refreshLyricsButton();
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Escape' && app.classList.contains('full-open')) {
      openFull(false);
      e.stopPropagation();
    }
  },
  true
);

// ---------------------------------------------------------------- layout & window

function applyLayout(l) {
  app.dataset.layout = l;
  host.style.display = l === 'classic' ? 'none' : 'block';
  fineVol.setActive(l !== 'classic');
}
api.on('layout', applyLayout);
applyLayout(api.layout());

function renderWin(w) {
  setIcon(maxBtn, w.maximized ? 'restore' : 'max');
  maxBtn.title = w.maximized ? 'Restore' : 'Maximize';
}
api.on('win', renderWin);
renderWin(api.window());

// Double-click the empty part of the top bar to maximize, like a normal title bar.
top.addEventListener('dblclick', (e) => {
  if (e.target === top || e.target.classList.contains('drag')) api.win('maximize');
});

// Ready to install, or (automatic updates off) available to download.
function renderUpdate(s) {
  const st = s?.status;
  updateBtn.style.display = st === 'ready' || st === 'available' || (st === 'downloading' && s.manual) ? '' : 'none';
  updateBtn.querySelector('span').textContent = st === 'downloading' ? `${s.percent || 0}%` : 'Update';
  updateBtn.title = st === 'ready' ? `Restart to update to v${s.version}` : `Download and install v${s.version || ''}`;
}
api.on('update', renderUpdate);
renderUpdate(api.update());

renderNav();
renderUser();
