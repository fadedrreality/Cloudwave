// ---------------------------------------------------------------- Cloudwave's own pages
// Home, Search and Library, drawn by Cloudwave. Runs inside the shell (same scope as shell.js:
// el, icon, root, app, api, pageState).
//
// SoundCloud's own page for the same address stays loaded underneath, out of sight. Cloudwave
// reads what that page shows and draws it in its own design, and its play buttons press
// SoundCloud's. So playback, the queue and autoplay behave exactly as they do on SoundCloud.
// If a page can't be read (SoundCloud changed its markup, or it's still loading), SoundCloud's
// own page shows instead, so nothing ever goes missing.
(() => {

const view = el('div', 'view');
view.setAttribute('part', 'view');
view.hidden = true;
app.prepend(view); // first, so the player, full-screen view and menus stay on top

const txt = (n) => (n?.textContent || '').replace(/\s+/g, ' ').trim();
const artOf = (n) => {
  // The picture's own span first: an empty placeholder span can come before it.
  const span = n?.querySelector('span[style*="background-image"]') || n?.querySelector('span.sc-artwork, .sc-artwork span');
  const m = /url\(["']?(.*?)["']?\)/.exec(span?.style.backgroundImage || '');
  return m ? m[1].replace(/-t\d+x\d+\./, '-t300x300.') : '';
};
const hrefOf = (a) => a?.getAttribute('href') || '';
const isPlaying = (n) => !!n?.querySelector('.sc-button-play.sc-button-pause, .sc-button-pause');

// ---- reading SoundCloud's page

function readTile(t) {
  const link = t.querySelector('.playableTile__mainHeading, .playableTile__artworkLink');
  const userLink = t.querySelector('.playableTile__usernameHeading');
  const href = hrefOf(link);
  return {
    href,
    title: txt(t.querySelector('.playableTile__mainHeading')),
    sub: txt(userLink),
    subHref: hrefOf(userLink),
    art: artOf(t),
    round: /^\/[^/?#]+\/?$/.test(href), // a profile (/name), not a track or playlist
    playable: !!t.querySelector('.sc-button-play'),
  };
}

// Shelves: a heading with a row of tiles (Home's modules, Library's sections).
function readShelves(sel, titleSel) {
  return [...document.querySelectorAll(sel)]
    .map((m) => ({
      title: txt(m.querySelector(titleSel)),
      href: hrefOf(m.querySelector('a.sc-link-light[href*="/"], .collectionSection__link, .mixedSelectionModule__link')),
      items: [...m.querySelectorAll('.playableTile')].map(readTile).filter((i) => i.href && i.title),
    }))
    .filter((s) => s.title && s.items.length);
}

function readHome() {
  const sections = readShelves('.mixedSelectionModule', '.mixedSelectionModule__titleText');
  return sections.length ? { kind: 'home', sections } : null;
}

// Library: Liked songs, Playlists and Albums. SoundCloud's other library tabs (Stations,
// Following, History) and the Feed aren't part of Cloudwave's design.
const CATEGORIES = [
  { id: 'likes', title: 'Liked songs', sub: 'Every track you’ve liked', href: '/you/likes', icon: 'heart' },
  { id: 'sets', title: 'Playlists', sub: 'Made by you, or saved', href: '/you/sets', icon: 'playlist' },
  { id: 'albums', title: 'Albums', sub: 'Albums you’ve saved', href: '/you/albums', icon: 'album' },
];
const tilesIn = (n) => [...(n?.querySelectorAll('.playableTile') || [])].map(readTile).filter((i) => i.href && i.title);

// The overview (/you/library): one section per library tab, each linking to its full page.
function readLibrary() {
  const byHref = new Map();
  const sections = [...document.querySelectorAll('.collectionSection')];
  for (const s of sections) {
    for (const a of s.querySelectorAll('a[href^="/you/"]')) byHref.set(hrefOf(a), s);
  }
  if (!CATEGORIES.some((c) => byHref.has(c.href))) return null;
  // A section's "see all" link only shows once it has a few items; until then, go by its place
  // (SoundCloud lists them in this order).
  CATEGORIES.forEach((c, i) => {
    const s = sections[i];
    if (!byHref.has(c.href) && s && !s.querySelector('a[href^="/you/"]')) byHref.set(c.href, s);
  });
  const cats = CATEGORIES.map((c) => ({ id: c.id, href: c.href, items: tilesIn(byHref.get(c.href)) }));
  return { kind: 'library', cats };
}

// Tiles only show a title and an artist. SoundCloud's page already holds the rest (length, plays,
// likes, genre...) in its track and playlist models, so read it from there: no extra requests.
// These are SoundCloud's internals; if they change, the rows just show less.
let scRequire = null;
let scStores = null; // [track store, playlist store]
let scStoresTried = 0;
function modelStores() {
  if (scStores) return scStores;
  if (Date.now() - scStoresTried < 3000) return [];
  scStoresTried = Date.now();
  try {
    if (!scRequire) {
      const id = 'cloudwave-models';
      window.webpackJsonp?.push([[id], { [id]: (m, e, r) => { scRequire = r; } }, [[id]]]);
    }
    const found = {};
    for (const mod of Object.values(scRequire?.c || {})) {
      const C = mod?.exports;
      const t = typeof C === 'function' && C.prototype?.resource_type;
      if ((t === 'sound' || t === 'playlist') && C.instances?._store) found[t] ||= C.instances._store;
    }
    if (found.sound && found.playlist) scStores = [found.sound, found.playlist];
    return Object.values(found);
  } catch {
    return [];
  }
}
function scDetails() {
  const byPath = new Map();
  for (const store of modelStores()) {
    for (const m of Object.values(store)) {
      const a = m?.attributes;
      if (!a?.permalink_url) continue;
      const path = a.permalink_url.replace(/^https?:\/\/[^/]+/, '');
      byPath.set(path, a);
      // Private items carry a secret-link token (/s-AbC123) that the page's links leave off.
      const open = path.replace(/\/s-[A-Za-z0-9]+$/, '');
      if (open !== path && !byPath.has(open)) byPath.set(open, a);
    }
  }
  return byPath;
}
const num = (v) => (Number.isFinite(v) && v >= 0 ? v : undefined);
function detailsOf(a) {
  if (!a) return {};
  return {
    dur: num(a.full_duration || a.duration),
    plays: num(a.playback_count),
    likes: num(a.likes_count),
    tracks: num(a.track_count),
    genre: (a.genre || '').trim() || undefined,
    year: /^\d{4}/.exec(a.release_date || a.display_date || a.created_at || '')?.[0],
  };
}

// A full category page (/you/likes, /you/sets, /you/albums): one long list that SoundCloud
// keeps loading as its page scrolls.
function readCategory(id) {
  const section = document.querySelector('.collectionSection');
  if (!section) return null;
  const items = tilesIn(section);
  const details = scDetails();
  for (const it of items) {
    const d = detailsOf(details.get(it.href.split('?')[0]));
    if (!d.year) delete d.year;
    Object.assign(it, d);
  }
  // Albums: the release year follows the artist ("Name · 2025").
  if (id === 'albums') {
    for (const [i, t] of [...section.querySelectorAll('.playableTile')].entries()) {
      const y = /·\s*(\d{4})\s*$/.exec(txt(t.querySelector('.playableTile__description')));
      if (y && items[i]) items[i].year = y[1];
    }
  }
  // Nothing yet: still loading (placeholders), or truly empty.
  if (!items.length && section.querySelector('.audibleTilePlaceholder, .sc-loading, .loading')) return null;
  return { kind: 'category', id, items };
}

function readSearch() {
  const q = new URLSearchParams(location.search).get('q') || '';
  const results = [];
  const artists = [];
  for (const li of document.querySelectorAll('.searchList__item')) {
    const sound = li.querySelector('.sound');
    if (sound) {
      const titleA = sound.querySelector('.soundTitle__title');
      const userA = sound.querySelector('.soundTitle__username');
      // The element's class says what it is (its label calls everything a playlist).
      const label = sound.getAttribute('aria-label') || '';
      const kind = sound.classList.contains('track') ? 'Track' : /^album/i.test(label) ? 'Album' : 'Playlist';
      results.push({
        href: hrefOf(titleA),
        title: txt(titleA),
        sub: txt(sound.querySelector('.soundTitle__usernameText')),
        subHref: hrefOf(userA),
        art: artOf(sound.querySelector('.sound__artwork')),
        kind,
        when: txt(sound.querySelector('.soundTitle__uploadTime time span[aria-hidden]')),
        tag: txt(sound.querySelector('.soundTitle__tag')),
        playable: true,
      });
      continue;
    }
    const user = li.querySelector('.userItem');
    if (user) {
      const a = user.querySelector('.userItem__title a');
      artists.push({
        href: hrefOf(a),
        title: txt(a),
        sub: txt(user.querySelector('.sc-ministats-followers span[aria-hidden]')),
        art: artOf(user.querySelector('.userItem__coverArt')),
        round: true,
        verified: user.classList.contains('m-verified'),
      });
    }
  }
  const tabs = [...document.querySelectorAll('.searchOptions__navigationLink')]
    .map((a) => ({ label: txt(a), href: hrefOf(a) }))
    .filter((t) => t.href && !/\/search\/go\b/.test(t.href)); // skip the Go+ upsell tab
  if (!results.length && !artists.length) return null;
  return { kind: 'search', q, tabs, results, artists };
}

const ROUTES = [
  { match: /^\/(discover)?\/?$/, read: readHome },
  { match: /^\/search(\/(sounds|people|albums|sets))?\/?$/, read: readSearch },
  { match: /^\/you\/library\/?$/, read: readLibrary },
  { match: /^\/you\/likes\/?$/, read: () => readCategory('likes') },
  { match: /^\/you\/sets\/?$/, read: () => readCategory('sets') },
  { match: /^\/you\/albums\/?$/, read: () => readCategory('albums') },
];

// ---- doing things on SoundCloud's page

// The element SoundCloud shows for an item, found by its link.
function scItem(href) {
  for (const a of document.querySelectorAll(`a[href="${CSS.escape(href)}"]`)) {
    if (host.contains(a)) continue;
    const item = a.closest('.playableTile, .sound, .searchList__item, .userItem');
    if (item) return item;
  }
  return null;
}
function playItem(href) {
  const b = scItem(href)?.querySelector('.sc-button-play');
  if (b) b.click();
  else api.navigate(href); // not on the page any more: open it instead
}
function go(href) {
  if (href) api.navigate(href);
}

// SoundCloud only loads artwork (and further results) as its page scrolls. Its page is hidden
// under ours, so keep it scrolled to the same place as ours: pictures load as they come into
// view, and reaching the bottom loads more, just as on SoundCloud.
const scMax = () => Math.max(0, document.documentElement.scrollHeight - innerHeight);
function syncScroll() {
  const max = view.scrollHeight - view.clientHeight;
  scrollTo(0, max > 0 ? Math.round((view.scrollTop / max) * scMax()) : 0);
}
// SoundCloud only loads a picture once its tile has been on screen, and its page sits hidden
// under ours. So bring each tile that still has no picture into view, once and briefly. Tiles
// are found as they appear (sections render late), and the number of tries per page is capped:
// long lists (Liked songs) would otherwise keep loading more until the very end; further down,
// pictures load as you scroll (syncScroll).
const WARM_TRIES = 20;
const WARM_DWELL = 1200; // ms on screen: SoundCloud's lists check where they are 400 ms after scrolling stops
let warmedFor = '';
let warmTries = 0;
let warming = false;
let warmTried = new WeakSet();
const bare = () =>
  [...document.querySelectorAll('span.sc-artwork')].filter(
    (s) => !s.style.backgroundImage && !warmTried.has(s) && s.getClientRects().length,
  );
function warmImages(key) {
  if (warmedFor !== key) {
    warmedFor = key;
    warmTries = 0;
    warmTried = new WeakSet();
  }
  if (warming || warmTries >= WARM_TRIES) return;
  const span = bare()[0];
  if (!span) return;
  warmTries++;
  warming = true;
  span.scrollIntoView({ block: 'center' });
  setTimeout(() => {
    // Everything that was on screen had its chance.
    warmTried.add(span);
    for (const s of bare()) {
      const r = s.getBoundingClientRect();
      if (r.bottom > 0 && r.top < innerHeight) warmTried.add(s);
    }
    warming = false;
    syncScroll();
  }, WARM_DWELL);
}

// ---- drawing

const PLAY = 'M8 5.1v13.8a1 1 0 0 0 1.5.9l10.6-6.9a1 1 0 0 0 0-1.7L9.5 4.2A1 1 0 0 0 8 5.1';
const PAUSE = 'M7 4h3.5a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1m6.5 0H17a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1';
const VERIFIED = 'M23 12l-2.4-2.8.3-3.7-3.6-.8-1.9-3.2L12 3 8.6 1.5 6.7 4.7l-3.6.8.3 3.7L1 12l2.4 2.8-.3 3.7 3.6.8 1.9 3.2L12 21l3.4 1.5 1.9-3.2 3.6-.8-.3-3.7zm-12.9 4.6-3.8-3.8 1.4-1.4 2.4 2.4 6-6 1.4 1.4z';

function artBox(item, cls) {
  const box = el('div', `cover ${cls || ''} ${item.round ? 'round' : ''}`.trim());
  if (item.art) {
    const img = el('img');
    img.src = item.art;
    img.alt = '';
    img.loading = 'lazy';
    box.appendChild(img);
  } else {
    box.appendChild(el('span', 'ph', (item.title || '?').slice(0, 1)));
  }
  return box;
}
function playBtn(item, cls) {
  const b = el('button', `pb ${cls || ''}`.trim(), icon(PLAY));
  b.type = 'button';
  b.title = 'Play';
  b.dataset.href = item.href;
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    playItem(item.href);
    setTimeout(paintPlaying, 300);
  });
  return b;
}
function subLink(item) {
  const s = el(item.subHref ? 'a' : 'span', 'sub', item.sub || '');
  if (item.subHref) {
    s.addEventListener('click', (e) => {
      e.stopPropagation();
      go(item.subHref);
    });
  }
  return s;
}

function card(item) {
  const c = el('div', `card ${item.round ? 'person' : ''}`.trim());
  c.dataset.href = item.href;
  const art = artBox(item);
  if (item.playable) art.appendChild(playBtn(item));
  c.append(art, el('div', 'ttl', item.title), subLink(item));
  if (item.verified) c.querySelector('.ttl').appendChild(icon(VERIFIED));
  c.addEventListener('click', () => go(item.href));
  return c;
}

function shelf(s) {
  const head = el('div', 'shelf-head', el('h2', '', s.title));
  const grid = el('div', 'grid');
  s.items.forEach((i) => grid.appendChild(card(i)));
  return el('section', 'shelf', head, grid);
}

function greeting() {
  const h = new Date().getHours();
  const part = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  const name = api.user()?.name;
  return name ? `${part}, ${name}` : part;
}

function header(title, subtitle) {
  const escape = el('button', 'sc-toggle', 'SoundCloud’s version');
  escape.type = 'button';
  escape.title = 'Show SoundCloud’s own page instead';
  escape.addEventListener('click', () => {
    scOwnFor = location.href;
    update();
  });
  return el('header', 'v-head', el('div', 'v-titles', el('h1', '', title), subtitle ? el('p', 'v-sub', subtitle) : null), escape);
}

function row(item, i) {
  const r = el('div', 'row');
  r.dataset.href = item.href;
  const art = artBox(item, 'sm');
  art.appendChild(playBtn(item, 'sm'));
  const meta = el('div', 'info', el('div', 'ttl', item.title), subLink(item));
  const kind = el('span', `kind k-${(item.kind || '').toLowerCase()}`, item.kind || '');
  r.append(el('span', 'num', String(i + 1)), art, meta, item.tag ? el('span', 'tag', item.tag) : el('span'), kind, el('span', 'when', item.when || ''));
  r.addEventListener('click', () => go(item.href));
  return r;
}

// ---- Library

// Long lists get redrawn whenever SoundCloud loads more of them or a picture arrives. Keep the
// rows and cards that didn't change (same element, so their pictures don't flash) and only
// build the new ones.
let kept = new Map(); // key -> element, from the last drawing
let keeping = null; // the next drawing's map, while drawing
function keep(key, make) {
  if (keeping && !keeping.has(key)) {
    const old = kept.get(key);
    const node = old || make();
    keeping.set(key, node);
    return node;
  }
  return make(); // the same thing twice on one page: the second one gets its own element
}

const clock = (ms) => {
  if (!ms) return '';
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60));
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm.padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
};
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const count = (n) => (n === undefined ? '' : compact.format(n));
const stat = (ic, n, title) => {
  const s = el('span', 'stat');
  if (n !== undefined) {
    s.append(icon(ic), count(n));
    s.title = `${n.toLocaleString()} ${title}`;
  }
  return s;
};

// One line of a category's list: number, cover (play on hover), title and artist, then what
// SoundCloud knows about it. Songs: genre, plays, likes, length. Playlists and albums: year,
// number of tracks, likes, length.
function listRow(item, i, songs) {
  const r = el('div', 'row trow');
  r.dataset.href = item.href;
  const art = artBox(item, 'sm');
  art.appendChild(playBtn(item, 'sm'));
  const tag = songs ? item.genre : item.year;
  r.append(
    el('span', 'num', String(i + 1)),
    art,
    el('div', 'info', el('div', 'ttl', item.title), subLink(item)),
    tag ? el('span', 'tag', tag) : el('span', 'tag empty-tag'),
    songs ? stat('play', item.plays, 'plays') : el('span', 'stat', item.tracks === undefined ? '' : `${item.tracks} ${item.tracks === 1 ? 'track' : 'tracks'}`),
    stat('heart', item.likes, 'likes'),
    el('span', 'dur', clock(item.dur))
  );
  r.addEventListener('click', () => go(item.href));
  return r;
}
function listHead(songs) {
  return el(
    'div',
    'row trow rows-head',
    el('span', 'num', '#'),
    el('span'),
    el('span', '', 'Title'),
    el('span', 'tag', songs ? 'Genre' : 'Year'),
    el('span', 'stat', songs ? 'Plays' : 'Tracks'),
    el('span', 'stat', 'Likes'),
    el('span', 'dur', icon('clock'))
  );
}
// The same, as a card: plays and length (songs) or tracks and length under the artist.
function gridCard(item, songs) {
  const sub = item.year && !songs ? `${item.sub} · ${item.year}` : item.sub;
  const c = card({ ...item, sub });
  const bits = [songs ? (item.plays === undefined ? '' : `${count(item.plays)} plays`) : item.tracks === undefined ? '' : `${item.tracks} tracks`, clock(item.dur)].filter(Boolean);
  if (bits.length) c.appendChild(el('div', 'card-meta', bits.join(' · ')));
  return c;
}

// List or grid, remembered per category.
const VIEW_KEY = 'cloudwave.libraryView';
const views = (() => {
  try {
    return JSON.parse(localStorage.getItem(VIEW_KEY)) || {};
  } catch {
    return {};
  }
})();
const viewOf = (id) => views[id] || (id === 'likes' ? 'list' : 'grid');
function viewToggle(id) {
  const box = el('div', 'view-toggle');
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'Show as');
  for (const [mode, ic, label] of [['list', 'rows', 'List'], ['grid', 'grid', 'Grid']]) {
    const b = el('button', `vt ${viewOf(id) === mode ? 'is-on' : ''}`.trim(), icon(ic));
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.setAttribute('aria-pressed', String(viewOf(id) === mode));
    b.addEventListener('click', () => {
      views[id] = mode;
      try {
        localStorage.setItem(VIEW_KEY, JSON.stringify(views));
      } catch {}
      redraw();
    });
    box.appendChild(b);
  }
  return box;
}

const catOf = (id) => CATEGORIES.find((c) => c.id === id);

// Overview tile: the category's own pictures fanned out behind its name.
function catTile(c, items) {
  const t = el('button', `cat cat-${c.id}`);
  t.type = 'button';
  const arts = items.map((i) => i.art).filter(Boolean).slice(0, 3);
  const fan = el('div', 'cat-fan');
  arts.forEach((a, n) => {
    const img = el('img');
    img.src = a;
    img.alt = '';
    img.style.setProperty('--n', String(n));
    fan.appendChild(img);
  });
  t.append(
    fan,
    el('span', 'cat-badge', icon(c.icon)),
    el('span', 'cat-text', el('span', 'cat-ttl', c.title), el('span', 'cat-sub', c.sub))
  );
  t.addEventListener('click', () => go(c.href));
  return t;
}

// Liked songs / Playlists / Albums: switch between them without leaving the Library.
function catChips(current) {
  const chips = el('div', 'chips cat-chips');
  for (const c of CATEGORIES) {
    const b = el('button', `chip ${c.id === current ? 'is-on' : ''}`.trim(), icon(c.icon), c.title);
    b.type = 'button';
    b.addEventListener('click', () => go(c.href));
    chips.appendChild(b);
  }
  return chips;
}

// Narrow the list down as you type (what SoundCloud has loaded so far).
const filters = new Map(); // page -> text
let filterBox = null; // reused across redraws so typing isn't interrupted
function filterInput(page) {
  if (!filterBox || filterBox.dataset.page !== page) {
    const input = el('input', 'filter-in');
    input.type = 'search';
    input.placeholder = 'Filter';
    input.spellcheck = false;
    input.value = filters.get(page) || '';
    input.addEventListener('input', () => {
      filters.set(page, input.value);
      redraw();
    });
    filterBox = el('label', 'filter', icon('search'), input);
    filterBox.dataset.page = page;
  }
  return filterBox;
}
const matches = (item, q) => !q || `${item.title} ${item.sub} ${item.genre || ''}`.toLowerCase().includes(q);

function catHero(c, m, shown) {
  const first = shown.find((i) => i.playable !== false);
  const play = el('button', 'hero-play', icon(PLAY), el('span', '', 'Play'));
  play.type = 'button';
  play.disabled = !first;
  play.addEventListener('click', () => first && playItem(first.href));
  const escape = el('button', 'sc-toggle', 'SoundCloud’s version');
  escape.type = 'button';
  escape.title = 'Show SoundCloud’s own page instead';
  escape.addEventListener('click', () => {
    scOwnFor = location.href;
    update();
  });
  return el(
    'header',
    `hero hero-${c.id}`,
    el('div', 'hero-art', icon(c.icon)),
    el('div', 'hero-text', el('span', 'hero-eyebrow', 'Library'), el('h1', '', c.title), el('p', 'v-sub', c.sub)),
    el('div', 'hero-actions', play, filterInput(c.id), escape)
  );
}

function emptyState(c) {
  const text = c.id === 'likes' ? 'Songs you like show up here.' : c.id === 'sets' ? 'Playlists you make or save show up here.' : 'Albums you save show up here.';
  return el('div', 'empty', el('span', 'empty-ic', icon(c.icon)), el('p', '', text));
}

const RENDER = {
  home(m) {
    return [header(greeting(), 'Fresh picks from SoundCloud, for you.'), ...m.sections.map(shelf)];
  },
  library(m) {
    const by = Object.fromEntries(m.cats.map((c) => [c.id, c.items]));
    const out = [
      header('Library', 'Your liked songs, playlists and albums.'),
      el('div', 'cats', ...CATEGORIES.map((c) => catTile(c, by[c.id] || []))),
    ];
    // SoundCloud shows these as one-row carousels: only their first few have pictures.
    if (by.likes?.length) out.push(shelf({ title: 'Recently liked', items: by.likes.slice(0, 6) }));
    if (by.sets?.length) out.push(shelf({ title: 'Your playlists', items: by.sets.slice(0, 6) }));
    return out;
  },
  category(m) {
    const c = catOf(m.id);
    const q = (filters.get(m.id) || '').trim().toLowerCase();
    const shown = m.items.filter((i) => matches(i, q));
    const out = [catHero(c, m, shown), el('div', 'cat-bar', catChips(m.id), viewToggle(m.id))];
    if (!m.items.length) return [...out, emptyState(c)];
    if (!shown.length) return [...out, el('p', 'v-sub no-match', `Nothing matches “${q}” in what’s loaded so far.`)];
    const songs = m.id === 'likes';
    if (viewOf(m.id) === 'list') {
      const list = el('div', 'rows', listHead(songs));
      shown.forEach((item, i) => list.appendChild(keep(`t|${i}|${JSON.stringify(item)}`, () => listRow(item, i, songs))));
      out.push(list);
    } else {
      const grid = el('div', 'grid');
      for (const item of shown) grid.appendChild(keep(`c|${JSON.stringify(item)}`, () => gridCard(item, songs)));
      out.push(grid);
    }
    return out;
  },
  search(m) {
    const out = [header(m.q ? `“${m.q}”` : 'Search', 'Search results')];
    if (m.tabs.length) {
      const chips = el('div', 'chips');
      for (const t of m.tabs) {
        const here = t.href.split('?')[0] === location.pathname;
        const c = el('button', `chip ${here ? 'is-on' : ''}`.trim(), t.label);
        c.type = 'button';
        c.addEventListener('click', () => go(t.href));
        chips.appendChild(c);
      }
      out.push(chips);
    }
    const [top, ...rest] = m.results;
    if (top) {
      const t = el('div', 'best');
      t.dataset.href = top.href;
      const art = artBox(top, 'lg');
      t.append(
        art,
        el('div', 'best-meta', el('span', 'kind', top.kind), el('div', 'best-ttl', top.title), subLink(top), playBtn(top, 'lg'))
      );
      t.addEventListener('click', () => go(top.href));
      out.push(el('section', 'shelf', el('div', 'shelf-head', el('h2', '', 'Top result')), t));
    }
    if (m.artists.length) {
      const grid = el('div', 'grid people');
      m.artists.forEach((a) => grid.appendChild(card(a)));
      out.push(el('section', 'shelf', el('div', 'shelf-head', el('h2', '', 'Artists')), grid));
    }
    if (rest.length) {
      const list = el('div', 'rows');
      rest.forEach((r, i) => list.appendChild(row(r, i)));
      out.push(el('section', 'shelf', el('div', 'shelf-head', el('h2', '', top ? 'More results' : 'Results')), list));
    }
    return out;
  },
};

// Playing state changes often; mark it without redrawing.
function paintPlaying() {
  for (const n of view.querySelectorAll('[data-href]')) {
    if (n.classList.contains('pb')) continue;
    const on = isPlaying(scItem(n.dataset.href));
    n.classList.toggle('is-playing', on);
    const p = n.querySelector('.pb svg path');
    if (p) p.setAttribute('d', on ? PAUSE : PLAY);
  }
}

// ---- keeping up with SoundCloud's page

let scOwnFor = ''; // address where you asked for SoundCloud's own page
let lastKey = '';
let lastJson = '';
let lastModel = null; // what the current drawing shows
const LOADING = '\0loading'; // lastKey while the loading placeholder shows
const LOAD_WAIT = 8000; // how long a page of ours may take before SoundCloud's own page shows
let waitKey = '';
let waitSince = 0;

// A SoundCloud dialog (sign in, add to playlist, cookie choices…) is on screen: get out of its way.
function modalOpen() {
  for (const d of document.querySelectorAll('.modal, [role="dialog"][aria-modal="true"]')) {
    const r = d.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && getComputedStyle(d).visibility !== 'hidden') return true;
  }
  return false;
}

function update() {
  const r = ROUTES.find((x) => x.match.test(location.pathname));
  // Why SoundCloud's own page is showing (for DevTools: the view's data-showing attribute).
  const why = !r ? 'other page' : app.dataset.layout === 'classic' ? 'classic layout' : pageState.active ? 'extension page'
    : scOwnFor === location.href ? 'asked for SoundCloud' : modalOpen() ? 'dialog open' : '';
  const off = !!why;
  view.dataset.showing = why || 'cloudwave';
  let model = null;
  if (!off) {
    try {
      model = r.read();
    } catch (e) {
      console.error('[cloudwave] reading the page failed', e);
    }
  }
  const key = location.pathname + location.search;
  if (!model) {
    // A page of ours that SoundCloud is still loading: show a placeholder rather than SoundCloud's
    // page for a moment. If it still can't be read after a while, SoundCloud's page shows.
    if (!off && lastKey !== key) {
      if (waitKey !== key) {
        waitKey = key;
        waitSince = Date.now();
      }
      if (Date.now() - waitSince < LOAD_WAIT) {
        showLoading();
        return;
      }
    }
    view.hidden = true;
    document.documentElement.classList.remove('cw-own-page');
    if (lastKey === LOADING) lastKey = '';
    return;
  }
  view.hidden = false;
  document.documentElement.classList.add('cw-own-page');
  const json = JSON.stringify(model);
  if (key !== lastKey || json !== lastJson) draw(model, key !== lastKey);
  lastKey = key;
  lastJson = json;
  lastModel = model;
  paintPlaying();
  if (json.includes('"art":""')) warmImages(key); // pictures SoundCloud hasn't loaded yet
}
setInterval(update, 400);
setTimeout(update);
// Catch a change of page right away instead of at the next 400 ms tick.
let seenHref = location.href;
setInterval(() => {
  if (location.href === seenHref) return;
  seenHref = location.href;
  update();
}, 50);

function showLoading() {
  if (lastKey !== LOADING) {
    const cards = Array.from({ length: 12 }, () => el('div', 'sk-card', el('div', 'sk sk-art'), el('div', 'sk sk-line'), el('div', 'sk sk-line short')));
    view.replaceChildren(el('div', 'v-page v-loading', el('div', 'sk sk-title'), el('div', 'sk-grid', ...cards)));
    view.scrollTop = 0;
    lastKey = LOADING; // so the real page counts as a new page when it arrives
    lastJson = '';
    lastModel = null;
  }
  view.hidden = false;
  document.documentElement.classList.add('cw-own-page');
}

function draw(model, newPage) {
  const scroll = newPage ? 0 : view.scrollTop;
  const focused = root.activeElement; // e.g. the filter box: keep typing in it
  if (newPage) kept = new Map();
  keeping = new Map();
  let parts;
  try {
    parts = RENDER[model.kind](model);
  } finally {
    kept = keeping;
    keeping = null;
  }
  // The page fades in when you arrive, not every time more of it loads.
  view.replaceChildren(el('div', `v-page v-${model.kind}${newPage ? ' enter' : ''}`, ...parts));
  view.scrollTop = scroll;
  if (focused && focused.isConnected && root.activeElement !== focused) focused.focus({ preventScroll: true });
}
// Redraw now with what's already been read (the filter changed).
function redraw() {
  if (lastModel && !view.hidden) {
    draw(lastModel, false);
    paintPlaying();
  }
}

// The page's own scrollbar sits at the window's edge, outside anything Cloudwave draws. Hide it
// while Cloudwave covers the page: the full-screen player, these pages (they scroll themselves)
// and extension pages. A <style> rather than a class on <html>, which SoundCloud keeps rewriting.
const noScrollbar = document.createElement('style');
noScrollbar.id = 'cw-no-scrollbar';
noScrollbar.textContent = 'html{scrollbar-width:none!important}html::-webkit-scrollbar,body::-webkit-scrollbar{display:none!important;width:0!important}';
function pageScrollbar() {
  const hide = app.dataset.layout !== 'classic' &&
    (app.classList.contains('full-open') || app.classList.contains('social-open') || !view.hidden || !!pageState.active);
  if (hide && !noScrollbar.isConnected) (document.head || document.documentElement).appendChild(noScrollbar);
  else if (!hide && noScrollbar.isConnected) noScrollbar.remove();
}
new MutationObserver(pageScrollbar).observe(app, { attributes: true, attributeFilter: ['class'] });
new MutationObserver(pageScrollbar).observe(view, { attributes: true, attributeFilter: ['hidden'] });
api.on('pages', () => setTimeout(pageScrollbar));
api.on('pages', () => setTimeout(update));
api.on('layout', () => setTimeout(update));

view.addEventListener('scroll', () => {
  if (!view.hidden) syncScroll();
});
})();
