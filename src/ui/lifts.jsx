// The library: every lift, one lift's page, its settings, the picker, and the order of a workout.
import { useMemo, useState } from 'react';
import {
  CATEGORIES, normalizeName, getSortedLibrary, getExercise, getTemplateIds, getTemplateExercises, getExerciseCategoryIds, getCategoryName,
  findExerciseByName, formatRelativeDay, formatDate
} from '../data.js';
import { STALL_SESSIONS, getProgress, getRule, hasOwnRule, normalizeRule, describeSets, formatWeight, STATUS_LABEL, verdictKey } from '../progress.js';
import { useApp, Page, Sheet, Icon, IconButton, Search, Segmented, Verdict, Empty, Stepper, count } from './core.jsx';
import { LiftChart, SetBars, Spark } from './charts.jsx';

const matches = (ex, query) => !normalizeName(query) || normalizeName(ex.name).includes(normalizeName(query));

export function LiftRow({ ex, onClick, right }) {
  const { data } = useApp();
  const p = getProgress(data, ex);
  const tone = !p.goal ? '' : p.goal.stage === 'level' ? ' t-level strong' : p.stuck ? ' t-down' : '';
  return (
    <button className="row" onClick={onClick}>
      {right || <Spark points={p.points} />}
      <span className="grow">
        <span className="strong clip" style={{ display: 'block' }}>{ex.name}</span>
        <span className="small muted clip" style={{ display: 'block' }}>{p.last ? `Last ${describeSets(p.last.sets)}` : 'Not logged yet'}</span>
        {p.goal && <span className={`small${tone}`} style={{ display: 'block' }}>{p.stuck ? `Stuck ${p.sinceGain} sessions. ` : ''}{p.goal.short}</span>}
      </span>
      <span className="muted"><Icon name="chevron-right" size={18} /></span>
    </button>
  );
}

const FILTERS = [{ id: 'all', name: 'All' }, ...CATEGORIES, { id: 'stuck', name: 'Stuck' }, { id: 'none', name: 'Not in a workout' }];

export function LiftsPage({ filter, setFilter }) {
  const { data, open } = useApp();
  const [query, setQuery] = useState('');
  const isCategory = CATEGORIES.some(c => c.id === filter);
  const all = getSortedLibrary(data);
  const shown = (isCategory ? getTemplateExercises(data, filter)
    : filter === 'none' ? all.filter(ex => !getExerciseCategoryIds(data, ex.id).length)
    : filter === 'stuck' ? all.filter(ex => getProgress(data, ex).stuck)
    : all).filter(ex => matches(ex, query));
  return (
    <Page title="Lifts" right={<IconButton icon="plus" label="New lift" onClick={() => open('editLift', { catIds: isCategory ? [filter] : [] })} />}>
      <Search value={query} onChange={setQuery} placeholder="Search lifts" />
      <div className="chips" style={{ margin: '12px -16px' }}>
        {FILTERS.map(f => <button key={f.id} className="chip" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.name}</button>)}
      </div>
      {isCategory && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '0 4px 4px' }}>
          <span className="small muted">{count(getTemplateIds(data, filter).length, 'lift')} in this workout</span>
          <button className="link" onClick={() => open('order', { catId: filter })}>Edit workout</button>
        </div>
      )}
      {filter === 'stuck' && shown.length > 0 && <p className="small muted" style={{ margin: '0 4px 10px' }}>No gain in the last {STALL_SESSIONS} sessions or more.</p>}
      {shown.length > 0 ? (
        <ul className="list">{shown.map(ex => <li key={ex.id}><LiftRow ex={ex} onClick={() => open('lift', { exId: ex.id })} /></li>)}</ul>
      ) : (
        <Empty title={query ? `No lift matches "${query}"` : filter === 'stuck' ? 'Nothing is stuck' : filter === 'none' ? 'Every lift is in a workout' : 'No lifts yet'}>
          {!query && filter === 'stuck' && `Every lift has gained within its last ${STALL_SESSIONS} sessions.`}
          {!query && isCategory && <button className="btn" style={{ marginTop: 12 }} onClick={() => open('order', { catId: filter })}>Add lifts</button>}
        </Empty>
      )}
    </Page>
  );
}

// ---------- One lift ----------

function Records({ progress }) {
  const { points, reference, bodyweight } = progress;
  const sets = points.flatMap(p => p.sets.map(s => ({ ...s, date: p.date })));
  const heaviest = sets.reduce((a, s) => (s.weight > a.weight || (s.weight === a.weight && s.reps > a.reps) ? s : a));
  const now = reference[0].weight;
  const most = sets.filter(s => s.weight >= now).reduce((a, s) => (s.reps > a.reps ? s : a));
  const e1rm = points.reduce((a, p) => (p.e1rm > a.e1rm ? p : a));
  const cells = bodyweight
    ? [{ label: 'Most reps', value: most.reps, date: most.date }]
    : [
      { label: 'Heaviest', value: `${formatWeight(heaviest.weight)} × ${heaviest.reps}`, date: heaviest.date },
      { label: `Best at ${formatWeight(now)}`, value: `${most.reps} reps`, date: most.date },
      { label: 'Est. 1RM', value: `${Math.round(e1rm.e1rm)} lb`, date: e1rm.date }
    ];
  return (
    <div className="records">
      {cells.map(c => <div key={c.label}><span className="tiny muted">{c.label}</span><b className="num">{c.value}</b><span className="tiny muted">{formatDate(c.date).replace(/, \d{4}$/, '')}</span></div>)}
    </div>
  );
}

export function LiftPage({ exId }) {
  const { data, open, close, removeFromTemplate, deleteSession } = useApp();
  const ex = getExercise(data, exId);
  if (!ex) return <Page title="Lift" onBack={() => close()}><Empty title="This lift is no longer in your library" /></Page>;
  const progress = getProgress(data, ex);
  const { points, goal, reference, rule, ladder, last, sinceGain, stuck } = progress;
  const inWorkouts = getExerciseCategoryIds(data, exId);
  const several = new Set(points.map(p => p.catId)).size > 1;
  return (
    <Page title={ex.name} onBack={() => close()} right={
      <IconButton icon="ellipsis-vertical" label="Lift options" onClick={() => open('menu', {
        title: ex.name,
        items: [
          { icon: 'edit', label: 'Edit lift', note: 'Name, workouts, progression, merge', onClick: () => open('editLift', { exId }) },
          ...inWorkouts.map(id => ({ icon: 'minus', label: `Take out of ${getCategoryName(id)}`, note: 'Its history is kept', onClick: () => removeFromTemplate(id, exId) }))
        ]
      })} />
    }>
      {!last ? (
        <Empty title="Not logged yet">Add it to a workout and its progress will show up here.</Empty>
      ) : (
        <>
          <div className="card target">
            <div style={{ minWidth: 0 }}>
              <div className="small muted">Next time</div>
              <h2>{goal.title}</h2>
            </div>
            <div style={{ textAlign: 'center' }}>
              <SetBars goal={goal.sets} last={reference} rule={rule} ladder={ladder} width={18} height={44} />
              <div className="tiny muted num" style={{ display: 'flex', gap: 6, marginTop: 3 }}>{goal.sets.map((s, i) => <span key={i} style={{ width: 18 }}>{s.reps}</span>)}</div>
            </div>
          </div>
          <p className="small muted" style={{ margin: '10px 4px 0' }}>
            Last done {formatRelativeDay(last.date)}, {describeSets(last.sets)}. {stuck ? <span className="t-down strong">No gain in {sinceGain} sessions.</span> : sinceGain === 0 && points.length > 1 ? `${STATUS_LABEL[verdictKey(last)]} from the time before.` : ''}
          </p>
          {points.length > 1 && <section className="section"><header><h2>Progress</h2></header><div className="card"><LiftChart key={exId} history={progress} /></div></section>}
          <section className="section"><header><h2>Records</h2></header><Records progress={progress} /></section>
          <section className="section">
            <header><h2>History</h2><span className="small muted">{count(points.length, 'session')}</span></header>
            <ul className="list">
              {[...points].reverse().map(p => (
                <li key={p.date + p.catId}>
                  <button className="row" onClick={() => open('menu', {
                    title: `${ex.name}, ${formatDate(p.date)}`,
                    items: [
                      { icon: 'list', label: `Open the ${getCategoryName(p.catId)} workout`, onClick: () => open('review', { catId: p.catId, date: p.date }) },
                      { icon: 'trash-2', label: 'Delete this session', danger: true, onClick: () => deleteSession(exId, p.session) }
                    ]
                  })}>
                    <span className="grow">
                      <span className="small muted" style={{ display: 'block' }}>{formatDate(p.date)}{several ? `, ${getCategoryName(p.catId)}` : ''}{p.session && p.session.order > 0 ? <span className="ord num">#{p.session.order}</span> : null}</span>
                      <span className="strong num" style={{ display: 'block' }}>{describeSets(p.sets)}</span>
                      <Verdict point={p} />
                      {p.session.note && <span className="small muted" style={{ display: 'block' }}>{p.session.note}</span>}
                    </span>
                    <SetBars sets={p.sets} last={p.reference} rule={rule} ladder={ladder} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </Page>
  );
}

// ---------- Progression fields, shared by Settings and a single lift ----------

export function RuleFields({ rule, onChange, step = false }) {
  const set = patch => onChange({ ...rule, ...patch });
  return (
    <>
      <div className="field">
        <div className="steppers">
          <Stepper label="Work up to, reps" value={rule.target} onChange={v => v >= 3 && set({ target: v })} onStep={d => set({ target: rule.target + d })} />
          <Stepper label="Restart at, reps" value={rule.restart} onChange={v => v >= 1 && set({ restart: v })} onStep={d => set({ restart: rule.restart + d })} />
        </div>
        <p>Reach {rule.target}, add weight, and start again from {rule.restart} or more.</p>
      </div>
      <div className="field">
        <span className="label">How to build reps</span>
        <Segmented label="How to build reps" value={rule.style} onChange={style => set({ style })} options={[{ value: 'lead', label: 'Set 1 first' }, { value: 'step', label: 'One by one' }, { value: 'even', label: 'All together' }]} />
        <p>{rule.style === 'step' ? `One more rep on one set each time, lowest set first: 13, 13, 13, then 14, 13, 13, then 14, 14, 13.` : rule.style === 'lead' ? `Max out set 1 until it hits ${rule.target}, then round out the others.` : `Add a rep to every set that is under ${rule.target}.`}</p>
      </div>
      <div className="field">
        <span className="label">When to add weight</span>
        <Segmented label="When to add weight" value={rule.levelUp} onChange={levelUp => set({ levelUp })}
          options={[{ value: 'all', label: `Every set at ${rule.target}` }, { value: 'near', label: `${rule.target}, then ${rule.nearReps}+` }]} />
        <p>{rule.levelUp === 'all' ? `Waits until every set reaches ${rule.target}.` : `Set 1 at ${rule.target} and the others at ${rule.nearReps} or more is enough.`}</p>
        {rule.levelUp === 'near' && <div style={{ marginTop: 10, maxWidth: 180 }}><Stepper label="Other sets, reps" value={rule.nearReps} onChange={v => v >= 1 && set({ nearReps: v })} onStep={d => set({ nearReps: rule.nearReps + d })} /></div>}
      </div>
      {step && (
        <div className="field">
          <span className="label">Weight step</span>
          <Segmented label="Weight step" value={rule.step || 0} onChange={v => set({ step: v || null })} options={[{ value: 0, label: 'Auto' }, { value: 2.5, label: '2.5' }, { value: 5, label: '5' }, { value: 10, label: '10' }]} />
          <p>{rule.step ? `The next weight is always ${formatWeight(rule.step)} lb up.` : 'Auto follows the weights you have used on this lift, which suits uneven cable stacks.'}</p>
        </div>
      )}
    </>
  );
}

// ---------- Editing a lift ----------

export function EditLiftSheet({ exId, name: initialName = '', catIds = [] }) {
  const { data, open, close, saveLift, deleteLift } = useApp();
  const ex = exId ? getExercise(data, exId) : null;
  const [name, setName] = useState(ex ? ex.name : initialName);
  const [cats, setCats] = useState(ex ? getExerciseCategoryIds(data, exId) : catIds);
  const [own, setOwn] = useState(hasOwnRule(ex));
  const [rule, setRule] = useState(getRule(data, ex));
  const clash = findExerciseByName(data, name, exId);
  const save = () => {
    const app = getRule(data);
    const clean = normalizeRule(rule);
    const diff = Object.fromEntries(Object.entries(clean).filter(([k, v]) => v !== app[k]));
    close(1, () => saveLift({ id: exId || null, name: name.trim(), catIds: cats, rule: own && Object.keys(diff).length ? diff : null }));
  };
  return (
    <Sheet title={ex ? 'Edit lift' : 'New lift'} tall={!!ex} footer={<button className="btn primary" disabled={!normalizeName(name) || !!clash} onClick={save}>Save</button>}>
      <div className="field">
        <label htmlFor="lift-name">Name</label>
        <input id="lift-name" type="text" value={name} autoCapitalize="words" onChange={e => setName(e.target.value)} />
        {clash && <p className="t-down">{clash.name} is already in your library.{ex ? ' You can merge them below.' : ''}</p>}
      </div>
      <div className="field">
        <span className="label">Workouts</span>
        <div className="chips wrap" style={{ margin: 0, padding: 0 }}>
          {CATEGORIES.map(c => (
            <button key={c.id} className="chip" aria-pressed={cats.includes(c.id)} onClick={() => setCats(cats.includes(c.id) ? cats.filter(id => id !== c.id) : [...cats, c.id])}>
              {cats.includes(c.id) && <Icon name="check" size={16} />}{c.name}
            </button>
          ))}
        </div>
        <p>Taking a lift out of a workout keeps all of its history.</p>
      </div>
      <div className="field">
        <span className="label">Progression</span>
        <Segmented label="Progression" value={own} onChange={v => { setOwn(v); if (!v) setRule(getRule(data)); }} options={[{ value: false, label: 'Same as my others' }, { value: true, label: 'Its own' }]} />
        {!own && <p>{getRule(data).restart} to {getRule(data).target} reps, from Settings.</p>}
      </div>
      {own && <RuleFields rule={rule} step onChange={r => setRule(normalizeRule(r))} />}
      {ex && (
        <div className="field" style={{ display: 'grid', gap: 10 }}>
          <button className="btn block" onClick={() => close(1, () => open('mergeLift', { exId }))}><Icon name="merge" size={18} /> Merge into another lift</button>
          <button className="btn danger block" onClick={() => close(1, () => deleteLift(exId))}><Icon name="trash-2" size={18} /> Delete lift and history</button>
        </div>
      )}
    </Sheet>
  );
}

// ---------- Picking a lift ----------

export function PickerSheet({ title, note, catId, exclude = [], onPick, create = true }) {
  const { data, close, createLift } = useApp();
  const [query, setQuery] = useState('');
  const { near, rest } = useMemo(() => {
    const free = getSortedLibrary(data).filter(ex => !exclude.includes(ex.id) && matches(ex, query));
    const here = catId ? free.filter(ex => getTemplateIds(data, catId).includes(ex.id) || (ex.sessions || []).some(s => s.catId === catId)) : [];
    return { near: here, rest: free.filter(ex => !here.includes(ex)) };
  }, [data, query]);
  const exact = findExerciseByName(data, query);
  const canCreate = create && normalizeName(query) && !exact;
  const choose = id => close(1, () => onPick(id));
  const group = (label, items) => items.length > 0 && (
    <section className="section" style={{ marginTop: 16 }}>
      {label && <header><h2 style={{ fontSize: 15 }}>{label}</h2></header>}
      <ul className="list">
        {items.map(ex => {
          const p = getProgress(data, ex);
          return (
            <li key={ex.id}><button className="row" onClick={() => choose(ex.id)}>
              <span className="grow"><span className="strong clip" style={{ display: 'block' }}>{ex.name}</span>
                <span className="small muted clip" style={{ display: 'block' }}>{p.last ? `${describeSets(p.last.sets)}, ${formatRelativeDay(p.last.date)}` : 'Not logged yet'}</span></span>
            </button></li>
          );
        })}
      </ul>
    </section>
  );
  return (
    <Sheet title={title} tall>
      {note && <p className="small muted" style={{ marginBottom: 10 }}>{note}</p>}
      <Search value={query} onChange={setQuery} placeholder={create ? 'Search, or name a new lift' : 'Search lifts'} />
      {canCreate && <button className="btn block" style={{ marginTop: 12 }} onClick={() => choose(createLift(query.trim()))}><Icon name="plus" size={18} /> <span className="clip">Create {query.trim()}</span></button>}
      {exact && exclude.includes(exact.id) && <p className="small muted" style={{ marginTop: 12 }}>{exact.name} is already in this workout.</p>}
      {group(catId && rest.length ? `Done on ${getCategoryName(catId)} days` : '', near)}
      {group(near.length ? 'Everything else' : '', rest)}
      {!near.length && !rest.length && !canCreate && !(exact && exclude.includes(exact.id)) && <Empty title={query ? `No lift matches "${query}"` : 'No lifts to pick from'}>{create && !query && 'Type a name to create one.'}</Empty>}
    </Sheet>
  );
}

// ---------- The lifts in a workout, and their order ----------

export function OrderPage({ catId }) {
  const { data, close, open, openPicker, setTemplate, addToTemplate, removeFromTemplate } = useApp();
  const lifts = getTemplateExercises(data, catId);
  const move = (i, d) => {
    const ids = lifts.map(ex => ex.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    setTemplate(catId, ids);
  };
  return (
    <Page title={`${getCategoryName(catId)} workout`} onBack={() => close()}>
      <p className="small muted" style={{ margin: '0 4px 12px' }}>These lifts load in this order when you start. Taking one out keeps its history.</p>
      {lifts.length > 0 && (
        <ul className="list">
          {lifts.map((ex, i) => (
            <li key={ex.id} className="reorder">
              <button className="grow clip strong" style={{ minHeight: 48 }} onClick={() => open('lift', { exId: ex.id })}>{ex.name}</button>
              {i > 0 && <IconButton icon="arrow-up" label={`Move ${ex.name} up`} size={20} onClick={() => move(i, -1)} />}
              {i < lifts.length - 1 && <IconButton icon="arrow-down" label={`Move ${ex.name} down`} size={20} onClick={() => move(i, 1)} />}
              <IconButton icon="x" label={`Take ${ex.name} out`} size={20} onClick={() => removeFromTemplate(catId, ex.id)} />
            </li>
          ))}
        </ul>
      )}
      <button className="btn block" style={{ marginTop: 12 }} onClick={() => openPicker({
        title: `Add to ${getCategoryName(catId)}`, catId, exclude: lifts.map(ex => ex.id), onPick: id => addToTemplate(catId, id)
      })}><Icon name="plus" size={20} /> Add a lift</button>
    </Page>
  );
}

