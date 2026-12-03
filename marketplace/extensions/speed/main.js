// Changes the playback speed of SoundCloud's audio. With "keep pitch" off, faster also means
// higher (nightcore) and slower means deeper (slowed).
const PRESETS = [
  { name: 'Slowed', rate: 0.8, pitch: false },
  { name: 'Normal', rate: 1, pitch: true },
  { name: 'Sped up', rate: 1.25, pitch: false },
  { name: 'Nightcore', rate: 1.35, pitch: false },
];
let rate = cloudwave.storage.get('rate', 1);
let keepPitch = cloudwave.storage.get('keepPitch', false);
const media = new Set();

function apply(el) {
  try {
    el.preservesPitch = keepPitch;
    if (Math.abs(el.playbackRate - rate) > 0.001) el.playbackRate = rate;
  } catch {}
}
function applyAll() {
  document.querySelectorAll('audio, video').forEach((el) => media.add(el));
  media.forEach(apply);
}

// SoundCloud's <audio> element usually isn't in the page, so catch it when it starts playing.
const origPlay = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function (...args) {
  media.add(this);
  apply(this);
  if (!this.__cwSpeed) {
    this.__cwSpeed = true;
    // SoundCloud resets the rate when it loads a new track.
    this.addEventListener('ratechange', () => apply(this));
    this.addEventListener('loadedmetadata', () => apply(this));
  }
  return origPlay.apply(this, args);
};

function set(r, pitch = keepPitch, quiet = false) {
  rate = Math.round(Math.min(2, Math.max(0.5, r)) * 100) / 100;
  keepPitch = pitch;
  cloudwave.storage.set('rate', rate);
  cloudwave.storage.set('keepPitch', keepPitch);
  applyAll();
  if (!quiet) cloudwave.toast(`Speed ${rate}×${keepPitch ? '' : rate === 1 ? '' : ' · pitch follows'}`);
  render?.();
}
applyAll();
// The player is paused before it's ever played, so make sure a reload keeps the rate too.
setInterval(applyAll, 2000);

// Shortcuts (changeable in Settings → Shortcuts on Cloudwave 0.2.2+).
if (cloudwave.registerShortcut) {
  cloudwave.registerShortcut({ id: 'faster', title: 'Speed up', keys: 'Ctrl+Shift+ArrowUp', run: () => set(rate + 0.05) });
  cloudwave.registerShortcut({ id: 'slower', title: 'Slow down', keys: 'Ctrl+Shift+ArrowDown', run: () => set(rate - 0.05) });
  cloudwave.registerShortcut({ id: 'reset', title: 'Reset speed', keys: 'Ctrl+Shift+0', run: () => set(1, true) });
} else {
  window.addEventListener('keydown', (e) => {
    if (!e.ctrlKey || !e.shiftKey) return;
    if (e.key === 'ArrowUp') set(rate + 0.05);
    else if (e.key === 'ArrowDown') set(rate - 0.05);
    else if (e.key === '0' || e.key === ')') set(1, true);
    else return;
    e.preventDefault();
  });
}

let render = null;
cloudwave.addStyle(`
  .cw-sp { max-width:560px; }
  .cw-sp h1 { font-size:28px; margin:0 0 4px; }
  .cw-sp p { color:var(--font-secondary-color,#999); margin:0 0 22px; }
  .cw-sp .big { font-size:56px; font-weight:800; letter-spacing:-.02em; margin-bottom:10px; }
  .cw-sp input[type=range] { width:100%; accent-color:var(--cw-accent,#f50); }
  .cw-sp .pre { display:flex; gap:8px; flex-wrap:wrap; margin:18px 0; }
  .cw-sp button { font:inherit; padding:8px 16px; border-radius:999px; border:1px solid var(--cw-border,#444); background:transparent; color:inherit; cursor:pointer; }
  .cw-sp button.on { background:var(--cw-accent,#f50); color:var(--cw-accent-text,#fff); border-color:transparent; }
  .cw-sp label { display:flex; gap:10px; align-items:center; cursor:pointer; }
`);
cloudwave.registerPage({
  title: 'Speed',
  icon: 'M13 6v12l8.5-6zM4 18l8.5-6L4 6z',
  render(root) {
    root.innerHTML = `<div class="cw-sp"><h1>Speed & Pitch</h1>
      <p>Ctrl+Shift+↑ / ↓ to nudge the speed, Ctrl+Shift+0 to reset (change them in Settings → Shortcuts).</p>
      <div class="big"></div><input type="range" min="0.5" max="2" step="0.05">
      <div class="pre"></div>
      <label><input type="checkbox"> Keep the original pitch</label></div>`;
    const big = root.querySelector('.big');
    const range = root.querySelector('input[type=range]');
    const box = root.querySelector('input[type=checkbox]');
    const pre = root.querySelector('.pre');
    for (const p of PRESETS) {
      const b = document.createElement('button');
      b.textContent = p.name;
      b.onclick = () => set(p.rate, p.pitch, true);
      b.dataset.rate = p.rate;
      pre.appendChild(b);
    }
    range.oninput = () => set(+range.value, keepPitch, true);
    box.onchange = () => set(rate, box.checked, true);
    render = () => {
      if (!big.isConnected) return (render = null);
      big.textContent = `${rate.toFixed(2)}×`;
      range.value = rate;
      box.checked = keepPitch;
      pre.querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.rate === rate));
    };
    render();
  },
});
