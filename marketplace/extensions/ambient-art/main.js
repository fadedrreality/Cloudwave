// A fixed layer behind SoundCloud's content showing the blurred cover art.
const glow = document.createElement('div');
glow.id = 'cw-ambient';
document.body.prepend(glow);
cloudwave.addStyle(`
  #cw-ambient { position:fixed; inset:-80px; z-index:0; pointer-events:none; background-size:cover; background-position:center;
    filter:blur(90px) saturate(1.6); opacity:0; transition:opacity 1.2s ease, background-image 1.2s ease; }
  #cw-ambient.on { opacity:var(--cw-ambient-strength,.28); }
  #app { position:relative; z-index:1; }
  html.cw-sc body, html.cw-sc #app, html.cw-sc .l-container, html.cw-sc .l-main, html.cw-sc .l-sidebar-right,
  html.cw-sc .stream, html.cw-sc .lazyLoadingList, html.cw-sc .soundList__item, html.cw-sc .sound.streamContext,
  html.cw-sc .userMain, html.cw-sc .l-user-main, html.cw-sc .fullHero, html.cw-sc .listenNetworkSidebar { background-color:transparent !important; }
`);
let current = '';
function update(t) {
  const art = t?.artwork ? t.artwork.replace(/-t\d+x\d+\./, '-t200x200.') : '';
  if (art === current) return;
  current = art;
  if (!art) return glow.classList.remove('on');
  const img = new Image();
  img.onload = () => {
    glow.style.backgroundImage = `url("${art}")`;
    glow.classList.add('on');
  };
  img.src = art;
}
cloudwave.on('track', update);
update(cloudwave.player.getState());
