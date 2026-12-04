// ---------------------------------------------------------------- profiles and friends
// The Friends view: your nymori profile, friends and what they're listening to, other people's
// profiles and the profile editor. Plus the ★ in the full-screen player, which adds the song to
// your profile's favorites. Runs inside the shell (same scope as shell.js: el, icon, btn, app,
// api, state, full, socialHooks, markActive). Everything goes through nymori's server with the
// nymori account (Discord sign-in), via api.social → the main process (src/social.js).
(() => {
const S = api.social;
if (!S) return;

const BANNERS = {
  aurora: 'linear-gradient(135deg, #1fd1b2, #5b6cff 55%, #b84dff)',
  sunset: 'linear-gradient(135deg, #ff8a1f, #ff4f6d 55%, #7b2cbf)',
  ocean: 'linear-gradient(135deg, #00c6ff, #0072ff 60%, #1a1f71)',
  forest: 'linear-gradient(135deg, #a8e063, #2f8f4e 55%, #0b3d2e)',
  candy: 'linear-gradient(135deg, #ff9ad5, #c58cff 50%, #7ad7ff)',
  ember: 'linear-gradient(135deg, #ffd34d, #ff7a18 45%, #b31217)',
  violet: 'linear-gradient(135deg, #8e2de2, #4a00e0 60%, #1b0057)',
  mono: 'linear-gradient(135deg, #4a4a58, #16161c)',
};
const ACCENTS = ['', '#ff5500', '#ff3d7f', '#b84dff', '#5b6cff', '#1fb6ff', '#1fd1b2', '#3ddc84', '#ffc53d'];
const MAX_FAVORITES = 12;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const sv = el('div', 'social');
sv.setAttribute('part', 'social');
sv.hidden = true;
const viewEl = app.querySelector('.view');
if (viewEl) viewEl.after(sv);
else app.prepend(sv);

let account = S.account();
let me = null; // my profile (with settings and favorites), once loaded
let friendsData = null; // { friends, incoming, outgoing }
let route = { page: 'home' };
const stack = [];
let openedAt = '';
let renderSeq = 0;

// ---- small helpers

const txt = (tag, cls, s) => el(tag, cls, s == null ? '' : String(s));
function button(cls, label, onClick, iconName) {
  const b = el('button', `sbtn ${cls || ''}`.trim(), iconName ? icon(iconName) : null, label ? el('span', '', label) : null);
  b.type = 'button';
  if (onClick) b.addEventListener('click', onClick);
  return b;
}
// Pictures come from SoundCloud, Discord, or nymori's server (uploaded banners).
const safeImg = (u) =>
  /^https:\/\/(i\d*\.sndcdn\.com|cdn\.discordapp\.com)\//.test(u || '') ||
  /^(https:\/\/[\w.-]+\.workers\.dev|http:\/\/(127\.0\.0\.1|localhost):\d+)\/banners\/\d{5,25}\/\d{1,15}$/.test(u || '')
    ? u
    : '';
function img(src, cls) {
  const s = safeImg(src);
  const i = el('img', cls);
  i.alt = '';
  i.loading = 'lazy';
  i.referrerPolicy = 'no-referrer';
  i.addEventListener('error', () => (i.style.visibility = 'hidden')); // the placeholder shows instead
  if (s) i.src = s;
  else i.style.visibility = 'hidden';
  return i;
}
const bigArt = (u) => (u || '').replace(/-(large|t\d+x\d+)\./, '-t500x500.');
function ago(t) {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return `${Math.floor(s / 3600)} h ago`;
}
function bannerStyle(node, p) {
  const art = (p.banner === 'art' && bigArt(safeImg(p.bannerArt))) || (p.banner === 'image' && safeImg(p.bannerImage));
  node.style.backgroundImage = art
    ? `linear-gradient(180deg, rgba(0,0,0,.05), rgba(0,0,0,.55)), url("${art.replace(/["\\]/g, '')}")`
    : BANNERS[p.banner] || BANNERS.aurora;
}

// A picture picked for the banner, cropped to the banner's 3:1 shape and shrunk to 1500×500,
// as base64 WebP (smaller each try until it's under the server's limit).
async function bannerFile(file) {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) throw new Error('That picture couldn’t be opened');
  const W = 1500, H = 500;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const k = Math.max(W / bmp.width, H / bmp.height);
  const w = bmp.width * k, h = bmp.height * k;
  c.getContext('2d').drawImage(bmp, (W - w) / 2, (H - h) / 2, w, h);
  bmp.close();
  for (const q of [0.86, 0.72, 0.58, 0.45]) {
    const blob = await new Promise((r) => c.toBlob(r, 'image/webp', q));
    if (blob && blob.size < 550 * 1024) {
      const url = await new Promise((r) => {
        const fr = new FileReader();
        fr.onload = () => r(String(fr.result));
        fr.readAsDataURL(blob);
      });
      return url.slice(url.indexOf(',') + 1);
    }
  }
  throw new Error('That picture is too big');
}
function accentOn(node, accent) {
  if (/^#[0-9a-f]{6}$/i.test(accent || '')) node.style.setProperty('--pac', accent);
  else node.style.removeProperty('--pac');
}
const trackOf = (s) =>
  s && /^https:\/\/soundcloud\.com\//.test(s.url || '')
    ? { url: s.url.replace(/[?#].*$/, ''), title: s.title, artist: s.artist, artwork: s.artwork || '', duration: s.duration || 0 }
    : null;

let toastTimer = 0;
const toastEl = el('div', 'stoast');
app.append(toastEl);
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('on'), 2600);
}

// Play a SoundCloud track: go to its page and press its play button (SoundCloud does the rest).
function playUrl(url) {
  const t = trackOf({ url, title: '-' });
  if (!t) return;
  const path = new URL(t.url).pathname;
  closeSocial();
  if (state && trackOf(state)?.url === t.url) {
    if (!state.playing) api.cmd('toggle');
    return;
  }
  // The page we're leaving may have a play button of its own until SoundCloud swaps pages: only
  // press one that appeared after navigating, and press again if playback didn't start.
  const HERO = '.fullHero .sc-button-play, .listenHero .sc-button-play, .fullListenHero .sc-button-play';
  const old = new Set(location.pathname === path ? [] : document.querySelectorAll(HERO));
  api.navigate(path);
  const until = Date.now() + 10000;
  let pressedAt = 0;
  let tries = 0;
  const timer = setInterval(() => {
    const done = state?.playing && trackOf(state)?.url === t.url;
    if (done || Date.now() > until || tries > 2) return clearInterval(timer);
    if (location.pathname !== path || Date.now() - pressedAt < 1500) return;
    const b = [...document.querySelectorAll(HERO)].find((x) => !old.has(x) && x.getBoundingClientRect().width);
    if (b && !b.classList.contains('sc-button-pause')) {
      b.click();
      pressedAt = Date.now();
      tries++;
    }
  }, 300);
}

function openTrack(url) {
  const t = trackOf({ url, title: '-' });
  if (!t) return;
  closeSocial();
  api.navigate(new URL(t.url).pathname);
}

// ---- opening and closing

function openSocial(r = { page: 'home' }) {
  api.closePage();
  if (app.classList.contains('full-open')) openFull(false);
  route = r;
  stack.length = 0;
  sv.hidden = false;
  app.classList.add('social-open');
  openedAt = location.href;
  markActive();
  render();
  refresh();
}
function closeSocial() {
  if (sv.hidden) return;
  sv.hidden = true;
  app.classList.remove('social-open');
  markActive();
}
function go(r) {
  stack.push(route);
  route = r;
  render();
  sv.scrollTop = 0;
}
function back() {
  route = stack.pop() || { page: 'home' };
  render();
}
socialHooks.open = openSocial;
socialHooks.close = closeSocial;
socialHooks.isOpen = () => !sv.hidden;

// Following a SoundCloud link (or Back/Forward) leaves the view; so does opening an extension page.
setInterval(() => {
  if (!sv.hidden && location.href !== openedAt) closeSocial();
}, 400);
api.on('pages', (p) => p.active && closeSocial());
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !sv.hidden && !app.classList.contains('full-open') && !e.composedPath().some((n) => n.tagName === 'INPUT' || n.tagName === 'TEXTAREA')) {
    if (stack.length) back();
    else closeSocial();
  }
});

// ---- data

async function loadMe() {
  if (!account?.signedIn) return (me = null);
  try {
    me = await S.call('me');
  } catch (e) {
    if (!me) throw e;
  }
  paintFav();
  return me;
}

async function loadFriends() {
  if (!account?.signedIn) return (friendsData = null);
  friendsData = await S.call('friends');
  const n = friendsData.incoming.length;
  if (n !== socialHooks.badge) {
    socialHooks.badge = n;
    markActive();
  }
  return friendsData;
}

let refreshing = null;
function refresh() {
  if (refreshing || !account?.signedIn) return refreshing;
  refreshing = Promise.allSettled([loadMe(), loadFriends()]).then(() => {
    refreshing = null;
    if (!sv.hidden && (route.page === 'home' || route.page === 'profile')) render({ quiet: true });
  });
  return refreshing;
}
// Friends' "listening now": every 30 s while the view is open, every 2 min otherwise (for the badge).
let lastPoll = 0;
setInterval(() => {
  if (!account?.signedIn || document.hidden) return;
  const every = sv.hidden ? 120000 : 30000;
  if (Date.now() - lastPoll >= every) {
    lastPoll = Date.now();
    refresh();
  }
}, 5000);

function setAccount(a) {
  const was = account?.signedIn ? account.user?.id : null;
  account = a;
  const now = a?.signedIn ? a.user?.id : null;
  if (now !== was) {
    me = null;
    friendsData = null;
    socialHooks.badge = 0;
    markActive();
    if (now) refresh();
  }
  paintFav();
  if (!sv.hidden) render();
}
api.on('account', setAccount);
S.call('account').then(setAccount, () => {});

// ---- the ★ in the full-screen player

const favBtn = btn('fav', 'starLine', 'Add to your profile', toggleFavorite);
full.querySelector('.frow')?.append(favBtn);

function isFavorite(t) {
  return !!(t && me?.favorites?.some((f) => f.url === t.url));
}
function paintFav() {
  const t = trackOf(state);
  const on = isFavorite(t);
  setIcon(favBtn, on ? 'star' : 'starLine');
  favBtn.classList.toggle('on', on);
  favBtn.title = on ? 'Remove from your profile' : 'Add to your profile';
}
api.on('track', () => paintFav());

let favBusy = false;
async function toggleFavorite() {
  if (favBusy) return;
  if (!account?.signedIn) {
    openSocial();
    return;
  }
  const t = trackOf(state);
  if (!t) return;
  favBusy = true;
  try {
    if (!me) await loadMe();
    const list = me.favorites || [];
    const on = isFavorite(t);
    if (!on && list.length >= MAX_FAVORITES) {
      toast(`Your profile holds ${MAX_FAVORITES} favorites. Remove one in Edit profile first.`);
      return;
    }
    const next = on ? list.filter((f) => f.url !== t.url) : [...list, t];
    const r = await S.call('saveFavorites', next);
    me.favorites = r.favorites;
    paintFav();
    toast(on ? 'Removed from your profile' : 'Added to your profile ★');
  } catch (e) {
    toast(e.message || 'Couldn’t save that');
  } finally {
    favBusy = false;
  }
}

// ---- pieces

function avatar(u, cls = '') {
  const a = img(u.avatar, `sav ${cls}`);
  return a;
}

function person(u, extra) {
  const row = el('div', 'sperson', avatar(u), el('div', 'smeta', txt('b', '', u.name), txt('span', 'smu', `@${u.username}`)), extra || null);
  row.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    go({ page: 'profile', id: u.id });
  });
  return row;
}

async function act(btnEl, fn) {
  btnEl.disabled = true;
  try {
    await fn();
  } catch (e) {
    toast(e.message || 'Something went wrong');
    btnEl.disabled = false;
  }
}

function relationButtons(u, onChange) {
  const box = el('div', 'sacts');
  const set = async (op) => {
    const r = await S.call(op, u.id);
    u.relation = r.relation;
    await loadFriends().catch(() => {});
    onChange?.(r.relation);
  };
  if (u.relation === 'none') {
    const b = button('primary', 'Add friend', () => act(b, () => set('addFriend')), 'friends');
    box.append(b);
  } else if (u.relation === 'outgoing') {
    const b = button('', 'Requested', () => act(b, () => set('removeFriend')));
    b.title = 'Cancel the request';
    b.addEventListener('mouseenter', () => (b.lastChild.textContent = 'Cancel request'));
    b.addEventListener('mouseleave', () => (b.lastChild.textContent = 'Requested'));
    box.append(b);
  } else if (u.relation === 'incoming') {
    const a = button('primary', 'Accept', () => act(a, () => set('addFriend')));
    const d = button('', 'Decline', () => act(d, () => set('removeFriend')));
    box.append(a, d);
  } else if (u.relation === 'friends') {
    const f = button('', 'Friends', null);
    f.disabled = true;
    const r = button('ghost', 'Remove', () => {
      if (r.dataset.sure) act(r, () => set('removeFriend'));
      else {
        r.dataset.sure = '1';
        r.lastChild.textContent = 'Sure?';
        setTimeout(() => {
          delete r.dataset.sure;
          r.lastChild.textContent = 'Remove';
        }, 3000);
      }
    });
    box.append(f, r);
  }
  return box;
}

function nowPlayingCard(u, np, { big = false } = {}) {
  const art = img(bigArt(np.artwork), 'snp-art');
  const play = el('button', 'pb sm', icon('play'));
  play.type = 'button';
  play.title = 'Play it too';
  play.addEventListener('click', (e) => {
    e.stopPropagation();
    playUrl(np.url);
  });
  const cover = el('div', 'cover snp-cover', art, play);
  const who = el('button', 'snp-who', avatar(u, 'xs'), txt('span', '', u.name));
  who.type = 'button';
  who.addEventListener('click', (e) => {
    e.stopPropagation();
    go({ page: 'profile', id: u.id });
  });
  const status = txt('span', `snp-status ${np.playing ? 'live' : ''}`, np.playing ? 'Listening now' : `Paused · ${ago(np.since)}`);
  const card = el('div', `snp ${big ? 'big' : ''}`, cover, el('div', 'snp-info', big ? null : who, txt('b', 'snp-title', np.title), txt('span', 'smu', np.artist), status));
  card.title = `${np.title} · ${np.artist}`;
  card.addEventListener('click', () => openTrack(np.url));
  return card;
}

function trackCard(t) {
  const play = el('button', 'pb', icon('play'));
  play.type = 'button';
  play.title = 'Play';
  play.addEventListener('click', (e) => {
    e.stopPropagation();
    playUrl(t.url);
  });
  const c = el('div', 'card', el('div', 'cover', img(bigArt(t.artwork)), play), txt('div', 'ttl', t.title), txt('span', 'sub', t.artist));
  c.addEventListener('click', () => openTrack(t.url));
  return c;
}

function section(title, ...kids) {
  return el('section', 'shelf', el('div', 'shelf-head', txt('h2', '', title)), ...kids);
}

// ---- pages

function signedOutPage() {
  const box = el('div', 'shero');
  box.append(el('div', 'shero-icon', icon('friends')), txt('h1', '', 'Profiles and friends'));
  if (!account?.configured) {
    box.append(txt('p', '', 'Profiles need nymori’s server, which isn’t set up in this build.'));
    return box;
  }
  box.append(txt('p', '', 'Sign in with Discord to get your own nymori profile, add friends and see what they’re listening to.'));
  if (account?.pending) {
    box.append(txt('p', 'smu', 'Finish signing in in your browser…'), button('', 'Cancel', () => S.call('cancelSignIn').then(setAccount)));
  } else {
    const b = button('primary big', 'Sign in with Discord', () => act(b, () => S.call('signIn').then(setAccount)), 'user');
    box.append(b);
  }
  if (account?.error) box.append(txt('p', 'serr', account.error));
  return box;
}

function homePage() {
  const page = el('div', 'v-page s-home');
  page.append(el('div', 'v-head', el('div', 'v-titles', txt('h1', '', 'Friends'), txt('p', 'v-sub', 'See what your friends are listening to.'))));

  // my card
  const u = me || account.user;
  const strip = el('div', 'smine-banner');
  bannerStyle(strip, me || {});
  const mine = el(
    'div',
    'smine',
    strip,
    el('div', 'smine-body', avatar(u, 'lg'), el('div', 'smeta', txt('b', 'sname', u.name), txt('span', 'smu', `@${u.username}`)),
      el('div', 'sacts', button('', 'View profile', () => go({ page: 'profile', id: u.id })), button('primary', 'Edit profile', () => go({ page: 'edit' }))))
  );
  accentOn(mine, me?.accent);
  page.append(mine);

  // search
  const input = el('input', 'sinput');
  input.type = 'search';
  input.placeholder = 'Find people by their Discord name';
  input.spellcheck = false;
  const results = el('div', 'slist');
  let timer = 0;
  let seq = 0;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) {
      results.replaceChildren();
      return;
    }
    timer = setTimeout(async () => {
      const mySeq = ++seq;
      try {
        const list = await S.call('search', q);
        if (mySeq !== seq) return;
        results.replaceChildren(
          ...(list.length ? list.map((p) => person(p, relationButtons(p, () => input.dispatchEvent(new Event('input'))))) : [txt('p', 'sempty', 'Nobody by that name uses nymori yet.')])
        );
      } catch (e) {
        results.replaceChildren(txt('p', 'serr', e.message));
      }
    }, 300);
  });
  page.append(el('div', 'ssearch', icon('search'), input), results);

  const f = friendsData;
  if (!f) {
    page.append(txt('p', 'sempty', 'Loading your friends…'));
    return page;
  }
  if (f.incoming.length) {
    page.append(section(`Friend requests (${f.incoming.length})`, el('div', 'slist', ...f.incoming.map((p) => person({ ...p, relation: 'incoming' }, relationButtons({ ...p, relation: 'incoming' }, () => render({ quiet: true })))))));
  }
  const live = f.friends.filter((x) => x.nowPlaying);
  page.append(
    section(
      'Listening now',
      live.length
        ? el('div', 'snp-grid', ...live.map((x) => nowPlayingCard(x, x.nowPlaying)))
        : txt('p', 'sempty', f.friends.length ? 'None of your friends are listening right now.' : 'When your friends play something, it shows up here.')
    )
  );
  page.append(
    section(
      `Your friends (${f.friends.length})`,
      f.friends.length
        ? el(
            'div',
            'sfriends',
            ...f.friends.map((x) => {
              const c = el('button', 'sfriend', avatar(x, 'md'), txt('b', '', x.name), txt('span', 'smu', x.nowPlaying ? `♪ ${x.nowPlaying.title}` : `@${x.username}`));
              c.type = 'button';
              if (x.nowPlaying?.playing) c.classList.add('live');
              c.addEventListener('click', () => go({ page: 'profile', id: x.id }));
              return c;
            })
          )
        : txt('p', 'sempty', 'No friends yet. Search for people above to add them.')
    )
  );
  if (f.outgoing.length) {
    page.append(section('Sent requests', el('div', 'slist', ...f.outgoing.map((p) => person({ ...p, relation: 'outgoing' }, relationButtons({ ...p, relation: 'outgoing' }, () => render({ quiet: true })))))));
  }
  return page;
}

async function profilePage(id) {
  const p = id === account.user?.id && me ? me : await S.call('profile', id);
  const self = p.relation === 'self';
  const page = el('div', 'v-page s-profile');
  accentOn(page, p.accent);
  const banner = el('div', 'pbanner');
  bannerStyle(banner, p);
  const actions = self ? el('div', 'sacts', button('primary', 'Edit profile', () => go({ page: 'edit' }))) : relationButtons(p, () => render({ quiet: true }));
  // Their linked SoundCloud account (proven, see the editor).
  const scPath = /^https:\/\/soundcloud\.com\/[\w-]+$/.test(p.soundcloud || '') ? new URL(p.soundcloud).pathname : '';
  if (scPath) {
    actions.prepend(button('', 'SoundCloud', () => {
      closeSocial();
      api.navigate(scPath);
    }));
  }
  page.append(
    banner,
    el(
      'div',
      'phead',
      avatar(p, 'xl'),
      el('div', 'pnames', txt('h1', '', p.name), el('div', 'smu', `@${p.username}`, p.friendCount ? ` · ${p.friendCount} friend${p.friendCount === 1 ? '' : 's'}` : '', p.private ? ' · Private' : '')),
      actions
    )
  );
  if (p.limited) {
    page.append(el('div', 'slocked', icon('user'), txt('p', '', 'This profile is private. Become friends to see it.')));
    return page;
  }
  if (p.bio) page.append(txt('p', 'pbio', p.bio));
  if (p.nowPlaying) page.append(section(self ? 'You’re listening to' : 'Listening now', nowPlayingCard(p, p.nowPlaying, { big: true })));

  const favs = p.favorites || [];
  page.append(
    section(
      'Favorite songs',
      favs.length
        ? el('div', 'grid', ...favs.map(trackCard))
        : txt('p', 'sempty', self ? 'Add songs with the ★ button in the full-screen player, or in Edit profile.' : 'No favorite songs yet.')
    )
  );

  if (p.stats) {
    const st = p.stats;
    const [y, m] = st.month.split('-').map(Number);
    const head = `${MONTHS[m - 1] || ''} ${y}`;
    if (!st.plays) {
      page.append(section(head, txt('p', 'sempty', self ? 'Your listening this month shows up here.' : 'Nothing played this month yet.')));
    } else {
      const tiles = el('div', 'stiles', el('div', 'stile', txt('b', '', st.plays.toLocaleString()), txt('span', '', 'plays')), el('div', 'stile', txt('b', '', st.minutes.toLocaleString()), txt('span', '', 'minutes')));
      const rows = el(
        'div',
        'rows',
        ...st.tracks.map((t, i) => {
          const r = el('div', 'row srow', txt('span', 'num', i + 1), el('div', 'cover sm', img(t.artwork)), el('div', 'smeta', txt('span', 'ttl', t.title), txt('span', 'sub', t.artist)), txt('span', 'when', `${t.n} play${t.n === 1 ? '' : 's'}`));
          r.addEventListener('click', () => openTrack(t.url));
          return r;
        })
      );
      const artists = el('div', 'chips', ...st.artists.map((a) => el('span', 'chip', a.artist, txt('i', '', ` ${a.n}`))));
      page.append(section(head, tiles, txt('h3', 'ssub', 'Top tracks'), rows, st.artists.length ? txt('h3', 'ssub', 'Top artists') : null, st.artists.length ? artists : null));
    }
  }

  if (!self) {
    const foot = el('div', 'sfoot');
    const rep = button('link', 'Report profile', () => {
      const reason = el('input', 'sinput');
      reason.placeholder = `What’s wrong with ${p.name}’s profile?`;
      reason.maxLength = 500;
      const send = button('primary', 'Send report', () => {
        if (!reason.value.trim()) return reason.focus();
        act(send, async () => {
          await S.call('report', p.id, reason.value.trim());
          foot.replaceChildren(txt('span', 'smu', 'Thanks, an admin will look at it.'));
        });
      });
      reason.addEventListener('keydown', (e) => e.key === 'Enter' && send.click());
      foot.replaceChildren(reason, send, button('', 'Cancel', () => foot.replaceChildren(rep)));
      reason.focus();
    });
    foot.append(rep);
    page.append(foot);
  }
  return page;
}

function switchRow(label, hint, on) {
  const input = el('input');
  input.type = 'checkbox';
  input.checked = !!on;
  const row = el('label', 'sswitch', el('div', 'smeta', txt('b', '', label), txt('span', 'smu', hint)), input, el('i', 'sknob'));
  return { row, input };
}

// Linking your SoundCloud account: a code goes in your SoundCloud bio, nymori's server checks it
// on your public page, and then the code can come out again. Saved right away, not with "Save".
function scLinkBox() {
  const box = el('div', 'sclink', txt('p', 'smu', 'Loading…'));
  const fail = (e) => toast(e.message || 'Something went wrong');
  const draw = (st) => {
    if (st.linked) {
      const show = switchRow('Show it on my SoundCloud page', 'People using nymori see a “nymori profile” button on your SoundCloud page.', st.shown);
      show.input.addEventListener('change', () => S.call('scShow', show.input.checked).then(draw, fail));
      const unlink = button('', 'Unlink', () => act(unlink, async () => draw(await S.call('scUnlink'))));
      box.replaceChildren(txt('p', '', `Linked to soundcloud.com/${st.permalink}`), show.row, el('div', 'sacts', unlink));
      return;
    }
    if (st.pending) {
      const code = st.pending.code;
      const copy = button('', 'Copy code', () => navigator.clipboard.writeText(code).then(() => toast('Code copied'), fail));
      const open = button('', 'Open my SoundCloud profile', () => {
        closeSocial();
        api.navigate(`/${st.pending.permalink}`);
      });
      const check = button('primary', 'Check', () =>
        act(check, async () => {
          draw(await S.call('scCheck'));
          toast('SoundCloud account linked. You can take the code out of your bio now.');
        })
      );
      const cancel = button('link', 'Cancel', () => act(cancel, async () => draw(await S.call('scUnlink'))));
      box.replaceChildren(
        txt('p', '', `Prove soundcloud.com/${st.pending.permalink} is yours: put this code anywhere in its bio (Edit on your SoundCloud profile), save it there, then press Check.`),
        txt('div', 'sccode', code),
        el('div', 'sacts', copy, open, check, cancel)
      );
      return;
    }
    const input = el('input', 'sinput');
    input.placeholder = 'soundcloud.com/your-name';
    input.spellcheck = false;
    input.value = (api.user()?.href || '').replace(/^\//, '');
    const start = button('primary', 'Link', () => act(start, async () => draw(await S.call('scStart', input.value))));
    box.replaceChildren(
      txt('p', 'smu', 'Link your SoundCloud account and people using nymori get a “nymori profile” button on your SoundCloud page.'),
      el('div', 'sacts', input, start)
    );
  };
  S.call('scLink').then(draw, (e) => box.replaceChildren(txt('p', 'serr', e.message || String(e))));
  return box;
}

async function editPage() {
  if (!me) await loadMe();
  const s = { ...me.settings };
  let favs = [...(me.favorites || [])];
  const page = el('div', 'v-page s-edit');
  const banner = el('div', 'pbanner small');
  const preview = el('div', 'phead', avatar(me, 'xl'), el('div', 'pnames', txt('h1', '', me.name), txt('div', 'smu', `@${me.username}`)));
  const paint = () => {
    bannerStyle(banner, s);
    accentOn(page, s.accent);
  };
  page.append(el('div', 'v-head', el('div', 'v-titles', txt('h1', '', 'Edit profile'))), banner, preview);

  // bio
  const bio = el('textarea', 'sbio');
  bio.maxLength = 300;
  bio.rows = 3;
  bio.placeholder = 'Say something about yourself and your music';
  bio.value = s.bio || '';
  const count = txt('span', 'smu scount', '');
  const counted = () => (count.textContent = `${bio.value.length}/300`);
  bio.addEventListener('input', counted);
  counted();
  page.append(section('Bio', bio, count));

  // banner
  const swatches = el('div', 'sswatches');
  const drawSwatches = () => {
    swatches.replaceChildren();
    for (const [name, bg] of Object.entries(BANNERS)) {
      const b = el('button', `sswatch ${s.banner === name ? 'on' : ''}`);
      b.type = 'button';
      b.title = name[0].toUpperCase() + name.slice(1);
      b.style.backgroundImage = bg;
      b.addEventListener('click', () => {
        s.banner = name;
        s.bannerArt = '';
        paint();
        drawSwatches();
      });
      swatches.append(b);
    }
    if (safeImg(s.bannerImage)) {
      const b = el('button', `sswatch art ${s.banner === 'image' ? 'on' : ''}`);
      b.type = 'button';
      b.title = 'Your picture';
      b.style.backgroundImage = `url("${s.bannerImage.replace(/["\\]/g, '')}")`;
      b.addEventListener('click', () => {
        s.banner = 'image';
        paint();
        drawSwatches();
      });
      swatches.append(b);
    }
    const arts = [...new Set(favs.map((f) => f.artwork).filter(safeImg))];
    for (const a of arts) {
      const b = el('button', `sswatch art ${s.banner === 'art' && s.bannerArt === a ? 'on' : ''}`);
      b.type = 'button';
      b.title = 'Song artwork';
      b.style.backgroundImage = `url("${a.replace(/["\\]/g, '')}")`;
      b.addEventListener('click', () => {
        s.banner = 'art';
        s.bannerArt = a;
        paint();
        drawSwatches();
      });
      swatches.append(b);
    }
    swatches.append(uploadBtn);
    removePic.hidden = !safeImg(s.bannerImage);
  };
  // Your own picture: uploaded right away, then picked like the others.
  const picker = el('input');
  picker.type = 'file';
  picker.accept = 'image/png,image/jpeg,image/webp,image/gif';
  picker.hidden = true;
  const uploadBtn = el('button', 'sswatch supload', icon('upload'));
  uploadBtn.type = 'button';
  uploadBtn.title = 'Upload a picture';
  uploadBtn.addEventListener('click', () => picker.click());
  const afterPic = (r, b) => {
    me = { ...me, ...r };
    s.bannerImage = r.settings?.bannerImage || '';
    s.banner = r.settings?.banner || 'aurora';
    s.bannerArt = r.settings?.bannerArt || '';
    b.disabled = false;
    paint();
    drawSwatches();
  };
  picker.addEventListener('change', () => {
    const file = picker.files[0];
    picker.value = '';
    if (!file) return;
    act(uploadBtn, async () => {
      afterPic(await S.call('uploadBanner', await bannerFile(file)), uploadBtn);
      toast('Banner uploaded');
    });
  });
  const removePic = button('', 'Remove my picture', () =>
    act(removePic, async () => {
      afterPic(await S.call('removeBanner'), removePic);
      toast('Picture removed');
    })
  );
  drawSwatches();
  page.append(section('Banner', swatches, picker, txt('p', 'smu', 'Pick a color, a favorite song’s artwork, or upload your own picture.'), removePic));

  // accent
  const dots = el('div', 'sdots');
  const drawDots = () => {
    dots.replaceChildren(
      ...ACCENTS.map((c) => {
        const d = el('button', `sdot ${(s.accent || '') === c ? 'on' : ''}`);
        d.type = 'button';
        d.title = c ? c : 'Theme color';
        if (c) d.style.background = c;
        else d.classList.add('theme');
        d.addEventListener('click', () => {
          s.accent = c;
          paint();
          drawDots();
        });
        return d;
      })
    );
  };
  drawDots();
  page.append(section('Accent color', dots));

  // favorites
  const favList = el('div', 'slist');
  const addNow = button('', 'Add the song that’s playing', () => {
    const t = trackOf(state);
    if (!t) return toast('Nothing is playing');
    if (favs.some((f) => f.url === t.url)) return toast('It’s already on your profile');
    if (favs.length >= MAX_FAVORITES) return toast(`Up to ${MAX_FAVORITES} favorites`);
    favs.push(t);
    drawFavs();
    drawSwatches();
  }, 'starLine');
  const drawFavs = () => {
    favList.replaceChildren(
      ...(favs.length
        ? favs.map((f, i) => {
            const mv = (d) => () => {
              const j = i + d;
              if (j < 0 || j >= favs.length) return;
              [favs[i], favs[j]] = [favs[j], favs[i]];
              drawFavs();
            };
            const up = btn('', 'collapse', 'Move up', mv(-1));
            const down = btn('sdown', 'collapse', 'Move down', mv(1));
            const rm = btn('', 'close', 'Remove', () => {
              favs.splice(i, 1);
              drawFavs();
              drawSwatches();
            });
            return el('div', 'sperson sfav', el('div', 'cover sm', img(f.artwork)), el('div', 'smeta', txt('b', '', f.title), txt('span', 'smu', f.artist)), el('div', 'sacts', up, down, rm));
          })
        : [txt('p', 'sempty', 'No favorites yet.')])
    );
    addNow.disabled = favs.length >= MAX_FAVORITES;
  };
  drawFavs();
  page.append(section(`Favorite songs (up to ${MAX_FAVORITES})`, favList, addNow));

  page.append(section('SoundCloud account', scLinkBox()));

  // privacy
  const priv = switchRow('Private profile', 'Only friends see your bio, favorites and stats. Anyone can still find you and send a request.', s.private);
  const share = switchRow('Share what I’m listening to', 'Friends see the song you’re playing right now.', s.shareActivity);
  const stats = switchRow('Show monthly stats', 'Your top tracks and artists this month, on your profile.', s.showStats);
  page.append(section('Privacy', priv.row, share.row, stats.row, txt('p', 'smu', 'People can find you by your Discord name.')));

  const save = button('primary big', 'Save', () =>
    act(save, async () => {
      const r = await S.call('saveProfile', {
        bio: bio.value,
        banner: s.banner,
        bannerArt: s.bannerArt,
        accent: s.accent,
        private: priv.input.checked,
        shareActivity: share.input.checked,
        showStats: stats.input.checked,
      });
      const fr = await S.call('saveFavorites', favs);
      me = { ...r, favorites: fr.favorites };
      paintFav();
      toast('Profile saved');
      stack.length = 0;
      route = { page: 'profile', id: me.id };
      render();
    })
  );
  page.append(el('div', 'sbar', button('', 'Cancel', back), save));
  paint();
  return page;
}

// ---- drawing

async function render({ quiet = false } = {}) {
  if (sv.hidden) return;
  const seq = ++renderSeq;
  // The editor keeps what you typed: don't redraw it on background refreshes.
  if (quiet && route.page === 'edit') return;
  const top = el('div', 'stop');
  if (stack.length) top.append(button('link', 'Back', back, 'back'));
  let pageEl;
  try {
    if (!account?.signedIn) pageEl = signedOutPage();
    else if (route.page === 'profile') {
      if (!quiet) sv.replaceChildren(top, txt('p', 'sempty sload', 'Loading…'));
      pageEl = await profilePage(route.id);
    } else if (route.page === 'edit') pageEl = await editPage();
    else pageEl = homePage();
  } catch (e) {
    pageEl = el('div', 'shero', txt('h1', '', 'Couldn’t load this'), txt('p', 'serr', e.message || String(e)), button('', 'Try again', () => render()));
  }
  if (seq !== renderSeq || sv.hidden) return;
  // A background refresh must not steal focus or scroll from the search box.
  const keep = quiet && route.page === 'home' ? sv.querySelector('.ssearch input') : null;
  if (keep) {
    const fresh = pageEl.querySelector('.ssearch');
    const old = keep.closest('.ssearch');
    const oldList = old?.nextElementSibling;
    fresh?.nextElementSibling?.replaceWith(oldList);
    fresh?.replaceWith(old);
  }
  const scroll = quiet ? sv.scrollTop : 0;
  sv.replaceChildren(top, pageEl);
  sv.scrollTop = scroll;
}
})();
