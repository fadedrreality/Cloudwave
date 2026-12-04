// Discord Rich Presence ("Listening to ...") using the built-in IPC client.
const { EventEmitter } = require('events');
const { DiscordIPC } = require('./discord-ipc');

// nymori's own Discord application. Its name is what Discord shows after "Listening to".
// Settings → Discord → "Custom application ID" can override it.
const DEFAULT_CLIENT_ID = '1577532743724572732';
// Where the "Get nymori" button on your status leads.
const GET_URL = 'https://github.com/fadedrreality/Cloudwave/releases/latest';

const events = new EventEmitter();
const RETRY_MS = 15000;
const MIN_PUSH_GAP_MS = 2500; // Discord rate-limits presence updates

let cfg = {};
let client = null;
let state = 'disabled'; // disabled | no-client-id | connecting | connected | discord-not-running
let retryTimer = null;
let track = null;
let lastPushed = null; // { key, start }
let lastPushAt = 0;
let pushTimer = null;

const clientIdFor = (c) => (c.clientId || DEFAULT_CLIENT_ID || '').trim();

function setState(s) {
  if (s === state) return;
  state = s;
  events.emit('status', s);
}

function configure(next) {
  const reconnect = next.enabled !== cfg.enabled || clientIdFor(next) !== clientIdFor(cfg);
  cfg = { ...next };
  if (!reconnect) return schedulePush(true);
  disconnect();
  if (!cfg.enabled) return setState('disabled');
  if (!/^\d{15,22}$/.test(clientIdFor(cfg))) return setState('no-client-id');
  connect();
}

async function connect() {
  clearTimeout(retryTimer);
  setState('connecting');
  const c = new DiscordIPC(clientIdFor(cfg));
  client = c;
  c.on('close', () => {
    if (client !== c) return;
    client = null;
    setState('discord-not-running');
    scheduleRetry();
  });
  try {
    await c.connect();
    if (client !== c) return c.close();
    setState('connected');
    lastPushed = null;
    schedulePush(true);
  } catch {
    if (client !== c) return;
    client = null;
    c.close();
    setState('discord-not-running');
    scheduleRetry();
  }
}

function scheduleRetry() {
  clearTimeout(retryTimer);
  if (!cfg.enabled) return;
  retryTimer = setTimeout(() => {
    disconnect();
    if (cfg.enabled) connect();
  }, RETRY_MS);
}

function disconnect() {
  clearTimeout(retryTimer);
  clearTimeout(pushTimer);
  const c = client;
  client = null;
  lastPushed = null;
  if (!c) return;
  c.removeAllListeners();
  c.clearActivity()
    .catch(() => {})
    .finally(() => c.close());
}

function update(np) {
  track = np;
  schedulePush(false);
}

function schedulePush(force) {
  if (state !== 'connected') return;
  if (force) lastPushed = null;
  clearTimeout(pushTimer);
  const wait = Math.max(0, MIN_PUSH_GAP_MS - (Date.now() - lastPushAt));
  pushTimer = setTimeout(push, wait);
}

const clip = (s, n = 128) => {
  s = String(s || '').trim();
  if (s.length < 2) s = s.padEnd(2, ' '); // Discord wants 2..128 chars
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
};

function buildActivity(np) {
  const a = {
    type: 2, // "Listening to"
    status_display_type: 2, // member list shows the track title rather than the app name
    details: clip(np.title),
    state: clip(np.artist ? `by ${np.artist}` : 'SoundCloud'),
    instance: false,
  };
  // Track artwork, or the app's "logo" art asset (uploaded in the Discord developer portal).
  a.assets = { large_image: np.artwork || 'logo', large_text: clip(np.title) };
  if (np.playing && np.duration > 0) {
    const start = Date.now() - np.position * 1000;
    a.timestamps = { start, end: start + np.duration * 1000 };
  } else if (!np.playing) {
    a.state = clip(`Paused · ${a.state}`);
  }
  a.buttons = [];
  if (cfg.showButton && /^https:\/\/soundcloud\.com\//.test(np.url || '')) {
    a.buttons.push({ label: 'Listen on SoundCloud', url: np.url });
  }
  a.buttons.push({ label: 'Get nymori', url: GET_URL });
  return a;
}

async function push() {
  if (!client || state !== 'connected') return;
  const np = track;
  const hide = !np || !np.title || (!np.playing && !cfg.showPaused);

  if (hide) {
    if (lastPushed?.key === 'clear') return;
    lastPushed = { key: 'clear' };
    lastPushAt = Date.now();
    return client.clearActivity().catch(() => {});
  }

  const activity = buildActivity(np);
  const key = JSON.stringify({ t: np.title, a: np.artist, p: np.playing, b: !!activity.buttons });
  const start = activity.timestamps?.start;
  // Skip the update unless the track/state changed or the progress bar drifted (seek).
  const drift = start && lastPushed?.start ? Math.abs(start - lastPushed.start) : 0;
  if (lastPushed?.key === key && drift < 3000) return;

  lastPushed = { key, start };
  lastPushAt = Date.now();
  try {
    await client.setActivity(activity);
  } catch (e) {
    console.error('[rpc] SET_ACTIVITY failed:', e.message);
  }
}

function shutdown() {
  cfg.enabled = false;
  disconnect();
}

module.exports = {
  configure,
  update,
  shutdown,
  status: () => state,
  hasDefaultId: () => /^\d{15,22}$/.test(DEFAULT_CLIENT_ID),
  on: (ev, fn) => events.on(ev, fn),
};
