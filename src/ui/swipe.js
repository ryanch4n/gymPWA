// Our own swipe-back from the left edge. The system's version slides two rounded pictures of the app past each other
// and shows the phone's own backdrop between their corners, which is white whenever the phone is in Light appearance.
// Taking the touch ourselves stops that gesture; the page then follows the finger over the live page beneath it.
const EDGE = 24;        // px from the left edge where a touch counts as a swipe
const SLOP = 10;        // movement before we decide between swipe and scroll

export function installEdgeSwipe() {
  let g = null;

  const topLayer = () => {
    const all = document.querySelectorAll('.layer:not(.leaving)');
    return all.length ? all[all.length - 1] : null;
  };
  const scrollerOf = el => {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      if (n.scrollHeight > n.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(n).overflowY)) return n;
    }
    return null;
  };
  const settle = (layer, to, then) => {
    layer.style.transition = 'transform .2s cubic-bezier(.2,.8,.2,1)';
    layer.style.transform = to;
    setTimeout(() => { then(); }, 210);
  };
  const clear = layer => { layer.style.transition = ''; layer.style.transform = ''; };

  window.addEventListener('touchstart', e => {
    g = null;
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    if (t.clientX > EDGE) return;
    const layer = topLayer();
    if (!layer) return;
    e.preventDefault();
    g = { layer, page: !layer.querySelector('.sheet'), x: t.clientX, y: t.clientY, lastY: t.clientY, dx: 0, at: e.timeStamp, mode: null, target: e.target, scroller: scrollerOf(e.target) };
  }, { passive: false, capture: true });

  window.addEventListener('touchmove', e => {
    if (!g) return;
    const t = e.touches[0];
    const dx = t.clientX - g.x, dy = t.clientY - g.y;
    if (!g.mode) {
      if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
      g.mode = dx > Math.abs(dy) && g.page ? 'drag' : 'scroll';
    }
    e.preventDefault();
    if (g.mode === 'drag') {
      g.dx = Math.max(0, dx);
      g.layer.style.transition = 'none';
      g.layer.style.transform = `translateX(${g.dx}px)`;
    } else if (g.scroller) {
      g.scroller.scrollTop -= t.clientY - g.lastY;   // we cancelled the touch, so scroll by hand
    }
    g.lastY = t.clientY;
  }, { passive: false, capture: true });

  const end = e => {
    const s = g; g = null;
    if (!s) return;
    if (!s.mode) {           // a plain tap in the edge strip: the cancelled touch makes no click, so send one
      if (e.type !== 'touchend') return;
      const el = document.elementFromPoint(s.x, s.y);
      if (!el) return;
      if (el.matches('input, textarea, select')) el.focus();
      el.click();
      return;
    }
    if (s.mode !== 'drag') return;
    const { layer } = s;
    const speed = s.dx / Math.max(1, e.timeStamp - s.at);
    const go = e.type === 'touchend' && (s.dx > window.innerWidth * 0.35 || (s.dx > 40 && speed > 0.5));
    if (!go) { settle(layer, 'translateX(0)', () => clear(layer)); return; }
    settle(layer, 'translateX(100%)', () => {
      history.back();
      // An unsaved-changes guard keeps the page open; bring it back if it is still there.
      setTimeout(() => { if (layer.isConnected) clear(layer); }, 80);
    });
  };
  window.addEventListener('touchend', end, { capture: true });
  window.addEventListener('touchcancel', end, { capture: true });
}
