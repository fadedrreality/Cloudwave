# Cloudwave

A desktop SoundCloud client (Electron) with themes, extensions and Discord Rich Presence.

```
npm install
npm start          # run
npm run dist       # build a Windows installer into dist/
```

## How it's put together

| File | What it does |
|---|---|
| `src/main.js` | Frameless window with two views: our title bar and soundcloud.com. Injects themes/extensions, IPC. |
| `src/preload-sc.js` | Runs in the SoundCloud view. Reads the player bar (title, artist, artwork, progress), runs player commands, exposes the `cloudwave` extension API. |
| `src/preload-ui.js` | Whitelisted IPC bridge for the title bar & settings pages; applies the theme to them. |
| `src/rpc.js` | Discord Rich Presence ("Listening to …") with auto-reconnect and rate limiting. |
| `src/content.js` | Loads built-in + user themes and extensions. |
| `src/ui/` | Title bar and settings window. |
| `themes/`, `extensions/` | Built-in themes and sample extensions. |

User themes/extensions live in `%APPDATA%/cloudwave/themes` and `%APPDATA%/cloudwave/extensions`
(Settings → *Open folder*).

## Installing and updates

`npm run dist` builds `dist/Cloudwave-Setup-<version>.exe`: a short branded setup wizard
(Welcome → choose folder → install → Finish with "Start Cloudwave"). It installs just for the current
user (no admin) to `%LOCALAPPDATA%\Programs\Cloudwave` by default, with Start menu and desktop
shortcuts. Its pages and texts are in `build/installer.nsh`; its artwork is drawn from
`build/installer-art.html` by `node_modules/electron/dist/electron.exe scripts/render-installer.js`. The build VMP-signs the
packaged app for DRM (`scripts/vmp-sign.js`, needs castlabs-evs like `npm run sign`) and works around
Windows' 260-character path limit by building through a temporary drive letter (`scripts/build.js`).

Updates work like Discord's:
- On launch a small splash checks for a new version; if there is one it downloads it and restarts
  straight into it.
- While running it checks every 30 minutes; a downloaded update installs when you close Cloudwave,
  or right away from the green **Update ready** button in the top bar.

Updates are served from GitHub Releases (`build.publish` in package.json). The repository must be
public so installed copies can download without a token.

### Your login

Chromium keeps cookies in a plain database in the profile folder. Electron's cookie-encryption
fuse would fix that, but castlabs refuses to DRM-sign builds that have it. So `src/token-vault.js`
keeps the SoundCloud login (`oauth_token`) encrypted with Windows DPAPI in `session.bin` (only your
Windows account can decrypt it) and gives it to SoundCloud as an in-memory session cookie. When
SoundCloud sets a new token, it moves into the vault and the on-disk copy is deleted. Other
SoundCloud cookies (preferences, consent, tracking IDs) stay in the normal database.

### Releasing updates

1. Bump `"version"` in package.json (e.g. 0.1.0 → 0.1.1).
2. In PowerShell, with a GitHub token that can write to the repo's releases:
   ```powershell
   $env:GH_TOKEN = "<token>"   # set it in your terminal only; never commit it
   npm run release
   ```
   This builds, signs and uploads the installer, `latest.yml` and the blockmap as a release.
3. That's it: running copies show **Update ready** within 30 minutes, and anyone launching
   Cloudwave gets it on the splash.

## Discord Rich Presence

Cloudwave talks to the Discord desktop app directly over its local IPC pipe
(`src/discord-ipc.js`, no libraries). Discord only needs to be running.

The app shown after "Listening to" is a Discord application whose ID is built in as
`DEFAULT_CLIENT_ID` in `src/rpc.js`. To use your own instead, create one at
https://discord.com/developers/applications and paste its Application ID in Settings → Discord.

## Themes

A theme is one `.css` file:

```css
/**
 * @name My Theme
 * @description Short description
 * @swatch linear-gradient(135deg,#111,#f50)
 */
:root { --cw-bg:#111; --cw-surface:#181818; --cw-surface-2:#222; --cw-border:#333;
        --cw-text:#eee; --cw-muted:#999; --cw-accent:#f50; --cw-accent-text:#fff; }

/* SoundCloud overrides: always scope under html.cw-sc */
html.cw-sc .playbackTimeline__progressBar { background:#f50 !important; }
```

The cleanest way to recolor SoundCloud is to override its own design variables, which its
dark mode sets on `body.theme-dark`:

```css
html.cw-sc body.theme-dark {
  --background-surface-color: #0b0b12;  --surface-rgb: 11,11,18;      /* page background */
  --background-highlight-color: #1d1d2b; --highlight-rgb: 29,29,43;   /* cards, hovers */
  --font-primary-color: #fff;  --font-secondary-color: #999;          /* text */
  --special-color: #f50;  --font-special-color: #f50;                 /* accent */
  --link-color: #699fff;  --input-default-background-color: #303030;
}
```

Themes are dark-based by default; add `@scheme light` to the header for a light one.

## Layouts

Themes can replace SoundCloud's interface entirely. With a layout other than **Classic**, SoundCloud's
header and player bar are hidden and Cloudwave draws its own navigation, search, player, queue drawer
and full-screen "Now playing" view (`src/shell/`). SoundCloud still plays the audio underneath; the
shell drives it.

| Layout  | Arrangement                                          | Built-in theme |
|---------|------------------------------------------------------|----------------|
| Classic | Cloudwave title bar over SoundCloud's own UI         | Midnight, Ocean, Sakura |
| Dock    | Sidebar + top search + full-width player             | Graphite |
| Float   | Tabs in the top bar + floating glass player          | Aurora, Daylight |
| Panel   | Icon rail + big now-playing panel on the right       | Vinyl |

A theme picks its layout with `@layout dock|float|panel|classic` in its header. **Settings → Themes →
Layout** overrides it, so any colors work with any layout.

Shell knobs a theme can set on `:root`: `--cw-accent-2` (gradient partner of the accent),
`--cw-radius`, `--cw-glass`, `--cw-blur`, `--cw-font`. Deeper tweaks go through `::part()`:

```css
#cw-shell::part(player) { border-radius: 0; }
#cw-shell::part(nav-item) { font-weight: 500; }
/* parts: app, top, side, tabs, search, player, art, progress, nav-item, now-playing */
```

The content area's edges are CSS variables on `<html>` (`--cw-top`, `--cw-left`, `--cw-right`,
`--cw-bottom`), and `html.cw-layout-<name>` lets a theme style SoundCloud's pages per layout.

## Cloudwave's own pages

In the Dock, Float and Panel layouts, Home, Search and Library are drawn by Cloudwave
(`src/shell/views.js` + `views.css`, injected with the shell). The top bar keeps Home, Library
and Friends; extension pages (Lyrics, Stats...) sit in its More menu. Library is three
categories, Liked songs, Playlists and Albums, each with its own page (`/you/likes`,
`/you/sets`, `/you/albums`), a filter and a list/grid switch (remembered per page). The list
shows each track's genre, plays, likes and length, or a playlist's year, track count, likes and
total length. These details come from the track and playlist models SoundCloud already holds in
memory, so no extra requests are made; if they can't be found, the rows just show less. SoundCloud's page for the same
address stays loaded underneath, hidden: Cloudwave reads what it shows (shelves, results,
artwork), draws it its own way, and its play buttons press SoundCloud's, so playback, the queue
and autoplay are SoundCloud's own. SoundCloud's page is kept scrolled in step with Cloudwave's,
so artwork and further results load as you scroll. If a page can't be read (still loading, or
SoundCloud changed its markup), when a SoundCloud dialog or an extension page is open, or after
clicking "SoundCloud's version", SoundCloud's own page shows instead.

## Equalizer

Settings → Equalizer: 10 bands (32 Hz – 16 kHz, ±12 dB), a preamp, presets and a live response
curve. SoundCloud already plays through Web Audio, so `src/shell/eq.js` (installed by
`preload-sc.js` at document start, before SoundCloud's scripts run) catches SoundCloud's
connection to the speakers and inserts preamp → 10 peaking filters → limiter. Off means
bit-identical output (filters at 0 dB, limiter bypassed).

## Shortcuts

Settings → Shortcuts lists every shortcut: player (play/pause, next, previous, like, mute,
volume, shuffle, repeat), app (Settings, reload, back/forward, DevTools) and the ones
extensions register. Click one and press the new keys; Backspace turns it off, Esc cancels.
Player and extension shortcuts are handled in `preload-sc.js` by a capture listener that runs
before SoundCloud's own keyboard code, so SoundCloud's default keys (Space, L, M, Shift+arrows)
only do what Cloudwave says, and none of them fire while you type in a text field. App
shortcuts are handled in the main process (`before-input-event`). Definitions live in
`src/shortcuts.js`; only changes from the defaults are stored (`shortcuts` in settings.json).

## Marketplace

Settings → Marketplace has a **Themes** and an **Extensions** side, each with a Gallery and a
Community tab.

### Extensions

- **Gallery**: extensions bundled with the app in `marketplace/extensions/`:
  - Speed & Pitch: slowed, sped up or nightcore; Ctrl+Shift+↑/↓/0.
  - Artist Blocker: auto-skips blocked artists; Ctrl+Shift+B.
  - Share at Time: Ctrl+Shift+C copies a link that starts at your current position.
  - Hide Reposts: shows only new uploads in your feed.
  - Ambient Art: a blurred glow of the cover art behind the page.
  - Music Video: a Video page that plays the official music video of the current song (YouTube's
    player, with its own sound). SoundCloud pauses while it plays and continues after. The video
    is found by the Cloudwave server (`GET /video`), which searches YouTube once per song and
    caches the answer for everyone.
- **Community**: extensions published by Cloudwave users and approved in the review queue.
  Installing still asks for confirmation, because the code runs inside SoundCloud with access to
  your SoundCloud account. Installed copies get a `c-` id prefix, so a community extension can never
  replace a built-in or one of your own.
- **Publishing**: put your extension in your extensions folder, then press **Publish** on it in
  Settings → Extensions. This needs a Cloudwave account (below). Your published extensions and
  their review status are in Settings → Account.

Installed extensions are copied into your extensions folder; Remove deletes only that copy.

### Themes

- **Gallery**: themes bundled with the app in `marketplace/`. They're generated from color
  palettes by `node scripts/build-themes.js`; add a palette there to add a theme.
- **Community**: public GitHub repos with the topic `cloudwave-theme` and a `theme.css` at the
  root (an optional `screenshot.png` becomes the preview). Publishing a theme = making such a repo.
- **Install from a link**: any `https://` link to a `.css` file.

Installed themes are copied into your themes folder; Remove deletes only that copy.

## Cloudwave accounts

You sign in with Discord. Cloudwave gets your Discord name and avatar only: no password, email,
servers or messages. Behind it is Cloudwave's own small server (`server/`, a Cloudflare Worker
with a D1 database). With an account you can:

- **Back up** your settings, your own themes, and which marketplace extensions you use, by hand
  or automatically. Your SoundCloud login is never included.
- **Restore** that backup on another PC.
- **Publish** your extensions to the Community marketplace. Every new version waits in a
  **review queue** until an admin approves it. Users can report extensions; five reports hide one
  until it's reviewed again.

### Profiles and friends

**Friends** in the navigation opens Cloudwave's social view (`src/shell/social.js`; the main
process side is `src/social.js`):

- **Your profile**: Discord name and avatar, a bio, a banner (a preset gradient or one of your
  favorite songs' artwork), an accent color, up to 12 **favorite songs** (the ★ in the full-screen
  player adds the song that's playing) and **this month's stats** (plays, minutes, top tracks and
  artists). A play counts after 30 seconds of a track.
- **Friends**: find people by their Discord name, send a request, accept or decline. Friends see
  what each other is **listening to right now** and can press play to listen too.
- **Privacy**, in Edit profile: a private profile shows only your name and avatar to people who
  aren't your friends; "Share what I'm listening to" off sends nothing about what you play;
  monthly stats can be hidden. People can always find you by name to send a request.
- **Reports**: anyone can report a profile. Admins see them at `GET /admin/profile-reports` and
  can ban (`POST /admin/users/<id>/ban`), which hides that person everywhere.

Profiles only accept SoundCloud links and SoundCloud artwork (`i*.sndcdn.com`), so they can't link
anywhere else or load pictures from other hosts.

How sign-in works: the browser opens Discord, Discord sends it to the server, and the server sends
it on to a one-time address on your own PC (`http://127.0.0.1:<random port>`) where Cloudwave is
listening. Cloudwave then proves it started the sign-in (PKCE) and gets a session token, which is
encrypted with Windows (DPAPI) in `account.bin`. The server stores only a hash of that token.

### Running the server (whoever builds Cloudwave)

In `server/`:

1. `npm install`, then `npx wrangler login` (free Cloudflare account).
2. `npx wrangler d1 create cloudwave` and put the printed `database_id` in `wrangler.toml`.
3. `npm run db:init` creates the tables.
4. Discord Developer Portal → your application → OAuth2: copy (or reset) the **Client Secret** and
   run `npx wrangler secret put DISCORD_CLIENT_SECRET` to paste it. It's stored only in
   Cloudflare, never in this repo or the app.
5. `npm run deploy` prints your server address, for example `https://cloudwave-api.<you>.workers.dev`.
6. Discord Developer Portal → OAuth2 → Redirects: add `<server address>/auth/callback`.
7. Put the server address in the root `package.json`: `"cloudwave": { "apiUrl": "https://…" }`.
8. Sign in once, then put your Discord user id in `ADMIN_IDS` in `wrangler.toml` and deploy again,
   so you can review extensions (Settings → Account → Review queue).
9. For the Music Video extension: in Google Cloud Console create a project, enable **YouTube Data
   API v3**, create an API key (restrict it to that API), then `npx wrangler secret put
   YOUTUBE_API_KEY`. The free quota (10,000 units/day) covers about 100 new songs a day; every
   answer is cached, and new lookups are limited to 30 per hour per user.

## Extensions

A folder with `manifest.json`, plus optional `main` (JS) and `style` (CSS):

```json
{ "id": "my-ext", "name": "My Extension", "version": "1.0.0",
  "description": "…", "author": "you", "main": "main.js", "style": "style.css",
  "enabledByDefault": true }
```

`main.js` runs inside the SoundCloud page with `cloudwave` in scope:

```js
cloudwave.on('track', (t) => {})   // new track: { title, artist, url, artwork, playing, position, duration, liked }
cloudwave.on('play' | 'pause' | 'state', fn)   // returns an unsubscribe function
cloudwave.player.getState() / toggle() / play() / pause() / next() / prev() / like()
cloudwave.player.getVolume()       // { level, gain, muted }: what you hear (gain = level³); 'volume' event when it changes
cloudwave.storage.get(key, fallback) / set(key, value) / remove(key)   // per-extension
cloudwave.toast('Hello')
cloudwave.addStyle(css)            // returns a remove function
cloudwave.fetch(url, 'json'|'text')  // HTTPS GET via the app (SoundCloud's CSP blocks most hosts)
cloudwave.log(...)

// Custom pages (like Spicetify custom apps): a title-bar button opens a full page
cloudwave.registerPage({
  id: 'main',                       // optional, unique within your extension
  title: 'My Page',
  icon: 'M12 2L2 22h20z',           // optional 24x24 SVG path; otherwise the first letter
  render(container) {               // build your UI into `container`
    container.textContent = 'Hello!';
    return () => {};                // optional cleanup when the page closes
  },
});

// Keyboard shortcuts: listed in Settings → Shortcuts, where the user can change or disable them
cloudwave.registerShortcut({
  id: 'do-thing',                   // unique within your extension
  title: 'Do the thing',
  keys: 'Ctrl+Shift+D',             // default: Ctrl/Alt/Shift + a key (A–Z, 0–9, ArrowUp, Space, F5…), or '' for none
  run() {},
});                                 // returns an unregister function
```

See `extensions/lyrics` and `extensions/stats` for full examples.

Debug extensions with `F12` (they appear under `cloudwave-ext://` in Sources).

## Protected (DRM) tracks

Some tracks, mostly from major labels, are protected with Widevine and fail with
"can't play this track" on regular Electron. Use castlabs' Electron build, which includes Widevine:

```
npm install --save-dev "electron@https://github.com/castlabs/electron-releases#v44.10.1+wvcus"
```

The first launch downloads the Widevine component, which can take a few seconds.

SoundCloud's licence server also requires the app to be **VMP-signed** (otherwise you get
`403` from `license.media-streaming.soundcloud.cloud`). Signing is free with a castlabs EVS account:

```
python -m pip install --upgrade castlabs-evs
python -m castlabs_evs.account signup     # once
npm run sign                              # after every Electron install/update
```

`npm run sign` assumes Python 3.12 in its default install location; edit the script in package.json otherwise.

## Caveats

- SoundCloud has no public API for new apps, so this wraps the website and reads its player bar.
  If SoundCloud changes its markup, update the selectors in `SEL` at the top of `src/preload-sc.js`.
- Extensions run with the same access as the SoundCloud page (including your logged-in session). Only install ones you trust.
- Not affiliated with SoundCloud.
