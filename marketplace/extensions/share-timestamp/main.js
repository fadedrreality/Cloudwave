// SoundCloud links accept #t=1:23 to start at a time.
const fmt = (s) => {
  s = Math.floor(s || 0);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

async function copyLink() {
  const t = cloudwave.player.getState();
  if (!t?.url) return cloudwave.toast('Nothing is playing');
  const link = `${t.url}#t=${fmt(t.position)}`;
  try {
    await navigator.clipboard.writeText(link);
    cloudwave.toast(`Copied link at ${fmt(t.position)}`);
  } catch {
    cloudwave.toast(link, 6000);
  }
}

if (cloudwave.registerShortcut) {
  cloudwave.registerShortcut({ id: 'copy', title: 'Copy a link at the current time', keys: 'Ctrl+Shift+C', run: copyLink });
} else {
  window.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'c')) return;
    e.preventDefault();
    copyLink();
  });
}
