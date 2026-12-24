import { useMemo, useState } from 'react';
import { CATEGORIES, addDays, todayStr, getCategoryName, formatWeekdayDate, describeCardio, getCardioEntry, CARDIO_FIELDS, cardioHasData, toNumberOrNull, formatPace } from '../data.js';
import { buildMonth } from '../stats.js';
import { getWorkoutReview, sortedVerdicts } from '../progress.js';
import { getWorkoutMinutes } from '../workout.js';
import { useApp, Page, Sheet, Icon, IconButton, Swatch, Empty, count } from './core.jsx';

const monthName = m => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
const shift = (m, n) => (n > 0 ? addDays(`${m}-01`, 31) : addDays(`${m}-01`, -1)).slice(0, 7);
const DOT = { level: 'var(--level-mark)', up: 'var(--up)', first: 'var(--bar)', same: 'var(--bar)', down: 'var(--down-mark)' };

export function WorkoutRow({ catId, date, plain = false }) {
  const { data, open } = useApp();
  const { entries, counts } = getWorkoutReview(data, catId, date);
  const minutes = getWorkoutMinutes(data, catId, date);
  return (
    <button className="row" onClick={() => open('review', { catId, date })}>
      {!plain && <Swatch catId={catId} />}
      <span className="grow">
        <span className="strong" style={{ display: 'block' }}>{plain ? formatWeekdayDate(date) : getCategoryName(catId)}</span>
        <span className="small muted clip" style={{ display: 'block' }}>{plain ? '' : `${formatWeekdayDate(date)}, `}{count(entries.length, 'lift')}{minutes ? `, ${minutes} min` : ''}</span>
      </span>
      <span style={{ display: 'grid', gap: 5, justifyItems: 'end' }}>
        <span className="dots" aria-hidden="true">{sortedVerdicts(entries.map(e => e.point)).map((k, i) => <span key={i} style={{ width: 9, height: 9, borderRadius: 5, background: DOT[k] }} />)}</span>
        <span className="tiny strong" style={{ display: 'flex', gap: 8 }}>
          {counts.gained > 0 && <span className="t-up">{counts.gained}▲</span>}
          {counts.same + counts.first > 0 && <span className="muted">{counts.same + counts.first}━</span>}
          {counts.down > 0 && <span className="t-down">{counts.down}▼</span>}
        </span>
      </span>
    </button>
  );
}

function CardioRow({ entry }) {
  const { open } = useApp();
  return (
    <button className="row" onClick={() => open('cardio', { entryId: entry.id })}>
      <Swatch />
      <span className="grow"><span className="strong" style={{ display: 'block' }}>Treadmill</span>
        <span className="small muted" style={{ display: 'block' }}>{formatWeekdayDate(entry.date)}, {describeCardio(entry, { pace: true }) || 'no numbers'}{entry.note ? `. ${entry.note}` : ''}</span></span>
    </button>
  );
}

export function HistoryPage({ day, setDay }) {
  const { data, open } = useApp();
  const today = todayStr();
  const [month, setMonth] = useState((day || today).slice(0, 7));
  const cal = useMemo(() => buildMonth(data, month, today), [data, month, today]);
  const cells = cal.cells.filter(c => c.inMonth);
  const picked = day && cells.find(c => c.date === day);
  const listed = (picked ? [picked] : [...cells].reverse()).filter(c => c.workouts.length || c.cardio.length);
  const go = n => { setDay(null); setMonth(shift(month, n)); };
  return (
    <Page title="History">
      <div className="card" style={{ padding: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 6 }}>
          <IconButton icon="chevron-left" label="Earlier month" onClick={() => go(-1)} />
          <h2 style={{ flex: 1, textAlign: 'center', fontSize: 17 }}>{monthName(month)}</h2>
          {month < today.slice(0, 7) ? <IconButton icon="chevron-right" label="Later month" onClick={() => go(1)} /> : <span style={{ width: 44 }} />}
        </div>
        <div className="month">
          {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <span key={i} className="dow" aria-hidden="true">{d}</span>)}
          {cal.cells.map(c => !c.inMonth ? <span key={c.date} /> : (
            <button key={c.date} className={c.isToday ? 'now' : ''} disabled={c.isFuture} aria-pressed={day === c.date} onClick={() => setDay(day === c.date ? null : c.date)}
              aria-label={`${formatWeekdayDate(c.date)}: ${[...c.workouts.map(w => getCategoryName(w.catId)), ...(c.cardio.length ? ['Treadmill'] : [])].join(', ') || 'nothing logged'}`}>
              <span className="num">{Number(c.date.slice(8))}</span>
              <span className="fill">
                {c.workouts.map(w => { const cat = CATEGORIES.find(x => x.id === w.catId); return <span key={w.catId} className="swatch" style={{ background: cat.color }}><Icon name={cat.iconName} size={c.workouts.length + c.cardio.length > 1 ? 12 : 16} /></span>; })}
                {c.cardio.length > 0 && <span className="swatch" style={{ background: 'var(--cat-cardio)' }}><Icon name="activity" size={c.workouts.length ? 12 : 16} /></span>}
              </span>
            </button>
          ))}
        </div>
      </div>

      <section className="section" style={{ marginTop: 20 }}>
        <header><h2>{picked ? formatWeekdayDate(day) : 'Workouts'}</h2>{picked && <button className="link" style={{ minHeight: 0 }} onClick={() => setDay(null)}>Whole month</button>}</header>
        {listed.length > 0 ? (
          <ul className="list">
            {listed.flatMap(c => [
              ...c.workouts.map(w => <li key={w.date + w.catId}><WorkoutRow {...w} /></li>),
              ...c.cardio.map(e => <li key={e.id}><CardioRow entry={e} /></li>)
            ])}
          </ul>
        ) : <Empty title={picked ? 'Nothing logged' : 'No workouts this month'}>{!picked && 'Finished workouts show up here.'}</Empty>}
        {picked && (
          <button className="btn block" style={{ marginTop: 12 }} onClick={() => open('menu', {
            title: `Log for ${formatWeekdayDate(day)}`,
            items: [
              ...CATEGORIES.filter(c => !picked.workouts.some(w => w.catId === c.id)).map(c => ({ icon: c.iconName, label: c.name, onClick: () => open('edit', { catId: c.id, date: day, fresh: true }) })),
              { icon: 'activity', label: 'Treadmill', onClick: () => open('cardio', { date: day }) }
            ]
          })}><Icon name="plus" size={20} /> Log something for this day</button>
        )}
      </section>
    </Page>
  );
}

const INPUTS = [
  { key: 'minutes', label: 'Time, min' }, { key: 'miles', label: 'Distance, mi' }, { key: 'mph', label: 'Speed, mph' },
  { key: 'incline', label: 'Incline, %' }, { key: 'calories', label: 'Calories' }
];

export function CardioSheet({ entryId, date: initialDate }) {
  const { data, close, saveCardio, deleteCardio } = useApp();
  const entry = entryId ? getCardioEntry(data, entryId) : null;
  const [date, setDate] = useState(entry ? entry.date : initialDate || todayStr());
  const [fields, setFields] = useState(() => Object.fromEntries(CARDIO_FIELDS.map(k => [k, entry && entry[k] != null ? String(entry[k]) : ''])));
  const [note, setNote] = useState(entry ? entry.note : '');
  const numbers = Object.fromEntries(CARDIO_FIELDS.map(k => [k, toNumberOrNull(fields[k])]));
  const pace = formatPace(numbers.minutes, numbers.miles);
  return (
    <Sheet title="Treadmill" footer={<>
      {entry && <button className="btn danger" onClick={() => close(1, () => deleteCardio(entry.id))}>Delete</button>}
      <button className="btn primary" disabled={!date || !cardioHasData(numbers)} onClick={() => close(1, () => saveCardio({ id: entry ? entry.id : null, type: 'treadmill', date, ...numbers, note }))}>Save</button>
    </>}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 12px' }}>
        {INPUTS.map(f => (
          <div className="field" key={f.key}>
            <label htmlFor={`cardio-${f.key}`}>{f.label}</label>
            <input id={`cardio-${f.key}`} type="text" inputMode="decimal" value={fields[f.key]} onChange={e => setFields({ ...fields, [f.key]: e.target.value.replace(',', '.').replace(/[^\d.]/g, '') })} />
          </div>
        ))}
        <div className="field"><span className="label">Pace</span><div className="num" style={{ minHeight: 44, display: 'flex', alignItems: 'center' }}>{pace || <span className="muted">From time and distance</span>}</div></div>
      </div>
      <div className="field"><label htmlFor="cardio-date">Date</label><input id="cardio-date" type="date" value={date} max={todayStr()} onChange={e => setDate(e.target.value)} /></div>
      <div className="field"><label htmlFor="cardio-note">Note</label><input id="cardio-note" type="text" value={note} onChange={e => setNote(e.target.value)} /></div>
    </Sheet>
  );
}
