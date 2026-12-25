// The app-wide context and the small pieces every screen is made of.
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { ICON_PATHS } from '../icons.js';
import { CATEGORIES } from '../data.js';
import { STATUS_LABEL, verdictKey } from '../progress.js';

const AppContext = createContext(null);
export const AppProvider = AppContext.Provider;
export const useApp = () => useContext(AppContext);

export function Icon({ name, size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICON_PATHS[name] || '' }} />
  );
}

export function IconButton({ icon, label, onClick, size }) {
  return <button className="icon-btn" aria-label={label} onClick={onClick}><Icon name={icon} size={size} /></button>;
}

export function Swatch({ catId, size = 36 }) {
  const cat = CATEGORIES.find(c => c.id === catId);
  return (
    <span className="swatch" style={{ width: size, height: size, borderRadius: size * 0.3, background: cat ? cat.color : 'var(--cat-cardio)' }}>
      <Icon name={cat ? cat.iconName : 'activity'} size={Math.round(size * 0.55)} />
    </span>
  );
}

const VERDICT_ICON = { level: 'level', up: 'arrow-up', same: 'minus', down: 'arrow-down', first: 'circle-check' };

// "Up, Set 3 +1": the verdict in words, with the reason. An icon and a word carry it, never colour alone.
export function Verdict({ point, detail = true }) {
  if (!point) return null;
  const key = verdictKey(point);
  return (
    <span className={`verdict t-${key}`}>
      <Icon name={VERDICT_ICON[key]} />
      <span>{STATUS_LABEL[key]}{detail && point.detail ? <em>, {point.detail}</em> : null}</span>
    </span>
  );
}

export function Page({ title, onBack, right, children, footer, backIcon = 'chevron-left', backLabel = 'Back', sub }) {
  return (
    <div className="page">
      <div className={`bar${onBack ? ' back' : ''}`}>
        {onBack && <IconButton icon={backIcon} label={backLabel} onClick={onBack} />}
        <div className="grow" style={{ flex: 1, minWidth: 0 }}>
          <h1 className="clip">{title}</h1>
          {sub && <div className="small muted">{sub}</div>}
        </div>
        {right}
      </div>
      <div className="scroll">{children}</div>
      {footer}
    </div>
  );
}

export function Sheet({ title, children, footer, tall = false, onClose }) {
  const { close } = useApp();
  const dismiss = onClose || (() => close());
  return (
    <>
      <div className="scrim" onClick={dismiss} />
      <div className={`sheet${tall ? ' tall' : ''}`}>
        <header>
          <h2>{title}</h2>
          <IconButton icon="x" label="Close" onClick={dismiss} />
        </header>
        <div className="body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </>
  );
}

// A question with one way forward. Cancelling is always the close button, the backdrop or a swipe back.
export function ConfirmSheet({ title, message, confirm, danger, onConfirm, cancel = 'Cancel' }) {
  const { close } = useApp();
  return (
    <Sheet title={title} footer={<>
      <button className="btn" onClick={() => close()}>{cancel}</button>
      <button className={`btn ${danger ? 'danger' : 'primary'}`} onClick={() => close(1, onConfirm)}>{confirm}</button>
    </>}>
      <p className="muted" style={{ paddingBottom: 12 }}>{message}</p>
    </Sheet>
  );
}

export function MenuSheet({ title, items, top = null }) {
  const { close } = useApp();
  return (
    <Sheet title={title}>
      {top}
      <ul className="menu" style={{ margin: '0 -20px' }}>
        {items.filter(Boolean).map(item => (
          <li key={item.label}>
            <button className={`row${item.danger ? ' danger' : ''}`} onClick={() => close(1, item.onClick)} disabled={item.disabled}>
              <Icon name={item.icon} size={20} />
              <span>{item.label}{item.note && <small>{item.note}</small>}</span>
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

export function Segmented({ label, options, value, onChange, className = '' }) {
  return (
    <div className={`seg ${className}`} role="radiogroup" aria-label={label}>
      {options.map(o => (
        <button key={String(o.value)} role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Switch({ label, checked, onChange }) {
  return <button className="switch" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}><i /></button>;
}

// − value + with a field in the middle to type into. `onStep` decides what a press means, so weights can follow the
// machine's own stack.
export function Stepper({ label, note = null, value, onChange, onStep, decimal = false, format = String }) {
  const [draft, setDraft] = useState(null);
  const shown = draft != null ? draft : format(value);
  return (
    <div className={`stepper${shown.length > 4 ? ' long' : ''}`}>
      <span className="label"><span aria-hidden="true">{label}</span>{note}</span>
      <div className="value">
        <button aria-label={`Less ${label.toLowerCase()}`} onClick={() => { setDraft(null); onStep(-1); }}><Icon name="minus" /></button>
        <input
          type="text" inputMode={decimal ? 'decimal' : 'numeric'} aria-label={label} value={shown} autoComplete="off"
          onFocus={e => { setDraft(format(value)); const el = e.target; setTimeout(() => el.select(), 0); }}
          onChange={e => {
            const text = e.target.value.replace(',', '.').replace(decimal ? /[^\d.]/g : /\D/g, '');
            setDraft(text);
            onChange(Math.min(9999, parseFloat(text) || 0));
          }}
          onBlur={() => setDraft(null)}
          onKeyDown={e => { if (e.key === 'Enter') e.target.blur(); }}
        />
        <button aria-label={`More ${label.toLowerCase()}`} onClick={() => { setDraft(null); onStep(1); }}><Icon name="plus" /></button>
      </div>
    </div>
  );
}

export function Search({ value, onChange, placeholder, autoFocus }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!autoFocus) return undefined;
    const t = setTimeout(() => ref.current && ref.current.focus(), 320); // after the sheet has arrived, or iOS drops the frame
    return () => clearTimeout(t);
  }, []);
  return <input ref={ref} type="search" aria-label={placeholder} placeholder={placeholder} value={value} autoCapitalize="words" autoCorrect="off"
    onChange={e => onChange(e.target.value)} />;
}

export function Empty({ title, children }) {
  return <div className="empty"><h3>{title}</h3>{children}</div>;
}

// Re-render on a beat while `on` is true.
export function useTick(ms, on = true) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return undefined;
    const id = setInterval(() => tick(n => n + 1), ms);
    return () => clearInterval(id);
  }, [ms, on]);
}

export function formatClock(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60));
  return `${h ? `${h}:${mm.padStart(2, '0')}` : mm}:${String(s % 60).padStart(2, '0')}`;
}

export const count = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
