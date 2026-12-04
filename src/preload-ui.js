// Preload for nymori's own pages (title bar, settings).
// Exposes a small whitelisted IPC bridge and keeps the active theme applied.
const { contextBridge, ipcRenderer } = require('electron');

const SEND = new Set([
  'win:minimize', 'win:maximize', 'win:close', 'nav', 'player:cmd', 'settings:open', 'open-external',
  'auth:open', 'auth:browser', 'auth:help', 'page:open', 'update:install', 'shortcuts:recording', 'app:checkUpdates', 'app:showInstall', 'app:showData', 'ui:swap',
]);
const INVOKE = new Set([
  'auth:setToken', 'auth:signOut', 'pages:get',
  'market:gallery', 'market:community', 'market:install', 'market:uninstall', 'rpc:info',
  'np:get', 'settings:get', 'settings:set', 'theme:css', 'rpc:status', 'layout:get', 'update:state',
  'audio:outputs', 'themes:list', 'extensions:list', 'folder:open', 'content:reload',
  'market:extGallery', 'market:extCommunity', 'market:extInstall', 'market:extUninstall',
  'account:get', 'account:signIn', 'account:cancel', 'account:reopen', 'account:signOut', 'account:backup',
  'account:restore', 'account:autoBackup', 'account:publish', 'account:myExtensions', 'account:unpublish',
  'account:report', 'account:queue', 'account:decide', 'account:viewExt', 'account:verify', 'shortcuts:list', 'app:info', 'app:uninstall',
]);
const EVENTS = new Set(['np', 'win:state', 'rpc:status', 'theme:changed', 'pages', 'update:state', 'account:state', 'settings:changed', 'shortcuts:list', 'shortcuts:key']);

contextBridge.exposeInMainWorld('cw', {
  send: (ch, ...args) => SEND.has(ch) && ipcRenderer.send(ch, ...args),
  invoke: (ch, ...args) => (INVOKE.has(ch) ? ipcRenderer.invoke(ch, ...args) : Promise.reject(new Error('blocked'))),
  on: (ch, fn) => {
    if (!EVENTS.has(ch)) return;
    ipcRenderer.on(ch, (_e, ...args) => fn(...args));
  },
});

function setThemeCss(css) {
  let el = document.getElementById('cw-theme');
  if (!el) {
    el = document.createElement('style');
    el.id = 'cw-theme';
    document.head.appendChild(el); // last in <head>, so it overrides base.css
  }
  el.textContent = css || '';
}

window.addEventListener('DOMContentLoaded', async () => {
  document.documentElement.classList.add('cw-chrome');
  setThemeCss(await ipcRenderer.invoke('theme:css'));
});
ipcRenderer.on('theme:changed', (_e, css) => setThemeCss(css));
