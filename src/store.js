// Tiny JSON settings store kept in the app's userData folder.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  theme: 'builtin:midnight',
  layout: 'auto', // auto = whatever the theme asks for; or classic | dock | float | panel
  extensions: {}, // { [extensionId]: boolean }
  adblock: true,
  rpc: { enabled: true, clientId: '', showPaused: false, showButton: true },
  window: { width: 1280, height: 820, maximized: false },
  cloud: { autoBackup: false, gistId: '', lastBackup: 0 }, // nymori account backup
  eq: { enabled: false, preset: 'flat', preamp: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // equalizer, dB
  updates: { auto: true }, // download and install updates by themselves
  audio: { output: null }, // { id, label } of the output device, or null for the Windows default
  notifications: { nowPlaying: true }, // Windows notifications from the page (track changes)
  shortcuts: {}, // { [actionId]: 'Ctrl+Shift+B' | '' (off) }, only the ones changed from the defaults
};

const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
let data = null;
let file = null;
let saveTimer = null;

function merge(target, src) {
  for (const k of Object.keys(src || {})) {
    if (BAD_KEYS.has(k)) continue;
    const v = src[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && target[k] && typeof target[k] === 'object') {
      merge(target[k], v);
    } else {
      target[k] = v;
    }
  }
  return target;
}

function load() {
  file = path.join(app.getPath('userData'), 'settings.json');
  data = structuredClone(DEFAULTS);
  try {
    merge(data, JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    /* first run or corrupt file: keep defaults */
  }
}

function get(keyPath) {
  if (!data) load();
  if (!keyPath) return data;
  return keyPath.split('.').reduce((o, k) => (o == null ? undefined : o[k]), data);
}

function set(keyPath, value) {
  if (!data) load();
  const keys = keyPath.split('.');
  if (keys.some((k) => BAD_KEYS.has(k))) throw new Error('invalid key');
  let o = data;
  for (const k of keys.slice(0, -1)) {
    if (!o[k] || typeof o[k] !== 'object') o[k] = {};
    o = o[k];
  }
  o[keys[keys.length - 1]] = value;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 250);
}

function flush() {
  clearTimeout(saveTimer);
  if (!data || !file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
  } catch (e) {
    console.error('[store] failed to save settings', e);
  }
}

module.exports = { load, get, set, flush };
