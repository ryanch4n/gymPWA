// The workout screen (live, or editing a saved one), its finish page, and the review of a saved workout.
import { getPositiveOrder } from '../stats.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { EFFORT_LABELS, REST_PRESETS, getCategoryName, getExercise, formatWeekdayDate, formatDate, todayStr } from '../data.js';
import { isLoggedSet, hasLoggedExerciseData, getValidSets } from '../stats.js';
import { getLiveProgress, countVerdicts, nextWeight, previousWeight, formatWeight, describeSets } from '../progress.js';
import {
  logSet, clearSet, addSet, liftsDone, removeSet, setNote, addExercise, removeExercise, swapExercise, moveExercise, loggedCount, isItemDone,
  getTemplateChange, getWorkoutMinutes
} from '../workout.js';
import { useApp, Page, Sheet, Icon, IconButton, Segmented, Stepper, Switch, Verdict, Empty, useTick, formatClock, count } from './core.jsx';
import { SetBars, weightLabel } from './charts.jsx';
import { sortedVerdicts } from '../progress.js';
import { unlockSound } from './timer.js';

const libraryLift = (data, item) => getExercise(data, item.id) || { id: item.id, name: item.name, sessions: [] };

// ---------- One set ----------

function SetEditor({ set, index, goalSet, lastSet, progress, onLog }) {
  const logged = isLoggedSet(set);
  const [weight, setWeight] = useState(set.weight);
  const [reps, setReps] = useState(logged ? set.reps
    : goalSet && goalSet.weight === set.weight ? goalSet.reps
    : lastSet ? lastSet.reps : progress.rule.restart);
  const [effort, setEffort] = useState(set.effort || 0);
  // The change against last time sits beside the number it belongs to, and moves as you dial.
  const dw = lastSet ? weight - lastSet.weight : 0;
  const dr = lastSet && !dw && reps > 0 ? reps - lastSet.reps : null;
  const sign = n => `${n > 0 ? '+' : '−'}${formatWeight(Math.abs(n))}`;
  const weightNote = dw ? <b key={dw} className={`num ${dw > 0 ? 't-level' : 't-down'}`}> {sign(dw)}</b> : null;
  const repsNote = !dr ? null : <b key={dr} className={`num ${dr > 0 ? 't-up' : 't-down'}`}> {sign(dr)}</b>;
  const step = dir => setWeight(w => (dir > 0 ? nextWeight(progress.ladder, w) : previousWeight(progress.ladder, w)));
  return (
    <div className="editor">
      <div className="steppers">
        <Stepper label={weight > 0 ? 'Weight, lb' : 'Bodyweight'} note={weightNote} value={weight} onChange={setWeight} onStep={step} decimal format={formatWeight} />
        <Stepper label="Reps" note={repsNote} value={reps} onChange={setReps} onStep={dir => setReps(r => Math.max(0, r + dir))} />
      </div>
      <Segmented className="effort" label="Effort" value={effort} onChange={setEffort} options={EFFORT_LABELS.map((label, value) => ({ label, value }))} />
      <button className="btn primary block" disabled={!(reps > 0)} onClick={() => onLog({ weight, reps, effort })}>
        <Icon name="check" size={20} /> {logged ? `Update set ${index + 1}` : `Log set ${index + 1}`}
      </button>
    </div>
  );
}

// Weight and reps either side of a fixed "×", so every row lines up whatever the digits.
function WR({ w, children }) {
  return <span className="wr"><span className="w">{weightLabel(w)}</span><span className="x">×</span><span className="r">{children}</span></span>;
}

function Delta({ move }) {
  if (!move) return null;
  const text = move.weight ? `${move.weight > 0 ? '+' : '−'}${formatWeight(Math.abs(move.weight))} lb`
    : move.reps ? `${move.reps > 0 ? '+' : '−'}${Math.abs(move.reps)}` : null;
  if (!text) return null; // a matched set says nothing
  const tone = move.change > 1e-6 ? (move.weight > 0 ? 'level' : 'up') : move.change < -1e-6 ? 'down' : 'same';
  return <span className={`t-${tone}`}>{text}</span>;
}

// A finished session's sets beside the ones they are compared with, read-only. `point` is one entry of a lift's progress.
export function SetTable({ point, lastOrder = null }) {
  const ord = getPositiveOrder(point.session && point.session.order);
  const ordTag = n => (n ? <span className="ord num">#{n}</span> : null);
  return (
    <div className="sets plain">
      <div className="set-row head"><span /><span>Last time{ordTag(getPositiveOrder(lastOrder))}</span><span>This day{ordTag(ord)}</span><span /></div>
      {point.sets.map((set, i) => {
        const last = point.reference[i];
        return (
          <div key={i} className="set-row done">
            <span className={`idx num e${set.effort || 0}`}>{i + 1}</span>
            <span className="last num">{last ? <WR w={last.weight}>{last.reps}</WR> : 'None'}</span>
            <span className="today num"><WR w={set.weight}>{set.reps}<span className="by"><Delta move={point.perSet[i]} /></span></WR></span>
            <span className="delta num"><span className={`effort-word e-text${set.effort || 0}`}>{EFFORT_LABELS[set.effort || 0]}</span></span>
          </div>
        );
      })}
    </div>
  );
}

// ---------- One exercise ----------

function LiftCard({ item, index, open, live, progress, editing, onEditSet, onToggle, onLog, onNote, onMenu, noteOpen }) {
  const done = isItemDone(item);
  const logged = loggedCount(item);
  const { goal, reference, rule, ladder } = progress;
  const point = progress.live;
  // Where in the day this lift fell, today and last time: later in a workout usually means fewer reps.
  const ord = getPositiveOrder(item.order);
  const lastOrd = progress.last && progress.last.session ? getPositiveOrder(progress.last.session.order) : null;
  const active = editing != null ? editing : item.sets.findIndex(s => !isLoggedSet(s));
  // The goal is hit once every set it asks more of is logged at or past its target.
  // 'clean' goals ask every set to be repeated without strain.
  const asks = goal ? goal.sets.map((g, i) => ({ g, set: item.sets[i] })).filter(e => e.g.kind !== 'hold') : [];
  const met = ({ g, set }) => !!set && isLoggedSet(set) && set.weight >= g.weight && set.reps >= g.reps && (g.kind !== 'clean' || !set.effort);
  // Hitting the goal also means giving nothing back on the sets it only asked you to match.
  const dropped = goal ? goal.sets.map((g, i) => ({ g, set: item.sets[i], n: i + 1 }))
    .filter(({ g, set }) => g.kind === 'hold' && set && isLoggedSet(set) && (set.weight < g.weight || (set.weight === g.weight && set.reps < g.reps))) : [];
  const reached = asks.length > 0 && asks.every(met);
  const hit = reached && !dropped.length;
  const bars = <SetBars sets={item.sets} last={reference} rule={rule} ladder={ladder} />;

  // Collapsed, a card shows only a result once the lift is finished; goals and counts live inside.
  const status = done ? <Verdict point={point} /> : null;

  return (
    <section className={`lift${open ? ' open' : ''}${live && done ? ' finished' : ''}`} aria-label={item.name} data-lift={item.id}>
      <div className="head">
        <button className="toggle" onClick={onToggle} aria-expanded={open}>
          <span className="grow" style={{ flex: 1, minWidth: 0 }}>
            <h2 className={open ? '' : 'clip'}>{live && done && <Icon name="circle-check" size={18} />}{item.name}{ord && <span className="ord num" aria-label={`, lift number ${ord} of the day`}>#{ord}</span>}</h2>
            {!open && !live && logged > 0 && <span className="small muted num" style={{ display: 'block' }}>{describeSets(item.sets.filter(isLoggedSet))}</span>}
            {!open && status && <span style={{ display: 'block', marginTop: 2 }}>{status}</span>}
          </span>
          {bars}
        </button>
        <IconButton icon="ellipsis-vertical" label={`Options for ${item.name}`} onClick={onMenu} size={20} />
      </div>
      {open && (
        <>
          {live && goal && (
            <div key={hit ? 'hit' : done ? 'missed' : 'aim'} className={`goal${!hit && done ? ' missed' : goal.stage === 'level' ? ' level' : ''}`}>
              <Icon name={hit ? 'circle-check' : done ? 'minus' : goal.stage === 'level' ? 'level' : 'target'} size={22} />
              <span>
                {(hit || done) && <span className="eyebrow">{hit ? 'Goal hit' : reached ? `Goal missed, set ${dropped.map(d => d.n).join(' and ')} dropped` : asks.length > 1 && asks.some(met) ? `Goal missed, ${asks.filter(met).length} of ${asks.length} sets got there` : 'Goal missed'}</span>}
                <strong>{hit && !done ? 'Now match your other sets' : goal.title}</strong>
              </span>
            </div>
          )}
          {live && !goal && !done && <div className="goal"><Icon name="target" size={22} /><span><strong>Find a weight for {rule.restart} or more reps</strong></span></div>}
          <div className="sets">
            <div className="set-row head"><span /><span>Last time{lastOrd ? <span className="ord num">#{lastOrd}</span> : null}</span><span>{live ? 'Today' : 'This day'}</span><span /></div>
            {item.sets.map((set, i) => {
              const isDone = isLoggedSet(set);
              const last = reference[i];
              return (
                <div key={set.id}>
                  <button className={`set-row${isDone ? ' done' : ''}${active === i ? ' active' : ''}`} onClick={() => onEditSet(i)} aria-expanded={active === i}
                    aria-label={`Set ${i + 1}, ${isDone ? `logged ${weightLabel(set.weight)} by ${set.reps}` : 'not logged'}. ${last ? `Last time ${weightLabel(last.weight)} by ${last.reps}` : ''}`}>
                    <span className={`idx num${isDone ? ` e${set.effort || 0}` : ''}`}>{i + 1}</span>
                    <span className="last num">{last ? <WR w={last.weight}>{last.reps}</WR> : 'None'}</span>
                    <span className="today num">{active === i ? null : isDone ? <WR w={set.weight}>{set.reps}{point && <span className="by"><Delta move={point.perSet[i]} /></span>}</WR> : (() => {
                      // An open slot shows what to aim for: the reps to beat are green, the ones to match are grey.
                      const g = live && goal && goal.sets[i];
                      if (!g) return set.weight > 0 ? <span className="muted"><WR w={set.weight} /></span> : null;
                      return <span className="aim"><WR w={g.weight}><span className={g.kind === 'hold' ? '' : g.kind === 'level' ? 't-level' : 't-up'}>{g.reps}</span></WR></span>;
                    })()}</span>
                    <span className="delta num">{active !== i && isDone && <span className={`effort-word e-text${set.effort || 0}`}>{EFFORT_LABELS[set.effort || 0]}</span>}</span>
                  </button>
                  {active === i && (
                    <SetEditor key={`${set.id}-${set.weight}`} set={set} index={i} goalSet={goal && goal.sets[i]} lastSet={last} progress={progress}
                      onLog={values => onLog(i, values)} />
                  )}
                </div>
              );
            })}
          </div>
          {noteOpen && (
            <div style={{ padding: '4px 16px 14px' }}>
              <input type="text" aria-label={`Note for ${item.name}`} placeholder="Note" value={item.note} onChange={e => onNote(e.target.value)} />
            </div>
          )}
        </>
      )}
    </section>
  );
}

// ---------- Rest timer ----------

export function RestDock() {
  const { rest, startRest, addRest, stopRest, settings } = useApp();
  useTick(250, !!rest);
  if (!rest) {
    const presets = [...new Set([...REST_PRESETS, settings.rest.seconds])].sort((a, b) => a - b).filter(s => s >= 60 || s === settings.rest.seconds).slice(0, 4);
    return (
      <div className="dock"><div className="idle">
        <span>Rest</span>
        {presets.map(s => <button key={s} className="num" onClick={() => { unlockSound(); startRest(s); }}>{formatClock(s)}</button>)}
      </div></div>
    );
  }
  const left = (rest.endAt - Date.now()) / 1000;
  const over = left <= 0;
  return (
    <div className={`dock${over ? ' over' : Math.ceil(left) < 10 ? ' ending' : ''}`}>
      <div className="track"><i style={{ transform: `scaleX(${over ? 0 : Math.min(1, left / rest.total)})` }} /></div>
      <div className="running">
        <div className="clock num" role="timer">{over ? 'Go' : formatClock(Math.ceil(left))}<small>{over ? `${formatClock(-left)} past your rest` : 'rest'}</small></div>
        {!over && <button className="btn compact" onClick={() => addRest(30)} aria-label="Add 30 seconds">+30 s</button>}
        <button className="btn compact" onClick={stopRest}>{over ? 'Dismiss' : 'Skip'}</button>
      </div>
    </div>
  );
}

function Elapsed({ since }) {
  useTick(1000);
  return <>{formatClock((Date.now() - since) / 1000)}</>;
}

// ---------- The screen ----------

export function WorkoutScreen({ draft, update, live, saved = false, dirty = false, onDone, onDiscard, onDelete, onBack }) {
  const { data, open, close, toast, settings, startRest, openPicker, openCoach } = useApp();
  const lifts = useMemo(() => draft.exStates.map(item => getLiveProgress(data, libraryLift(data, item), item.sets, draft.date)), [data, draft.exStates, draft.date]);
  const firstOpen = draft.exStates.find(ex => hasLoggedExerciseData(ex) && !isItemDone(ex)) || draft.exStates.find(ex => !isItemDone(ex));
  const [openId, setOpenId] = useState(live && firstOpen ? firstOpen.id : null);
  const [editing, setEditing] = useState(null);
  const [notes, setNotes] = useState([]); // lifts whose note field was opened from the menu
  const scroller = useRef(null);

  const total = draft.exStates.reduce((n, ex) => n + ex.sets.length, 0);
  const done = draft.exStates.reduce((n, ex) => n + loggedCount(ex), 0);

  // Undo puts the whole workout back as it was, so it always restores exactly what was removed.
  const withUndo = (message, change) => {
    const before = draft;
    update(change);
    toast(message, { action: { label: 'Undo', run: () => update(() => before) } });
  };

  const focusLift = id => {
    setOpenId(id);
    setEditing(null);
    setTimeout(() => {
      const el = scroller.current && scroller.current.querySelector(`[data-lift="${CSS.escape(id)}"]`);
      if (el) el.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }, 30);
  };

  const swap = item => openPicker({
    title: `Swap ${item.name}`, catId: draft.catId, exclude: draft.exStates.map(ex => ex.id),
    onPick: (id, fresh) => {
      withUndo(`Swapped for ${getExercise(fresh, id).name}`, d => swapExercise(d, fresh, d.exStates.findIndex(ex => ex.id === item.id), id));
      focusLift(id);
    }
  });

  // The set the menu acts on: the one that is open in this card, if any.
  const openSet = item => (openId !== item.id ? -1 : editing != null ? editing : item.sets.findIndex(s => !isLoggedSet(s)));
  const menu = (item, index, at = openSet(item)) => open('menu', {
    title: item.name,
    items: [
      { icon: 'plus', label: 'Add a set', onClick: () => { focusLift(item.id); update(d => addSet(d, index)); } },
      at >= 0 && (isLoggedSet(item.sets[at])
        ? { icon: 'x', label: `Clear set ${at + 1}`, note: 'Empties it so you can log it again', onClick: () => { setEditing(null); withUndo(`Cleared set ${at + 1}`, d => clearSet(d, index, at)); } }
        : { icon: 'x', label: `Remove set ${at + 1}`, onClick: () => { setEditing(null); withUndo(`Removed set ${at + 1}`, d => removeSet(d, index, at)); } }),
      !(item.note || notes.includes(item.id)) && { icon: 'edit', label: 'Add a note', onClick: () => { focusLift(item.id); setNotes(n => [...n, item.id]); } },
      { icon: 'clock', label: 'History', onClick: () => open('lift', { exId: item.id }) },
      { icon: 'swap', label: 'Swap for another lift', note: loggedCount(item) ? 'Sets you already logged stay with this lift' : null, onClick: () => swap(item) },
      { icon: 'arrow-up', label: 'Move up', disabled: index === 0, onClick: () => update(d => moveExercise(d, index, -1)) },
      { icon: 'arrow-down', label: 'Move down', disabled: index === draft.exStates.length - 1, onClick: () => update(d => moveExercise(d, index, 1)) },
      {
        icon: 'trash-2', danger: true, label: live ? 'Remove from today' : 'Remove from this workout', note: 'Everything logged on other days is kept',
        onClick: () => withUndo(`Removed ${item.name}`, d => removeExercise(d, index))
      }
    ]
  });

  const changeDate = () => open('date', { value: draft.date, onSave: date => update(d => ({ ...d, date })) });

  const right = live ? (
    <>
      <button className="btn primary compact" onClick={onDone}>Finish</button>
      <IconButton icon="ellipsis-vertical" label="Workout options" onClick={() => open('menu', {
        title: `${getCategoryName(draft.catId)} workout`,
        items: [
          { icon: 'calendar', label: 'Change date', note: formatWeekdayDate(draft.date), onClick: changeDate },
          { icon: 'sparkles', label: 'Coach prompt', note: 'Your history as text, to paste into a chat', onClick: () => openCoach(draft.catId) },
          { icon: 'trash-2', label: 'Discard workout', danger: true, onClick: onDiscard }
        ]
      })} />
    </>
  ) : (
    <>
      {(dirty || !saved) && <button className="btn primary compact" onClick={onDone}>Save</button>}
      {saved && <IconButton icon="ellipsis-vertical" label="Workout options" onClick={() => open('menu', {
        title: `${getCategoryName(draft.catId)}, ${formatDate(draft.date)}`,
        items: [
          { icon: 'calendar', label: 'Change date', note: formatWeekdayDate(draft.date), onClick: changeDate },
          { icon: 'trash-2', label: 'Delete workout', danger: true, onClick: onDelete }
        ]
      })} />}
    </>
  );
  const logged = draft.exStates.map((item, i) => ({ item, point: lifts[i].live })).filter(e => hasLoggedExerciseData(e.item) && e.point);

  return (
    <Page
      title={live || saved ? getCategoryName(draft.catId) : `Edit ${getCategoryName(draft.catId)}`}
      sub={live ? <span className="num"><Elapsed since={draft.startTime} />, {liftsDone(draft)}</span> : formatDate(draft.date)}
      onBack={onBack || (() => close())} backIcon={live ? 'chevron-down' : 'chevron-left'} backLabel={live ? 'Minimize workout' : 'Back'} right={right}
      footer={live ? <RestDock /> : null}
    >
      <div ref={scroller}>
        {live && draft.date !== todayStr() && (
          <button className="link" style={{ marginBottom: 8 }} onClick={changeDate}>This workout is dated {formatWeekdayDate(draft.date)}. Change</button>
        )}
        {saved && logged.length > 0 && (
          <div style={{ marginBottom: 16 }}>
            <Headline points={logged.map(e => e.point)} />
            <Totals items={logged.map(e => e.item)} minutes={draft.source ? getWorkoutMinutes(data, draft.source.catId, draft.source.date) : null} />
          </div>
        )}
        {!live && !saved && <button className="btn block" style={{ marginBottom: 12 }} onClick={changeDate}><Icon name="calendar" size={18} /> {formatWeekdayDate(draft.date)}</button>}
        {draft.exStates.length === 0 && <Empty title="No lifts yet">Add one to get going.</Empty>}
        {draft.exStates.map((item, index) => {
          return (
            <LiftCard
              key={item.id} item={item} index={index} live={live} progress={lifts[index]} open={openId === item.id}
              editing={openId === item.id ? editing : null}
              onToggle={() => { setOpenId(openId === item.id ? null : item.id); setEditing(null); }}
              onEditSet={i => setEditing(editing === i ? null : i)}
              onLog={(i, values) => {
                unlockSound();
                const fresh = !isLoggedSet(item.sets[i]);
                update(d => logSet(d, index, i, values));
                setEditing(null);
                if (live && fresh && settings.rest.auto && done + 1 < total) startRest(settings.rest.seconds);
              }}
              onNote={text => update(d => setNote(d, index, text))}
              onMenu={() => menu(item, index)}
              noteOpen={!!item.note || notes.includes(item.id)}
            />
          );
        })}
        <button className="btn block" onClick={() => openPicker({
          title: 'Add a lift', catId: draft.catId, exclude: draft.exStates.map(ex => ex.id),
          onPick: (id, fresh) => { update(d => addExercise(d, fresh, id)); focusLift(id); }
        })}><Icon name="plus" size={20} /> Add a lift</button>
      </div>
    </Page>
  );
}

// ---------- Summary, shared by finishing and reviewing ----------

const DOT = { level: 'var(--level-mark)', up: 'var(--up)', same: 'var(--bar)', first: 'var(--bar)', down: 'var(--down-mark)' };
// The headline with one dot per lift beside it, the same dots a workout has in the lists.
function Headline({ points }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14 }}>
      <h2 className="headline">{headline(points)}</h2>
      <span className="dots" aria-hidden="true" style={{ flex: 'none', maxWidth: 96, justifyContent: 'flex-end' }}>
        {sortedVerdicts(points).map((k, i) => <span key={i} style={{ width: 11, height: 11, borderRadius: 6, background: DOT[k] }} />)}
      </span>
    </div>
  );
}

function headline(points) {
  const c = countVerdicts(points);
  const n = points.length;
  if (n === c.first) return 'A baseline to build on';
  if (c.gained === n) return n === 1 ? 'Your lift moved up' : 'Every lift moved up';
  if (c.gained) return `${c.gained} of ${n} lifts moved up`;
  return c.down ? 'A lighter day' : 'You held your ground';
}

function Totals({ items, minutes }) {
  const sets = items.flatMap(e => getValidSets(e.sets));
  const volume = sets.reduce((n, s) => n + s.weight * s.reps, 0);
  const parts = [count(sets.length, 'set'), count(sets.reduce((n, s) => n + Number(s.reps), 0), 'rep')];
  if (volume) parts.push(`${Math.round(volume).toLocaleString('en-US')} lb`);
  if (minutes) parts.push(`${Math.round(minutes)} min`);
  return <p className="muted">{parts.join(', ')}</p>;
}

function SummaryList({ items, onOpen }) {
  return (
    <ul className="list moved" style={{ marginTop: 16 }}>
      {items.map(({ id, name, sets, reference, rule, ladder, point, next, note }) => (
        <li key={id}>
          <button onClick={() => onOpen(id)}>
            <span className="top">
              <span style={{ flex: 1, minWidth: 0 }}>
                <span className="strong clip" style={{ display: 'block' }}>{name}</span>
                <span className="small muted num" style={{ display: 'block' }}>{describeSets(sets)}</span>
                <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 4 }}>
                  <Verdict point={point} />
                  {point.weightPr && <span className="tag level">Heaviest yet</span>}
                </span>
              </span>
              <SetBars sets={sets} last={reference} rule={rule} ladder={ladder} width={12} height={46} />
            </span>
            {next && <span className="next-line" style={{ display: 'block' }}>Next time: {next.title}</span>}
            {note && <span className="next-line" style={{ display: 'block' }}>{note}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function FinishPage({ draft, onSave }) {
  const { data, close, open } = useApp();
  const [updateTemplate, setUpdateTemplate] = useState(false);
  const [busy, setBusy] = useState(false);
  const items = draft.exStates.filter(hasLoggedExerciseData).sort((a, b) => a.order - b.order).map(item => {
    const sets = item.sets.filter(isLoggedSet);
    const p = getLiveProgress(data, libraryLift(data, item), sets, draft.date);
    return { id: item.id, name: item.name, note: item.note, sets, reference: p.reference, rule: p.rule, ladder: p.ladder, point: p.live, next: p.live.next };
  });
  const skipped = draft.exStates.filter(ex => !hasLoggedExerciseData(ex));
  const change = getTemplateChange(data, draft);
  const cat = getCategoryName(draft.catId);
  const names = ids => ids.map(id => (getExercise(data, id) || {}).name).filter(Boolean).join(', ');
  const minutes = draft.lastLoggedAt && !draft.source ? (draft.lastLoggedAt - draft.startTime) / 60000 : null;
  return (
    <Page title={`${cat} summary`} onBack={() => close()} backLabel="Keep going" footer={
      <div className="dock"><button className="btn primary block" disabled={busy || !items.length} onClick={() => { setBusy(true); onSave(updateTemplate && change ? change.exerciseIds : null); }}>Save workout</button></div>
    }>
      {items.length === 0 ? <Empty title="Nothing logged yet">Log a set first, then finish here.</Empty> : (
        <>
          <Headline points={items.map(i => i.point)} />
          <Totals items={items} minutes={minutes >= 1 ? minutes : null} />
          <SummaryList items={items} onOpen={exId => open('lift', { exId })} />
          {skipped.length > 0 && <p className="muted small" style={{ margin: '14px 4px 0' }}>Not done today: {skipped.map(ex => ex.name).join(', ')}. Nothing is saved for {skipped.length === 1 ? 'it' : 'these'}.</p>}
          {change && (
            <div className="card" style={{ marginTop: 16, display: 'flex', gap: 14, alignItems: 'center' }}>
              <div style={{ flex: 1 }}>
                <div className="strong">Do this every {cat} day?</div>
                <div className="small muted">
                  {change.added.length > 0 && <>Adds {names(change.added)}. </>}
                  {change.removed.length > 0 && <>Takes out {names(change.removed)}. </>}History is kept either way.
                </div>
              </div>
              <Switch label={`Update the ${cat} workout`} checked={updateTemplate} onChange={setUpdateTemplate} />
            </div>
          )}
        </>
      )}
    </Page>
  );
}

export function DateSheet({ value, onSave }) {
  const { close } = useApp();
  const [date, setDate] = useState(value);
  return (
    <Sheet title="Workout date" footer={<button className="btn primary" disabled={!date} onClick={() => close(1, () => onSave(date))}>Use this date</button>}>
      <div className="field"><label htmlFor="workout-date">Date</label>
        <input id="workout-date" type="date" value={date} max={todayStr()} onChange={e => setDate(e.target.value)} /></div>
    </Sheet>
  );
}

