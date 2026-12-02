// Listening stats, recorded locally while Cloudwave plays.
// A "play" counts once you've listened to 30 seconds of a track (or half of a short one).
const data = cloudwave.storage.get('data', { since: Date.now(), seconds: 0, tracks: {}, days: {} });
let current = null; // { key, listened, counted }
let lastTick = 0;
let dirty = false;

const dayKey = (d = new Date()) => d.toISOString().slice(0, 10);

function save() {
  if (!dirty) return;
  cloudwave.storage.set('data', data);
  dirty = false;
}
setInterval(save, 15000);
window.addEventListener('beforeunload', save);

cloudwave.on('track', (t) => {
  current = t ? { key: t.url || `${t.artist}|${t.title}`, listened: 0, counted: false } : null;
  if (t) {
    const rec = (data.tracks[current.key] ||= { title: t.title, artist: t.artist, artwork: t.artwork, url: t.url, plays: 0, seconds: 0 });
    rec.title = t.title;
    rec.artwork = t.artwork || rec.artwork;
  }
  lastTick = Date.now();
});

cloudwave.on('state', (s) => {
  const now = Date.now();
  const delta = Math.min(5, (now - lastTick) / 1000); // ignore gaps (sleep, reloads)
  lastTick = now;
  if (!s || !s.playing || !current) return;
  const rec = data.tracks[current.key];
  if (!rec) return;
  current.listened += delta;
  rec.seconds += delta;
  data.seconds += delta;
  data.days[dayKey()] = (data.days[dayKey()] || 0) + delta;
  const needed = s.duration ? Math.min(30, s.duration / 2) : 30;
  if (!current.counted && current.listened >= needed) {
    current.counted = true;
    rec.plays++;
    rec.lastPlayed = now;
  }
  dirty = true;
});

// ------------------------------------------------------------------ page

cloudwave.addStyle(`
  .cw-st h1 { font-size:28px; margin:0 0 4px; }
  .cw-st .sub { color:var(--font-secondary-color,#999); margin:0 0 24px; }
  .cw-st .tiles { display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:12px; margin-bottom:28px; }
  .cw-st .tile { background:var(--background-highlight-color,#303030); border-radius:12px; padding:16px 18px; }
  .cw-st .tile b { display:block; font-size:28px; margin-top:4px; }
  .cw-st .tile span { color:var(--font-secondary-color,#999); font-size:13px; }
  .cw-st .cols { display:grid; grid-template-columns:1fr 1fr; gap:28px; }
  @media (max-width: 900px) { .cw-st .cols { grid-template-columns:1fr; } }
  .cw-st h2 { font-size:18px; margin:0 0 10px; }
  .cw-st .row { display:grid; grid-template-columns:24px 44px 1fr auto; gap:12px; align-items:center; padding:6px 0; }
  .cw-st .row .n { color:var(--font-secondary-color,#999); text-align:right; }
  .cw-st .row img, .cw-st .row .ph { width:44px; height:44px; border-radius:6px; object-fit:cover; background:var(--background-highlight-color,#303030); }
  .cw-st .row .t { min-width:0; } .cw-st .row .t div { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .cw-st .row .t .a { color:var(--font-secondary-color,#999); font-size:13px; }
  .cw-st .row .v { color:var(--font-secondary-color,#999); font-size:13px; }
  .cw-st .bars { display:flex; gap:4px; align-items:flex-end; height:90px; margin:4px 0 28px; }
  .cw-st .bars div { flex:1; background:var(--special-color,#f50); border-radius:4px 4px 0 0; min-height:2px; opacity:.85; }
  .cw-st .reset { margin-top:28px; background:none; border:1px solid var(--background-highlight-color,#303030); color:var(--font-secondary-color,#999); padding:6px 12px; border-radius:6px; cursor:pointer; }
`);

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const fmtTime = (s) => (s >= 3600 ? `${(s / 3600).toFixed(1)} h` : `${Math.round(s / 60)} min`);

function row(i, img, title, artist, value) {
  const r = el('div', 'row');
  r.appendChild(el('div', 'n', String(i + 1)));
  if (img) {
    const im = el('img');
    im.src = img;
    r.appendChild(im);
  } else r.appendChild(el('div', 'ph'));
  const t = el('div', 't');
  t.append(el('div', null, title), el('div', 'a', artist || ''));
  r.append(t, el('div', 'v', value));
  return r;
}

function render(root) {
  save();
  root.replaceChildren();
  const box = el('div', 'cw-st');
  const tracks = Object.values(data.tracks);
  const plays = tracks.reduce((n, t) => n + t.plays, 0);

  const artists = {};
  for (const t of tracks) {
    const a = (artists[t.artist] ||= { name: t.artist, plays: 0, seconds: 0, artwork: t.artwork });
    a.plays += t.plays;
    a.seconds += t.seconds;
  }

  box.append(el('h1', null, 'Your listening'), el('p', 'sub', `Since ${new Date(data.since).toLocaleDateString()}, on this computer`));

  const tiles = el('div', 'tiles');
  for (const [label, value] of [
    ['Listening time', fmtTime(data.seconds)],
    ['Plays', String(plays)],
    ['Different tracks', String(tracks.filter((t) => t.plays).length)],
    ['Artists', String(Object.values(artists).filter((a) => a.plays).length)],
  ]) {
    const tile = el('div', 'tile');
    tile.append(el('span', null, label), el('b', null, value));
    tiles.appendChild(tile);
  }
  box.appendChild(tiles);

  // last 14 days
  box.appendChild(el('h2', null, 'Last 14 days'));
  const bars = el('div', 'bars');
  const days = [...Array(14)].map((_, i) => dayKey(new Date(Date.now() - (13 - i) * 86400000)));
  const max = Math.max(60, ...days.map((d) => data.days[d] || 0));
  for (const d of days) {
    const b = el('div');
    b.style.height = `${((data.days[d] || 0) / max) * 100}%`;
    b.title = `${d}: ${fmtTime(data.days[d] || 0)}`;
    bars.appendChild(b);
  }
  box.appendChild(bars);

  const cols = el('div', 'cols');
  const left = el('div');
  left.appendChild(el('h2', null, 'Top tracks'));
  tracks
    .filter((t) => t.plays)
    .sort((a, b) => b.plays - a.plays || b.seconds - a.seconds)
    .slice(0, 15)
    .forEach((t, i) => left.appendChild(row(i, t.artwork, t.title, t.artist, `${t.plays} plays`)));
  const right = el('div');
  right.appendChild(el('h2', null, 'Top artists'));
  Object.values(artists)
    .filter((a) => a.plays)
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, 15)
    .forEach((a, i) => right.appendChild(row(i, a.artwork, a.name, '', fmtTime(a.seconds))));
  if (!plays) left.appendChild(el('p', 'sub', 'Nothing yet. Play some music and come back!'));
  cols.append(left, right);
  box.appendChild(cols);

  const reset = el('button', 'reset', 'Reset stats');
  reset.onclick = () => {
    if (!confirm('Delete all listening stats?')) return;
    Object.assign(data, { since: Date.now(), seconds: 0, tracks: {}, days: {} });
    dirty = true;
    render(root);
  };
  box.appendChild(reset);
  root.appendChild(box);
}

cloudwave.registerPage({
  title: 'Stats',
  icon: 'M5 9.2h3V19H5zM10.6 5h2.8v14h-2.8zm5.6 8H19v6h-2.8z',
  render(root) {
    render(root);
    const timer = setInterval(() => render(root), 30000);
    return () => clearInterval(timer);
  },
});
