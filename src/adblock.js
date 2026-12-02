// Built-in ad blocker: Ghostery's engine with uBlock/EasyList-style ad lists,
// plus a few rules aimed at SoundCloud's audio and display ads.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { ElectronBlocker } = require('@ghostery/adblocker-electron');

const EXTRA_FILTERS = [
  '||adswizz.com^',
  '||doubleclick.net^',
  '||googlesyndication.com^',
  '||imasdk.googleapis.com^',
  '||promoted.soundcloud.com^',
];

let blocker = null;
let loading = null;
const enabledSessions = new Set();
let blockedCount = 0;

function load() {
  if (blocker) return Promise.resolve(blocker);
  if (!loading) {
    const cache = path.join(app.getPath('userData'), 'adblock-engine.bin');
    loading = ElectronBlocker.fromPrebuiltAdsAndTracking(fetch, {
      path: cache,
      read: fs.promises.readFile,
      write: fs.promises.writeFile,
    })
      .then((b) => {
        try {
          b.updateFromDiff({ added: EXTRA_FILTERS });
        } catch (e) {
          console.warn('[adblock] could not add SoundCloud rules:', e.message);
        }
        b.on('request-blocked', () => blockedCount++);
        blocker = b;
        return b;
      })
      .catch((e) => {
        loading = null;
        throw e;
      });
  }
  return loading;
}

async function setEnabled(session, on) {
  try {
    const b = await load();
    if (on && !enabledSessions.has(session)) {
      b.enableBlockingInSession(session);
      enabledSessions.add(session);
    } else if (!on && enabledSessions.has(session)) {
      b.disableBlockingInSession(session);
      enabledSessions.delete(session);
    }
  } catch (e) {
    console.error('[adblock] failed to load filter lists:', e.message || e);
  }
}

module.exports = { setEnabled, blocked: () => blockedCount };
