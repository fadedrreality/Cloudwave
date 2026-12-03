// Lyrics page: looks the current track up on lrclib.net and highlights the current line.
const cache = new Map(); // track url -> { synced: [{t, text}] | null, plain: string | null }
// Matches someone marked as wrong ("Wrong lyrics?" in the full-screen player): track url ->
// [lrclib ids]. Those are skipped from then on, so the next best match shows instead.
const wrong = () => cloudwave.storage.get('wrong', {});

cloudwave.addStyle(`
  .cw-lyr-head { display:flex; gap:18px; align-items:center; margin-bottom:28px; }
  .cw-lyr-head img { width:84px; height:84px; border-radius:10px; object-fit:cover; background:var(--background-highlight-color,#303030); }
  .cw-lyr-head h1 { font-size:26px; margin:0 0 4px; }
  .cw-lyr-head p { margin:0; color:var(--font-secondary-color,#999); font-size:15px; }
  .cw-lyr-lines { font-size:26px; font-weight:700; line-height:1.55; }
  .cw-lyr-lines div { color:var(--font-secondary-color,#999); opacity:.55; transition:opacity .2s, color .2s, transform .2s; transform-origin:left; cursor:default; }
  .cw-lyr-lines div.past { opacity:.35; }
  .cw-lyr-lines div.now { color:var(--font-primary-color,#fff); opacity:1; transform:scale(1.02); }
  .cw-lyr-plain { white-space:pre-wrap; font-size:18px; line-height:1.7; color:var(--font-primary-color,#fff); }
  .cw-lyr-msg { color:var(--font-secondary-color,#999); font-size:16px; margin-top:40px; }
  .cw-lyr-note { display:inline-block; font-size:12px; color:var(--font-secondary-color,#999); background:var(--background-highlight-color,#303030); padding:4px 10px; border-radius:999px; margin-bottom:18px; }
`);

// SoundCloud titles are messy ("Artist - Title (Sped Up) [Free DL]"), so tidy them for search.
function cleanup(track) {
  let title = track.title;
  let artist = track.artist;
  const dash = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dash) {
    artist = dash[1];
    title = dash[2];
  }
  const strip = (s) =>
    s
      .replace(/\s*[([{][^)\]}]*(sped|slowed|remix|mix|edit|free|dl|prod|official|audio|video|lyrics|version|ver\.)[^)\]}]*[)\]}]/gi, '')
      .replace(/\s+(ft\.?|feat\.?|prod\.?)\s.+$/i, '')
      .trim();
  return { title: strip(title), artist: strip(artist.split(/,|&| x /i)[0]) };
}

// Titles that mean the audio runs at a different speed than the original.
const SPEED_EDIT = /\b(sped|speed\s*up|slowed|nightcore|daycore)\b/i;

function parseLrc(lrc) {
  const out = [];
  for (const line of lrc.split('\n')) {
    const m = line.match(/^\[(\d+):(\d+(?:\.\d+)?)\](.*)$/);
    if (m) out.push({ t: +m[1] * 60 + +m[2], text: m[3].trim() });
  }
  return out.length ? out : null;
}

async function lookup(track) {
  if (cache.has(track.url)) return cache.get(track.url);
  const { title, artist } = cleanup(track);
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const respeed = SPEED_EDIT.test(track.title);
  const a = norm(artist);

  // Score a result: matching artist (SoundCloud uploaders are often "DiRealShaggy",
  // "AkonVEVO" etc., so either name containing the other counts) and matching length.
  const score = (r) => {
    let s = 0;
    const names = [r.artistName || '', ...(r.artistName || '').split(/,|&|\bfeat\.?|\bft\.?/i)]
      .map(norm)
      .filter((n) => n.length > 2);
    if (a && names.some((n) => n.includes(a) || a.includes(n))) s += 3;
    if (respeed && track.duration && r.duration) {
      // Sped-up/slowed edits are shorter/longer than the original by design.
      const ratio = r.duration / track.duration;
      if (ratio < 0.6 || ratio > 1.6) s -= 2;
    } else if (track.duration && r.duration) {
      const diff = Math.abs(r.duration - track.duration);
      if (diff <= 3) s += 2;
      else if (diff <= 8) s += 1;
      else if (diff > 20) s -= 2;
    }
    if (r.syncedLyrics) s += 0.5;
    return s;
  };
  // Best result that's at least plausibly the same song (and not one marked wrong).
  const skip = new Set(wrong()[track.url] || []);
  const pick = (list, minScore) => {
    if (Array.isArray(list)) list = list.filter((r) => !skip.has(r.id));
    if (!Array.isArray(list) || !list.length) return null;
    const best = list.map((r) => [score(r), r]).sort((x, y) => y[0] - x[0])[0];
    return best[0] >= minScore ? best[1] : null;
  };
  const search = (params) => cloudwave.fetch(`https://lrclib.net/api/search?${new URLSearchParams(params)}`);

  let hit = null;
  try {
    hit = pick(await search({ track_name: title, artist_name: artist }), -Infinity);
    if (!hit) hit = pick(await search({ q: `${artist} ${title}` }), 1);
    // Uploader name didn't match anything: search by title and trust artist/length matching.
    if (!hit) hit = pick(await search({ track_name: title }), 2);
  } catch (e) {
    cloudwave.log('lookup failed', e);
    return { error: true };
  }
  // For sped-up/slowed edits, the lyrics run at the original's pace: scale the clock by
  // original length / this track's length (e.g. a 236s song sped up to 189s → ×1.25).
  let speed = 1;
  if (hit && respeed && hit.duration && track.duration) {
    const r = hit.duration / track.duration;
    if (r >= 0.6 && r <= 1.6 && Math.abs(r - 1) > 0.03) speed = Math.round(r * 100) / 100;
  }
  // A different cut of the song (extended mix, radio edit…) has the right words but the
  // wrong timing, so show those lyrics unsynced.
  const sameCut = respeed || !hit || !hit.duration || !track.duration || Math.abs(hit.duration - track.duration) <= 15;
  const result = hit
    ? { id: hit.id, synced: hit.syncedLyrics && sameCut ? parseLrc(hit.syncedLyrics) : null, plain: hit.plainLyrics || null, instrumental: !!hit.instrumental, speed }
    : { synced: null, plain: null, speed };
  cache.set(track.url, result);
  return result;
}

// Let the full-screen player show lyrics too (it has its own NetEase-style view).
// reportWrong: the lyrics shown for this track are for another song. Skip that match from now on
// and look again; returns { id: the wrong lrclib id, result: the new lookup }.
async function reportWrong(track) {
  const prev = cache.get(track.url) || (await lookup(track));
  const all = wrong();
  if (prev?.id) {
    all[track.url] = [...new Set([...(all[track.url] || []), prev.id])].slice(-20);
    // Keep the list from growing forever: only the most recent 500 tracks.
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - 500))) delete all[k];
    cloudwave.storage.set('wrong', all);
  }
  cache.delete(track.url);
  return { id: prev?.id || null, result: await lookup(track) };
}

cloudwave.provide?.('lyrics', { lookup: (track) => lookup(track), reportWrong: (track) => reportWrong(track) });

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

cloudwave.registerPage({
  title: 'Lyrics',
  icon: 'M3 5h12v2H3zm0 4h12v2H3zm0 4h8v2H3zm16-8v8.18A3 3 0 1 0 21 16V7h2V5z',
  render(root) {
    let shownUrl = null;
    let lines = [];
    let lineEls = [];
    let lastIdx = -1;
    let speed = 1;

    async function show(track) {
      root.replaceChildren();
      lines = [];
      lineEls = [];
      lastIdx = -1;
      speed = 1;
      shownUrl = track ? track.url : null;
      if (!track) return root.appendChild(el('div', 'cw-lyr-msg', 'Play something to see its lyrics.'));

      const head = el('div', 'cw-lyr-head');
      const img = el('img');
      if (track.artwork) img.src = track.artwork;
      const meta = el('div');
      meta.append(el('h1', null, track.title), el('p', null, track.artist));
      head.append(img, meta);
      root.appendChild(head);
      const body = el('div', null);
      body.appendChild(el('div', 'cw-lyr-msg', 'Looking for lyrics…'));
      root.appendChild(body);

      const res = await lookup(track);
      if (shownUrl !== track.url) return; // track changed while we were waiting
      body.replaceChildren();
      if (res.error) return body.appendChild(el('div', 'cw-lyr-msg', "Couldn't reach lrclib.net."));
      if (res.instrumental) return body.appendChild(el('div', 'cw-lyr-msg', 'Instrumental ♪'));
      if (res.synced) {
        lines = res.synced;
        speed = res.speed || 1;
        if (speed !== 1) {
          const kind = speed > 1 ? 'sped-up' : 'slowed';
          body.appendChild(el('div', 'cw-lyr-note', `Timing adjusted for this ${kind} version (×${speed})`));
        }
        const box = el('div', 'cw-lyr-lines');
        lineEls = lines.map((l) => box.appendChild(el('div', null, l.text || '♪')));
        body.appendChild(box);
        highlight(cloudwave.player.getState());
      } else if (res.plain) {
        body.appendChild(el('div', 'cw-lyr-plain', res.plain));
      } else {
        body.appendChild(el('div', 'cw-lyr-msg', 'No lyrics found for this track.'));
      }
    }

    function highlight(state) {
      if (!state || !lines.length) return;
      // Map this track's clock onto the original's; the player clock only ticks once a second.
      const pos = state.position * speed + 0.4;
      let idx = -1;
      for (let i = 0; i < lines.length && lines[i].t <= pos; i++) idx = i;
      if (idx === lastIdx) return;
      lineEls.forEach((e, i) => (e.className = i < idx ? 'past' : i === idx ? 'now' : ''));
      if (idx >= 0) lineEls[idx].scrollIntoView({ block: 'center', behavior: 'smooth' });
      lastIdx = idx;
    }

    show(cloudwave.player.getState());
    const offTrack = cloudwave.on('track', show);
    const offState = cloudwave.on('state', (s) => (s && s.url === shownUrl ? highlight(s) : null));
    return () => {
      offTrack();
      offState();
    };
  },
});
