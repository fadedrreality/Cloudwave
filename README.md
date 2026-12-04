<img src="assets/icon-256.png" width="96" alt="">

# nymori

A desktop SoundCloud app for Windows with themes, extensions and Discord status.

Download the installer from [Releases](https://github.com/fadedrreality/Cloudwave/releases/latest). It updates itself.

## Features

- Themes and layouts, with a button to swap between nymori's and SoundCloud's interface
- Its own Home, Search and Library pages, with list or grid view
- Equalizer, 1% volume steps, custom shortcuts
- Extensions: lyrics, stats, speed & pitch, artist blocker, music videos and more
- Discord "Listening to" status
- Optional account (Discord sign-in) for backups, a profile and friends
- Plays protected (DRM) tracks

Not affiliated with SoundCloud.

## Build it yourself

```
npm install
npm start          # run
npm run dist       # build the installer into dist/
```

Protected tracks need castlabs' Electron (already in package.json) and a VMP signature:

```
python -m pip install --upgrade castlabs-evs
python -m castlabs_evs.account signup     # once
npm run sign                              # after every Electron install/update
```

To release: bump the version in `package.json`, set `GH_TOKEN` in your terminal, run `npm run release`.

## Project layout

| Path | What it is |
|---|---|
| `src/main.js` | The window, settings, updates |
| `src/preload-sc.js` | Runs in SoundCloud's page: reads the player, runs extensions |
| `src/shell/` | The Dock/Float/Panel interface and nymori's own pages |
| `src/rpc.js` | Discord status |
| `src/ui/` | Title bar and settings |
| `themes/`, `extensions/`, `marketplace/` | Built-in themes and extensions |
| `server/` | Account server (Cloudflare Worker) |

Your SoundCloud login is kept encrypted with Windows (DPAPI), not in the plain cookie file.

## Themes

A theme is one `.css` file in `%APPDATA%/cloudwave/themes`:

```css
/**
 * @name My Theme
 * @layout float
 */
:root { --cw-bg:#111; --cw-surface:#181818; --cw-text:#eee; --cw-muted:#999; --cw-accent:#f50; }
```

`@layout` can be `classic`, `dock`, `float` or `panel`. To recolor SoundCloud's own pages, override
its variables on `html.cw-sc body.theme-dark` (`--background-surface-color`, `--special-color`...).

## Extensions

A folder in `%APPDATA%/cloudwave/extensions` with a `manifest.json` and a `main.js`:

```json
{ "id": "my-ext", "name": "My Extension", "version": "1.0.0", "main": "main.js" }
```

```js
cloudwave.on('track', (t) => cloudwave.toast(`Now playing ${t.title}`));
cloudwave.player.next();
cloudwave.storage.set('key', 'value');
cloudwave.registerPage({ title: 'My Page', render(el) { el.textContent = 'Hi'; } });
cloudwave.registerShortcut({ id: 'hi', title: 'Say hi', keys: 'Ctrl+Shift+H', run() {} });
```

See `extensions/lyrics` and `extensions/stats` for full examples. Extensions run inside SoundCloud
with your login, so only install ones you trust.

## Account server

In `server/`: `npm install`, `npx wrangler login`, create a D1 database named `cloudwave`, run
`npm run db:init`, add the secrets `DISCORD_CLIENT_SECRET` and `YOUTUBE_API_KEY` with
`npx wrangler secret put`, then `npm run deploy`. Put the server address in `package.json`
(`cloudwave.apiUrl`) and add `<address>/auth/callback` as a redirect in Discord's developer portal.
