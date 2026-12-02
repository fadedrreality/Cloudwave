// Keeps the SoundCloud login (the oauth_token cookie) off the disk in plain text.
//
// Chromium normally saves cookies to an unencrypted database in the profile folder. Electron can
// encrypt it with a build "fuse", but castlabs refuses to DRM-sign builds with that fuse, so
// instead:
//  - the token is stored encrypted with Windows DPAPI (Electron safeStorage): only your Windows
//    account can decrypt it;
//  - at launch it's decrypted and handed to SoundCloud as a *session* cookie, which lives in
//    memory only and is never written to the cookie database;
//  - whenever SoundCloud sets a new token (signing in, refreshing it), it's moved into the vault
//    and the on-disk copy is deleted.
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');

const NAME = 'oauth_token';
const URL = 'https://soundcloud.com';
const isScDomain = (d) => /(^|\.)soundcloud\.com$/.test(String(d || '').replace(/^\./, ''));

let ses = null;
let current = null; // decrypted token
let attrs = { secure: true, sameSite: 'no_restriction', httpOnly: false };
let busy = false; // ignore cookie events we cause ourselves

const vaultFile = () => path.join(app.getPath('userData'), 'session.bin');

function save(token) {
  current = token;
  if (!safeStorage.isEncryptionAvailable()) return; // can't protect it: keep it in memory only
  fs.writeFileSync(vaultFile(), safeStorage.encryptString(JSON.stringify({ token })));
}

function load() {
  try {
    const { token } = JSON.parse(safeStorage.decryptString(fs.readFileSync(vaultFile())));
    return typeof token === 'string' && token ? token : null;
  } catch {
    return null; // no vault yet, or it belongs to another Windows account
  }
}

function forget() {
  current = null;
  try {
    fs.rmSync(vaultFile(), { force: true });
  } catch {}
}

// Put the token into the browser session as an in-memory cookie (no expiry = not persisted).
async function installSessionCookie(token) {
  busy = true;
  try {
    await ses.cookies.remove(URL, NAME); // drop the persistent copy, if any
    await ses.cookies.set({
      url: URL,
      domain: '.soundcloud.com',
      path: '/',
      name: NAME,
      value: token,
      secure: attrs.secure !== false,
      httpOnly: !!attrs.httpOnly,
      sameSite: attrs.sameSite || 'no_restriction',
    });
    await ses.cookies.flushStore(); // make sure the old plain-text row is gone from disk now
  } finally {
    busy = false;
  }
}

async function init(session) {
  ses = session;
  // An existing on-disk token (from before the vault, or set by SoundCloud) wins: it's the newest.
  const onDisk = (await ses.cookies.get({ url: URL, name: NAME })).find((c) => isScDomain(c.domain));
  if (onDisk) {
    attrs = { secure: onDisk.secure, sameSite: onDisk.sameSite, httpOnly: onDisk.httpOnly };
    save(onDisk.value);
  } else {
    current = load();
  }
  if (current) await installSessionCookie(current);

  ses.cookies.on('changed', (_e, cookie, cause, removed) => {
    if (busy || cookie.name !== NAME || !isScDomain(cookie.domain)) return;
    if (removed) {
      // "overwrite" = replaced by a new value (handled when that one arrives); otherwise signed out.
      if (cause !== 'overwrite' && cause !== 'expired') forget();
      return;
    }
    if (cookie.session && cookie.value === current) return;
    attrs = { secure: cookie.secure, sameSite: cookie.sameSite, httpOnly: cookie.httpOnly };
    save(cookie.value);
    if (!cookie.session) installSessionCookie(cookie.value).catch(() => {});
  });
}

// Signing in by pasting a token (Settings → Account).
async function setToken(token) {
  save(token);
  await installSessionCookie(token);
}

async function clear() {
  forget();
  busy = true;
  try {
    await ses.cookies.remove(URL, NAME);
    await ses.cookies.flushStore();
  } finally {
    busy = false;
  }
}

module.exports = { init, setToken, clear, protected: () => safeStorage.isEncryptionAvailable() };
