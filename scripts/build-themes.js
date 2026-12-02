// Generates the marketplace gallery: marketplace/themes/*.css + marketplace/index.json.
// Each theme is a palette; the template maps it onto Cloudwave's chrome variables and
// SoundCloud's own design variables. Run: node scripts/build-themes.js
const fs = require('fs');
const path = require('path');

const PALETTES = [
  {
    id: 'forest', name: 'Forest', description: 'Mossy greens and warm moonlight',
    bg: '#0c1410', surface: '#111c16', surface2: '#1a2a21', border: '#24382c',
    text: '#e4efe6', muted: '#8fa898', accent: '#4ade80', accentText: '#05230f', link: '#86efac',
  },
  {
    id: 'ember', name: 'Ember', description: 'Charcoal with glowing orange-red',
    bg: '#120c0a', surface: '#1a1210', surface2: '#2a1c17', border: '#3a2620',
    text: '#f6e9e4', muted: '#b09a92', accent: '#f97316', accentText: '#1f0a00', link: '#fdba74',
  },
  {
    id: 'oled', name: 'OLED', description: 'Pure black for OLED screens, white accents',
    bg: '#000000', surface: '#000000', surface2: '#141414', border: '#1f1f1f',
    text: '#ffffff', muted: '#8a8a8a', accent: '#ffffff', accentText: '#000000', link: '#d4d4d4',
  },
  {
    id: 'neon', name: 'Neon', description: 'Late-night city: hot pink and electric cyan',
    bg: '#0a0714', surface: '#110c20', surface2: '#1c1433', border: '#2c2050',
    text: '#f3eaff', muted: '#a497c4', accent: '#ff2d95', accentText: '#ffffff', link: '#22e6ff',
    extra: `html.cw-sc .playbackTimeline__progressBar { box-shadow: 0 0 10px #ff2d95; }`,
  },
  {
    id: 'frost', name: 'Frost', description: 'Cool arctic grays with icy blue',
    bg: '#1e232b', surface: '#242a33', surface2: '#2e3540', border: '#3a4250',
    text: '#e5e9f0', muted: '#9aa5b5', accent: '#88c0d0', accentText: '#10232a', link: '#8fbcbb',
  },
  {
    id: 'coffee', name: 'Coffee', description: 'Espresso browns and caramel',
    bg: '#16110d', surface: '#1e1712', surface2: '#2b211a', border: '#3a2d23',
    text: '#f1e6da', muted: '#b19f8c', accent: '#d4a373', accentText: '#21140a', link: '#e6c29a',
  },
  {
    id: 'sunset', name: 'Sunset', description: 'Dusky purple fading into peach',
    bg: '#160f1f', surface: '#1e152a', surface2: '#2b1e3b', border: '#3b2a4f',
    text: '#f7ebf5', muted: '#b49cb8', accent: '#fb7185', accentText: '#2a0710', link: '#fdba74',
    extra: `html.cw-sc .playbackTimeline__progressBar { background: linear-gradient(90deg,#a855f7,#fb7185,#fdba74) !important; }`,
  },
  {
    id: 'paper', name: 'Paper', description: 'Calm light theme, off-white and ink', scheme: 'light',
    bg: '#f7f5f0', surface: '#ffffff', surface2: '#ece8df', border: '#ddd7ca',
    text: '#222222', muted: '#6b6558', accent: '#2f6fed', accentText: '#ffffff', link: '#2f6fed',
  },
];

const rgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
};

function themeCss(p) {
  const scheme = p.scheme || 'dark';
  return `/**
 * @name ${p.name}
 * @description ${p.description}
 * @author Cloudwave
 * @swatch linear-gradient(135deg,${p.bg} 0%,${p.surface2} 55%,${p.accent} 100%)
 * @scheme ${scheme}
 */

/* Cloudwave's own UI */
:root {
  --cw-bg: ${p.bg};
  --cw-surface: ${p.surface};
  --cw-surface-2: ${p.surface2};
  --cw-border: ${p.border};
  --cw-text: ${p.text};
  --cw-muted: ${p.muted};
  --cw-accent: ${p.accent};
  --cw-accent-text: ${p.accentText};
}

/* SoundCloud's design variables */
html.cw-sc body {
  --background-surface-color: ${p.bg};
  --surface-rgb: ${rgb(p.bg)};
  --background-highlight-color: ${p.surface2};
  --highlight-color: ${p.surface2};
  --highlight-rgb: ${rgb(p.surface2)};
  --font-primary-color: ${p.text};
  --primary-color: ${p.text};
  --primary-rgb: ${rgb(p.text)};
  --font-secondary-color: ${p.muted};
  --secondary-color: ${p.muted};
  --secondary-rgb: ${rgb(p.muted)};
  --link-color: ${p.link};
  --font-link-color: ${p.link};
  --link-standard-color: ${p.link};
  --link-standard-hover-color: ${p.link};
  --special-color: ${p.accent};
  --font-special-color: ${p.accent};
  --toggle-on-body-color: ${p.accent};
  --checkbox-checked-background-color: ${p.accent};
  --button-secondary-background-color: ${p.surface2};
  --button-secondary-selected-font-color: ${p.accent};
  --button-tertiary-background-color: ${p.bg};
  --button-tertiary-selected-active-font-color: ${p.accent};
  --input-default-background-color: ${p.surface2};
  --input-focused-background-color: ${p.surface2};
  --input-focused-border-color: ${p.accent};
  background: ${p.bg};
}

html.cw-sc .header,
html.cw-sc .playControls__bg,
html.cw-sc .playControls__inner {
  background: ${p.surface} !important;
}
html.cw-sc .playControls__bg { border-top: 1px solid ${p.border} !important; }
html.cw-sc .playbackTimeline__progressBar,
html.cw-sc .playbackTimeline__progressHandle {
  background-color: ${p.accent} !important;
  border-color: ${p.accent} !important;
}
html.cw-sc .sc-button-selected,
html.cw-sc .sc-button-selected .sc-button-label {
  color: ${p.accent} !important;
}
${p.extra ? `\n${p.extra}\n` : ''}`;
}

const outDir = path.join(__dirname, '..', 'marketplace', 'themes');
fs.mkdirSync(outDir, { recursive: true });
const index = PALETTES.map((p) => {
  fs.writeFileSync(path.join(outDir, `${p.id}.css`), themeCss(p));
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    author: 'Cloudwave',
    scheme: p.scheme || 'dark',
    swatch: `linear-gradient(135deg,${p.bg} 0%,${p.surface2} 55%,${p.accent} 100%)`,
    colors: [p.bg, p.surface2, p.text, p.accent],
    file: `themes/${p.id}.css`,
  };
});
fs.writeFileSync(path.join(__dirname, '..', 'marketplace', 'index.json'), JSON.stringify(index, null, 2));
console.log(`wrote ${index.length} themes`);
