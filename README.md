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

`npm run dist` builds `dist/Cloudwave-Setup-<version>.exe`: a one-click installer (no admin, installs
to `%LOCALAPPDATA%\Programs\Cloudwave`, Start menu + desktop shortcuts). The build VMP-signs the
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

## Theme marketplace

Settings → Marketplace has three sources:

- **Gallery**: themes bundled with the app in `marketplace/`. They're generated from color
  palettes by `node scripts/build-themes.js`; add a palette there to add a theme.
- **Community**: public GitHub repos with the topic `cloudwave-theme` and a `theme.css` at the
  root (an optional `screenshot.png` becomes the preview). Publishing a theme = making such a repo.
- **Install from a link**: any `https://` link to a `.css` file.

Installed themes are copied into your themes folder; Remove deletes only that copy.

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
