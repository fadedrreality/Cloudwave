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
  const span = n?.querySelector('span.sc-artwork, .sc-artwork span, span[style*="background-image"]');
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

function readLibrary() {
  const sections = readShelves('.collectionSection, .mixedSelectionModule', '.collectionSection__heading, h2, .mixedSelectionModule__titleText');
  return sections.length ? { kind: 'library', sections } : null;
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
// Once per page: run down SoundCloud's page so the pictures below the fold load too.
let warmedFor = '';
function warmImages(key) {
  if (warmedFor === key) return;
  warmedFor = key;
  let y = 0;
  const step = setInterval(() => {
    y += innerHeight;
    scrollTo(0, y);
    if (y >= scMax() || warmedFor !== key) {
      clearInterval(step);
      syncScroll();
    }
  }, 160);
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

const RENDER = {
  home(m) {
    return [header(greeting(), 'Fresh picks from SoundCloud, for you.'), ...m.sections.map(shelf)];
  },
  library(m) {
    return [header('Library', 'Everything you’ve liked, saved and played.'), ...m.sections.map(shelf)];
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
  if (!model) {
    view.hidden = true;
    document.documentElement.classList.remove('cw-own-page');
    return;
  }
  view.hidden = false;
  document.documentElement.classList.add('cw-own-page');
  const key = location.pathname + location.search;
  const json = JSON.stringify(model);
  if (key !== lastKey || json !== lastJson) {
    const scroll = key === lastKey ? view.scrollTop : 0;
    view.replaceChildren(el('div', `v-page v-${model.kind}`, ...RENDER[model.kind](model)));
    view.scrollTop = scroll;
    lastKey = key;
    lastJson = json;
  }
  paintPlaying();
  if (json.includes('"art":""')) warmImages(key); // pictures SoundCloud hasn't loaded yet
}
setInterval(update, 400);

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
