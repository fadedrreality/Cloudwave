const STEPS = [15, 30, 60, 0]; // minutes, 0 = off
let idx = -1;
let timer = null;

function set(minutes) {
  clearTimeout(timer);
  timer = null;
  if (!minutes) return cloudwave.toast('Sleep timer off');
  timer = setTimeout(() => {
    cloudwave.player.pause();
    cloudwave.toast('Sleep timer: paused. Good night 🌙', 5000);
    idx = -1;
  }, minutes * 60 * 1000);
  cloudwave.toast(`Sleep timer: pausing in ${minutes} min`);
}

window.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 's') {
    e.preventDefault();
    idx = (idx + 1) % STEPS.length;
    set(STEPS[idx]);
  }
});
