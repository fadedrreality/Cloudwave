// ---------------------------------------------------------------- nymori's own pages
// Home, Search and Library, drawn by nymori. Runs inside the shell (same scope as shell.js:
// el, icon, root, app, api, pageState).
//
// SoundCloud's own page for the same address stays loaded underneath, out of sight. nymori
// reads what that page shows and draws it in its own design, and its play buttons press
// SoundCloud's. So playback, the queue and autoplay behave exactly as they do on SoundCloud.
// If a page can't be read (SoundCloud changed its markup, or it's still loading), SoundCloud's
// own page shows instead, so nothing ever goes missing.
(() => {

const view = el('div', 'view');
view.setAttribute('part', 'view');
view.hidden = true;
app.prepend(view); // first, so the player, full-screen view and menus stay on top
// The top bar can be see-through (floating layout). While one of nymori's pages covers
// SoundCloud's, this strip sits behind the bar so SoundCloud's page doesn't show through it.
const barCover = el('div', 'bar-cover');
barCover.hidden = true;
app.prepend(barCover);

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
// Following, History) and the Feed aren't part of nymori's design.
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
let scFound = {}; // resource type -> SoundCloud's store of those models
function modelStores() {
  if (scStores) return scStores;
  if (Date.now() - scStoresTried >= 3000) {
    scStoresTried = Date.now();
    try {
      if (!scRequire) {
        const id = 'cloudwave-models';
        window.webpackJsonp?.push([[id], { [id]: (m, e, r) => { scRequire = r; } }, [[id]]]);
      }
      for (const mod of Object.values(scRequire?.c || {})) {
        const C = mod?.exports;
        const t = typeof C === 'function' && C.prototype?.resource_type;
        if ((t === 'sound' || t === 'playlist' || t === 'user') && C.instances?._store) scFound[t] ||= C.instances._store;
      }
      if (scFound.sound && scFound.playlist && scFound.user) scStores = [scFound.sound, scFound.playlist, scFound.user];
    } catch {}
  }
  return Object.values(scFound);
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

// ---- a track's page (/artist/track)
// The track itself comes from SoundCloud's track model (already in the page, see scDetails). The
// comments and the related tracks come from SoundCloud's page under ours.

// First parts of an address that are SoundCloud's own pages, not an artist.
const NOT_ARTIST = /^\/(you|search|discover|stream|feed|upload|settings|messages|notifications|charts|pages|n|people|tags|stations|popular|terms-of-use|imprint|jobs|premium|pro|creator|creators|artists|mobile|go|signin|logout|login|signup|connect|apps|charts|player|oembed)\//;
// Second parts that are an artist's tabs, not a track.
const NOT_TRACK = /^\/[^/]+\/(sets|likes|reposts|tracks|albums|popular-tracks|followers|following|comments|spotlight|toptracks)\/?$/;
const TRACK_PATH = /^\/[^/]+\/[^/]+(\/s-[A-Za-z0-9]+)?\/?$/;
const isTrackPath = (p) => TRACK_PATH.test(p) && !NOT_ARTIST.test(p) && !NOT_TRACK.test(p);
const bigArt = (u) => (u || '').replace(/-(large|t\d+x\d+)\./, '-t500x500.');
const noSecret = (u) => (u || '').split(/[?#]/)[0].replace(/\/s-[A-Za-z0-9]+\/?$/, '').replace(/\/$/, '');

// SoundCloud's newer track page (signed in) lives in an iframe (soundcloud.com/n/...) on the same
// site. Its frame keeps earlier pages too, hidden: only what's on screen belongs to this page.
// Its buttons are labelled in your SoundCloud language, so they're found by their icons instead.
function webiFrame() {
  const want = `/n${location.pathname.replace(/\/$/, '')}`;
  let any = null;
  for (const f of document.querySelectorAll('iframe')) {
    if (host.contains(f)) continue;
    let p = '';
    try {
      p = f.contentWindow.location.pathname.replace(/\/$/, '');
    } catch {
      continue;
    }
    if (p === want) return f;
    if (!any && p.startsWith('/n/')) any = f;
  }
  return any;
}
function webiDoc() {
  try {
    return webiFrame()?.contentDocument || null;
  } catch {
    return null;
  }
}
// The newer page for exactly this address (not one it still holds from before).
function webiHere() {
  const f = webiFrame();
  try {
    return f && f.contentWindow.location.pathname.replace(/\/$/, '') === `/n${location.pathname.replace(/\/$/, '')}` ? f.contentDocument : null;
  } catch {
    return null;
  }
}
let trackArtist = ''; // the artist of the track page being read ("/name")
const onScreen = (n) => !!n && n.getClientRects().length > 0;
const iconOf = (b) => b.querySelector('svg path')?.getAttribute('d') || '';
// Icons of the newer page's track buttons (their first path), off and on.
const WEBI_ICONS = {
  play: ['m19.653 11.367', 'M6.5 4.25a.75'],
  like: ['M21.25 9.9375', 'M7.88889 3C6.40208'],
  repost: ['M19 4.25C19.4142'],
  copy: ['M18.8058 5.0691'],
};
const WEBI_ON = { like: 'M7.88889 3C6.40208' };
function webiBtn(kind) {
  const d = webiHere();
  const main = d?.querySelector('main');
  if (!main) return null;
  if (kind === 'follow') {
    // The artist's card: the one on screen with a link to their followers; Follow is its first button.
    const u = trackArtist;
    const link = [...main.querySelectorAll('a[href$="/followers"]')].find((a) => onScreen(a) && (!u || new URL(a.href).pathname === `${u}/followers`));
    let box = link;
    while (box && box !== main && !box.querySelector('button.MuiButton-root')) box = box.parentElement;
    return box && box !== main ? box.querySelector('button.MuiButton-root') : null;
  }
  const icons = WEBI_ICONS[kind];
  if (!icons) return null;
  return [...main.querySelectorAll('button')].find((b) => onScreen(b) && icons.some((p) => iconOf(b).startsWith(p))) || null;
}
// One of the page's buttons for this track: the older page's own, or the newer page's.
const TRACK_BTN = {
  play: '.fullListenHero .sc-button-play, .soundTitle__playButtonHero .sc-button-play',
  like: '.l-listen-engagement .sc-button-like, .soundActions .sc-button-like',
  repost: '.l-listen-engagement .sc-button-repost, .soundActions .sc-button-repost',
  copy: '.l-listen-engagement .sc-button-copylink, .soundActions .sc-button-copylink',
  queue: '.l-listen-engagement .sc-button-queue, .soundActions .sc-button-queue',
  follow: '.l-about-left .sc-button-follow, .userBadge .sc-button-follow',
};
function trackBtn(kind) {
  return document.querySelector(TRACK_BTN[kind]) || webiBtn(kind);
}

// ---- add a track to a playlist: SoundCloud's own dialog (your playlists, and a tab to make a
// new one). Its "Add to playlist" button is made for the track, out of sight, and clicked; the
// dialog then shows over our page (see modalOpen). SoundCloud's internals: if they change, this
// returns false and the caller falls back to SoundCloud's own track page.
let atpKey = null;
let atpBtn = null;
function addToPlaylist(id) {
  modelStores(); // finds SoundCloud's require
  const r = scRequire;
  if (!id || !r) return false;
  try {
    atpKey ||=
      Object.keys(r.m).find((k) => {
        const s = String(r.m[k]);
        return s.includes('className:"sc-button-addtoset"') && s.includes('getModalArgs') && s.includes('soundIds');
      }) || null;
    if (!atpKey) return false;
    const Btn = r(atpKey);
    atpBtn?.el?.remove();
    atpBtn = new Btn({ resource_id: id, resource_type: 'sound', soundIds: [id] });
    atpBtn.render();
    atpBtn.el.style.cssText = 'position:fixed;left:50%;top:40%;width:1px;height:1px;opacity:0;pointer-events:none';
    document.body.appendChild(atpBtn.el);
    atpBtn.onClick();
    setTimeout(update, 300);
    return true;
  } catch (e) {
    console.warn('[nymori] add to playlist:', e);
    return false;
  }
}

// ---- keeping the library fresh
// SoundCloud fetches your library lists (liked songs, playlists, albums) once and keeps them for
// the whole session, so changes made elsewhere (the website, the phone app) only showed after a
// restart. Dropping its saved lists makes it fetch them again the next time a library page opens.
const LIBRARY_LISTS = new Set(['library-playlist', 'like']);
function forgetLibrary(olderThan = 0) {
  modelStores();
  let n = 0;
  for (const mod of Object.values(scRequire?.c || {})) {
    const store = typeof mod?.exports === 'function' && mod.exports.instances?._store;
    if (!store) continue;
    for (const [k, list] of Object.entries(store)) {
      if (list?.models && LIBRARY_LISTS.has(list.model?.prototype?.resource_type) && Date.now() - (list.lastFetchTime || 0) >= olderThan) {
        delete store[k];
        n++;
      }
    }
  }
  return n;
}
// The Refresh button on library pages: forget the lists, then open the page again (by way of
// another page, so SoundCloud builds it anew). Playback isn't touched.
function refreshLibrary(btn) {
  if (btn) btn.disabled = true;
  forgetLibrary();
  const here = location.pathname + location.search;
  const hop = (p) => {
    history.replaceState(history.state, '', p);
    dispatchEvent(new PopStateEvent('popstate'));
  };
  hop(here === '/you/library' ? '/you/sets' : '/you/library');
  setTimeout(() => hop(here), 250);
}
// Back in the app (after changing something on the website, say), and every few minutes: forget
// lists older than a minute, unless a library page is showing them right now.
function forgetStaleLibrary() {
  if (!/^\/you\//.test(location.pathname)) forgetLibrary(60 * 1000);
}
addEventListener('focus', forgetStaleLibrary);
setInterval(forgetStaleLibrary, 5 * 60 * 1000);
function refreshBtn() {
  const b = el('button', 'sc-toggle', 'Refresh');
  b.type = 'button';
  b.title = 'Get your library from SoundCloud again';
  b.addEventListener('click', () => refreshLibrary(b));
  return b;
}
const isOn = (b) => {
  if (!b) return false;
  if (b.classList.contains('sc-button-selected') || b.getAttribute('aria-pressed') === 'true') return true;
  // Newer page: a filled heart; Follow turns from a filled button into an outlined one.
  if (iconOf(b).startsWith(WEBI_ON.like)) return true;
  if (b.classList.contains('MuiButton-root') && !b.querySelector('svg')) return !b.classList.contains('MuiButton-contained');
  return false;
};
// The newer page's comments (on screen): avatar, name, the moment in the track, when, the text.
function webiComments() {
  const main = webiHere()?.querySelector('main');
  if (!main) return null;
  return [...main.querySelectorAll('li')]
    .filter((li) => onScreen(li) && li.querySelector('img') && li.querySelector('p') && li.querySelector('[role=group]'))
    .map((li, i) => {
      const who = [...li.querySelectorAll('a')].find((a) => !a.querySelector('img') && txt(a));
      const group = li.querySelector('[role=group]');
      const hidden = [...group.querySelectorAll(':scope > span[aria-hidden]')];
      return {
        i,
        webi: true,
        user: txt(who),
        href: who ? new URL(who.href).pathname : '',
        avatar: (li.querySelector('img')?.src || '').replace(/-large\./, '-t50x50.'),
        at: txt(group.querySelector('[role=button]')),
        when: txt(hidden[hidden.length - 1]),
        body: [...li.querySelectorAll('p')].map((p) => p.textContent.trim()).filter(Boolean).join('\n'),
      };
    })
    .filter((c) => c.user && c.body);
}
function webiCommentAt(i) {
  const main = webiHere()?.querySelector('main');
  const li = main && [...main.querySelectorAll('li')].filter((l) => onScreen(l) && l.querySelector('img') && l.querySelector('p') && l.querySelector('[role=group]'))[i];
  li?.querySelector('[role=group] [role=button]')?.click();
}

// A compact track or playlist (the related tracks and "in albums/playlists" lists).
function readBadge(b) {
  const a = b.querySelector('.soundTitle__title');
  const u = b.querySelector('.soundTitle__username');
  return { href: hrefOf(a), title: txt(a), sub: txt(u), subHref: hrefOf(u), art: artOf(b), playable: !!b.querySelector('.sc-button-play') };
}

// Old descriptions can hold HTML (links, &nbsp;); show them as the text they read as.
const plainText = (s) => {
  const t = String(s || '');
  if (!/<[a-z!/]|&[a-z#0-9]+;/i.test(t)) return t.trim();
  const d = new DOMParser().parseFromString(t.replace(/<br\s*\/?>/gi, '\n'), 'text/html');
  return (d.body.textContent || '').trim();
};
function readTrack() {
  const path = location.pathname.replace(/\/$/, '');
  const details = scDetails();
  const a = details.get(path) || details.get(noSecret(path));
  if (!a || a.kind !== 'track') {
    // The newer page is up but SoundCloud's model isn't here: give up sooner than usual.
    if (webiDoc()?.querySelector('main')) quickGiveUp = true;
    return null;
  }
  // Right after a click SoundCloud's page can still be the previous one: only read its comments
  // and lists once its header shows this track.
  const hero = document.querySelector('.fullListenHero .soundTitle__title');
  const fresh = !!hero && txt(hero) === txt({ textContent: a.title });
  const u = a.user || {};
  trackArtist = (u.permalink_url || '').replace(/^https?:\/\/[^/]+/, '');
  const tags = [];
  if (a.genre) tags.push(a.genre.trim());
  for (const m of (a.tag_list || '').matchAll(/"([^"]+)"|(\S+)/g)) tags.push((m[1] || m[2]).trim());
  const webiList = fresh ? null : webiComments();
  const comments = webiList || (fresh ? [...document.querySelectorAll('.commentsList__item')] : []).map((li, i) => ({
    i,
    user: txt(li.querySelector('.commentItem__usernameLink')),
    href: hrefOf(li.querySelector('.commentItem__usernameLink')),
    avatar: artOf(li.querySelector('.commentItem__avatar')),
    at: txt(li.querySelector('.commentItem__timestampLink')),
    when: txt(li.querySelector('.commentItem__createdAt [aria-hidden]')),
    body: txt(li.querySelector('.commentItem__body')),
  })).filter((c) => c.user && c.body);
  const badges = (sel) => (fresh ? [...document.querySelectorAll(`${sel} .soundBadge`)] : []).map(readBadge).filter((x) => x.href && x.title);
  return {
    kind: 'track',
    id: a.id,
    href: path,
    url: noSecret(a.permalink_url),
    title: a.title || '',
    art: bigArt(a.artwork_url || u.avatar_url),
    artist: { name: u.username || '', href: (u.permalink_url || '').replace(/^https?:\/\/[^/]+/, ''), avatar: (u.avatar_url || '').replace(/-large\./, '-t200x200.'), verified: !!u.verified, followers: num(u.followers_count) },
    date: a.display_date || a.release_date || a.created_at || '',
    dur: num(a.full_duration || a.duration),
    plays: num(a.playback_count),
    likes: num(a.likes_count),
    reposts: num(a.reposts_count),
    commentCount: num(a.comment_count),
    commentable: a.commentable !== false,
    description: plainText(a.description),
    tags: [...new Set(tags.filter(Boolean))].slice(0, 8),
    wave: a.waveform_url || '',
    liked: isOn(trackBtn('like')),
    reposted: isOn(trackBtn('repost')),
    following: isOn(trackBtn('follow')),
    canFollow: !!trackBtn('follow'),
    canQueue: !!trackBtn('queue'),
    comments,
    commentsHere: fresh ? !!document.querySelector('.commentsList, .commentForm') : !!webiList || !webiDoc(),
    related: badges('.relatedSoundsModule'),
    inSets: badges('.soundInSetsModule'),
  };
}

// ---- someone's profile (/artist, and its tabs: /artist/tracks, /artist/sets...)
// The person comes from SoundCloud's user model; their tracks, playlists and the sidebar from
// SoundCloud's page under ours.
const PROFILE_TABS = 'popular-tracks|tracks|albums|sets|reposts';
const PROFILE_PATH = new RegExp(`^/([^/]+)(/(${PROFILE_TABS}))?/?$`);
// Single-word addresses that are SoundCloud's own pages, not people.
const NOT_PERSON = /^\/(you|discover|stream|feed|upload|search|settings|messages|notifications|charts|logout|signin|signup|login|terms-of-use|pages|jobs|premium|pro|people|stations|mobile|go|artists|creators|imprint|popular|tags|n|charts|for-artists|next|gift|apps|connect)(\/|$)/i;
const isProfilePath = (p) => PROFILE_PATH.test(p) && !NOT_PERSON.test(p);

// Has this SoundCloud account linked a nymori profile? (asked once per person, then remembered)
const nymoriOf = new Map(); // SoundCloud user id -> undefined (asking) | null (no) | { id, name, avatar }
function nymoriFor(scId) {
  // Signed out of nymori, the request just fails and there's no button.
  if (!scId || !api.social) return null;
  const key = String(scId);
  if (!nymoriOf.has(key)) {
    nymoriOf.set(key, undefined);
    api.social.call('scLookup', key).then(
      (p) => nymoriOf.set(key, p && p.id ? { id: String(p.id), name: String(p.name || ''), avatar: String(p.avatar || '') } : null),
      () => nymoriOf.set(key, null)
    );
  }
  return nymoriOf.get(key) || null;
}
api.on('account', () => nymoriOf.clear());

function readProfile() {
  const m = PROFILE_PATH.exec(location.pathname);
  const header = document.querySelector('.profileHeader');
  const main = document.querySelector('.userMain');
  if (!m || !header || !main) return null;
  const details = scDetails();
  const u = details.get(`/${m[1]}`) || details.get(`/${m[1].toLowerCase()}`);
  if (!u || u.kind !== 'user') return null;
  // Right after a click SoundCloud's page can still be the previous person's.
  if (txt(header.querySelector('.profileHeaderInfo__userName')).indexOf(txt({ textContent: u.username })) < 0) return null;
  const base = `/${u.permalink || m[1]}`;
  const items = [...main.querySelectorAll('.soundList__item .sound')].map((sound) => {
    const titleA = sound.querySelector('.soundTitle__title');
    const userA = sound.querySelector('.soundTitle__username');
    const label = sound.getAttribute('aria-label') || '';
    const href = hrefOf(titleA);
    const model = details.get(href.split('?')[0]);
    // The model knows best what it is (the page's label calls albums playlists).
    const kind = model
      ? model.kind === 'track' ? 'Track' : model.is_album || /^(album|ep|single|compilation)$/.test(model.set_type || '') ? 'Album' : 'Playlist'
      : sound.classList.contains('track') || /^track/i.test(label) ? 'Track' : /^album/i.test(label) ? 'Album' : 'Playlist';
    return {
      href,
      title: txt(titleA),
      sub: txt(sound.querySelector('.soundTitle__usernameText')),
      subHref: hrefOf(userA),
      art: artOf(sound.querySelector('.sound__artwork')),
      kind,
      when: txt(sound.querySelector('.soundTitle__uploadTime time span[aria-hidden]')),
      playable: !!sound.querySelector('.sc-button-play'),
      ...detailsOf(model),
    };
  }).filter((i) => i.href && i.title);
  // Nothing yet: still loading, or truly empty.
  if (!items.length && main.querySelector('.sc-loading, .loading, .soundList__placeholder')) return null;
  const tabs = [...document.querySelectorAll('.userInfoBar__tabs a')].map((a) => ({ label: txt(a), href: hrefOf(a) })).filter((t) => t.href && t.label);
  const follow = document.querySelector('.userInfoBar .sc-button-follow, .profileHeader .sc-button-follow');
  const people = (sel) =>
    [...document.querySelectorAll(`${sel} .userBadge`)].map((b) => {
      const a = b.querySelector('.userBadge__usernameLink');
      return { href: hrefOf(a), title: txt(a), art: artOf(b), round: true, verified: b.classList.contains('m-verified'), sub: b.querySelector('.sc-ministats-item[title*="follower"]')?.getAttribute('title') || '' };
    }).filter((p) => p.href && p.title);
  const place = [u.city, u.country_code && new Intl.DisplayNames(['en'], { type: 'region' }).of(u.country_code)].filter(Boolean).join(', ');
  return {
    kind: 'profile',
    base,
    tab: m[3] || '',
    name: u.username || m[1],
    fullName: (u.full_name || '').trim(),
    avatar: (u.avatar_url || '').replace(/-large\./, '-t500x500.'),
    banner: u.visuals?.visuals?.[0]?.visual_url || '',
    verified: !!u.verified,
    place,
    followers: num(u.followers_count),
    following: num(u.followings_count),
    tracks: num(u.track_count),
    bio: plainText(u.description),
    links: [...document.querySelectorAll('.web-profiles a')].map((a, i) => ({ label: txt(a), i })).filter((l) => l.label),
    tabs,
    items,
    canFollow: !!follow,
    following_: isOn(follow),
    fans: people('.relatedArtistsModule'),
    nymori: nymoriFor(u.id),
  };
}

const ROUTES = [
  { match: /^\/(discover)?\/?$/, read: readHome },
  { match: /^\/search(\/(sounds|people|albums|sets))?\/?$/, read: readSearch },
  { match: /^\/you\/library\/?$/, read: readLibrary },
  { match: /^\/you\/likes\/?$/, read: () => readCategory('likes') },
  { match: /^\/you\/sets\/?$/, read: () => readCategory('sets') },
  { match: /^\/you\/albums\/?$/, read: () => readCategory('albums') },
  { match: { test: isProfilePath }, read: readProfile },
  { match: { test: isTrackPath }, read: readTrack },
];

// ---- doing things on SoundCloud's page

// The element SoundCloud shows for an item, found by its link.
function scItem(href) {
  for (const a of document.querySelectorAll(`a[href="${CSS.escape(href)}"]`)) {
    if (host.contains(a)) continue;
    const item = a.closest('.playableTile, .sound, .searchList__item, .userItem, .soundBadge');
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

function header(title, subtitle, ...extra) {
  const escape = el('button', 'sc-toggle', 'SoundCloud’s version');
  escape.type = 'button';
  escape.title = 'Show SoundCloud’s own page instead';
  escape.addEventListener('click', () => {
    scOwnFor = location.href;
    update();
  });
  return el('header', 'v-head', el('div', 'v-titles', el('h1', '', title), subtitle ? el('p', 'v-sub', subtitle) : null), ...extra, escape);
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
    el('div', 'hero-actions', play, filterInput(c.id), refreshBtn(), escape)
  );
}

function emptyState(c) {
  const text = c.id === 'likes' ? 'Songs you like show up here.' : c.id === 'sets' ? 'Playlists you make or save show up here.' : 'Albums you save show up here.';
  return el('div', 'empty', el('span', 'empty-ic', icon(c.icon)), el('p', '', text));
}

// ---- a track's page

// The waveform: SoundCloud's own outline of the track (a list of heights), drawn as bars.
const WAVE_BARS = 160;
const waves = new Map(); // waveform url -> heights 0..1 (or a promise while loading)
function waveFor(url) {
  if (!url || !/^https:\/\/wave\.sndcdn\.com\//.test(url)) return null;
  const have = waves.get(url);
  if (Array.isArray(have)) return have;
  if (!have) {
    waves.set(
      url,
      fetch(url)
        .then((r) => r.json())
        .then((w) => {
          const s = w.samples || [];
          const max = w.height || Math.max(1, ...s);
          const bars = Array.from({ length: WAVE_BARS }, (_, i) => {
            const part = s.slice(Math.floor((i * s.length) / WAVE_BARS), Math.floor(((i + 1) * s.length) / WAVE_BARS));
            return part.length ? Math.max(...part) / max : 0;
          });
          waves.set(url, bars);
          for (const n of view.querySelectorAll('.wave')) if (n.dataset.url === url) fillWave(n, bars);
        })
        .catch(() => waves.delete(url))
    );
  }
  return null;
}
function waveSvg(bars) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${WAVE_BARS * 4} 100`);
  svg.setAttribute('preserveAspectRatio', 'none');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', bars.map((h, i) => {
    const bh = Math.max(3, h * 100);
    return `M${i * 4} ${100 - bh}h3v${bh}h-3z`;
  }).join(''));
  svg.appendChild(p);
  return svg;
}
function fillWave(box, bars) {
  box.querySelector('.wave-base').replaceChildren(waveSvg(bars));
  box.querySelector('.wave-done').replaceChildren(waveSvg(bars));
  box.classList.add('ready');
}

// Is this page's track the one in the player?
const isCurrent = (m) => {
  const s = api.state();
  return !!s?.url && noSecret(s.url) === m.url;
};
function startTrack(m) {
  if (isCurrent(m)) return api.cmd('toggle');
  const b = trackBtn('play');
  if (b) b.click();
  else {
    // The newer page's play button has no label; the player's own row for this track works too.
    const own = scItem(m.href);
    own?.querySelector('.sc-button-play')?.click();
  }
}
// Click on the waveform: jump there (starting the track first if another one is playing).
function seekTrack(m, f) {
  if (isCurrent(m)) return api.cmd('seek', f);
  startTrack(m);
  const until = Date.now() + 4000;
  const wait = setInterval(() => {
    if (isCurrent(m) && api.state()?.duration) {
      clearInterval(wait);
      api.cmd('seek', f);
    } else if (Date.now() > until) clearInterval(wait);
  }, 150);
}

const dateFmt = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' });
const dateOf = (s) => {
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? '' : dateFmt.format(d);
};
function actBtn(ic, label, on, onClick) {
  const b = el('button', `t-act ${on ? 'is-on' : ''}`.trim(), icon(ic), el('span', '', label));
  b.type = 'button';
  b.title = label;
  b.setAttribute('aria-pressed', String(!!on));
  b.addEventListener('click', onClick);
  return b;
}
const press = (kind) => () => {
  trackBtn(kind)?.click();
  setTimeout(update, 250);
};

function trackHero(m) {
  const hero = el('header', 't-hero');
  if (m.art) hero.style.setProperty('--art', `url("${m.art.replace(/["\\]/g, '')}")`);
  const art = artBox({ art: m.art, title: m.title }, 't-art');
  const play = el('button', 'hero-play t-play', icon(PLAY), el('span', '', 'Play'));
  play.type = 'button';
  play.addEventListener('click', () => {
    startTrack(m);
    setTimeout(paintTrack, 300);
  });
  const artist = el('a', 't-artist', m.artist.name);
  if (m.artist.verified) artist.appendChild(icon(VERIFIED));
  artist.addEventListener('click', () => go(m.artist.href));
  const meta = [dateOf(m.date), clock(m.dur)].filter(Boolean).join(' · ');
  const stats = el(
    'div',
    't-stats',
    stat('play', m.plays, 'plays'),
    stat('heart', m.likes, 'likes'),
    stat('repeat', m.reposts, 'reposts'),
    stat('M4 4h16v12H6l-2 2zm2 2v8h12V6z', m.commentCount, 'comments')
  );
  const escape = el('button', 'sc-toggle', 'SoundCloud’s version');
  escape.type = 'button';
  escape.title = 'Show SoundCloud’s own page instead';
  escape.addEventListener('click', () => {
    scOwnFor = location.href;
    update();
  });
  const actions = el(
    'div',
    't-actions',
    play,
    actBtn(m.liked ? 'heart' : 'heartLine', m.liked ? 'Liked' : 'Like', m.liked, press('like')),
    actBtn('repeat', m.reposted ? 'Reposted' : 'Repost', m.reposted, press('repost')),
    m.canQueue ? actBtn('queue', 'Next up', false, press('queue')) : null,
    m.id ? actBtn('playlistAdd', 'Add to playlist', false, () => addToPlaylist(m.id) || ((scOwnFor = location.href), update())) : null,
    actBtn('M10.6 13.4a1 1 0 0 1 0-1.4l3.5-3.5a1 1 0 1 1 1.4 1.4L12 13.4a1 1 0 0 1-1.4 0M8.5 20a4.5 4.5 0 0 1-3.2-7.7l2.1-2.1 1.4 1.4-2.1 2.1a2.5 2.5 0 0 0 3.5 3.5l2.1-2.1 1.4 1.4-2.1 2.1A4.5 4.5 0 0 1 8.5 20m8-5.8-1.4-1.4 2.1-2.1a2.5 2.5 0 0 0-3.5-3.5l-2.1 2.1-1.4-1.4 2.1-2.1a4.5 4.5 0 0 1 6.4 6.4z', 'Copy link', false, press('copy')),
    escape
  );
  hero.append(
    el('div', 't-bg'),
    el('div', 't-top', art, el('div', 't-text', el('span', 'hero-eyebrow', 'Track'), el('h1', '', m.title), artist, meta ? el('p', 'v-sub', meta) : null, stats)),
    trackWave(m),
    actions
  );
  return hero;
}

function trackWave(m) {
  const box = el('div', 'wave', el('div', 'wave-base'), el('div', 'wave-done'), el('span', 'wave-time'));
  box.dataset.url = m.wave;
  box.title = 'Jump to this point';
  const bars = waveFor(m.wave);
  if (bars) fillWave(box, bars);
  box.addEventListener('click', (e) => {
    const r = box.getBoundingClientRect();
    seekTrack(m, (e.clientX - r.left) / r.width);
    setTimeout(paintTrack, 300);
  });
  return box;
}

function artistCard(m) {
  const a = m.artist;
  const card = el('div', 't-card t-artist-card');
  const pic = artBox({ art: a.avatar, title: a.name, round: true }, 't-avatar');
  const name = el('div', 'ttl', a.name);
  if (a.verified) name.appendChild(icon(VERIFIED));
  const follow = el('button', `t-follow ${m.following ? 'is-on' : ''}`.trim(), m.following ? 'Following' : 'Follow');
  follow.type = 'button';
  follow.addEventListener('click', (e) => {
    e.stopPropagation();
    press('follow')();
  });
  card.append(pic, el('div', 'info', name, el('span', 'sub', a.followers === undefined ? '' : `${count(a.followers)} followers`)), m.canFollow ? follow : null);
  card.addEventListener('click', () => go(a.href));
  return card;
}

function commentRow(c) {
  const r = el('div', 't-comment');
  const pic = artBox({ art: c.avatar, title: c.user, round: true }, 't-cav');
  const who = el('a', 't-cuser', c.user);
  who.addEventListener('click', () => go(c.href));
  const head = el('div', 't-chead', who);
  if (c.at) {
    const at = el('button', 't-cat', c.at);
    at.type = 'button';
    at.title = `Play from ${c.at}`;
    at.addEventListener('click', () => {
      if (c.webi) webiCommentAt(c.i);
      else document.querySelectorAll('.commentsList__item')[c.i]?.querySelector('.commentItem__timestampLink')?.click();
      setTimeout(paintTrack, 300);
    });
    head.append(el('span', 't-cdot', 'at'), at);
  }
  if (c.when) head.append(el('span', 't-cwhen', c.when));
  r.append(pic, el('div', 't-cbody', head, el('p', '', c.body)));
  return r;
}

function renderTrack(m) {
  const left = el('div', 't-main');
  if (m.description || m.tags.length) {
    const about = el('section', 't-card t-about');
    if (m.description) about.appendChild(el('p', 't-desc', m.description));
    if (m.tags.length) {
      const tags = el('div', 't-tags');
      for (const t of m.tags) {
        const b = el('button', 'chip', `#${t}`);
        b.type = 'button';
        b.addEventListener('click', () => go(`/tags/${encodeURIComponent(t.toLowerCase().replace(/\s+/g, '-'))}`));
        tags.appendChild(b);
      }
      about.appendChild(tags);
    }
    left.appendChild(about);
  }
  const title = m.commentCount ? `${m.commentCount.toLocaleString()} ${m.commentCount === 1 ? 'comment' : 'comments'}` : 'Comments';
  const list = el('div', 't-comments');
  m.comments.forEach((c) => list.appendChild(keep(`cm|${JSON.stringify(c)}`, () => commentRow(c))));
  if (!m.comments.length) list.appendChild(el('p', 'v-sub', !m.commentsHere && m.commentCount ? 'The comments are on SoundCloud’s version of this page.' : m.commentable ? (m.commentCount ? 'Loading comments…' : 'No comments yet.') : 'Comments are turned off for this track.'));
  left.appendChild(el('section', 'shelf', el('div', 'shelf-head', el('h2', '', title)), list));

  const side = el('aside', 't-side', artistCard(m));
  if (m.related.length) {
    const rows = el('div', 'rows');
    m.related.forEach((r, i) => rows.appendChild(keep(`rel|${JSON.stringify(r)}`, () => sideRow(r))));
    side.appendChild(el('section', 'shelf', el('div', 'shelf-head', el('h2', '', 'Related tracks')), rows));
  }
  if (m.inSets.length) {
    const grid = el('div', 'grid t-sets');
    m.inSets.forEach((s) => grid.appendChild(keep(`set|${JSON.stringify(s)}`, () => card(s))));
    side.appendChild(el('section', 'shelf', el('div', 'shelf-head', el('h2', '', 'Appears in')), grid));
  }
  return [trackHero(m), el('div', 't-body', left, side)];
}
function sideRow(item) {
  const r = el('div', 'row t-rel');
  r.dataset.href = item.href;
  const art = artBox(item, 'sm');
  if (item.playable) art.appendChild(playBtn(item, 'sm'));
  r.append(art, el('div', 'info', el('div', 'ttl', item.title), subLink(item)));
  r.addEventListener('click', () => go(item.href));
  return r;
}

// Where the track is: the played part of the waveform, and the play button. Every tick, no redraw.
function paintTrack() {
  const m = lastModel;
  if (!m || m.kind !== 'track' || view.hidden) return;
  const s = api.state();
  const cur = isCurrent(m);
  const f = cur && s.duration ? Math.max(0, Math.min(1, s.position / s.duration)) : 0;
  for (const w of view.querySelectorAll('.wave')) {
    w.style.setProperty('--done', `${(f * 100).toFixed(2)}%`);
    w.classList.toggle('is-current', cur);
    w.querySelector('.wave-time').textContent = cur ? `${clock(s.position * 1000) || '0:00'} / ${clock(s.duration * 1000)}` : clock(m.dur);
  }
  const play = view.querySelector('.t-play');
  if (play) {
    const on = cur && s.playing;
    play.querySelector('svg path').setAttribute('d', on ? PAUSE : PLAY);
    play.querySelector('span').textContent = on ? 'Pause' : cur ? 'Resume' : 'Play';
  }
}

// ---- someone's profile

function profileHero(m) {
  const hero = el('header', 't-hero p-hero');
  const bg = m.banner || m.avatar;
  if (bg) hero.style.setProperty('--art', `url("${bg.replace(/["\\]/g, '')}")`);
  if (m.banner) hero.classList.add('has-banner');
  const pic = artBox({ art: m.avatar, title: m.name, round: true }, 'p-avatar');
  const name = el('h1', '', m.name);
  if (m.verified) name.appendChild(icon(VERIFIED));
  const statLink = (n, label, href) => {
    const a = el('a', 'p-stat', el('b', '', count(n)), ` ${label}`);
    a.addEventListener('click', () => go(href));
    return n === undefined ? null : a;
  };
  const actions = el('div', 't-actions');
  if (m.canFollow) {
    const f = el('button', `t-follow big ${m.following_ ? 'is-on' : ''}`.trim(), m.following_ ? 'Following' : 'Follow');
    f.type = 'button';
    f.addEventListener('click', () => {
      document.querySelector('.userInfoBar .sc-button-follow, .profileHeader .sc-button-follow')?.click();
      setTimeout(update, 250);
    });
    actions.appendChild(f);
  }
  if (m.nymori) {
    // They linked their nymori profile (and proved this SoundCloud account is theirs).
    const n = el('button', 't-act p-nymori', icon('user'), el('span', '', 'nymori profile'));
    n.type = 'button';
    n.title = `${m.nymori.name} on nymori`;
    n.addEventListener('click', () => socialHooks.open?.({ page: 'profile', id: m.nymori.id }));
    actions.appendChild(n);
  }
  const escape = el('button', 'sc-toggle', 'SoundCloud’s version');
  escape.type = 'button';
  escape.title = 'Show SoundCloud’s own page instead';
  escape.addEventListener('click', () => {
    scOwnFor = location.href;
    update();
  });
  actions.appendChild(escape);
  const subLine = [m.fullName && m.fullName !== m.name ? m.fullName : '', m.place].filter(Boolean).join(' · ');
  hero.append(
    el('div', 't-bg'),
    el(
      'div',
      't-top',
      pic,
      el(
        'div',
        't-text',
        el('span', 'hero-eyebrow', 'Profile'),
        name,
        subLine ? el('p', 'v-sub', subLine) : null,
        el('div', 'p-stats', statLink(m.followers, 'followers', `${m.base}/followers`), statLink(m.following, 'following', `${m.base}/following`), statLink(m.tracks, m.tracks === 1 ? 'track' : 'tracks', `${m.base}/tracks`))
      )
    ),
    actions
  );
  return hero;
}

// One of their tracks, playlists or albums.
function profileRow(item, i) {
  const r = el('div', 'row trow p-row');
  r.dataset.href = item.href;
  const art = artBox(item, 'sm');
  if (item.playable) art.appendChild(playBtn(item, 'sm'));
  const sub = item.subHref && item.sub ? subLink(item) : el('span', 'sub', item.when || '');
  const kind = item.kind === 'Track' ? (item.genre ? el('span', 'tag', item.genre) : el('span', 'tag empty-tag')) : el('span', `kind k-${item.kind.toLowerCase()}`, item.kind);
  r.append(
    el('span', 'num', String(i + 1)),
    art,
    el('div', 'info', el('div', 'ttl', item.title), sub),
    kind,
    item.kind === 'Track' ? stat('play', item.plays, 'plays') : el('span', 'stat', item.tracks === undefined ? '' : `${item.tracks} ${item.tracks === 1 ? 'track' : 'tracks'}`),
    stat('heart', item.likes, 'likes'),
    el('span', 'dur', clock(item.dur))
  );
  r.addEventListener('click', () => go(item.href));
  return r;
}

function renderProfile(m) {
  const out = [profileHero(m)];
  if (m.tabs.length) {
    const chips = el('div', 'chips p-tabs');
    for (const t of m.tabs) {
      const here = t.href.replace(/\/$/, '').toLowerCase() === location.pathname.replace(/\/$/, '').toLowerCase();
      const c = el('button', `chip ${here ? 'is-on' : ''}`.trim(), t.label);
      c.type = 'button';
      c.addEventListener('click', () => go(t.href));
      chips.appendChild(c);
    }
    out.push(chips);
  }
  const list = el('div', 'rows');
  m.items.forEach((item, i) => list.appendChild(keep(`p|${i}|${JSON.stringify(item)}`, () => profileRow(item, i))));
  if (!m.items.length) list.appendChild(el('p', 'v-sub no-match', 'Nothing here yet.'));
  const side = el('aside', 't-side');
  if (m.bio || m.links.length) {
    const about = el('section', 't-card t-about');
    if (m.bio) about.appendChild(el('p', 't-desc', m.bio));
    if (m.links.length) {
      const links = el('div', 't-tags');
      for (const l of m.links) {
        const b = el('button', 'chip', l.label);
        b.type = 'button';
        // SoundCloud's own link opens it (in your browser).
        b.addEventListener('click', () => document.querySelectorAll('.web-profiles a')[l.i]?.click());
        links.appendChild(b);
      }
      about.appendChild(links);
    }
    side.appendChild(about);
  }
  if (m.fans.length) {
    const rows = el('div', 'rows');
    for (const p of m.fans) {
      const r = el('div', 'row t-rel');
      const art = artBox(p, 'sm');
      r.append(art, el('div', 'info', el('div', 'ttl', p.title), el('span', 'sub', p.sub)));
      r.addEventListener('click', () => go(p.href));
      rows.appendChild(keep(`fan|${JSON.stringify(p)}`, () => r));
    }
    side.appendChild(el('section', 'shelf', el('div', 'shelf-head', el('h2', '', 'Fans also like')), rows));
  }
  out.push(el('div', 't-body', el('div', 't-main', list), side));
  return out;
}

const RENDER = {
  track: renderTrack,
  profile: renderProfile,
  home(m) {
    return [header(greeting(), 'Fresh picks from SoundCloud, for you.'), ...m.sections.map(shelf)];
  },
  library(m) {
    const by = Object.fromEntries(m.cats.map((c) => [c.id, c.items]));
    const out = [
      header('Library', 'Your liked songs, playlists and albums.', refreshBtn()),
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
const QUICK_WAIT = 2500; // ...when it already looks like it can't be read (quickGiveUp)
let quickGiveUp = false; // set by a reader while reading
let staleKey = ''; // the drawn page SoundCloud is redrawing, and since when
let staleSince = 0;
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
  quickGiveUp = false;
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
      if (Date.now() - waitSince < (quickGiveUp ? QUICK_WAIT : LOAD_WAIT)) {
        showLoading();
        return;
      }
    }
    // Already drawn and SoundCloud is redrawing its page (it can't be read for a moment): keep
    // ours up rather than letting SoundCloud's show through, unless it stays unreadable.
    if (!off && lastKey === key && !view.hidden) {
      if (staleKey !== key) {
        staleKey = key;
        staleSince = Date.now();
      }
      if (Date.now() - staleSince < LOAD_WAIT) return;
    }
    view.hidden = true;
    document.documentElement.classList.remove('cw-own-page');
    if (lastKey === LOADING) lastKey = '';
    return;
  }
  staleKey = '';
  view.hidden = false;
  document.documentElement.classList.add('cw-own-page');
  const json = JSON.stringify(model);
  if (key !== lastKey || json !== lastJson) draw(model, key !== lastKey);
  lastKey = key;
  lastJson = json;
  lastModel = model;
  paintPlaying();
  paintTrack();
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
// And as SoundCloud changes the address, before it draws the new page: so its page never shows
// for a moment before ours (or our loading placeholder) covers it.
for (const k of ['pushState', 'replaceState']) {
  const orig = history[k];
  history[k] = function (...args) {
    const r = orig.apply(this, args);
    if (location.href !== seenHref) {
      seenHref = location.href;
      try {
        update();
      } catch (e) {
        console.error('[cloudwave] update failed', e);
      }
    }
    return r;
  };
}
addEventListener('popstate', () => setTimeout(update));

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

// The page's own scrollbar sits at the window's edge, outside anything nymori draws. Hide it
// while nymori covers the page: the full-screen player, these pages (they scroll themselves)
// and extension pages. A <style> rather than a class on <html>, which SoundCloud keeps rewriting.
const noScrollbar = document.createElement('style');
noScrollbar.id = 'cw-no-scrollbar';
noScrollbar.textContent = 'html{scrollbar-width:none!important}html::-webkit-scrollbar,body::-webkit-scrollbar{display:none!important;width:0!important}';
function pageScrollbar() {
  const hide = app.dataset.layout !== 'classic' &&
    (app.classList.contains('full-open') || app.classList.contains('social-open') || !view.hidden || !!pageState.active);
  barCover.hidden = !(app.dataset.layout !== 'classic' && (app.classList.contains('social-open') || !view.hidden || !!pageState.active));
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
