// Cloudwave server (Cloudflare Worker + D1).
//
// Sign-in: "Sign in with Discord" in the app opens the browser. Discord sends the browser back
// here, and this server sends it on to a one-time local address on the user's own PC
// (http://127.0.0.1:<port>), where Cloudwave is waiting. The app proves it started the sign-in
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
// Ids that would clash with Cloudwave's own extensions.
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
    'SELECT s.created, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?'
  ).bind(hash).first();
  if (!row || Date.now() - row.created > SESSION_TTL) return optional ? null : fail(401, 'Your session expired. Sign in again.');
  if (row.banned) fail(403, 'This account is banned from Cloudwave online features');
  await env.DB.prepare('UPDATE sessions SET last_used = ? WHERE token_hash = ?').bind(Date.now(), hash).run();
  return { user: row, tokenHash: hash, admin: admins(env).has(row.id) };
}

// ---------------------------------------------------------------- sign-in

async function authStart(url, env) {
  const state = url.searchParams.get('state') || '';
  const challenge = url.searchParams.get('challenge') || '';
  const port = Number(url.searchParams.get('port'));
  if (!/^[a-f0-9]{64}$/.test(state) || !/^[\w-]{43}$/.test(challenge) || !(port >= 1024 && port <= 65535)) {
    return page('Invalid sign-in link', 'Start signing in again from Cloudwave.', 400);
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
  if (!login || Date.now() - login.created > LOGIN_TTL) return page('Sign-in expired', 'Start signing in again from Cloudwave.', 400);
  if (!code) return page('Sign-in cancelled', 'You can close this tab.', 400);

  const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${btoa(`${env.DISCORD_CLIENT_ID}:${env.DISCORD_CLIENT_SECRET}`)}`,
    },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: `${url.origin}/auth/callback` }),
  });
  if (!tokenRes.ok) return page('Discord sign-in failed', 'Try again from Cloudwave.', 502);
  const { access_token } = await tokenRes.json();
  const meRes = await fetch('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${access_token}` } });
  if (!meRes.ok) return page('Discord sign-in failed', 'Try again from Cloudwave.', 502);
  const me = await meRes.json(); // we only keep id, names and avatar; the Discord token is dropped here

  await env.DB.prepare(
    `INSERT INTO users (id, username, display_name, avatar, created) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET username = excluded.username, display_name = excluded.display_name, avatar = excluded.avatar`
  ).bind(me.id, me.username, me.global_name || null, me.avatar || null, Date.now()).run();

  const oneTime = randomHex(32);
  await env.DB.prepare('UPDATE logins SET user_id = ?, code = ? WHERE state = ?').bind(me.id, oneTime, state).run();
  // Hand the one-time code to the Cloudwave app waiting on this PC.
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

const EXT_COLUMNS = 'e.id, e.name, e.description, e.version, e.status, e.note, e.installs, e.created, e.updated, e.owner_id';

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
    reports: r.reports ?? undefined,
  };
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
  if (RESERVED.has(id)) fail(400, 'That id belongs to a built-in Cloudwave extension. Pick another one.');
  const name = String(manifest.name || '').trim().slice(0, 60);
  if (!name) fail(400, 'The manifest needs a "name"');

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
  const cleanManifest = { ...manifest, id, name };
  const stored = JSON.stringify({ manifest: cleanManifest, files });
  await env.DB.prepare(
    `INSERT INTO extensions (id, owner_id, name, description, version, files, status, note, created, updated)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, version = excluded.version,
       files = excluded.files, status = excluded.status, note = NULL, updated = excluded.updated`
  ).bind(id, me.user.id, name, String(manifest.description || '').slice(0, 300), String(manifest.version || '1.0.0').slice(0, 20), stored, status, now, now).run();
  await env.DB.prepare('DELETE FROM reports WHERE ext_id = ?').bind(id).run();
  await env.DB.prepare('INSERT INTO publishes (user_id, created) VALUES (?, ?)').bind(me.user.id, now).run();
  return json({ id, status });
}

async function listExtensions(env) {
  const { results } = await env.DB.prepare(
    `SELECT ${EXT_COLUMNS}, u.username, u.display_name, u.avatar FROM extensions e JOIN users u ON u.id = e.owner_id
     WHERE e.status = 'approved' AND u.banned = 0 ORDER BY e.installs DESC, e.updated DESC LIMIT 200`
  ).all();
  return json(results.map((r) => listItem(r, env)));
}

async function getExtension(request, env, id, { count }) {
  const me = await auth(request, env, { optional: true });
  const row = await env.DB.prepare('SELECT * FROM extensions WHERE id = ?').bind(id).first();
  const mayPreview = me && (me.admin || me.user.id === row?.owner_id);
  if (!row || (row.status !== 'approved' && !mayPreview)) fail(404, 'Extension not found');
  if (count && row.status === 'approved') await env.DB.prepare('UPDATE extensions SET installs = installs + 1 WHERE id = ?').bind(id).run();
  const { manifest, files } = JSON.parse(row.files);
  return json({ id, version: row.version, status: row.status, manifest, files });
}

async function myExtensions(request, env) {
  const me = await auth(request, env);
  const { results } = await env.DB.prepare(
    `SELECT ${EXT_COLUMNS}, u.username, u.display_name, u.avatar FROM extensions e JOIN users u ON u.id = e.owner_id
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
    `SELECT ${EXT_COLUMNS}, u.username, u.display_name, u.avatar,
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

// ---------------------------------------------------------------- router

async function route(request, env) {
  const url = new URL(request.url);
  const p = url.pathname;
  const M = request.method;
  let m;

  if (M === 'GET' && p === '/') return json({ app: 'cloudwave', ok: true });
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
  if (!env.YOUTUBE_API_KEY) fail(503, 'Music videos aren’t set up on this Cloudwave server yet');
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
