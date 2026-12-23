import { useMemo, useState } from 'react';
import { CATEGORIES, addDays, todayStr, getCategoryName, getTemplateExercises, formatRelativeDay, formatWeekdayDate, countSessions } from '../data.js';
import { getDays, weekdayIndex } from '../stats.js';
import { STALL_SESSIONS, getNextUp, getProgress, getStanding, getWorkoutReview } from '../progress.js';
import { loggedCount } from '../workout.js';
import { useApp, Page, Icon, IconButton, Swatch, count } from './core.jsx';

const BACKUP_EVERY = 21; // days between reminders to save a copy

function Plan({ catId }) {
  const { data } = useApp();
  const lifts = getTemplateExercises(data, catId);
  if (!lifts.length) return <p className="muted" style={{ margin: '10px 0 16px' }}>No lifts in this workout yet. You can add them as you go.</p>;
  return (
    <ul className="plan">
      {lifts.map(ex => {
        const { goal } = getProgress(data, ex);
        const level = goal && goal.stage === 'level';
        return (
          <li key={ex.id}>
            <span className="clip" style={{ flex: 1 }}>{ex.name}</span>
            <span className={`small ${level ? 't-level strong' : 'muted'}`} style={{ display: 'flex', gap: 5, alignItems: 'center', whiteSpace: 'nowrap' }}>
              {level && <Icon name="level" size={15} />}{goal ? goal.short : 'First time'}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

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
  const { data, draft, open, startWorkout, openWorkout, openLifts, exportBackup } = useApp();
  const today = todayStr();
  const next = useMemo(() => getNextUp(data, today), [data, today]);
  const standing = useMemo(() => getStanding(data, { today }), [data, today]);
  const [choice, setChoice] = useState(null);
  const catId = choice || (next && next.catId) || CATEGORIES[0].id;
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
  const cells = [['Leveled up', g.level.length, 'level'], ['Up', g.up.length, 'up'], ['Held', g.same.length + g.first.length, 'same'], ['Down', g.down.length, 'down']];

  return (
    <Page title="Today" sub={formatWeekdayDate(today)} right={<IconButton icon="settings" label="Settings" onClick={() => open('settings')} />}>
      {doneToday.length > 0 && (
        <ul className="list" style={{ marginBottom: 12 }}>
          {doneToday.map(w => {
            const { entries, counts } = getWorkoutReview(data, w.catId, today);
            return (
              <li key={w.catId}><button className="row" onClick={() => open('review', { catId: w.catId, date: today })}>
                <Swatch catId={w.catId} />
                <span className="grow"><span className="strong" style={{ display: 'block' }}>{getCategoryName(w.catId)} is done</span>
                  <span className="small muted">{counts.gained ? `${counts.gained} of ${count(entries.length, 'lift')} moved up` : count(entries.length, 'lift')}</span></span>
                <Icon name="chevron-right" size={18} />
              </button></li>
            );
          })}
        </ul>
      )}

      {draft ? (
        <section className="card next">
          <p className="small muted">In progress{draft.date !== today ? `, from ${formatWeekdayDate(draft.date)}` : ''}</p>
          <h2>{getCategoryName(draft.catId)}</h2>
          <p className="muted" style={{ margin: '6px 0 16px' }}>{draft.exStates.reduce((n, ex) => n + loggedCount(ex), 0)} of {count(draft.exStates.reduce((n, ex) => n + ex.sets.length, 0), 'set')} logged</p>
          <button className="btn primary block" onClick={openWorkout}><Icon name="play" size={18} /> Resume workout</button>
        </section>
      ) : (
        <>
          <section className="card next">
            <p className="small muted">{!choice || choice === (next && next.catId) ? 'Next up' : 'Workout'}{lastDone[catId] ? `, last done ${formatRelativeDay(lastDone[catId])}` : ''}</p>
            <h2>{getCategoryName(catId)}</h2>
            <Plan catId={catId} />
            <button className="btn primary block" onClick={() => startWorkout(catId)}><Icon name="play" size={18} /> Start {getCategoryName(catId)}</button>
          </section>
          <div className="chips" style={{ marginTop: 10 }} role="group" aria-label="Choose a workout">
            {CATEGORIES.map(c => <button key={c.id} className="chip" aria-pressed={c.id === catId} onClick={() => setChoice(c.id)}>{c.name}</button>)}
            <button className="chip" onClick={() => open('cardio', {})}><Icon name="activity" size={18} /> Treadmill</button>
          </div>
        </>
      )}

      <section className="section"><header><h2>This week</h2></header><Week today={today} /></section>

      {standing.lifts.length > 0 && (
        <section className="section">
          <header><h2>How your lifts are moving</h2><span className="small muted" style={{ whiteSpace: 'nowrap' }}>30 days</span></header>
          <div className="card">
            <div className="standing">
              {cells.map(([label, n, key]) => <div key={key}><b className={`num t-${n ? key : 'same'}`}>{n}</b><span className="small muted">{label}</span></div>)}
            </div>
            {standing.stuck.length > 0 && (
              <button className="link" style={{ marginTop: 8, padding: 0 }} onClick={() => openLifts('stuck')}>{count(standing.stuck.length, 'lift')} stuck for {STALL_SESSIONS} sessions or more</button>
            )}
          </div>
        </section>
      )}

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
