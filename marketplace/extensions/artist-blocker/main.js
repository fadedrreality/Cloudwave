// Skips tracks by artists you've blocked. Works for autoplay, playlists and stations.
let blocked = cloudwave.storage.get('artists', []); // [{ name, url }]
const key = (a) => String(a || '').trim().toLowerCase();
const isBlocked = (t) => t && blocked.some((b) => key(b.name) === key(t.artist) || (b.url && b.url === t.artistUrl));
let render = null;

function save() {
  cloudwave.storage.set('artists', blocked);
  render?.();
}

function blockCurrent() {
  const t = cloudwave.player.getState();
  if (!t?.artist) return cloudwave.toast('Nothing is playing');
  if (!isBlocked(t)) {
    blocked.push({ name: t.artist, url: t.artistUrl || '' });
    save();
  }
  cloudwave.toast(`Blocked ${t.artist}. Skipping…`);
  cloudwave.player.next();
}

let lastSkip = 0;
cloudwave.on('track', (t) => {
  if (!isBlocked(t) || Date.now() - lastSkip < 1500) return;
  lastSkip = Date.now();
  cloudwave.toast(`Skipped ${t.artist} (blocked)`);
  setTimeout(() => cloudwave.player.next(), 300);
});

if (cloudwave.registerShortcut) {
  cloudwave.registerShortcut({ id: 'block', title: 'Block the current artist', keys: 'Ctrl+Shift+B', run: blockCurrent });
} else {
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      blockCurrent();
    }
  });
}

cloudwave.addStyle(`
  .cw-ab { max-width:640px; } .cw-ab h1 { font-size:28px; margin:0 0 4px; }
  .cw-ab p { color:var(--font-secondary-color,#999); margin:0 0 20px; }
  .cw-ab .row { display:flex; align-items:center; justify-content:space-between; padding:10px 14px; border-radius:10px; background:var(--background-highlight-color,#222); margin-bottom:6px; }
  .cw-ab button { font:inherit; padding:7px 14px; border-radius:999px; border:1px solid var(--cw-border,#444); background:transparent; color:inherit; cursor:pointer; }
  .cw-ab button.main { background:var(--cw-accent,#f50); color:var(--cw-accent-text,#fff); border-color:transparent; margin-bottom:20px; }
`);
cloudwave.registerPage({
  title: 'Blocked',
  icon: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20M4 12a8 8 0 0 1 12.9-6.3L5.7 16.9A8 8 0 0 1 4 12m8 8a8 8 0 0 1-4.9-1.7L18.3 7.1A8 8 0 0 1 12 20',
  render(root) {
    root.innerHTML = `<div class="cw-ab"><h1>Blocked artists</h1>
      <p>Tracks by these artists are skipped. Ctrl+Shift+B blocks the current artist.</p>
      <button class="main">Block the current artist</button><div class="list"></div></div>`;
    root.querySelector('.main').onclick = blockCurrent;
    const list = root.querySelector('.list');
    render = () => {
      if (!list.isConnected) return (render = null);
      list.replaceChildren();
      if (!blocked.length) list.textContent = 'No one blocked yet.';
      blocked.forEach((b, i) => {
        const row = document.createElement('div');
        row.className = 'row';
        const name = document.createElement('span');
        name.textContent = b.name;
        const un = document.createElement('button');
        un.textContent = 'Unblock';
        un.onclick = () => { blocked.splice(i, 1); save(); };
        row.append(name, un);
        list.appendChild(row);
      });
    };
    render();
  },
});
