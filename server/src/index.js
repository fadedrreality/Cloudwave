// nymori server (Cloudflare Worker + D1).
//
// Sign-in: "Sign in with Discord" in the app opens the browser. Discord sends the browser back
// here, and this server sends it on to a one-time local address on the user's own PC
// (http://127.0.0.1:<port>), where nymori is waiting. The app proves it started the sign-in
// (PKCE: it holds the secret "verifier" behind the "challenge" it sent) and gets a session token.
// Someone who tricks another person into opening a sign-in link gets nothing: the code is
// delivered to the victim's own PC, and it only works with the verifier.
//
// Everything else uses that session token: backups and the extension marketplace. Extensions
// that people publish wait in a review queue until an admin (ADMIN_IDS) approves them.

const LOGIN_TTL = 10 * 60 * 1000;
const SESSION_TTL = 180 * 24 * 3600 * 1000;
const MAX_BACKUP = 512 * 1024;
const MAX_EXT_BYTES = 512 * 1024;
const MAX_EXT_FILES = 30;
const PUBLISHES_PER_DAY = 20;
const REPORTS_TO_HIDE = 5;
// Ids that would clash with nymori's own extensions.
const RESERVED = new Set([
  'clean-ui', 'lyrics', 'sleep-timer', 'stats', 'track-notifications',
  'speed', 'artist-blocker', 'share-timestamp', 'hide-reposts', 'ambient-art', 'music-video', 'cloudwave',
]);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => {
  throw new HttpError(status, message);
};

// ---------------------------------------------------------------- helpers

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function page(title, body, status = 200) {
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0d14;color:#e7e9f2;font:16px/1.5 system-ui,sans-serif}
main{max-width:420px;padding:32px;text-align:center}h1{font-size:22px;margin:0 0 8px}p{color:#9aa0b4;margin:0}
.logo{width:56px;height:56px;border-radius:16px;margin:0 auto 18px;background:linear-gradient(135deg,#ff8a1f,#ff5500 55%,#ff2d6f)}</style>
<main><div class="logo"></div><h1>${esc(title)}</h1><p>${body}</p></main>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" } }
  );
}

function randomHex(bytes = 32) {
  const a = crypto.getRandomValues(new Uint8Array(bytes));
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

async function body(request, max = 1024 * 1024) {
  const text = await request.text();
  if (text.length > max) fail(413, 'Too large');
  try {
    return JSON.parse(text || '{}');
  } catch {
    fail(400, 'Invalid JSON');
  }
}

const admins = (env) => new Set(String(env.ADMIN_IDS || '').split(',').map((s) => s.trim()).filter(Boolean));

function publicUser(u, env) {
  return {
    id: u.id,
    name: u.display_name || u.username,
    username: u.username,
    avatar: u.avatar
      ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=128`
      : `https://cdn.discordapp.com/embed/avatars/${Number(BigInt(u.id) >> 22n) % 6}.png`,
    admin: admins(env).has(u.id),
  };
}

async function auth(request, env, { optional = false } = {}) {
  const m = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('Authorization') || '');
  if (!m) return optional ? null : fail(401, 'Sign in first');
  const hash = hex(await sha256(m[1]));
  const row = await env.DB.prepare(
    // The session's own date (users has a `created` column too, which u.* would put over it).
    'SELECT u.*, s.created AS session_created FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?'
  ).bind(hash).first();
  if (!row || Date.now() - row.session_created > SESSION_TTL) return optional ? null : fail(401, 'Your session expired. Sign in again.');
  if (row.banned) fail(403, 'This account is banned from nymori online features');
  await env.DB.prepare('UPDATE sessions SET last_used = ? WHERE token_hash = ?').bind(Date.now(), hash).run();
  return { user: row, tokenHash: hash, admin: admins(env).has(row.id) };
}

// ---------------------------------------------------------------- sign-in

async function authStart(url, env) {
  const state = url.searchParams.get('state') || '';
  const challenge = url.searchParams.get('challenge') || '';
  const port = Number(url.searchParams.get('port'));
  if (!/^[a-f0-9]{64}$/.test(state) || !/^[\w-]{43}$/.test(challenge) || !(port >= 1024 && port <= 65535)) {
    return page('Invalid sign-in link', 'Start signing in again from nymori.', 400);
  }
  await env.DB.prepare('DELETE FROM logins WHERE created < ?').bind(Date.now() - LOGIN_TTL).run();
  await env.DB.prepare('INSERT OR IGNORE INTO logins (state, challenge, port, created) VALUES (?, ?, ?, ?)')
    .bind(state, challenge, port, Date.now()).run();
  const to = new URL('https://discord.com/oauth2/authorize');
  to.search = new URLSearchParams({
    client_id: env.DISCORD_CLIENT_ID,
    response_type: 'code',
    redirect_uri: `${url.origin}/auth/callback`,
    scope: 'identify',
    state,
    prompt: 'consent',
  });
  return Response.redirect(to.toString(), 302);
}

async function authCallback(url, env) {
  const state = url.searchParams.get('state') || '';
  const code = url.searchParams.get('code');
  const login = /^[a-f0-9]{64}$/.test(state)
    ? await env.DB.prepare('SELECT * FROM logins WHERE state = ?').bind(state).first()
    : null;
  if (!login || Date.now() - login.created > LOGIN_TTL) return page('Sign-in expired', 'Start signing in again from nymori.', 400);
  if (!code) return page('Sign-in cancelled', 'You can close this tab.', 400);

  const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${btoa(`${env.DISCORD_CLIENT_ID}:${env.DISCORD_CLIENT_SECRET}`)}`,
    },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: `${url.origin}/auth/callback` }),
  });
  if (!tokenRes.ok) return page('Discord sign-in failed', 'Try again from nymori.', 502);
  const { access_token } = await tokenRes.json();
  const meRes = await fetch('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${access_token}` } });
  if (!meRes.ok) return page('Discord sign-in failed', 'Try again from nymori.', 502);
  const me = await meRes.json(); // we only keep id, names and avatar; the Discord token is dropped here

  await env.DB.prepare(
    `INSERT INTO users (id, username, display_name, avatar, created) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET username = excluded.username, display_name = excluded.display_name, avatar = excluded.avatar`
  ).bind(me.id, me.username, me.global_name || null, me.avatar || null, Date.now()).run();

  const oneTime = randomHex(32);
  await env.DB.prepare('UPDATE logins SET user_id = ?, code = ? WHERE state = ?').bind(me.id, oneTime, state).run();
  // Hand the one-time code to the nymori app waiting on this PC.
  return Response.redirect(`http://127.0.0.1:${login.port}/cloudwave-auth?state=${state}&code=${oneTime}`, 302);
}

async function authToken(request, env) {
  const { code, verifier } = await body(request, 4096);
  if (!/^[a-f0-9]{64}$/.test(String(code)) || !/^[\w-]{43,128}$/.test(String(verifier))) fail(400, 'Bad request');
  const login = await env.DB.prepare('SELECT * FROM logins WHERE code = ?').bind(code).first();
  if (!login || !login.user_id || Date.now() - login.created > LOGIN_TTL) fail(400, 'Sign-in expired, try again');
  if (b64url(await sha256(verifier)) !== login.challenge) fail(400, 'Sign-in could not be verified');
  await env.DB.prepare('DELETE FROM logins WHERE state = ?').bind(login.state).run();

  const token = randomHex(32);
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, created, last_used) VALUES (?, ?, ?, ?)')
    .bind(hex(await sha256(token)), login.user_id, Date.now(), Date.now()).run();
  const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(login.user_id).first();
  return json({ token, user: publicUser(user, env) });
}

// ---------------------------------------------------------------- extensions

const EXT_COLUMNS = 'e.id, e.name, e.description, e.version, e.status, e.note, e.installs, e.created, e.updated, e.owner_id, e.network';
const USER_COLUMNS = 'u.username, u.display_name, u.avatar, u.verified';

function listItem(r, env) {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    version: r.version,
    status: r.status,
    note: r.note || '',
    installs: r.installs,
    updated: r.updated,
    author: r.username ? publicUser({ id: r.owner_id, username: r.username, display_name: r.display_name, avatar: r.avatar }, env).name : '',
    authorId: r.owner_id,
    verified: !!r.verified, // a publisher the nymori team has checked
    network: parseHosts(r.network), // the only sites it can send data to (enforced by the app)
    reports: r.reports ?? undefined,
  };
}

// manifest "network": hostnames the extension may fetch from. The app enforces the same list.
function cleanHosts(list) {
  if (list === undefined) return [];
  if (!Array.isArray(list) || list.length > 10) fail(400, '"network" must be a list of up to 10 hostnames, like ["lrclib.net"]');
  const out = list.map((h) => String(h).trim().toLowerCase());
  const bad = out.find((h) => !/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h));
  if (bad !== undefined) fail(400, `"network" has an invalid hostname: ${bad}`);
  return [...new Set(out)];
}
function parseHosts(text) {
  try {
    const v = JSON.parse(text || '[]');
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

function validPath(p) {
  return typeof p === 'string' && /^[\w.-]+(\/[\w.-]+)*$/.test(p) && !p.split('/').some((x) => x === '..' || x.startsWith('.'));
}

async function publish(request, env) {
  const me = await auth(request, env);
  const { manifest, files } = await body(request, MAX_EXT_BYTES * 1.5);
  if (!manifest || typeof manifest !== 'object' || !files || typeof files !== 'object') fail(400, 'Bad request');
  const id = String(manifest.id || '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(id)) fail(400, 'The manifest needs an "id" of 2–40 letters, numbers or dashes');
  if (RESERVED.has(id)) fail(400, 'That id belongs to a built-in nymori extension. Pick another one.');
  const name = String(manifest.name || '').trim().slice(0, 60);
  if (!name) fail(400, 'The manifest needs a "name"');
  const network = cleanHosts(manifest.network);

  const paths = Object.keys(files);
  if (!paths.length || paths.length > MAX_EXT_FILES) fail(400, `Between 1 and ${MAX_EXT_FILES} files, please`);
  let total = 0;
  for (const p of paths) {
    if (!validPath(p) || typeof files[p] !== 'string') fail(400, `Invalid file: ${p}`);
    total += files[p].length * 0.75;
  }
  if (total > MAX_EXT_BYTES) fail(413, 'The extension is too big (512 KB max)');
  for (const key of ['main', 'style']) {
    if (manifest[key] && !files[manifest[key]]) fail(400, `"${key}" points to ${manifest[key]}, which isn't included`);
  }

  const day = Date.now() - 24 * 3600 * 1000;
  const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM publishes WHERE user_id = ? AND created > ?').bind(me.user.id, day).first();
  if (n >= PUBLISHES_PER_DAY && !me.admin) fail(429, 'You have published a lot today. Try again tomorrow.');

  const existing = await env.DB.prepare('SELECT owner_id FROM extensions WHERE id = ?').bind(id).first();
  if (existing && existing.owner_id !== me.user.id) fail(409, 'Someone else already published an extension with this id. Change "id" in your manifest.');

  // Every new version is reviewed again (admins' own are approved right away).
  const status = me.admin ? 'approved' : 'pending';
  const now = Date.now();
  const cleanManifest = { ...manifest, id, name, network };
  const stored = JSON.stringify({ manifest: cleanManifest, files });
  await env.DB.prepare(
    `INSERT INTO extensions (id, owner_id, name, description, version, files, status, note, created, updated, network)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, version = excluded.version,
       files = excluded.files, status = excluded.status, note = NULL, updated = excluded.updated, network = excluded.network`
  ).bind(id, me.user.id, name, String(manifest.description || '').slice(0, 300), String(manifest.version || '1.0.0').slice(0, 20), stored, status, now, now, JSON.stringify(network)).run();
  await env.DB.prepare('DELETE FROM reports WHERE ext_id = ?').bind(id).run();
  await env.DB.prepare('INSERT INTO publishes (user_id, created) VALUES (?, ?)').bind(me.user.id, now).run();
  return json({ id, status });
}

async function listExtensions(env) {
  const { results } = await env.DB.prepare(
    `SELECT ${EXT_COLUMNS}, ${USER_COLUMNS} FROM extensions e JOIN users u ON u.id = e.owner_id
     WHERE e.status = 'approved' AND u.banned = 0 ORDER BY e.installs DESC, e.updated DESC LIMIT 200`
  ).all();
  return json(results.map((r) => listItem(r, env)));
}

async function getExtension(request, env, id, { count }) {
  const me = await auth(request, env, { optional: true });
  const row = await env.DB.prepare('SELECT e.*, u.verified FROM extensions e JOIN users u ON u.id = e.owner_id WHERE e.id = ?').bind(id).first();
  const mayPreview = me && (me.admin || me.user.id === row?.owner_id);
  if (!row || (row.status !== 'approved' && !mayPreview)) fail(404, 'Extension not found');
  if (count && row.status === 'approved') await env.DB.prepare('UPDATE extensions SET installs = installs + 1 WHERE id = ?').bind(id).run();
  const { manifest, files } = JSON.parse(row.files);
  return json({ id, version: row.version, status: row.status, verified: !!row.verified, network: parseHosts(row.network), manifest, files });
}

async function myExtensions(request, env) {
  const me = await auth(request, env);
  const { results } = await env.DB.prepare(
    `SELECT ${EXT_COLUMNS}, ${USER_COLUMNS} FROM extensions e JOIN users u ON u.id = e.owner_id
     WHERE e.owner_id = ? ORDER BY e.updated DESC`
  ).bind(me.user.id).all();
  return json(results.map((r) => listItem(r, env)));
}

async function removeExtension(request, env, id) {
  const me = await auth(request, env);
  const row = await env.DB.prepare('SELECT owner_id FROM extensions WHERE id = ?').bind(id).first();
  if (!row) fail(404, 'Extension not found');
  if (row.owner_id !== me.user.id && !me.admin) fail(403, 'Only its author can remove it');
  await env.DB.prepare('DELETE FROM extensions WHERE id = ?').bind(id).run();
  await env.DB.prepare('DELETE FROM reports WHERE ext_id = ?').bind(id).run();
  return json({ ok: true });
}

async function report(request, env, id) {
  const me = await auth(request, env);
  const { reason } = await body(request, 4096);
  const text = String(reason || '').trim().slice(0, 500);
  if (!text) fail(400, 'Say what is wrong with it');
  const row = await env.DB.prepare("SELECT id FROM extensions WHERE id = ? AND status = 'approved'").bind(id).first();
  if (!row) fail(404, 'Extension not found');
  await env.DB.prepare('INSERT OR REPLACE INTO reports (ext_id, user_id, reason, created) VALUES (?, ?, ?, ?)').bind(id, me.user.id, text, Date.now()).run();
  const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM reports WHERE ext_id = ?').bind(id).first();
  // Enough reports: hide it until an admin looks again.
  if (n >= REPORTS_TO_HIDE) await env.DB.prepare("UPDATE extensions SET status = 'pending' WHERE id = ?").bind(id).run();
  return json({ ok: true });
}

// ---------------------------------------------------------------- admin

async function adminQueue(request, env) {
  const me = await auth(request, env);
  if (!me.admin) fail(403, 'Admins only');
  const { results } = await env.DB.prepare(
    `SELECT ${EXT_COLUMNS}, ${USER_COLUMNS},
       (SELECT COUNT(*) FROM reports r WHERE r.ext_id = e.id) AS reports
     FROM extensions e JOIN users u ON u.id = e.owner_id
     WHERE e.status = 'pending' OR e.id IN (SELECT ext_id FROM reports)
     ORDER BY e.updated ASC LIMIT 100`
  ).all();
  const items = [];
  for (const r of results) {
    const { results: reps } = await env.DB.prepare('SELECT reason FROM reports WHERE ext_id = ? LIMIT 10').bind(r.id).all();
    items.push({ ...listItem(r, env), reportReasons: reps.map((x) => x.reason) });
  }
  return json(items);
}

async function adminDecide(request, env, id, decision) {
  const me = await auth(request, env);
  if (!me.admin) fail(403, 'Admins only');
  const { note } = await body(request, 4096);
  const status = decision === 'approve' ? 'approved' : 'rejected';
  const r = await env.DB.prepare('UPDATE extensions SET status = ?, note = ? WHERE id = ?').bind(status, status === 'rejected' ? String(note || '').slice(0, 300) : null, id).run();
  if (!r.meta.changes) fail(404, 'Extension not found');
  if (status === 'approved') await env.DB.prepare('DELETE FROM reports WHERE ext_id = ?').bind(id).run();
  return json({ ok: true, status });
}

// Mark a publisher as verified (or not). Their extensions show a "Verified" badge in the app.
async function adminVerify(request, env, id, verified) {
  const me = await auth(request, env);
  if (!me.admin) fail(403, 'Admins only');
  const r = await env.DB.prepare('UPDATE users SET verified = ? WHERE id = ?').bind(verified ? 1 : 0, id).run();
  if (!r.meta.changes) fail(404, 'No such person');
  return json({ ok: true, verified });
}

// ---------------------------------------------------------------- profiles and friends
// Everyone signed in to nymori has a profile: Discord name and avatar, a bio, a banner (a
// preset gradient, a favorite song's artwork or a picture they upload), favorite songs and
// monthly listening stats. Profiles are public to nymori users unless set to private (friends
// only). Friends see what each other is playing, unless someone turns that off. Only SoundCloud
// links, SoundCloud artwork and banners kept here are accepted, so profiles can't point anywhere
// else or load pictures from other hosts.

const BANNERS = new Set(['aurora', 'sunset', 'ocean', 'forest', 'candy', 'ember', 'violet', 'mono']);
const MAX_FAVORITES = 12;
const MAX_FRIENDS = 300;
const FRIEND_REQUESTS_PER_DAY = 40;
const LIVE_MS = 6 * 60 * 1000; // presence older than this means they stopped or closed nymori
const MAX_BIO = 300;
const MAX_BANNER = 600 * 1024; // the app sends a 1500×500 WebP or JPEG, well under this
const BANNER_UPLOADS_PER_DAY = 20;
let origin = ''; // this server's own address, for links to uploaded banners

const isTrackUrl = (u) => /^https:\/\/soundcloud\.com\/[^\s"'<>]{1,250}$/.test(u);
const isArtwork = (u) => /^https:\/\/i\d*\.sndcdn\.com\/[\w.\-/]{1,200}$/.test(u);
const line = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, n);
const userId = (id) => (/^\d{5,25}$/.test(String(id)) ? String(id) : fail(404, 'No such person'));
const thisMonth = () => new Date().toISOString().slice(0, 7);

// A track sent by the app: { url, title, artist, artwork, duration } or null if it isn't valid.
function trackIn(t) {
  if (!t || typeof t !== 'object') return null;
  const url = line(t.url, 300).replace(/[?#].*$/, '');
  const title = line(t.title, 200);
  if (!isTrackUrl(url) || !title) return null;
  const artwork = line(t.artwork, 300);
  return {
    url,
    title,
    artist: line(t.artist, 120),
    artwork: isArtwork(artwork) ? artwork : '',
    duration: Math.max(0, Math.min(6 * 3600, Math.round(Number(t.duration) || 0))),
  };
}

// How `me` and `other` are connected: self | friends | outgoing (me asked) | incoming | none.
async function relation(env, me, other) {
  if (me === other) return 'self';
  const r = await env.DB.prepare('SELECT from_id, accepted FROM friends WHERE (from_id = ?1 AND to_id = ?2) OR (from_id = ?2 AND to_id = ?1)')
    .bind(me, other).first();
  if (!r) return 'none';
  if (r.accepted) return 'friends';
  return r.from_id === me ? 'outgoing' : 'incoming';
}

// Where an uploaded banner is served. The version makes a new upload a new address.
const bannerUrl = (id, ver) => (ver ? `${origin}/banners/${id}/${ver}` : '');

function settingsOut(r) {
  const image = bannerUrl(r.id, r.banner_ver);
  return {
    bio: r.bio || '',
    banner: r.banner === 'image' && !image ? 'aurora' : r.banner || 'aurora',
    bannerArt: r.banner === 'art' ? r.banner_art || '' : '',
    bannerImage: image,
    accent: r.accent || '',
    private: !!r.private,
    shareActivity: r.share_activity !== 0,
    showStats: r.show_stats !== 0,
  };
}

const presenceOut = (r) =>
  r && r.url && Date.now() - r.updated < LIVE_MS
    ? { url: r.url, title: r.title, artist: r.artist, artwork: r.artwork, playing: !!r.playing, since: r.updated }
    : null;

async function statsFor(env, id) {
  const month = thisMonth();
  const [tracks, artists, totals] = await env.DB.batch([
    env.DB.prepare('SELECT url, title, artist, artwork, n FROM plays WHERE user_id = ? AND month = ? ORDER BY n DESC, title LIMIT 5').bind(id, month),
    env.DB.prepare("SELECT artist, SUM(n) AS n FROM plays WHERE user_id = ? AND month = ? AND artist != '' GROUP BY artist ORDER BY n DESC LIMIT 6").bind(id, month),
    env.DB.prepare('SELECT COALESCE(SUM(n), 0) AS plays, COALESCE(SUM(n * duration), 0) AS secs FROM plays WHERE user_id = ? AND month = ?').bind(id, month),
  ]);
  const t = totals.results[0] || {};
  return { month, plays: t.plays || 0, minutes: Math.round((t.secs || 0) / 60), tracks: tracks.results, artists: artists.results };
}

async function getProfile(env, viewer, id) {
  const r = await env.DB.prepare('SELECT u.*, p.*, b.updated AS banner_ver FROM users u LEFT JOIN profiles p ON p.user_id = u.id LEFT JOIN banners b ON b.user_id = u.id WHERE u.id = ?').bind(id).first();
  if (!r || r.banned) fail(404, 'No such person');
  const rel = viewer ? await relation(env, viewer, id) : 'none';
  const { n: friendCount } = await env.DB.prepare('SELECT COUNT(*) AS n FROM friends WHERE accepted = 1 AND (from_id = ?1 OR to_id = ?1)').bind(id).first();
  const s = settingsOut(r);
  const out = { ...publicUser(r, env), admin: undefined, relation: rel, friendCount, banner: s.banner, bannerArt: s.bannerArt, accent: s.accent };
  if (s.banner === 'image') out.bannerImage = s.bannerImage;
  const sc = await env.DB.prepare('SELECT permalink FROM sc_links WHERE user_id = ? AND verified = 1 AND shown = 1').bind(id).first();
  if (sc) out.soundcloud = `https://soundcloud.com/${sc.permalink}`;
  const close = rel === 'self' || rel === 'friends';
  if (s.private && !close) return json({ ...out, private: true, limited: true });
  const { results: favorites } = await env.DB.prepare('SELECT url, title, artist, artwork FROM favorites WHERE user_id = ? ORDER BY pos').bind(id).all();
  Object.assign(out, { bio: s.bio, private: s.private, favorites });
  if (s.showStats || rel === 'self') out.stats = await statsFor(env, id);
  if (close && (s.shareActivity || rel === 'self')) {
    out.nowPlaying = presenceOut(await env.DB.prepare('SELECT * FROM presence WHERE user_id = ?').bind(id).first());
  }
  if (rel === 'self') out.settings = s;
  return json(out);
}

async function saveProfile(request, env) {
  const me = await auth(request, env);
  const b = await body(request, 8192);
  const bio = String(b.bio ?? '').replace(/\r/g, '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_BIO);
  let banner = BANNERS.has(b.banner) ? b.banner : 'aurora';
  const art = line(b.bannerArt, 300);
  if (b.banner === 'art' && isArtwork(art)) banner = 'art';
  if (b.banner === 'image' && (await env.DB.prepare('SELECT 1 FROM banners WHERE user_id = ?').bind(me.user.id).first())) banner = 'image';
  const accent = /^#[0-9a-f]{6}$/i.test(b.accent || '') ? b.accent.toLowerCase() : '';
  const flag = (v, dflt) => (typeof v === 'boolean' ? (v ? 1 : 0) : dflt);
  await env.DB.prepare(
    `INSERT INTO profiles (user_id, bio, banner, banner_art, accent, private, share_activity, show_stats, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET bio = excluded.bio, banner = excluded.banner, banner_art = excluded.banner_art, accent = excluded.accent,
       private = excluded.private, share_activity = excluded.share_activity, show_stats = excluded.show_stats, updated = excluded.updated`
  ).bind(me.user.id, bio, banner, banner === 'art' ? art : null, accent, flag(b.private, 0), flag(b.shareActivity, 1), flag(b.showStats, 1), Date.now()).run();
  if (b.shareActivity === false) await env.DB.prepare('DELETE FROM presence WHERE user_id = ?').bind(me.user.id).run();
  return getProfile(env, me.user.id, me.user.id);
}

// Banner pictures people upload. The app crops and shrinks them first; here only JPEG, PNG and
// WebP files under MAX_BANNER are kept, and they're served back as plain images.
function imageType(bytes) {
  const at = (i, ...v) => v.every((x, j) => bytes[i + j] === x);
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return '';
}

async function uploadBanner(request, env) {
  const me = await auth(request, env);
  const { image } = await body(request, Math.ceil(MAX_BANNER * 1.4) + 100);
  let bytes;
  try {
    bytes = Uint8Array.from(atob(String(image || '')), (c) => c.charCodeAt(0));
  } catch {
    fail(400, 'That picture couldn’t be read');
  }
  if (!bytes.length || bytes.length > MAX_BANNER) fail(413, 'That picture is too big');
  const type = imageType(bytes);
  if (!type) fail(400, 'Use a JPEG, PNG or WebP picture');
  if (await limited(env, `banner:${me.user.id}`, BANNER_UPLOADS_PER_DAY, 24 * 3600 * 1000)) fail(429, 'You changed your banner a lot today. Try again tomorrow.');
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT OR REPLACE INTO banners (user_id, type, data, updated) VALUES (?, ?, ?, ?)').bind(me.user.id, type, bytes, now),
    env.DB.prepare(
      `INSERT INTO profiles (user_id, banner, updated) VALUES (?, 'image', ?)
       ON CONFLICT(user_id) DO UPDATE SET banner = 'image', banner_art = NULL, updated = excluded.updated`
    ).bind(me.user.id, now),
  ]);
  return getProfile(env, me.user.id, me.user.id);
}

async function removeBanner(request, env) {
  const me = await auth(request, env);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM banners WHERE user_id = ?').bind(me.user.id),
    env.DB.prepare("UPDATE profiles SET banner = 'aurora' WHERE user_id = ? AND banner = 'image'").bind(me.user.id),
  ]);
  return getProfile(env, me.user.id, me.user.id);
}

async function serveBanner(env, id, ver) {
  const r = await env.DB.prepare('SELECT b.type, b.data, b.updated FROM banners b JOIN users u ON u.id = b.user_id WHERE b.user_id = ? AND u.banned = 0').bind(id).first();
  if (!r || String(r.updated) !== ver) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(r.data), {
    headers: {
      'Content-Type': r.type,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
    },
  });
}

async function saveFavorites(request, env) {
  const me = await auth(request, env);
  const { items } = await body(request, 32 * 1024);
  if (!Array.isArray(items)) fail(400, 'Bad request');
  const seen = new Set();
  const list = [];
  for (const it of items) {
    const t = trackIn(it);
    if (t && !seen.has(t.url)) {
      seen.add(t.url);
      list.push(t);
    }
  }
  if (list.length > MAX_FAVORITES) fail(400, `Up to ${MAX_FAVORITES} favorite songs`);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM favorites WHERE user_id = ?').bind(me.user.id),
    ...list.map((t, i) =>
      env.DB.prepare('INSERT INTO favorites (user_id, pos, url, title, artist, artwork) VALUES (?, ?, ?, ?, ?, ?)').bind(me.user.id, i, t.url, t.title, t.artist, t.artwork)
    ),
  ]);
  return json({ favorites: list.map(({ duration, ...t }) => t) });
}

// Everyone `me` is connected to, with their friendship row and what they're playing.
async function connections(env, me) {
  const { results } = await env.DB.prepare(
    `SELECT f.from_id, f.to_id, f.accepted, f.created AS since, u.id, u.username, u.display_name, u.avatar,
       p.share_activity, pr.url, pr.title, pr.artist, pr.artwork, pr.playing, pr.updated
     FROM friends f
     JOIN users u ON u.id = CASE WHEN f.from_id = ?1 THEN f.to_id ELSE f.from_id END
     LEFT JOIN profiles p ON p.user_id = u.id
     LEFT JOIN presence pr ON pr.user_id = u.id
     WHERE (f.from_id = ?1 OR f.to_id = ?1) AND u.banned = 0`
  ).bind(me).all();
  return results;
}

async function listFriends(request, env) {
  const me = await auth(request, env);
  const rows = await connections(env, me.user.id);
  const person = (r, env) => ({ ...publicUser(r, env), admin: undefined });
  const friends = [], incoming = [], outgoing = [];
  for (const r of rows) {
    if (r.accepted) friends.push({ ...person(r, env), nowPlaying: r.share_activity !== 0 ? presenceOut(r) : null });
    else if (r.to_id === me.user.id) incoming.push({ ...person(r, env), since: r.since });
    else outgoing.push({ ...person(r, env), since: r.since });
  }
  // Playing now first, then paused, then by name.
  const rank = (f) => (f.nowPlaying ? (f.nowPlaying.playing ? 0 : 1) : 2);
  friends.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  return json({ friends, incoming, outgoing });
}

async function searchUsers(url, request, env) {
  const me = await auth(request, env);
  const q = line(url.searchParams.get('q'), 40);
  if (q.length < 2) return json([]);
  if (await limited(env, `search:${me.user.id}`, 120, 3600 * 1000)) fail(429, 'Too many searches. Try again in a bit.');
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const { results } = await env.DB.prepare(
    `SELECT id, username, display_name, avatar FROM users
     WHERE banned = 0 AND id != ?1 AND (username LIKE ?2 ESCAPE '\\' OR display_name LIKE ?2 ESCAPE '\\')
     ORDER BY (lower(username) = lower(?3) OR lower(display_name) = lower(?3)) DESC, length(username) LIMIT 20`
  ).bind(me.user.id, like, q).all();
  const rel = new Map();
  for (const r of await connections(env, me.user.id)) rel.set(r.id, r.accepted ? 'friends' : r.to_id === me.user.id ? 'incoming' : 'outgoing');
  return json(results.map((r) => ({ ...publicUser(r, env), admin: undefined, relation: rel.get(r.id) || 'none' })));
}

async function addFriend(request, env, id) {
  const me = await auth(request, env);
  const other = await env.DB.prepare('SELECT id, banned FROM users WHERE id = ?').bind(id).first();
  if (!other || other.banned) fail(404, 'No such person');
  const rel = await relation(env, me.user.id, id);
  if (rel === 'self') fail(400, 'That’s you');
  if (rel === 'friends' || rel === 'outgoing') return json({ relation: rel });
  if (rel === 'incoming') {
    await env.DB.prepare('UPDATE friends SET accepted = 1 WHERE from_id = ? AND to_id = ?').bind(id, me.user.id).run();
    return json({ relation: 'friends' });
  }
  const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM friends WHERE from_id = ?1 OR to_id = ?1').bind(me.user.id).first();
  if (n >= MAX_FRIENDS) fail(400, `You can have up to ${MAX_FRIENDS} friends and requests`);
  if (await limited(env, `friendreq:${me.user.id}`, FRIEND_REQUESTS_PER_DAY, 24 * 3600 * 1000)) fail(429, 'You sent a lot of requests today. Try again tomorrow.');
  await env.DB.prepare('INSERT OR IGNORE INTO friends (from_id, to_id, accepted, created) VALUES (?, ?, 0, ?)').bind(me.user.id, id, Date.now()).run();
  return json({ relation: 'outgoing' });
}

async function removeFriend(request, env, id) {
  const me = await auth(request, env);
  await env.DB.prepare('DELETE FROM friends WHERE (from_id = ?1 AND to_id = ?2) OR (from_id = ?2 AND to_id = ?1)').bind(me.user.id, id).run();
  return json({ relation: 'none' });
}

// The app says what's playing: { track, playing } (track null = stopped / closed).
async function setPresence(request, env) {
  const me = await auth(request, env);
  const b = await body(request, 4096);
  if (await limited(env, `presence:${me.user.id}`, 90, 600 * 1000)) fail(429, 'Slow down');
  const p = await env.DB.prepare('SELECT share_activity FROM profiles WHERE user_id = ?').bind(me.user.id).first();
  const t = trackIn(b.track);
  if (!t || p?.share_activity === 0) {
    await env.DB.prepare('DELETE FROM presence WHERE user_id = ?').bind(me.user.id).run();
    return json({ shared: false });
  }
  await env.DB.prepare('INSERT OR REPLACE INTO presence (user_id, url, title, artist, artwork, playing, updated) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(me.user.id, t.url, t.title, t.artist, t.artwork, b.playing === false ? 0 : 1, Date.now()).run();
  return json({ shared: true });
}

// One listen (the app sends it after 30 seconds of a track): counts toward this month's stats.
async function addPlay(request, env) {
  const me = await auth(request, env);
  const t = trackIn((await body(request, 4096)).track);
  if (!t) fail(400, 'Which track?');
  if (await limited(env, `plays:${me.user.id}`, 150, 3600 * 1000)) fail(429, 'Slow down');
  await env.DB.prepare(
    `INSERT INTO plays (user_id, month, url, title, artist, artwork, duration, n) VALUES (?, ?, ?, ?, ?, ?, ?, 1)
     ON CONFLICT(user_id, month, url) DO UPDATE SET n = n + 1, title = excluded.title, artist = excluded.artist,
       artwork = excluded.artwork, duration = excluded.duration`
  ).bind(me.user.id, thisMonth(), t.url, t.title, t.artist, t.artwork, t.duration).run();
  return json({ ok: true });
}

async function reportProfile(request, env, id) {
  const me = await auth(request, env);
  if (id === me.user.id) fail(400, 'That’s you');
  const reason = line((await body(request, 4096)).reason, 500);
  if (!reason) fail(400, 'Say what is wrong');
  await env.DB.prepare('INSERT OR REPLACE INTO profile_reports (user_id, reporter, reason, created) VALUES (?, ?, ?, ?)').bind(id, me.user.id, reason, Date.now()).run();
  return json({ ok: true });
}

async function adminProfileReports(request, env) {
  const me = await auth(request, env);
  if (!me.admin) fail(403, 'Admins only');
  const { results } = await env.DB.prepare(
    `SELECT r.user_id, u.username, u.display_name, u.banned, p.bio, COUNT(*) AS reports, GROUP_CONCAT(r.reason, ' | ') AS reasons, MAX(r.created) AS last
     FROM profile_reports r JOIN users u ON u.id = r.user_id LEFT JOIN profiles p ON p.user_id = r.user_id
     GROUP BY r.user_id ORDER BY reports DESC, last DESC LIMIT 100`
  ).all();
  return json(results);
}

// Ban: hides the person everywhere (profile, search, friends' lists) and blocks their sign-in.
async function adminBan(request, env, id, ban) {
  const me = await auth(request, env);
  if (!me.admin) fail(403, 'Admins only');
  const r = await env.DB.prepare('UPDATE users SET banned = ? WHERE id = ?').bind(ban ? 1 : 0, id).run();
  if (!r.meta.changes) fail(404, 'No such person');
  if (ban) {
    await env.DB.batch([
      env.DB.prepare("UPDATE profiles SET bio = '' WHERE user_id = ?").bind(id),
      env.DB.prepare('DELETE FROM presence WHERE user_id = ?').bind(id),
      env.DB.prepare('DELETE FROM profile_reports WHERE user_id = ?').bind(id),
    ]);
  }
  return json({ ok: true, banned: ban });
}

// ---------------------------------------------------------------- router

// ---------------------------------------------------------------- linked SoundCloud accounts
// Someone can link their SoundCloud account to their nymori profile, so nymori shows a "nymori
// profile" button on their SoundCloud page. To prove the account is theirs, they put a short code
// in their SoundCloud bio; the server reads their public SoundCloud page and looks for it. After
// that the code can come out of the bio again. Linking is opt-in and can be hidden or removed.

const SC_CHECKS_PER_HOUR = 12;
const SC_LOOKUPS_PER_HOUR = 600;
const scPermalink = (v) => {
  const s = String(v ?? '').trim().replace(/^https?:\/\/(www\.|m\.)?soundcloud\.com\//i, '').replace(/[/?#].*$/, '').toLowerCase();
  return /^[a-z0-9_-]{1,80}$/.test(s) ? s : fail(400, 'That doesn’t look like a SoundCloud profile link');
};

function scLinkOut(r) {
  if (!r) return { linked: false, pending: null };
  return {
    linked: !!r.verified,
    permalink: r.permalink,
    shown: r.shown !== 0,
    pending: r.verified ? null : { permalink: r.permalink, code: r.code },
  };
}

// The public SoundCloud page of `permalink`: its account id, name and bio (from the data the page carries).
async function scProfile(permalink) {
  let res;
  try {
    res = await fetch(`https://soundcloud.com/${permalink}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; nymori-verify/1.0)', Accept: 'text/html' },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    fail(502, 'Couldn’t reach SoundCloud. Try again in a bit.');
  }
  if (res.status === 404) fail(404, 'No SoundCloud profile at that address');
  if (!res.ok || new URL(res.url).hostname !== 'soundcloud.com') fail(502, 'Couldn’t read that SoundCloud page. Try again in a bit.');
  const html = (await res.text()).slice(0, 3_000_000);
  const m = /window\.__sc_hydration\s*=\s*(\[[\s\S]*?\]);\s*<\/script>/.exec(html);
  let user = null;
  try {
    user = JSON.parse(m[1]).find((h) => h.hydratable === 'user')?.data || null;
  } catch {}
  if (!user?.id) fail(502, 'Couldn’t read that SoundCloud page. Try again in a bit.');
  return { id: String(user.id), permalink: String(user.permalink || permalink).toLowerCase(), description: String(user.description || '') };
}

async function scLinkState(request, env) {
  const me = await auth(request, env);
  return json(scLinkOut(await env.DB.prepare('SELECT * FROM sc_links WHERE user_id = ?').bind(me.user.id).first()));
}

// Step 1: which account, and the code to put in its bio.
async function scLinkStart(request, env) {
  const me = await auth(request, env);
  const permalink = scPermalink((await body(request, 2048)).permalink);
  const code = `nymori-${randomHex(3)}`;
  await env.DB.prepare(
    `INSERT INTO sc_links (user_id, sc_id, permalink, code, shown, verified, updated) VALUES (?1, NULL, ?2, ?3, 1, 0, ?4)
     ON CONFLICT(user_id) DO UPDATE SET sc_id = NULL, permalink = ?2, code = ?3, verified = 0, updated = ?4`
  ).bind(me.user.id, permalink, code, Date.now()).run();
  return scLinkState(request, env);
}

// Step 2: is the code in the bio now?
async function scLinkCheck(request, env) {
  const me = await auth(request, env);
  const row = await env.DB.prepare('SELECT * FROM sc_links WHERE user_id = ?').bind(me.user.id).first();
  if (!row || row.verified || !row.code) return json(scLinkOut(row));
  if (await limited(env, `sccheck:${me.user.id}`, SC_CHECKS_PER_HOUR, 3600 * 1000)) fail(429, 'Too many checks. Try again in a bit.');
  const sc = await scProfile(row.permalink);
  if (!sc.description.toLowerCase().includes(row.code.toLowerCase())) {
    fail(400, `${row.code} isn’t in the bio of soundcloud.com/${sc.permalink} yet. SoundCloud can take a minute to show a new bio.`);
  }
  // Whoever proves it now owns it: an older link to the same account goes.
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sc_links WHERE sc_id = ? AND user_id != ?').bind(sc.id, me.user.id),
    env.DB.prepare('UPDATE sc_links SET sc_id = ?, permalink = ?, code = NULL, verified = 1, updated = ? WHERE user_id = ?').bind(sc.id, sc.permalink, Date.now(), me.user.id),
  ]);
  return scLinkState(request, env);
}

async function scLinkShow(request, env) {
  const me = await auth(request, env);
  const { shown } = await body(request, 1024);
  await env.DB.prepare('UPDATE sc_links SET shown = ?, updated = ? WHERE user_id = ?').bind(shown === false ? 0 : 1, Date.now(), me.user.id).run();
  return scLinkState(request, env);
}

async function scUnlink(request, env) {
  const me = await auth(request, env);
  await env.DB.prepare('DELETE FROM sc_links WHERE user_id = ?').bind(me.user.id).run();
  return json(scLinkOut(null));
}

// From a SoundCloud page: does this SoundCloud account have a nymori profile?
async function scLookup(request, env, scId) {
  if (!/^\d{1,20}$/.test(scId)) fail(404, 'No nymori profile');
  const ip = hex(await sha256(request.headers.get('CF-Connecting-IP') || 'unknown')).slice(0, 16);
  if (await limited(env, `sclookup:${ip}`, SC_LOOKUPS_PER_HOUR, 3600 * 1000)) fail(429, 'Too many lookups. Try again in a bit.');
  const r = await env.DB.prepare(
    'SELECT u.* FROM sc_links l JOIN users u ON u.id = l.user_id WHERE l.sc_id = ? AND l.verified = 1 AND l.shown = 1 AND u.banned = 0'
  ).bind(scId).first();
  if (!r) fail(404, 'No nymori profile');
  return json({ ...publicUser(r, env), admin: undefined });
}

async function route(request, env) {
  const url = new URL(request.url);
  const p = url.pathname;
  const M = request.method;
  let m;
  origin = url.origin;

  if (M === 'GET' && p === '/') return json({ app: 'cloudwave', ok: true });
  if (M === 'GET' && (m = /^\/banners\/(\d{5,25})\/(\d{1,15})$/.exec(p))) return serveBanner(env, m[1], m[2]);
  if (M === 'GET' && p === '/auth/start') return authStart(url, env);
  if (M === 'GET' && p === '/auth/callback') return authCallback(url, env);
  if (M === 'POST' && p === '/auth/token') return authToken(request, env);
  if (M === 'POST' && p === '/auth/logout') {
    const me = await auth(request, env, { optional: true });
    if (me) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(me.tokenHash).run();
    return json({ ok: true });
  }
  if (M === 'GET' && p === '/me') return json(publicUser((await auth(request, env)).user, env));

  if (p === '/backup') {
    const me = await auth(request, env);
    if (M === 'GET') {
      const row = await env.DB.prepare('SELECT data, updated FROM backups WHERE user_id = ?').bind(me.user.id).first();
      return json(row ? { data: JSON.parse(row.data), updated: row.updated } : { data: null });
    }
    if (M === 'PUT') {
      const data = await body(request, MAX_BACKUP);
      await env.DB.prepare('INSERT OR REPLACE INTO backups (user_id, data, updated) VALUES (?, ?, ?)').bind(me.user.id, JSON.stringify(data), Date.now()).run();
      return json({ ok: true, updated: Date.now() });
    }
    if (M === 'DELETE') {
      await env.DB.prepare('DELETE FROM backups WHERE user_id = ?').bind(me.user.id).run();
      return json({ ok: true });
    }
  }

  if (M === 'GET' && p === '/me/profile') {
    const me = await auth(request, env);
    return getProfile(env, me.user.id, me.user.id);
  }
  if (M === 'PUT' && p === '/me/profile') return saveProfile(request, env);
  if (p === '/me/banner') {
    if (M === 'PUT') return uploadBanner(request, env);
    if (M === 'DELETE') return removeBanner(request, env);
  }
  if (M === 'PUT' && p === '/me/favorites') return saveFavorites(request, env);
  if (M === 'GET' && p === '/me/friends') return listFriends(request, env);
  if (M === 'POST' && p === '/me/presence') return setPresence(request, env);
  if (M === 'POST' && p === '/me/plays') return addPlay(request, env);
  if (M === 'GET' && p === '/users/search') return searchUsers(url, request, env);
  if (p === '/me/soundcloud') {
    if (M === 'GET') return scLinkState(request, env);
    if (M === 'PUT') return scLinkShow(request, env);
    if (M === 'DELETE') return scUnlink(request, env);
  }
  if (M === 'POST' && p === '/me/soundcloud/start') return scLinkStart(request, env);
  if (M === 'POST' && p === '/me/soundcloud/check') return scLinkCheck(request, env);
  if (M === 'GET' && (m = /^\/soundcloud\/users\/([^/]+)$/.exec(p))) return scLookup(request, env, m[1]);
  if ((m = /^\/profiles\/([^/]+)$/.exec(p)) && M === 'GET') {
    const me = await auth(request, env, { optional: true });
    return getProfile(env, me?.user.id || null, userId(m[1]));
  }
  if ((m = /^\/profiles\/([^/]+)\/report$/.exec(p)) && M === 'POST') return reportProfile(request, env, userId(m[1]));
  if ((m = /^\/friends\/([^/]+)$/.exec(p))) {
    if (M === 'POST') return addFriend(request, env, userId(m[1]));
    if (M === 'DELETE') return removeFriend(request, env, userId(m[1]));
  }
  if (M === 'GET' && p === '/admin/profile-reports') return adminProfileReports(request, env);
  if (M === 'POST' && (m = /^\/admin\/users\/([^/]+)\/(ban|unban)$/.exec(p))) return adminBan(request, env, userId(m[1]), m[2] === 'ban');

  if (M === 'GET' && p === '/video') return findVideo(url, request, env);
  if (M === 'POST' && p === '/lyrics/report') return reportLyrics(request, env);
  if (M === 'GET' && p === '/admin/lyrics-reports') return adminLyricsReports(request, env);
  if (M === 'GET' && p === '/extensions') return listExtensions(env);
  if (M === 'POST' && p === '/extensions') return publish(request, env);
  if (M === 'GET' && p === '/me/extensions') return myExtensions(request, env);
  if ((m = /^\/extensions\/([a-z0-9-]{2,40})(\/download)?$/.exec(p))) {
    if (M === 'GET') return getExtension(request, env, m[1], { count: !!m[2] });
    if (M === 'DELETE' && !m[2]) return removeExtension(request, env, m[1]);
  }
  if (M === 'POST' && (m = /^\/extensions\/([a-z0-9-]{2,40})\/report$/.exec(p))) return report(request, env, m[1]);
  if (M === 'GET' && p === '/admin/queue') return adminQueue(request, env);
  if (M === 'POST' && (m = /^\/admin\/users\/([^/]+)\/(verify|unverify)$/.exec(p))) return adminVerify(request, env, userId(m[1]), m[2] === 'verify');
  if (M === 'POST' && (m = /^\/admin\/extensions\/([a-z0-9-]{2,40})\/(approve|reject)$/.exec(p))) return adminDecide(request, env, m[1], m[2]);

  fail(404, 'Not found');
}

// ---------------------------------------------------------------- lyrics reports
// POST /lyrics/report { url, title, artist, duration, lrclibId } — someone pressed "Wrong lyrics?"
// in the full-screen player. Anyone may report (no account needed), a few times an hour.
// GET /admin/lyrics-reports — the most reported tracks, for admins.

const LYRICS_REPORTS_PER_HOUR = 20;

async function reportLyrics(request, env) {
  const ip = hex(await sha256(request.headers.get('CF-Connecting-IP') || 'unknown')).slice(0, 16);
  if (await limited(env, `lyrics:${ip}`, LYRICS_REPORTS_PER_HOUR, 3600 * 1000)) fail(429, 'Too many reports. Try again in a bit.');
  const b = await body(request, 4096);
  const str = (v, n) => String(v ?? '').trim().slice(0, n);
  const url = str(b.url, 300);
  if (!/^https:\/\/soundcloud\.com\//.test(url)) fail(400, 'Which track?');
  const lrclibId = Number.isInteger(b.lrclibId) && b.lrclibId > 0 ? b.lrclibId : null;
  await env.DB.prepare(
    'INSERT OR REPLACE INTO lyrics_reports (url, reporter, title, artist, duration, lrclib_id, created) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).bind(url, ip, str(b.title, 200), str(b.artist, 120), Math.round(Number(b.duration) || 0), lrclibId, Date.now()).run();
  return json({ ok: true });
}

async function adminLyricsReports(request, env) {
  const me = await auth(request, env);
  if (!me.admin) fail(403, 'Admins only');
  const { results } = await env.DB.prepare(
    `SELECT url, MAX(title) AS title, MAX(artist) AS artist, MAX(duration) AS duration,
       GROUP_CONCAT(DISTINCT lrclib_id) AS lrclib_ids, COUNT(*) AS reports, MAX(created) AS last
     FROM lyrics_reports GROUP BY url ORDER BY reports DESC, last DESC LIMIT 200`
  ).all();
  return json(results);
}

// ---------------------------------------------------------------- music videos
// GET /video?artist=…&title=… → { id, title, channel } or { id: null }.
// Looks up the official music video on YouTube (YouTube Data API, key in the YOUTUBE_API_KEY
// secret). Every answer is cached for everyone, so each song costs one search, ever (misses are
// retried after a week). Search is the expensive call (100 of the 10,000 daily quota units), so
// new lookups are also limited per client.

const VIDEO_HIT_TTL = 30 * 24 * 3600 * 1000;
const VIDEO_MISS_TTL = 7 * 24 * 3600 * 1000;
const VIDEO_LOOKUPS_PER_HOUR = 30;

// "Artist - Song (Official Audio) [Free DL]" → { artist, song }
function cleanTrack(artist, title) {
  let a = String(artist || '').trim();
  let t = String(title || '').trim();
  const dash = /^(.{1,80}?)\s+[-–—]\s+(.+)$/.exec(t);
  if (dash) {
    a = dash[1];
    t = dash[2];
  }
  const junk = /[([]\s*(official\s*(audio|video|music\s*video|visuali[sz]er|lyric\s*video)?|audio|lyrics?|visuali[sz]er|free\s*(dl|download)|out\s*now|hq|hd|explicit|clean|prod\.?[^)\]]*|remaster(ed)?[^)\]]*)\s*[)\]]/gi;
  t = t.replace(junk, '').replace(/\s+(ft\.?|feat\.?|featuring)\s+.*$/i, '').replace(/\s{2,}/g, ' ').trim();
  a = a.replace(/\s*(official|music|vevo|records?)$/i, '').trim();
  return { artist: a.slice(0, 80), song: t.slice(0, 120) };
}

const norm = (s) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

async function limited(env, key, max, windowMs) {
  const now = Date.now();
  const k = `${key}:${Math.floor(now / windowMs)}`;
  await env.DB.prepare('DELETE FROM rate_limits WHERE expires < ?').bind(now).run();
  const row = await env.DB.prepare(
    'INSERT INTO rate_limits (k, n, expires) VALUES (?, 1, ?) ON CONFLICT(k) DO UPDATE SET n = n + 1 RETURNING n'
  ).bind(k, now + windowMs).first();
  return row.n > max;
}

// Pick the most "official" looking result: the artist's own channel or VEVO, "official video" in
// the title, and the song name actually in it. Lyric videos, covers and live versions lose points.
function bestVideo(items, artist, song) {
  const na = norm(artist), ns = norm(song);
  let best = null, bestScore = 0;
  for (const it of items) {
    const title = norm(it.snippet?.title || ''), channel = norm(it.snippet?.channelTitle || '');
    if (!ns || !title.includes(ns.split(' ').slice(0, 3).join(' '))) continue;
    let score = 1;
    if (/official (music )?video/.test(title)) score += 3;
    if (channel.includes('vevo') || (na && (channel.includes(na) || na.includes(channel)))) score += 3;
    if (na && title.includes(na)) score += 1;
    if (/\b(lyrics?|lyric video|cover|live|reaction|karaoke|instrumental|8d|slowed|sped up|nightcore|remix)\b/.test(title)) score -= 4;
    if (score > bestScore) {
      best = it;
      bestScore = score;
    }
  }
  return bestScore >= 4 ? best : null; // otherwise we're probably not looking at the real video
}

async function findVideo(url, request, env) {
  const { artist, song } = cleanTrack(url.searchParams.get('artist'), url.searchParams.get('title'));
  if (!song) fail(400, 'Missing title');
  const q = `${norm(artist)}|${norm(song)}`;
  const cached = await env.DB.prepare('SELECT * FROM video_cache WHERE q = ?').bind(q).first();
  if (cached && Date.now() - cached.created < (cached.video_id ? VIDEO_HIT_TTL : VIDEO_MISS_TTL)) {
    return json({ id: cached.video_id, title: cached.title, channel: cached.channel, cached: true });
  }
  if (!env.YOUTUBE_API_KEY) fail(503, 'Music videos aren’t set up on this nymori server yet');
  const ip = hex(await sha256(request.headers.get('CF-Connecting-IP') || 'unknown')).slice(0, 16);
  if (await limited(env, `video:${ip}`, VIDEO_LOOKUPS_PER_HOUR, 3600 * 1000)) fail(429, 'Too many lookups. Try again in a bit.');

  const api = new URL('https://www.googleapis.com/youtube/v3/search');
  api.search = new URLSearchParams({
    part: 'snippet',
    q: `${artist} ${song} official music video`.trim(),
    type: 'video',
    videoEmbeddable: 'true',
    videoCategoryId: '10', // Music
    maxResults: '8',
    key: env.YOUTUBE_API_KEY,
  });
  const res = await fetch(api);
  if (!res.ok) {
    console.error('youtube search', res.status, await res.text());
    fail(res.status === 403 ? 503 : 502, 'The video search is unavailable right now');
  }
  const pick = bestVideo((await res.json()).items || [], artist, song);
  const out = { id: pick?.id?.videoId || null, title: pick?.snippet?.title || null, channel: pick?.snippet?.channelTitle || null };
  await env.DB.prepare('INSERT OR REPLACE INTO video_cache (q, video_id, title, channel, created) VALUES (?, ?, ?, ?, ?)')
    .bind(q, out.id, out.title, out.channel, Date.now()).run();
  return json(out);
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Server error' }, 500);
    }
  },
};
