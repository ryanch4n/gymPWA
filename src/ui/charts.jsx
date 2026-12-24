// Set bars, the level sparkline and the lift chart.
import { useMemo, useRef, useState } from 'react';
import { setLevel, formatWeight, describeSets } from '../progress.js';
import { formatMonthDay } from '../data.js';
import { Segmented, Verdict } from './core.jsx';

// One column per set, coloured by how that set moved, so it reads at a glance on a phone:
//   green  — the set gained: the whole column is tinted, the reps it added are solid
//   red    — the set lost: tinted column, the reps it dropped solid above it
//   grey   — only a set that exactly matched last time
//   yellow — a cap on sets that reached the target
// Columns start a few reps below the lowest set instead of at zero, so one rep is a visible step.
// `goal` draws next time's plan the same way: reps to keep tinted, reps to add solid.
export function SetBars({ sets = [], last = [], rule, ladder, width = 9, height = 34, goal = null, label }) {
  const n = Math.max(sets.length, last.length, goal ? goal.length : 0);
  if (!n) return null;
  const gap = Math.max(3, Math.round(width / 3));
  const all = [...sets, ...last, ...(goal || [])].filter(s => s && s.reps > 0).map(s => Number(s.reps));
  const floor = Math.max(0, Math.min(rule.restart, ...all) - 3);
  const y = reps => height - Math.max(3, ((Math.min(reps, rule.target) - floor) / (rule.target - floor || 1)) * (height - 1));
  const describe = label || (goal ? `Plan: ${describeSets(goal)}` : sets.some(s => s && s.reps) ? `Sets: ${describeSets(sets.filter(Boolean))}` : `Last time: ${describeSets(last)}`);
  const r = Math.min(3, width / 3);
  const col = (x, top, fill, opacity = 1, key) => <rect key={key} x={x} y={top} width={width} height={height - top} rx={r} fill={fill} opacity={opacity} />;
  return (
    <svg className="bars" width={n * width + (n - 1) * gap} height={height} role="img" aria-label={describe}>
      {Array.from({ length: n }, (_, i) => {
        const x = i * (width + gap);
        const set = sets[i] && sets[i].reps > 0 ? sets[i] : null;
        const ref = last[i];
        if (goal && goal[i]) {
          const g = goal[i];
          const top = y(g.reps);
          if (g.kind === 'level') return col(x, top, 'var(--level-mark)', 1, i);
          const keep = ref && g.weight === ref.weight ? Math.min(ref.reps, g.reps) : g.reps;
          const adds = g.kind === 'up' && keep < g.reps;
          return (
            <g key={i}>
              {col(x, top, adds ? 'var(--up)' : 'var(--bar)', adds ? 0.4 : 1)}
              {adds && <rect x={x} y={top} width={width} height={Math.max(4, y(keep) - top)} rx={Math.min(r, 2)} fill="var(--up)" />}
              {!adds && g.reps >= rule.target && <rect x={x} y={0} width={width} height="4" rx="2" fill="var(--level-mark)" />}
            </g>
          );
        }
        if (!set) {
          return ref ? <rect key={i} x={x + 0.75} y={y(ref.reps) + 0.75} width={width - 1.5} height={height - y(ref.reps) - 1.5} rx={r} fill="none" stroke="var(--ghost)" strokeWidth="1.5" /> : <rect key={i} x={x} y={height - 2} width={width} height="2" fill="var(--ghost)" />;
        }
        const gained = ref ? setLevel(set, rule, ladder) - setLevel(ref, rule, ladder) : 0;
        const moved = ref && set.weight !== ref.weight;
        const top = y(set.reps);
        const from = ref && !moved ? y(ref.reps) : null;
        const tone = gained > 1e-6 ? 'var(--up)' : gained < -1e-6 ? 'var(--down-mark)' : 'var(--bar)';
        return (
          <g key={i}>
            {from != null && from < top - 0.1 && <rect x={x} y={from} width={width} height={Math.max(4, top - from - 1)} rx={Math.min(r, 2)} fill="var(--down-mark)" />}
            {col(x, top, tone, moved || !gained ? 1 : 0.4)}
            {from != null && from > top + 0.1 && <rect x={x} y={top} width={width} height={Math.max(4, from - top)} rx={Math.min(r, 2)} fill="var(--up)" />}
            {set.reps >= rule.target && <rect x={x} y={0} width={width} height="4" rx="2" fill="var(--level-mark)" />}
          </g>
        );
      })}
    </svg>
  );
}

const DOT_COLOR = p => (p.leveled ? 'var(--level-mark)' : p.status === 'up' ? 'var(--up)' : p.status === 'down' ? 'var(--down-mark)' : 'var(--bar)');

// Level over the last sessions, one dot each: green went up, red went down, grey held, yellow leveled up.
export function Spark({ points, width = 84, height = 28 }) {
  const shown = points.slice(-9);
  if (!shown.length) return <svg width={width} height={height} aria-hidden="true" />;
  const v = shown.map(p => p.level);
  const min = Math.min(...v);
  const span = Math.max(...v) - min || 1;
  const x = i => (shown.length === 1 ? width - 6 : 5 + (i / (shown.length - 1)) * (width - 10));
  const y = val => height - 5 - ((val - min) / span) * (height - 10);
  return (
    <svg width={width} height={height} aria-hidden="true">
      <path d={shown.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.level).toFixed(1)}`).join('')} fill="none" stroke="var(--ghost)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      {shown.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.level)} r="3" fill={DOT_COLOR(p)} />)}
    </svg>
  );
}

const RANGES = [{ value: 3, label: '3 mo' }, { value: 6, label: '6 mo' }, { value: 12, label: '1 yr' }, { value: 0, label: 'All' }];
const METRICS = {
  level: { label: 'Level', get: p => p.level, unit: 'lb', digits: 1 },
  e1rm: { label: 'Est. 1RM', get: p => p.e1rm, unit: 'lb', digits: 0 },
  volume: { label: 'Volume', get: p => p.volume, unit: 'lb', digits: 0 },
  reps: { label: 'Total reps', get: p => p.totalReps, unit: 'reps', digits: 0 }
};
const W = 340;
const H = 190;

function niceTicks(min, max) {
  const raw = (max - min || 1) / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) || raw;
  const ticks = [];
  for (let t = Math.floor(min / step) * step; t < max + step * 0.999; t += step) ticks.push(Math.round(t * 1000) / 1000);
  return ticks;
}

export function LiftChart({ history }) {
  const { points, bodyweight } = history;
  const [months, setMonths] = useState(3);
  const [metric, setMetric] = useState(bodyweight ? 'reps' : 'level');
  const [picked, setPicked] = useState(null);
  const svg = useRef(null);
  const m = METRICS[metric];

  const shown = useMemo(() => {
    if (!months) return points;
    const from = new Date(points[points.length - 1].date + 'T00:00:00');
    from.setMonth(from.getMonth() - months);
    const inRange = points.filter(p => new Date(p.date + 'T00:00:00') >= from);
    return inRange.length > 1 ? inRange : points.slice(-2);
  }, [points, months]);

  const values = shown.map(m.get);
  const ticks = niceTicks(Math.min(...values), Math.max(...values));
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const left = 8 + Math.max(...ticks.map(t => t.toLocaleString('en-US').length)) * 7;
  const time = p => new Date(p.date + 'T00:00:00').getTime();
  const t0 = time(shown[0]);
  const span = time(shown[shown.length - 1]) - t0 || 1;
  const x = p => left + 10 + ((time(p) - t0) / span) * (W - left - 24);
  const y = v => 20 + (1 - (v - lo) / (hi - lo || 1)) * (H - 48);
  const index = picked != null && picked < shown.length ? picked : shown.length - 1;
  const active = shown[index];

  const pick = e => {
    const box = svg.current.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    let best = 0;
    shown.forEach((p, i) => { if (Math.abs(x(p) - px) < Math.abs(x(shown[best]) - px)) best = i; });
    setPicked(best);
  };
  const onKey = e => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    setPicked(Math.min(shown.length - 1, Math.max(0, index + step)));
  };

  // For the other measures a dot is coloured by its own move since the session before it.
  const moved = i => (i > 0 ? Math.round(m.get(shown[i]) - m.get(shown[i - 1])) : 0);
  return (
    <div>
      <div style={{ display: 'grid', gap: 8, marginBottom: 12 }}>
        <Segmented label="Period" options={RANGES} value={months} onChange={v => { setMonths(v); setPicked(null); }} />
        <Segmented label="Measure" options={(bodyweight ? ['reps'] : ['level', 'e1rm', 'volume']).map(k => ({ value: k, label: METRICS[k].label }))} value={metric} onChange={setMetric} />
      </div>
      <div className="readout" aria-live="polite">
        <div><b className="num">{m.get(active).toLocaleString('en-US', { minimumFractionDigits: m.digits, maximumFractionDigits: m.digits })}</b> <span className="muted small">{m.unit}, {formatMonthDay(active.date)}</span></div>
        <div className="small" style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}><span>{describeSets(active.sets)}</span>{metric === 'level' ? <Verdict point={active} /> : (() => {
          const d = index > 0 ? Math.round(m.get(active) - m.get(shown[index - 1])) : 0;
          if (!index) return null;
          return <span className={`strong num ${d > 0 ? 't-up' : d < 0 ? 't-down' : 't-same'}`}>{d > 0 ? '↑ +' : d < 0 ? '↓ −' : 'No change'}{d ? `${Math.abs(d).toLocaleString('en-US')} ${m.unit}` : ''}</span>;
        })()}</div>
      </div>
      <svg ref={svg} className="chart" viewBox={`0 0 ${W} ${H}`} width="100%" role="img" tabIndex="0" onPointerDown={pick} onPointerMove={e => (e.pointerType === 'mouse' || e.buttons) && pick(e)} onKeyDown={onKey}
        aria-label={`${m.label} from ${formatMonthDay(shown[0].date)} to ${formatMonthDay(shown[shown.length - 1].date)}. Every session is listed below.`}>
        {ticks.map(t => (
          <g key={t}>
            <line x1={left} x2={W - 4} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth="1" />
            <text x={left - 6} y={y(t) + 4} textAnchor="end">{t.toLocaleString('en-US')}</text>
          </g>
        ))}
        <line x1={x(active)} x2={x(active)} y1={14} y2={H - 26} stroke="var(--muted)" strokeWidth="1" />
        <path d={shown.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(1)},${y(m.get(p)).toFixed(1)}`).join('')} fill="none" stroke="var(--bar)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {shown.map((p, i) => {
          return (
            <circle key={p.date + p.catId} cx={x(p)} cy={y(m.get(p))} r={i === index ? 6 : shown.length > 24 ? 3 : 4}
              fill={metric === 'level' ? DOT_COLOR(p) : moved(i) > 0 ? 'var(--up)' : moved(i) < 0 ? 'var(--down-mark)' : 'var(--bar)'} stroke="var(--surface)" strokeWidth="2" />
          );
        })}
        <text x={left + 4} y={H - 6}>{formatMonthDay(shown[0].date)}</text>
        <text x={W - 6} y={H - 6} textAnchor="end">{formatMonthDay(shown[shown.length - 1].date)}</text>
      </svg>
      {(
        <p className="small muted" style={{ marginTop: 8 }}>
          <span className="t-up strong">●</span> up <span className="t-down strong" style={{ marginLeft: 10 }}>●</span> down {metric === 'level' && <><span className="t-level strong" style={{ marginLeft: 10 }}>●</span> leveled up</>}
        </p>
      )}
    </div>
  );
}

// 0 lb is a bodyweight set.
export const weightLabel = w => (Number(w) > 0 ? formatWeight(w) : 'BW');
