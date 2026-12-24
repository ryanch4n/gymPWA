import { useMemo } from 'react';
import { CATEGORIES, addDays, todayStr, getCategoryName, getTemplateExercises, getWorkoutDates, formatRelativeDay, formatWeekdayDate, countSessions } from '../data.js';
import { getDays, weekdayIndex } from '../stats.js';
import { STALL_SESSIONS, getNextUp, getStanding } from '../progress.js';
import { loggedCount } from '../workout.js';
import { useApp, Page, Icon, IconButton, Swatch, Empty, count } from './core.jsx';
import { LiftRow } from './lifts.jsx';
import { WorkoutRow } from './history.jsx';

const BACKUP_EVERY = 21; // days between reminders to save a copy

function Week({ today }) {
  const { data, showDay } = useApp();
  const sunday = addDays(today, -weekdayIndex(today));
  const days = getDays(data, sunday, addDays(sunday, 6));
  return (
    <div className="card weeks">
      {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((letter, i) => {
        const date = addDays(sunday, i);
        const d = days.get(date) || { workouts: [], cardio: [] };
        const names = [...d.workouts.map(w => getCategoryName(w.catId)), ...(d.cardio.length ? ['Treadmill'] : [])];
        return (
          <button key={date} className={`day${date === today ? ' today' : ''}`} disabled={date > today} onClick={() => showDay(date)} aria-label={`${formatWeekdayDate(date)}: ${names.join(', ') || 'nothing logged'}`}>
            <span>{letter}</span>
            <span className="slot">
              {d.workouts.map(w => { const c = CATEGORIES.find(x => x.id === w.catId); return <span key={w.catId} className="swatch" style={{ background: c.color }}><Icon name={c.iconName} size={16} /></span>; })}
              {d.cardio.length > 0 && <span className="swatch" style={{ background: 'var(--cat-cardio)' }}><Icon name="activity" size={16} /></span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function TodayPage() {
  const { data, draft, open, openWorkout, openLifts, exportBackup } = useApp();
  const today = todayStr();
  const next = useMemo(() => getNextUp(data, today), [data, today]);
  const standing = useMemo(() => getStanding(data, { today }), [data, today]);
  const doneToday = (getDays(data, today, today).get(today) || { workouts: [] }).workouts;
  const lastDone = useMemo(() => {
    const map = {};
    data.exercises.forEach(ex => ex.sessions.forEach(s => { if (!map[s.catId] || s.date > map[s.catId]) map[s.catId] = s.date; }));
    return map;
  }, [data]);

  const sessions = countSessions(data);
  const backupAge = data._lastExport ? Math.round((new Date(today + 'T00:00:00') - new Date(data._lastExport + 'T00:00:00')) / 86400000) : null;
  const backupDue = sessions >= 10 && (backupAge == null || backupAge >= BACKUP_EVERY);

  const g = standing.groups;
  const up = g.level.length + g.up.length;
  const held = g.same.length + g.first.length;
  const down = g.down.length;

  return (
    <Page title="Home" sub={formatWeekdayDate(today)} right={<IconButton icon="settings" label="Settings" onClick={() => open('settings')} />}>
      {draft && (
        <section className="card next" style={{ marginBottom: 12 }}>
          <p className="small muted">In progress{draft.date !== today ? `, from ${formatWeekdayDate(draft.date)}` : ''}</p>
          <h2>{getCategoryName(draft.catId)}</h2>
          <p className="muted" style={{ margin: '6px 0 16px' }}>{draft.exStates.reduce((n, ex) => n + loggedCount(ex), 0)} of {count(draft.exStates.reduce((n, ex) => n + ex.sets.length, 0), 'set')} logged</p>
          <button className="btn primary block" onClick={openWorkout}><Icon name="play" size={18} /> Resume workout</button>
        </section>
      )}

      <section className="section" style={{ marginTop: 8 }}>
        <header><h2>Workouts</h2></header>
        <ul className="list">
          {CATEGORIES.map(c => {
            const done = doneToday.some(w => w.catId === c.id);
            const lifts = getTemplateExercises(data, c.id).length;
            return (
              <li key={c.id}><button className="row" onClick={() => open('category', { catId: c.id })}>
                <Swatch catId={c.id} size={40} />
                <span className="grow">
                  <span className="strong" style={{ display: 'block', fontSize: 17 }}>{c.name}
                    {!draft && !done && next && next.catId === c.id && <span className="tag next-up">Next up</span>}
                    {done && <span className="tag" style={{ marginLeft: 8, color: 'var(--up)' }}>Done today</span>}
                  </span>
                  <span className="small muted" style={{ display: 'block' }}>{lastDone[c.id] ? `Last done ${formatRelativeDay(lastDone[c.id])}` : 'Not done yet'}, {count(lifts, 'lift')}</span>
                </span>
                <span className="muted"><Icon name="chevron-right" size={18} /></span>
              </button></li>
            );
          })}
          <li><button className="row" onClick={() => open('cardio', {})}>
            <Swatch size={40} />
            <span className="grow"><span className="strong" style={{ display: 'block', fontSize: 17 }}>Treadmill</span><span className="small muted">Log a session</span></span>
            <span style={{ color: 'var(--accent)' }}><Icon name="plus" size={20} /></span>
          </button></li>
        </ul>
      </section>

      {standing.lifts.length > 0 && (
        <section className="section">
          <header><h2>Last 30 days</h2></header>
          <div className="card">
            <div className="moving" aria-hidden="true">
              {up > 0 && <i style={{ flex: up, background: 'var(--up)' }} />}
              {held > 0 && <i style={{ flex: held, background: 'var(--bar)' }} />}
              {down > 0 && <i style={{ flex: down, background: 'var(--down-mark)' }} />}
            </div>
            <div className="standing">
              <div><b className={`num ${g.level.length ? 't-level' : 'muted'}`}>{g.level.length}</b><span className="small muted">Leveled up</span></div>
              <div><b className={`num ${g.up.length ? 't-up' : 'muted'}`}>{g.up.length}▲</b><span className="small muted">Up</span></div>
              <div><b className="num muted">{held}━</b><span className="small muted">Held</span></div>
              <div><b className={`num ${down ? 't-down' : 'muted'}`}>{down}▼</b><span className="small muted">Down</span></div>
            </div>
            {standing.stuck.length > 0 && (
              <button className="link" style={{ marginTop: 8, padding: 0, color: 'var(--e2)' }} onClick={() => openLifts('stuck')}>{count(standing.stuck.length, 'lift')} stuck for {STALL_SESSIONS} sessions or more</button>
            )}
          </div>
        </section>
      )}

      <section className="section"><header><h2>This week</h2></header><Week today={today} /></section>

      {backupDue && (
        <section className="section">
          <div className="card">
            <div className="strong">{backupAge == null ? 'You have no backup yet' : `Your last backup was ${backupAge} days ago`}</div>
            <p className="small muted" style={{ margin: '4px 0 12px' }}>Your {count(sessions, 'session')} live only on this phone. Removing the app deletes them.</p>
            <button className="btn compact" onClick={exportBackup}><Icon name="upload" size={18} /> Save a backup</button>
          </div>
        </section>
      )}
    </Page>
  );
}

// One workout: its lifts with where each is heading, a Start button, and every time you have done it.
export function CategoryPage({ catId }) {
  const { data, draft, open, close, startWorkout, openWorkout, openCoach } = useApp();
  const lifts = getTemplateExercises(data, catId);
  const dates = getWorkoutDates(data, catId);
  const name = getCategoryName(catId);
  const mine = draft && draft.catId === catId;
  return (
    <Page title={name} onBack={() => close()}
      right={<IconButton icon="ellipsis-vertical" label="Workout options" onClick={() => open('menu', {
        title: `${name} workout`,
        items: [
          { icon: 'edit', label: 'Edit lifts and order', onClick: () => open('order', { catId }) },
          { icon: 'sparkles', label: 'Coach prompt', note: 'Your history as text, to paste into a chat', onClick: () => openCoach(catId) }
        ]
      })} />}
      footer={<div className="dock">
        {draft
          ? <button className="btn primary block" onClick={() => close(1, openWorkout)}><Icon name="play" size={18} /> Resume {mine ? name : getCategoryName(draft.catId)}</button>
          : <button className="btn primary block" onClick={() => close(1, () => startWorkout(catId))}><Icon name="play" size={18} /> Start {name}</button>}
      </div>}
    >
      <section className="section" style={{ marginTop: 8 }}>
        <header><h2>Lifts</h2><button className="link" style={{ margin: '-12px 0', minWidth: 44, textAlign: 'right' }} onClick={() => open('order', { catId })}>Edit</button></header>
        {lifts.length > 0
          ? <ul className="list">{lifts.map(ex => <li key={ex.id}><LiftRow ex={ex} onClick={() => open('lift', { exId: ex.id })} /></li>)}</ul>
          : <Empty title="No lifts yet">Add them here, or as you go once you start.</Empty>}
      </section>
      {dates.length > 0 && (
        <section className="section">
          <header><h2>Workouts</h2><span className="small muted">{count(dates.length, 'time')}</span></header>
          <ul className="list">{dates.slice(0, 40).map(date => <li key={date}><WorkoutRow catId={catId} date={date} plain /></li>)}</ul>
        </section>
      )}
    </Page>
  );
}
