// Profiles and friends (nymori account, through nymori's server).
//
// The Friends view lives in the SoundCloud page (src/shell/social.js) and asks for everything
// through call() below, which only knows a fixed list of requests and checks their arguments.
// This module also keeps the server up to date while you listen:
//   - "listening now": the track you're on, sent when it changes or you pause, and every few
//     minutes while you keep listening (friends see it as live for 6 minutes after the last one).
//     Nothing is sent when "Share what I'm listening to" is off.
//   - monthly stats: a play counts once you've listened to 30 seconds of a track (or half of a
//     shorter one), and again if you replay it from the start.
const cloud = require('./cloud');

const HEARTBEAT = 3 * 60 * 1000;
const PAUSED_FOR_GONE = 10 * 60 * 1000; // paused this long: stop showing as listening
const MIN_LISTEN = 30 * 1000;

let share = true; // the profile's "share what I'm listening to", read from the server
let settingsFor = ''; // the user id `share` belongs to

// ---------------------------------------------------------------- what the page may ask for

const id = (v) => {
  const s = String(v ?? '');
  if (!/^\d{5,25}$/.test(s)) throw new Error('Invalid user id');
  return s;
};
const track = (t) =>
  t && typeof t === 'object'
    ? {
        url: String(t.url || '').slice(0, 300),
        title: String(t.title || '').slice(0, 200),
        artist: String(t.artist || '').slice(0, 120),
        artwork: String(t.artwork || '').slice(0, 300),
        duration: Number(t.duration) || 0,
      }
    : null;

function account() {
  const s = cloud.state();
  return { configured: s.configured, signedIn: s.signedIn, user: s.user, pending: !!s.pending, error: s.error };
}

function remember(profile) {
  if (profile?.settings) {
    share = profile.settings.shareActivity !== false;
    settingsFor = profile.id;
    if (!share) lastSent = '';
  }
  return profile;
}

const LOOKUP_TTL = 10 * 60 * 1000;
const lookups = new Map(); // SoundCloud user id -> { at, p: promise of the nymori profile or null }
const forgetLookups = (r) => (lookups.clear(), r);

const OPS = {
  account: () => account(),
  signIn: () => cloud.signIn().then(account),
  cancelSignIn: () => (cloud.cancel(), account()),
  me: () => cloud.api('GET', '/me/profile').then(remember),
  profile: (uid) => cloud.api('GET', `/profiles/${id(uid)}`),
  saveProfile: (p) => {
    const o = p && typeof p === 'object' ? p : {};
    return cloud
      .api('PUT', '/me/profile', {
        bio: String(o.bio ?? '').slice(0, 400),
        banner: String(o.banner || ''),
        bannerArt: String(o.bannerArt || '').slice(0, 300),
        accent: String(o.accent || ''),
        private: !!o.private,
        shareActivity: o.shareActivity !== false,
        showStats: o.showStats !== false,
      })
      .then((r) => {
        remember(r);
        if (share) sendPresence(true);
        return r;
      });
  },
  // A banner picture, as base64 (the shell crops and shrinks it first; the server checks it).
  uploadBanner: (image) => cloud.api('PUT', '/me/banner', { image: String(image || '').slice(0, 900000) }).then(remember),
  removeBanner: () => cloud.api('DELETE', '/me/banner').then(remember),
  saveFavorites: (items) =>
    cloud.api('PUT', '/me/favorites', { items: (Array.isArray(items) ? items : []).slice(0, 12).map(track).filter(Boolean) }),
  friends: () => cloud.api('GET', '/me/friends'),
  search: (q) => cloud.api('GET', `/users/search?q=${encodeURIComponent(String(q || '').slice(0, 40))}`),
  addFriend: (uid) => cloud.api('POST', `/friends/${id(uid)}`),
  removeFriend: (uid) => cloud.api('DELETE', `/friends/${id(uid)}`),
  // Linked SoundCloud account (proven with a code in the SoundCloud bio; see the server).
  scLink: () => cloud.api('GET', '/me/soundcloud'),
  scStart: (permalink) => cloud.api('POST', '/me/soundcloud/start', { permalink: String(permalink || '').slice(0, 200) }).then(forgetLookups),
  scCheck: () => cloud.api('POST', '/me/soundcloud/check').then(forgetLookups),
  scShow: (shown) => cloud.api('PUT', '/me/soundcloud', { shown: shown !== false }).then(forgetLookups),
  scUnlink: () => cloud.api('DELETE', '/me/soundcloud').then(forgetLookups),
  // On someone's SoundCloud page: their nymori profile, if they linked one (null if not).
  scLookup: (scId) => {
    const key = String(scId ?? '');
    if (!/^\d{1,20}$/.test(key)) return Promise.resolve(null);
    const hit = lookups.get(key);
    if (hit && Date.now() - hit.at < LOOKUP_TTL) return hit.p;
    const p = cloud.api('GET', `/soundcloud/users/${key}`).catch(() => null);
    lookups.set(key, { at: Date.now(), p });
    if (lookups.size > 500) lookups.delete(lookups.keys().next().value);
    return p;
  },
  report: (uid, reason) => cloud.api('POST', `/profiles/${id(uid)}/report`, { reason: String(reason || '').slice(0, 500) }),
};

async function call(op, args) {
  const fn = Object.hasOwn(OPS, op) ? OPS[op] : null;
  if (!fn) throw new Error('Unknown request');
  // Signed out: no button on SoundCloud profiles, without an error.
  if (op === 'scLookup' && !cloud.signedIn) return null;
  if (op !== 'account' && op !== 'signIn' && op !== 'cancelSignIn' && !cloud.signedIn) throw new Error('Sign in to your nymori account first.');
  return fn(...(Array.isArray(args) ? args.slice(0, 3) : []));
}

// ---------------------------------------------------------------- listening now + stats

let np = null; // latest player state from the page
let lastSent = ''; // what the server last heard: "url|playing"
let presenceTimer = null;
let heartbeatAt = 0;
let pausedSince = 0;
const listen = { key: '', ms: 0, at: 0, pos: 0, counted: false };

const valid = (s) => !!(s && /^https:\/\/soundcloud\.com\//.test(s.url || '') && s.title);

async function ensureSettings() {
  const u = cloud.user;
  if (!u || settingsFor === u.id) return;
  settingsFor = u.id;
  try {
    await OPS.me();
  } catch {
    settingsFor = '';
  }
}

async function sendPresence(force) {
  if (!cloud.signedIn) return;
  await ensureSettings();
  if (!share) return;
  const gone = !valid(np) || (!np.playing && pausedSince && Date.now() - pausedSince > PAUSED_FOR_GONE);
  const key = gone ? '' : `${np.url}|${np.playing}`;
  if (!force && key === lastSent && Date.now() - heartbeatAt < HEARTBEAT) return;
  if (!force && !key && !lastSent) return;
  lastSent = key;
  heartbeatAt = Date.now();
  cloud.api('POST', '/me/presence', gone ? { track: null } : { track: track(np), playing: !!np.playing }).catch(() => {});
}

function schedulePresence() {
  clearTimeout(presenceTimer);
  presenceTimer = setTimeout(() => sendPresence(false), 2500);
}

function countListening(s) {
  const now = Date.now();
  const key = valid(s) ? s.url : '';
  if (key !== listen.key) Object.assign(listen, { key, ms: 0, at: now, pos: s?.position || 0, counted: false });
  else if (s.playing && listen.at) listen.ms += Math.min(now - listen.at, 3000);
  // Replayed from the start (repeat one, or clicked again): it can count again.
  if (key && listen.counted && s.position < 5 && listen.pos > 15) Object.assign(listen, { ms: 0, counted: false });
  listen.at = s?.playing ? now : 0;
  listen.pos = s?.position || 0;
  const need = s?.duration > 0 ? Math.min(MIN_LISTEN, (s.duration * 1000) / 2) : MIN_LISTEN;
  if (key && !listen.counted && listen.ms >= need) {
    listen.counted = true;
    if (cloud.signedIn) cloud.api('POST', '/me/plays', { track: track(s) }).catch(() => {});
  }
}

// Called with every player update from the page (main.js, np:update).
function onPlayer(s) {
  const before = np;
  np = s;
  countListening(s);
  if (s?.playing) pausedSince = 0;
  else if (!pausedSince) pausedSince = Date.now();
  if (!before || !s || before.url !== s.url || before.playing !== s.playing) schedulePresence();
}

setInterval(() => sendPresence(false), 60 * 1000);
cloud.on('state', (s) => {
  if (!s.signedIn) {
    settingsFor = '';
    lastSent = '';
    share = true;
  } else schedulePresence();
});

// Closing nymori: stop showing as listening (best effort; otherwise it expires on its own).
function stop() {
  if (cloud.signedIn && share && lastSent) cloud.api('POST', '/me/presence', { track: null }).catch(() => {});
}

module.exports = { call, onPlayer, account, stop };
