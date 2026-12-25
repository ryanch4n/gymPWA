// Pages and sheets that open on top of the tabs, tied to the browser's history so the back gesture always closes the
// thing on top and never anything underneath it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

// Where the browser can do it, the live workout and its "in progress" banner are one element changing shape: the
// browser pictures the screen before and after and moves each shared piece from one place to the other.
const MORPHS = new Set(['workout']);
const canMorph = () => typeof document.startViewTransition === 'function' && !matchMedia('(prefers-reduced-motion: reduce)').matches;
const morph = change => {
  try { document.startViewTransition(() => flushSync(change)); } catch (e) { change(); }
};

const LEAVE_MS = 280;

export function useLayers(onOpen) {
  const [layers, setLayers] = useState([]);
  const live = useRef([]);          // the open layers, without the ones animating out
  const guards = useRef({});        // key -> function to call instead of closing (unsaved changes)
  const seq = useRef(0);
  const ours = useRef(null);        // { then } while a close we asked for is on its way through history

  const open = useCallback((type, params = {}) => {
    onOpen();
    const layer = { key: ++seq.current, type, params, from: document.activeElement };
    live.current = [...live.current, layer];
    const add = () => setLayers(l => [...l, layer]);
    if (MORPHS.has(type) && canMorph()) morph(add); else add();
    history.pushState({ depth: live.current.length }, '');
  }, []);

  // Close the top `n` layers, then run `then` (which may open another).
  const close = useCallback((n = 1, then = null) => {
    if (ours.current) return;
    const depth = Math.min(n, live.current.length);
    if (!depth) { if (then) then(); return; }
    ours.current = { then };
    history.go(-depth);
  }, []);

  const patch = useCallback(fn => {
    live.current = live.current.map(fn);
    setLayers(l => l.map(fn));
  }, []);

  const guard = useCallback((key, fn) => { if (fn) guards.current[key] = fn; else delete guards.current[key]; }, []);

  useEffect(() => {
    history.replaceState({ depth: 0 }, '');
    const onPop = e => {
      const depth = (e.state && e.state.depth) || 0;
      const request = ours.current;
      ours.current = null;
      const current = live.current;
      if (depth >= current.length) { if (depth > current.length) history.go(current.length - depth); return; }
      const top = current[current.length - 1];
      if (!request && guards.current[top.key]) {
        history.pushState({ depth: current.length }, '');
        guards.current[top.key]();
        return;
      }
      const gone = current.slice(depth);
      live.current = current.slice(0, depth);
      gone.forEach(l => { delete guards.current[l.key]; });
      const keys = new Set(gone.map(l => l.key));
      if (request && gone.some(l => MORPHS.has(l.type)) && canMorph()) morph(() => setLayers(ls => ls.filter(l => !keys.has(l.key))));
      else if (request) { // a button closed it, so animate; after a back gesture the page has already slid away
        setLayers(ls => ls.map(l => (keys.has(l.key) ? { ...l, leaving: true } : l)));
        setTimeout(() => setLayers(ls => ls.filter(l => !keys.has(l.key))), LEAVE_MS);
      } else setLayers(ls => ls.filter(l => !keys.has(l.key)));
      const back = gone[0].from;
      if (back && back.isConnected && back !== document.body) setTimeout(() => back.focus({ preventScroll: true }), 0);
      if (request && request.then) request.then();
    };
    const onKey = e => { if (e.key === 'Escape' && live.current.length && !ours.current) history.back(); };
    window.addEventListener('popstate', onPop);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('popstate', onPop); window.removeEventListener('keydown', onKey); };
  }, []);

  return { layers, open, close, patch, guard, depth: () => live.current.length, top: () => live.current[live.current.length - 1], isOpen: type => live.current.some(l => l.type === type) };
}

export function Layer({ layer, up, sheet, covered, children }) {
  const ref = useRef(null);
  useEffect(() => { ref.current.focus({ preventScroll: true }); }, []);
  return (
    <div ref={ref} tabIndex={-1} className={`layer${up ? ' up' : ''}${layer.leaving ? ' leaving' : ''}`} role={sheet ? 'dialog' : undefined} aria-modal={sheet || undefined}
      inert={covered || layer.leaving ? '' : undefined}>
      {children}
    </div>
  );
}
