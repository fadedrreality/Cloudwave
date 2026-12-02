// `cloudwave` is the extension API (see README). This runs inside the SoundCloud page.
let first = true;

cloudwave.on('track', (track) => {
  if (first) { first = false; return; } // don't notify for whatever was loaded at startup
  if (!track || document.hasFocus()) return; // only notify when you're in another app
  new Notification(track.title, {
    body: track.artist,
    icon: track.artwork || undefined,
    silent: true,
  });
});
