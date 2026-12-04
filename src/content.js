// Loads themes (.css) and extensions (folders with manifest.json),
// both from the app bundle (built-in) and from the user's data folder.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const LAYOUTS = ['classic', 'dock', 'float', 'panel'];
const BUILTIN = {
  themes: path.join(ROOT, 'themes'),
  extensions: path.join(ROOT, 'extensions'),
};

function userDir(kind) {
  return path.join(app.getPath('userData'), kind);
}

const READMES = {
  themes:
    'Drop .css files here to add themes to nymori.\n\n' +
    'Start the file with a header so it shows up nicely:\n' +
    '/**\n * @name My Theme\n * @description What it looks like\n * @author You\n */\n\n' +
    'Set --cw-* variables on :root to color the app chrome, and scope SoundCloud\n' +
    'overrides under `html.cw-sc` so they only apply inside the SoundCloud view.\n' +
    'See the built-in themes in the app source for examples.\n',
  extensions:
    'Each extension is a folder containing manifest.json:\n\n' +
    '{\n  "id": "my-extension",\n  "name": "My Extension",\n  "version": "1.0.0",\n' +
    '  "description": "Does a thing",\n  "author": "You",\n  "main": "main.js",\n  "style": "style.css"\n}\n\n' +
    '"main" runs inside the SoundCloud page with a `cloudwave` API object in scope.\n' +
    '"style" is injected as CSS. Both are optional.\n',
};

function ensureDirs() {
  for (const kind of ['themes', 'extensions']) {
    const dir = userDir(kind);
    fs.mkdirSync(dir, { recursive: true });
    const readme = path.join(dir, 'README.txt');
    if (!fs.existsSync(readme)) fs.writeFileSync(readme, READMES[kind]);
  }
}

function safeRead(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function parseThemeMeta(css) {
  const header = /^\s*\/\*\*([\s\S]*?)\*\//.exec(css);
  const meta = {};
  if (header) {
    for (const m of header[1].matchAll(/@(\w+)\s+(.+)/g)) meta[m[1]] = m[2].trim();
  }
  return meta;
}

function readThemesFrom(dir, builtin) {
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.css'));
  } catch {
    return [];
  }
  return files.map((f) => {
    const css = safeRead(path.join(dir, f)) || '';
    const meta = parseThemeMeta(css);
    const base = path.basename(f, '.css');
    return {
      id: `${builtin ? 'builtin' : 'user'}:${base}`,
      name: meta.name || base,
      description: meta.description || '',
      author: meta.author || '',
      swatch: meta.swatch || '',
      // Which SoundCloud mode the theme is built on: dark (default), light or system.
      scheme: ['dark', 'light', 'system'].includes(meta.scheme) ? meta.scheme : 'dark',
      // Which window layout the theme was designed for (Settings → Layout can override it).
      layout: LAYOUTS.includes(meta.layout) ? meta.layout : 'classic',
      builtin,
      css,
    };
  });
}

function listThemes() {
  const none = { id: 'none', name: 'None', description: 'Plain dark SoundCloud and the default chrome', author: '', builtin: true, css: '', scheme: 'dark', layout: 'classic' };
  return [none, ...readThemesFrom(BUILTIN.themes, true), ...readThemesFrom(userDir('themes'), false)];
}

function getTheme(id) {
  return listThemes().find((t) => t.id === id) || null;
}

function sanitizeId(id) {
  return String(id || '').toLowerCase().replace(/[^a-z0-9._-]/g, '-').slice(0, 64);
}

// manifest "network": hostnames an extension may fetch from ("lrclib.net", "*.example.com").
function cleanHosts(list) {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map((h) => String(h).trim().toLowerCase()).filter((h) => /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h)))].slice(0, 10);
}
function hostAllowed(hosts, hostname) {
  const h = String(hostname).toLowerCase();
  return hosts.some((p) => (p.startsWith('*.') ? h === p.slice(2) || h.endsWith(p.slice(1)) : h === p));
}

function readExtensionsFrom(dir, builtin) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return [];
  }
  const out = [];
  for (const d of entries) {
    const folder = path.join(dir, d.name);
    const raw = safeRead(path.join(folder, 'manifest.json'));
    if (!raw) continue;
    let manifest;
    try {
      manifest = JSON.parse(raw);
    } catch (e) {
      console.error(`[extensions] bad manifest in ${folder}:`, e.message);
      continue;
    }
    const resolveInside = (rel) => {
      if (!rel) return null;
      const p = path.resolve(folder, rel);
      return p.startsWith(folder + path.sep) ? p : null; // no escaping the folder
    };
    const mainFile = resolveInside(manifest.main);
    const styleFile = resolveInside(manifest.style);
    out.push({
      id: sanitizeId(manifest.id || d.name),
      name: manifest.name || d.name,
      version: manifest.version || '0.0.0',
      description: manifest.description || '',
      author: manifest.author || '',
      enabledByDefault: manifest.enabledByDefault !== false,
      network: cleanHosts(manifest.network), // the only sites cloudwave.fetch() may reach for it
      main: manifest.main || null,
      builtin,
      js: mainFile ? safeRead(mainFile) : null,
      css: styleFile ? safeRead(styleFile) : null,
    });
  }
  return out;
}

function listExtensions() {
  // A user extension with the same id replaces the built-in one.
  const map = new Map();
  for (const ext of readExtensionsFrom(BUILTIN.extensions, true)) map.set(ext.id, ext);
  for (const ext of readExtensionsFrom(userDir('extensions'), false)) map.set(ext.id, ext);
  return [...map.values()];
}

module.exports = { ensureDirs, userDir, listThemes, getTheme, listExtensions, cleanHosts, hostAllowed, LAYOUTS };
