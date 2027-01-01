// No zoom and no iOS magnifier: not by pinching, double tapping or holding.
const TYPING = 'input, textarea, select';
const SURFACES = 'canvas, .stick, .pad, .cp-square, .cp-track';   // driven by pointer events
const element = (node) => (node.closest ? node : node.parentElement);
const typing = (e) => element(e.target)?.closest(TYPING);
const opts = { passive: false };

for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(type, (e) => e.preventDefault(), opts);
}
for (const type of ['dblclick', 'contextmenu', 'selectstart', 'dragstart']) {
  document.addEventListener(type, (e) => { if (!typing(e)) e.preventDefault(); }, opts);
}
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, opts);

let start = null;      // the current touch
let lastTap = -1000;
document.addEventListener('touchstart', (e) => {
  start = null;
  if (typing(e) || e.touches.length > 1) return;
  const t = element(e.target);
  const surface = !!t.closest(SURFACES);
  // A second tap in a row is what zooms and what opens the loupe, so it is
  // cancelled and its click is made by hand.
  const again = e.timeStamp - lastTap < 400;
  start = { t, x: e.touches[0].clientX, y: e.touches[0].clientY, at: e.timeStamp, by: surface ? 'surface' : again ? 'hand' : 'browser' };
  if (surface || again) e.preventDefault();
}, opts);

document.addEventListener('touchend', (e) => {
  if (!start) return;
  const end = e.changedTouches[0];
  const tap = Math.hypot(end.clientX - start.x, end.clientY - start.y) < 12 && e.timeStamp - start.at < 500;
  if (tap) lastTap = e.timeStamp;
  if (start.by === 'hand') {
    e.preventDefault();
    if (tap) start.t.closest('button, a, summary, label')?.click();
  }
  start = null;
}, opts);
