// Theme marketplace: the bundled gallery, community themes from GitHub, and install-from-link.
// Installing a theme copies its CSS into the user's themes folder.
const fs = require('fs');
const path = require('path');
const content = require('./content');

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
    headers: { 'User-Agent': 'Cloudwave/0.1 (desktop SoundCloud client)', Accept: json ? 'application/vnd.github+json' : '*/*' },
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

module.exports = { gallery, community, install, uninstall, GITHUB_TOPIC };
