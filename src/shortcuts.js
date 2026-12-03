// Keyboard shortcuts: the built-in list, the user's changes (Settings → Shortcuts) and the
// shortcuts extensions register.
//
// A shortcut is written as modifiers + key: "Ctrl+Shift+B", "Shift+ArrowUp", "Space",
// "Ctrl+Comma", "F12". Keys are named after the physical key (KeyboardEvent.code), so they
// work the same on every keyboard layout.
// The user's changes are stored as { [actionId]: combo }, where '' means "disabled".

// Player shortcuts run inside SoundCloud's page (src/preload-sc.js), so they don't fire while
// you're typing. The defaults are SoundCloud's own keys; Cloudwave takes those over.
const PLAYER = [
  { id: 'player.toggle', title: 'Play / pause', keys: 'Space' },
  { id: 'player.next', title: 'Next track', keys: 'Shift+ArrowRight' },
  { id: 'player.prev', title: 'Previous track', keys: 'Shift+ArrowLeft' },
  { id: 'player.like', title: 'Like the current track', keys: 'L' },
  { id: 'player.mute', title: 'Mute / unmute', keys: 'M' },
  { id: 'player.volUp', title: 'Volume up', keys: 'Shift+ArrowUp' },
  { id: 'player.volDown', title: 'Volume down', keys: 'Shift+ArrowDown' },
  { id: 'player.shuffle', title: 'Shuffle', keys: '' },
  { id: 'player.repeat', title: 'Repeat', keys: '' },
];

// App shortcuts are caught by the main process before any page sees them, so they need a
// modifier (or an F-key): otherwise they'd fire while typing.
const APP = [
  { id: 'app.settings', title: 'Open Settings', keys: 'Ctrl+Comma' },
  { id: 'app.reload', title: 'Reload SoundCloud', keys: 'Ctrl+R' },
  { id: 'app.back', title: 'Go back', keys: 'Alt+ArrowLeft' },
  { id: 'app.forward', title: 'Go forward', keys: 'Alt+ArrowRight' },
  { id: 'app.devtools', title: 'Developer tools', keys: 'F12' },
];

const MODS = ['Ctrl', 'Alt', 'Shift'];
const COMBO = /^(?:(?:Ctrl|Alt|Shift)\+){0,3}[A-Za-z0-9]{1,24}$/;
const ID = /^[a-z0-9._-]{1,40}(?:\/[a-z0-9._-]{1,40})?$/i;

// The name of a key from Electron's input event or a DOM KeyboardEvent (both have code/key).
function keyName(code, key) {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock'].includes(key)) return '';
  code = String(code || '');
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^[A-Za-z0-9]{1,24}$/.test(code)) return code; // Space, ArrowUp, F12, Comma, Numpad1, …
  return '';
}

function comboOf(e) {
  const name = keyName(e.code, e.key);
  if (!name) return '';
  const ctrl = e.ctrlKey ?? e.control;
  const meta = e.metaKey ?? e.meta;
  const alt = e.altKey ?? e.alt;
  const shift = e.shiftKey ?? e.shift;
  return [(ctrl || meta) && 'Ctrl', alt && 'Alt', shift && 'Shift', name].filter(Boolean).join('+');
}

const validCombo = (c) => c === '' || (typeof c === 'string' && COMBO.test(c) && !MODS.includes(c.split('+').pop()));
const appCombo = (c) => c === '' || /^(Ctrl|Alt)\+/.test(c) || /(^|\+)F\d{1,2}$/.test(c);

// Only well-formed changes get stored.
function clean(map) {
  const out = {};
  if (!map || typeof map !== 'object') return out;
  for (const [id, combo] of Object.entries(map).slice(0, 300)) {
    if (!ID.test(id) || !validCombo(combo)) continue;
    if (id.startsWith('app.') && !appCombo(combo)) continue;
    out[id] = combo;
  }
  return out;
}

const effective = (def, overrides) => (Object.hasOwn(overrides || {}, def.id) ? overrides[def.id] : def.keys);

module.exports = { PLAYER, APP, comboOf, clean, effective, validCombo, appCombo };
