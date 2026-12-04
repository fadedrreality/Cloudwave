// Marketplace for themes and extensions: the bundled gallery, community items from GitHub, and
// install-from-link for themes. Installing copies files into the user's themes/extensions folder.
const fs = require('fs');
const path = require('path');
const content = require('./content');
const cloud = require('./cloud');

const GALLERY_DIR = path.join(__dirname, '..', 'marketplace');
const MAX_CSS_BYTES = 512 * 1024;
const GITHUB_TOPIC = 'cloudwave-theme';

let communityCache = null; // { at, items }

const safeId = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'theme';

const installedPath = (id) => path.join(content.userDir('themes'), `${safeId(id)}.css`);
const isInstalled = (id) => fs.existsSync(installedPath(id));

function gallery() {
  let list = [];
  try {
    list = JSON.parse(fs.readFileSync(path.join(GALLERY_DIR, 'index.json'), 'utf8'));
  } catch {}
  return list.map((t) => ({ ...t, source: 'gallery', installed: isInstalled(t.id), themeId: `user:${safeId(t.id)}` }));
}

async function httpGet(url, { json = false, maxBytes = MAX_CSS_BYTES } = {}) {
  const u = new URL(url);
  if (u.protocol !== 'https:') throw new Error('Only https:// links are supported');
  const res = await fetch(u, {
    headers: { 'User-Agent': 'nymori/0.1 (desktop SoundCloud client)', Accept: json ? 'application/vnd.github+json' : '*/*' },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
  const text = await res.text();
  if (text.length > maxBytes) throw new Error('File is too large to be a theme');
  return json ? JSON.parse(text) : text;
}

// Community themes: public GitHub repos tagged with the topic, with a theme.css at the root.
async function community({ refresh = false } = {}) {
  if (!refresh && communityCache && Date.now() - communityCache.at < 3600_000) return communityCache.items;
  const data = await httpGet(
    `https://api.github.com/search/repositories?q=topic:${GITHUB_TOPIC}&sort=stars&order=desc&per_page=40`,
    { json: true, maxBytes: 5_000_000 }
  );
  const items = (data.items || []).map((r) => {
    const id = safeId(`${r.owner.login}-${r.name}`);
    const raw = `https://raw.githubusercontent.com/${r.full_name}/${r.default_branch}`;
    return {
      id,
      name: r.name.replace(/[-_]+/g, ' ').replace(/\b(cloudwave|theme)\b/gi, '').trim() || r.name,
      description: r.description || '',
      author: r.owner.login,
      stars: r.stargazers_count,
      url: `${raw}/theme.css`,
      preview: `${raw}/screenshot.png`,
      repo: r.html_url,
      source: 'community',
      installed: isInstalled(id),
      themeId: `user:${id}`,
    };
  });
  communityCache = { at: Date.now(), items };
  return items;
}

// A theme file must be CSS, not a web page or something else entirely.
function validateCss(css) {
  if (/<\s*(html|script|body|!doctype)/i.test(css)) throw new Error("That link doesn't point to a CSS file");
  if (!/[{}]/.test(css)) throw new Error("That file doesn't look like a theme");
}

function nameFromCss(css) {
  const m = /^\s*\/\*\*[\s\S]*?@name\s+(.+)/.exec(css);
  return m ? m[1].trim() : null;
}

async function install(item) {
  let css;
  let id = safeId(item.id);
  if (item.source === 'gallery') {
    const entry = gallery().find((t) => t.id === item.id);
    if (!entry) throw new Error('Unknown theme');
    const file = path.resolve(GALLERY_DIR, entry.file);
    if (!file.startsWith(GALLERY_DIR + path.sep)) throw new Error('Invalid theme path');
    css = fs.readFileSync(file, 'utf8');
  } else if (item.source === 'community') {
    const entry = (communityCache?.items || []).find((t) => t.id === item.id);
    if (!entry) throw new Error('Unknown theme, refresh the community list');
    css = await httpGet(entry.url);
  } else if (item.source === 'url') {
    css = await httpGet(item.url);
    validateCss(css);
    const fileName = decodeURIComponent(new URL(item.url).pathname.split('/').pop() || '').replace(/\.css$/i, '');
    id = safeId(nameFromCss(css) || fileName || 'theme');
  } else {
    throw new Error('Unknown source');
  }
  validateCss(css);
  if (!/@name\s/.test(css)) css = `/**\n * @name ${item.name || id}\n */\n${css}`;
  fs.mkdirSync(content.userDir('themes'), { recursive: true });
  fs.writeFileSync(installedPath(id), css);
  return `user:${id}`;
}

// Only removes files from the user's themes folder.
function uninstall(themeId) {
  const m = /^user:([a-z0-9_-]+)$/.exec(String(themeId));
  if (!m) throw new Error('Only installed themes can be removed');
  const file = installedPath(m[1]);
  if (fs.existsSync(file)) fs.unlinkSync(file);
}


// ================================================================ extensions

const EXT_GALLERY_DIR = path.join(GALLERY_DIR, 'extensions');
const SOURCE_FILE = '.cloudwave-source.json'; // where a marketplace extension came from
const MAX_EXT_FILE = 1024 * 1024;

const userExtDir = () => content.userDir('extensions');

// Installed user extensions by manifest id: { id: { folder, source } }
function installedExtensions() {
  const out = {};
  let dirs = [];
  try {
    dirs = fs.readdirSync(userExtDir(), { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {}
  for (const d of dirs) {
    const folder = path.join(userExtDir(), d.name);
    try {
      const m = JSON.parse(fs.readFileSync(path.join(folder, 'manifest.json'), 'utf8'));
      let source = null;
      try {
        source = JSON.parse(fs.readFileSync(path.join(folder, SOURCE_FILE), 'utf8'));
      } catch {}
      out[String(m.id || d.name).toLowerCase()] = { folder, source, manifest: m };
    } catch {}
  }
  return out;
}

function extGallery() {
  const installed = installedExtensions();
  let dirs = [];
  try {
    dirs = fs.readdirSync(EXT_GALLERY_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {}
  return dirs
    .map((d) => {
      try {
        const m = JSON.parse(fs.readFileSync(path.join(EXT_GALLERY_DIR, d.name, 'manifest.json'), 'utf8'));
        return {
          id: safeId(m.id || d.name),
          name: m.name || d.name,
          description: m.description || '',
          author: m.author || 'nymori',
          version: m.version || '1.0.0',
          swatch: m.swatch || '',
          icon: m.icon || '',
          source: 'gallery',
          installed: !!installed[safeId(m.id || d.name)],
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

// Community extensions: published by nymori users to nymori's server and approved there.
// Installed copies get a "c-" id prefix, so one can never replace a built-in or your own extension.
const localId = (remoteId) => `c-${safeId(remoteId)}`;
async function extCommunity() {
  const list = await cloud.api('GET', '/extensions', undefined, { anonymous: true });
  return withInstalled(
    list.map((r) => ({
      id: localId(r.id),
      remote: r.id,
      name: r.name,
      description: r.description,
      author: r.author,
      verified: !!r.verified,
      network: Array.isArray(r.network) ? r.network : [],
      version: r.version,
      installs: r.installs,
      source: 'community',
    }))
  );
}
function withInstalled(items) {
  const installed = installedExtensions();
  return items.map((i) => ({ ...i, installed: !!installed[i.id] }));
}

// Only plain relative file paths inside the extension (no "..", no absolute paths).
function relPath(p) {
  const s = String(p || '').replace(/\\/g, '/');
  if (!s || s.startsWith('/') || s.split('/').some((x) => x === '..' || x === '') || !/^[\w./-]+$/.test(s)) return null;
  return s;
}

function writeExtension(id, files, source) {
  const folder = path.join(userExtDir(), id);
  fs.rmSync(folder, { recursive: true, force: true });
  for (const [rel, buf] of Object.entries(files)) {
    const file = path.join(folder, rel);
    if (!file.startsWith(folder + path.sep)) continue;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, buf);
  }
  fs.writeFileSync(path.join(folder, SOURCE_FILE), JSON.stringify({ ...source, installedAt: Date.now() }, null, 2));
}

// Gallery extensions ship with the app, and installing one copies it into your extensions folder.
// After an app update, bring those copies up to date when the app carries a newer version.
const newer = (a, b) => {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
};
function updateGalleryExtensions() {
  const updated = [];
  for (const [id, x] of Object.entries(installedExtensions())) {
    if (x.source?.source !== 'gallery') continue;
    const entry = extGallery().find((e) => e.id === id);
    if (!entry || !newer(entry.version, x.manifest.version || '1.0.0')) continue;
    try {
      const src = path.join(EXT_GALLERY_DIR, id);
      const files = {};
      for (const f of fs.readdirSync(src)) files[f] = fs.readFileSync(path.join(src, f));
      writeExtension(id, files, { source: 'gallery', id });
      updated.push(`${id} ${entry.version}`);
    } catch (e) {
      console.error(`[marketplace] couldn't update ${id}:`, e);
    }
  }
  return updated;
}

async function installExtension(item) {
  if (item.source === 'gallery') {
    const entry = extGallery().find((x) => x.id === item.id);
    if (!entry) throw new Error('Unknown extension');
    const src = path.join(EXT_GALLERY_DIR, entry.id);
    const files = {};
    for (const f of fs.readdirSync(src)) files[f] = fs.readFileSync(path.join(src, f));
    writeExtension(entry.id, files, { source: 'gallery', id: entry.id });
    return entry.id;
  }
  if (item.source === 'community') {
    const remote = String(item.remote || item.id).replace(/^c-/, '');
    if (!/^[a-z0-9-]{2,40}$/.test(remote)) throw new Error('Unknown extension');
    const pkgData = await cloud.api('GET', `/extensions/${remote}/download`, undefined, { anonymous: true });
    const manifest = pkgData.manifest || {};
    // The sites it can reach must be the ones you were shown before installing.
    const network = content.cleanHosts(manifest.network);
    if (item.network && [...network].sort().join() !== [...content.cleanHosts(item.network)].sort().join()) {
      throw new Error('This extension changed since the list loaded. Refresh and check it again.');
    }
    manifest.network = network;
    const files = {};
    for (const [p, b64] of Object.entries(pkgData.files || {})) {
      const rel = relPath(p);
      if (!rel || typeof b64 !== 'string') throw new Error(`The extension has an invalid file: ${p}`);
      if (rel === 'manifest.json') continue;
      const buf = Buffer.from(b64, 'base64');
      if (buf.length > MAX_EXT_FILE) throw new Error('The extension is too big');
      files[rel] = buf;
    }
    for (const key of ['main', 'style']) {
      if (manifest[key] && !files[relPath(manifest[key])]) throw new Error(`The extension is missing ${manifest[key]}`);
    }
    const id = localId(remote);
    manifest.id = id;
    files['manifest.json'] = Buffer.from(JSON.stringify(manifest, null, 2));
    writeExtension(id, files, { source: 'community', id, remote, version: pkgData.version });
    return id;
  }
  throw new Error('Unknown source');
}

// Removes an extension from the user's extensions folder (never touches built-in ones).
function uninstallExtension(id) {
  const hit = installedExtensions()[String(id).toLowerCase()];
  if (!hit) throw new Error('That extension isn’t installed in your extensions folder');
  fs.rmSync(hit.folder, { recursive: true, force: true });
}

// The files of a local extension, for publishing: everything in its folder except hidden files.
function extensionFiles(id) {
  const hit = installedExtensions()[String(id).toLowerCase()];
  if (!hit) throw new Error('Only extensions in your extensions folder can be published');
  const out = [];
  let total = 0;
  const walk = (dir, prefix) => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (d.name.startsWith('.') || d.name === 'node_modules') continue;
      const full = path.join(dir, d.name);
      const rel = prefix ? `${prefix}/${d.name}` : d.name;
      if (d.isDirectory()) walk(full, rel);
      else {
        const buf = fs.readFileSync(full);
        if (buf.length > MAX_EXT_FILE) throw new Error(`${rel} is too big to publish (1 MB max per file)`);
        total += buf.length;
        out.push({ path: rel, content: buf });
      }
      if (out.length > 40 || total > 4 * MAX_EXT_FILE) throw new Error('This extension has too many files to publish');
    }
  };
  walk(hit.folder, '');
  return { manifest: hit.manifest, files: out, source: hit.source };
}

module.exports = {
  updateGalleryExtensions,
  gallery,
  community,
  install,
  uninstall,
  GITHUB_TOPIC,
  extGallery,
  extCommunity,
  installExtension,
  uninstallExtension,
  installedExtensions,
  extensionFiles,
  safeId,
};
