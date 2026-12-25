import { installEdgeSwipe } from './ui/swipe.js';
import { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  V1_BACKUP_KEY, todayStr, formatDate, formatWeekdayDate, loadData, saveData, loadDraft, saveDraft, clearDraft, emptyData, ensureData, deepClone, uuid,
  fetchBundledData, readImport, mergeCategoryIntoData, countSessions, getLibrary, getExercise, getTemplateIds, getCategoryName, getWorkoutEntries,
  setExerciseTemplates, mergeExercises, upsertCardioEntry, removeCardioEntry, saveUndoPoint, loadUndoPoint, clearUndoPoint, describeMerges
} from './data.js';
import { getDataWithComputedStats, hasLoggedExerciseData } from './stats.js';
import { DEFAULT_RULE } from './progress.js';
import {
  createDraft, draftFromWorkout, restoreDraft, applyDraft, addExercise, remapDraft, dropFromDraft, draftHasSets, loggedCount, liftsDone, setWorkoutMinutes
} from './workout.js';
import { buildCoachPrompt } from './coach.js';
import { AppProvider, useApp, Icon, ConfirmSheet, MenuSheet, useTick, formatClock, count } from './ui/core.jsx';
import { useLayers, Layer } from './ui/layers.jsx';
import { loadRest, storeRest, announceRestOver, useWakeLock } from './ui/timer.js';
import { TodayPage, CategoryPage } from './ui/today.jsx';
import { LiftsPage, LiftPage, EditLiftSheet, PickerSheet, OrderPage } from './ui/lifts.jsx';
import { HistoryPage, CardioSheet } from './ui/history.jsx';
import { SettingsPage, CoachSheet } from './ui/settings.jsx';
import { WorkoutScreen, FinishPage, DateSheet } from './ui/workout.jsx';

const DEFAULT_SETTINGS = { rule: DEFAULT_RULE, rest: { seconds: 90, auto: true }, awake: true };

// ---------- Layers ----------

const LAYERS = {
  menu: { sheet: true, view: MenuSheet },
  confirm: { sheet: true, view: ConfirmSheet },
  picker: { sheet: true, view: PickerSheet },
  editLift: { sheet: true, view: EditLiftSheet },
  cardio: { sheet: true, view: CardioSheet },
  date: { sheet: true, view: DateSheet },
  coach: { sheet: true, view: CoachSheet },
  settings: { view: SettingsPage },
  category: { view: CategoryPage },
  lift: { view: LiftPage },
  review: { view: EditWorkout },
  order: { view: OrderPage },
  edit: { view: EditWorkout },
  workout: { up: true, view: LiveWorkout },
  finish: { view: LiveFinish }
};

function LiveWorkout() {
  const { draft, updateDraft, open, close, discardWorkout } = useApp();
  const shown = useRef(draft);
  if (draft) shown.current = draft; // keep the last frame while the screen slides away after saving
  if (!shown.current) return null;
  return <WorkoutScreen live draft={shown.current} update={updateDraft} onDone={() => open('finish')} onDiscard={discardWorkout} onBack={() => close()} />;
}

function LiveFinish() {
  const { draft, saveWorkout } = useApp();
  const shown = useRef(draft);
  if (draft) shown.current = draft;
  return <FinishPage draft={shown.current} onSave={saveWorkout} />;
}

// A saved workout, or one being logged for an earlier day. It opens ready to change; nothing is
// written until Save, which only shows once something is different.
function EditWorkout({ catId, date, fresh, layerKey }) {
  const { data, open, close, guard, saveEdit, clearToastAction, deleteWorkout } = useApp();
  const build = (d, on) => (fresh ? { ...createDraft(d, catId, { date: on }), startTime: null } : draftFromWorkout(d, catId, on));
  const [initial, setInitial] = useState(() => build(data, date));
  const [draft, setDraft] = useState(initial);
  const dirty = draft !== initial;
  const reset = (d, on) => { const next = build(d, on); setInitial(next); setDraft(next); };
  // While nothing is changed here, follow the saved data: a lift merged or a session deleted elsewhere.
  const seen = useRef(data);
  useEffect(() => {
    if (fresh || seen.current === data) return;
    seen.current = data;
    if (dirty) return;
    if (!draftFromWorkout(data, catId, date).exStates.length) close(); else reset(data, date);
  }, [data, date]);
  const ask = () => open('confirm', {
    title: 'Leave without saving?', message: 'Your changes to this workout will be lost.', confirm: 'Discard changes', danger: true, cancel: 'Keep editing',
    onConfirm: () => { guard(layerKey, null); close(); }
  });
  useEffect(() => { guard(layerKey, dirty ? ask : null); }, [dirty]);
  return (
    <WorkoutScreen
      draft={draft} live={false} saved={!fresh} dirty={dirty}
      update={fn => { clearToastAction(); setDraft(fn); }}
      onBack={() => (dirty ? ask() : close())}
      onDelete={() => { guard(layerKey, null); close(1, () => deleteWorkout(catId, date)); }}
      onDone={() => saveEdit(draft, () => guard(layerKey, null), fresh ? null : (next, on) => { seen.current = next; reset(next, on); })}
    />
  );
}

// ---------- App ----------

function ActiveBar() {
  const { draft, rest, openWorkout } = useApp();
  useTick(1000, !!rest);
  const left = rest ? (rest.endAt - Date.now()) / 1000 : 0;
  return (
    <button className="active-bar" onClick={openWorkout}>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span className="strong clip ab-title" style={{ display: 'block', width: 'fit-content', maxWidth: '100%' }}>{getCategoryName(draft.catId)} in progress</span>
        {left > 0 ? <span className="small num ab-rest" style={{ display: 'block', width: 'fit-content' }}>Rest {formatClock(Math.ceil(left))}</span> : draft.date !== todayStr() ? <span className="small">From {formatWeekdayDate(draft.date)}</span> : null}
      </span>
      <span className="btn compact">Resume</span>
    </button>
  );
}

const TABS = [{ id: 'today', label: 'Home', icon: 'house' }, { id: 'lifts', label: 'Lifts', icon: 'dumbbell' }, { id: 'history', label: 'History', icon: 'calendar' }];

const systemLight = matchMedia('(prefers-color-scheme: light)');
function applyTheme(theme) {
  const light = theme === 'light' || (theme !== 'dark' && systemLight.matches);
  document.documentElement.className = (light ? 'light' : 'dark') + (typeof document.startViewTransition === 'function' ? ' vt' : '');
  document.querySelector('meta[name=theme-color]').content = light ? '#f4f4f5' : '#09090b';
  const scheme = document.querySelector('meta[name=color-scheme]');
  if (scheme) scheme.content = light ? 'light' : 'dark';
  document.documentElement.style.backgroundColor = light ? '#f4f4f5' : '#09090b';
}

function App({ initial }) {
  const [data, setData] = useState(initial);
  const dataRef = useRef(initial);
  const [draft, setDraftState] = useState(() => (initial ? restoreDraft(loadDraft(), initial) : null));
  const draftRef = useRef(draft);
  const [tab, setTab] = useState('today');
  const [filter, setFilter] = useState('all');
  const [day, setDay] = useState(null);
  const [toasts, setToasts] = useState([]);
  const [rest, setRest] = useState(() => loadRest());
  const [theme, setThemeState] = useState(() => localStorage.getItem('gym_theme') || 'system');

  // ---------- Messages ----------
  const toast = useCallback((message, { action = null } = {}) => {
    const id = uuid();
    setToasts([{ id, message, action }]);
    setTimeout(() => setToasts(list => list.map(t => (t.id === id ? { ...t, leaving: true } : t))), action ? 6000 : 3200);
    setTimeout(() => setToasts(list => list.filter(t => t.id !== id)), action ? 6200 : 3400);
  }, []);
  // An Undo is only good until the next change; after that it would take the newer change with it.
  const clearToastAction = useCallback(() => setToasts(list => (list.some(t => t.action) ? list.filter(t => !t.action) : list)), []);

  // Whatever opens next needs the space at the bottom of the screen.
  const nav = useLayers(useCallback(() => setToasts([]), []));
  const { open, close } = nav;

  // ---------- Writing ----------
  const commit = useCallback(next => {
    clearToastAction();
    try { saveData(next); } catch (e) {
      toast('Could not save: this phone is out of space for the app. Save a backup from Settings now.');
      return false;
    }
    dataRef.current = next;
    setData(next);
    return true;
  }, []);

  const change = useCallback(fn => { const next = deepClone(dataRef.current); fn(next); return commit(ensureData(next)); }, []);

  const changeWithUndo = (message, fn) => {
    const before = dataRef.current;
    if (change(fn)) toast(message, { action: { label: 'Undo', run: () => { commit(before); toast('Put back'); } } });
  };

  const setDraft = useCallback(next => {
    clearToastAction();
    const value = typeof next === 'function' ? next(draftRef.current) : next;
    draftRef.current = value;
    setDraftState(value);
    if (value) saveDraft(value); else clearDraft();
  }, []);

  // ---------- Rest ----------
  const putRest = useCallback(next => { setRest(prev => { const value = typeof next === 'function' ? next(prev) : next; storeRest(value); return value; }); }, []);
  const startRest = useCallback(seconds => putRest({ endAt: Date.now() + seconds * 1000, total: seconds }), []);
  const addRest = useCallback(seconds => putRest(r => r && { endAt: r.endAt + seconds * 1000, total: r.total + seconds }), []);
  const stopRest = useCallback(() => putRest(null), []);
  useEffect(() => {
    if (!rest) return undefined;
    const ring = setTimeout(() => { if (Date.now() - rest.endAt < 4000) announceRestOver(); }, Math.max(0, rest.endAt - Date.now()));
    const drop = setTimeout(() => putRest(null), Math.max(0, rest.endAt + 5 * 60000 - Date.now()));
    return () => { clearTimeout(ring); clearTimeout(drop); };
  }, [rest]);

  // ---------- Settings ----------
  const settings = useMemo(() => {
    const s = (data && data.settings) || {};
    return { ...DEFAULT_SETTINGS, ...s, rest: { ...DEFAULT_SETTINGS.rest, ...(s.rest || {}) } };
  }, [data]);
  const saveSettings = patch => change(d => { d.settings = { ...(d.settings || {}), ...patch }; });
  const setTheme = mode => { localStorage.setItem('gym_theme', mode); setThemeState(mode); applyTheme(mode); };
  useEffect(() => {
    const onChange = () => applyTheme(theme);
    systemLight.addEventListener('change', onChange);
    return () => systemLight.removeEventListener('change', onChange);
  }, [theme]);

  const onWorkout = nav.layers.some(l => l.type === 'workout' && !l.leaving);
  useWakeLock(settings.awake && onWorkout && !!draft);

  // ---------- Workouts ----------
  const openWorkout = () => { if (!nav.isOpen('workout')) open('workout'); };
  const begin = d => { setDraft(d); openWorkout(); };
  const startWorkout = catId => {
    if (draftRef.current) { openWorkout(); return; }
    const today = todayStr();
    if (!getWorkoutEntries(dataRef.current, catId, today).length) { begin(createDraft(dataRef.current, catId)); return; }
    open('menu', {
      title: `You already did ${getCategoryName(catId)} today`,
      items: [
        { icon: 'play', label: 'Carry on with it', note: 'Opens what you logged so you can add to it', onClick: () => begin(draftFromWorkout(dataRef.current, catId, today, { withTemplate: true })) },
        { icon: 'plus', label: 'Start a second one', note: 'Its sets are added to the first when you save', onClick: () => begin(createDraft(dataRef.current, catId)) }
      ]
    });
  };

  const saveWorkout = template => {
    const { data: next, report } = applyDraft(dataRef.current, draftRef.current, { template });
    const name = getCategoryName(draftRef.current.catId);
    if (!commit(next)) return;
    setDraft(null);
    stopRest();
    setTab('today');
    close(nav.depth(), () => toast(report.combined ? `${name} saved, added to the one from the same day` : template ? `${name} saved, and your ${name} workout is updated` : `${name} saved`));
  };

  // `stay` keeps a saved workout's page open after the save and hands it the new data.
  const saveEdit = (edited, release, stay) => {
    const write = () => {
      const { data: next } = applyDraft(dataRef.current, edited);
      if (!commit(next)) return;
      release();
      if (stay && draftHasSets(edited)) {
        nav.patch(l => (l.type === 'review' && edited.source && l.params.date === edited.source.date && l.params.catId === edited.catId ? { ...l, params: { ...l.params, date: edited.date } } : l));
        stay(next, edited.date);
        toast('Changes saved');
        return;
      }
      close(1, () => toast(stay ? 'Workout deleted' : 'Changes saved'));
    };
    if (draftHasSets(edited)) { write(); return; }
    if (!edited.source) { toast('Log at least one set first'); return; }
    open('confirm', { title: 'Delete this workout?', message: 'There are no sets left in it.', confirm: 'Delete workout', danger: true, onConfirm: write });
  };

  const discardWorkout = () => {
    const drop = () => {
      const before = draftRef.current;
      close(1, () => { setDraft(null); stopRest(); toast('Workout discarded', { action: { label: 'Undo', run: () => setDraft(before) } }); });
    };
    if (!draftHasSets(draftRef.current)) { drop(); return; }
    open('confirm', { title: 'Discard this workout?', message: `${count(draftRef.current.exStates.reduce((n, ex) => n + loggedCount(ex), 0), 'logged set')} will not be saved.`, confirm: 'Discard', danger: true, cancel: 'Keep it', onConfirm: drop });
  };

  const deleteWorkout = (catId, date) => changeWithUndo(`${getCategoryName(catId)} deleted`, d => {
    getLibrary(d).forEach(ex => { ex.sessions = ex.sessions.filter(s => !(s.date === date && s.catId === catId)); });
    setWorkoutMinutes(d, catId, date, null);
  });
  const deleteSession = (exId, session) => changeWithUndo('Lift removed from that day', d => {
    const ex = getExercise(d, exId);
    ex.sessions = ex.sessions.filter(s => !(s.date === session.date && s.catId === session.catId));
  });

  // ---------- Library ----------
  const openPicker = params => open('picker', { ...params, onPick: id => params.onPick(id, dataRef.current) });

  const createLift = name => {
    const id = uuid();
    change(d => { d.exercises.push({ id, name, repRange: '', sessions: [] }); });
    return id;
  };

  const saveLift = ({ id, name, catIds, rule }) => {
    const exId = id || uuid();
    const ok = change(d => {
      let ex = getExercise(d, exId);
      if (!ex) { ex = { id: exId, name, repRange: '', sessions: [] }; d.exercises.push(ex); }
      ex.name = name;
      if (rule) ex.rule = rule; else delete ex.rule;
      setExerciseTemplates(d, exId, catIds);
    });
    if (!ok) return;
    if (draftRef.current && draftRef.current.exStates.some(ex => ex.id === exId)) setDraft(d => ({ ...d, exStates: d.exStates.map(ex => (ex.id === exId ? { ...ex, name } : ex)) }));
    toast(id ? 'Saved' : `${name} added`);
  };

  const setTemplate = (catId, ids) => change(d => { d.templates[catId] = { exerciseIds: ids }; });

  // Adding to a workout that is open right now adds it there too, instead of quietly waiting for next week.
  const addToTemplate = (catId, exId) => {
    if (!change(d => { d.templates[catId] = { exerciseIds: [...getTemplateIds(d, catId).filter(id => id !== exId), exId] }; })) return;
    const name = getExercise(dataRef.current, exId).name;
    const current = draftRef.current;
    if (current && current.catId === catId && !current.exStates.some(ex => ex.id === exId)) {
      setDraft(d => addExercise(d, dataRef.current, exId));
      toast(`${name} added, here and in the workout you have open`);
    } else toast(`${name} added to ${getCategoryName(catId)}`);
  };
  const removeFromTemplate = (catId, exId) => changeWithUndo(`${getExercise(dataRef.current, exId).name} is out of ${getCategoryName(catId)}. History kept.`, d => {
    d.templates[catId] = { exerciseIds: getTemplateIds(d, catId).filter(id => id !== exId) };
  });

  const mergeLift = exId => {
    const source = getExercise(dataRef.current, exId);
    openPicker({
      title: `Merge ${source.name} into`, create: false, exclude: [exId],
      note: `Pick the lift to keep. It takes over all of ${source.name}'s sessions and its place in your workouts.`,
      onPick: targetId => {
        const target = getExercise(dataRef.current, targetId);
        open('confirm', {
          title: `Merge into ${target.name}?`, message: `${count(source.sessions.length, 'session')} move to ${target.name}, and ${source.name} leaves your library. You can undo this from Settings.`, confirm: 'Merge',
          onConfirm: () => {
            saveUndoPoint(dataRef.current, 'merge');
            if (!commit(mergeExercises(deepClone(dataRef.current), exId, targetId))) return;
            if (draftRef.current) setDraft(d => restoreDraft(remapDraft(d, { [exId]: targetId }), dataRef.current));
            nav.patch(l => (l.params.exId === exId ? { ...l, params: { ...l.params, exId: targetId } } : l));
            toast(`Merged into ${target.name}`);
          }
        });
      }
    });
  };

  const deleteLift = exId => {
    const ex = getExercise(dataRef.current, exId);
    const inDraft = draftRef.current && draftRef.current.exStates.find(e => e.id === exId);
    open('confirm', {
      title: `Delete ${ex.name}?`, danger: true, confirm: 'Delete',
      message: `This also deletes its ${count(ex.sessions.length, 'session')}${inDraft && hasLoggedExerciseData(inDraft) ? ' and the sets you logged today' : ''}. To stop doing it but keep the history, take it out of your workouts instead.`,
      onConfirm: () => {
        saveUndoPoint(dataRef.current, 'delete');
        if (!change(d => { d.exercises = d.exercises.filter(e => e.id !== exId); })) return;
        if (inDraft) setDraft(d => dropFromDraft(d, exId));
        const say = () => toast(`${ex.name} deleted. You can undo this from Settings.`);
        const top = nav.top();
        if (top && top.type === 'lift' && top.params.exId === exId) close(1, say); else say();
      }
    });
  };

  // ---------- Treadmill ----------
  const saveCardio = entry => { if (change(d => { upsertCardioEntry(d, entry); })) toast(entry.id ? 'Saved' : 'Treadmill logged'); };
  const deleteCardio = id => changeWithUndo('Treadmill session deleted', d => removeCardioEntry(d, id));

  // ---------- Backups ----------
  const exportBackup = async () => {
    const full = getDataWithComputedStats(dataRef.current, { lastExport: true });
    const name = `gym-backup-${todayStr()}.json`;
    const file = new File([JSON.stringify(full, null, 2)], name, { type: 'application/json' });
    const touch = matchMedia('(pointer: coarse)').matches;
    if (touch && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); } catch (e) {
        if (e.name === 'AbortError') return;
        download(file, name);
      }
    } else download(file, name);
    change(d => { d._lastExport = todayStr(); });
    toast('Backup saved');
  };

  const adopt = (next, message) => {
    if (!commit(next)) return;
    if (draftRef.current) setDraft(d => restoreDraft(d, next));
    toast(message);
  };

  const importBackup = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      let found = null;
      try { found = readImport(JSON.parse(await file.text())); } catch (e) { /* reported below */ }
      if (!found) { toast("That file isn't a gym backup"); return; }
      const current = dataRef.current;
      if (found.kind === 'workout') {
        const name = getCategoryName(found.catId);
        open('confirm', {
          title: `Replace your ${name} workout?`, message: `This file holds ${count(found.count, 'lift')} for ${name}. It replaces that workout and its sessions, and leaves the rest alone.`, confirm: 'Replace',
          onConfirm: () => {
            saveUndoPoint(current, 'restore');
            const idMap = {};
            const next = mergeCategoryIntoData(deepClone(current), found.catId, found.raw, idMap);
            if (draftRef.current) setDraft(d => remapDraft(d, idMap));
            adopt(next, `${name} restored`);
          }
        });
        return;
      }
      const latest = getLibrary(found.data).flatMap(ex => ex.sessions.map(s => s.date)).sort().pop();
      const summary = `${count(getLibrary(found.data).length, 'lift')} and ${count(countSessions(found.data), 'session')}${latest ? `, up to ${formatDate(latest)}` : ''}`;
      const finish = () => adopt(found.data, found.merges.length ? describeMerges(found.merges) : 'Backup restored');
      if (!current || !countSessions(current)) { finish(); return; }
      open('confirm', {
        title: 'Replace everything with this backup?', message: `The backup has ${summary}. It replaces the ${count(countSessions(current), 'session')} on this phone. You can undo this from Settings.`, confirm: 'Replace', danger: true,
        onConfirm: () => { saveUndoPoint(current, 'restore'); finish(); }
      });
    };
    input.click();
  };

  const undoBigChange = () => {
    const point = loadUndoPoint();
    if (!point) return;
    open('confirm', {
      title: `Undo the last ${point.reason}?`, message: `Your data goes back to how it was on ${new Date(point.at).toLocaleString('en-US', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}. Anything logged since then is lost.`, confirm: 'Go back',
      onConfirm: () => { clearUndoPoint(); adopt(ensureData(point.data), 'Put back'); }
    });
  };

  const resetAll = () => open('confirm', {
    title: 'Erase everything?', message: `All ${count(countSessions(dataRef.current), 'session')}, your lifts and any open workout. Save a backup first if you might want them.`, confirm: 'Erase', danger: true,
    onConfirm: () => {
      saveUndoPoint(dataRef.current, 'erase');
      localStorage.removeItem(V1_BACKUP_KEY);
      setDraft(null);
      stopRest();
      if (commit(emptyData())) toast('Everything is erased. You can undo this from Settings.');
    }
  });

  // ---------- Updates ----------
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    // Caches are listed oldest first, so if the last one is not ours a newer build is ready on the phone. (The version
    // before this one named its cache gym-v18; that one is only ever older.)
    let told = false;
    const check = async () => {
      const builds = (await caches.keys()).filter(k => /^gym-[0-9a-f]{10}$/.test(k));
      if (told || !builds.length || builds[builds.length - 1] === `gym-${__BUILD__}`) return;
      told = true;
      toast('A new version is ready', { action: { label: 'Reload', run: () => location.reload() } });
    };
    // A Home Screen app can stay open for days, so look for a new build whenever it comes back into view.
    const look = () => document.visibilityState === 'visible' && navigator.serviceWorker.getRegistration().then(reg => reg && reg.update()).then(check).catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', check);
    document.addEventListener('visibilitychange', look);
    setInterval(look, 5 * 60 * 1000);   // and every few minutes while it stays open
    navigator.serviceWorker.register('sw.js').then(look).catch(() => {});
  }, []);

  const app = {
    data, draft, settings, rest, theme, toast, clearToastAction, open, close, guard: nav.guard,
    startRest, addRest, stopRest, saveSettings, setTheme,
    startWorkout, openWorkout, updateDraft: setDraft, saveWorkout, saveEdit, discardWorkout, deleteWorkout, deleteSession,
    openPicker, createLift, saveLift, setTemplate, addToTemplate, removeFromTemplate, deleteLift,
    openCoach: catId => open('coach', { text: buildCoachPrompt(dataRef.current, catId, draftRef.current) }),
    saveCardio, deleteCardio, exportBackup, importBackup, undoBigChange, resetAll,
    openLifts: f => { setFilter(f); setTab('lifts'); },
    showDay: date => { setDay(date); setTab('history'); }
  };
  // Merging starts from a sheet that has to close first, so it is reached as a layer name that opens the picker.
  const realOpen = app.open;
  app.open = (type, params) => (type === 'mergeLift' ? mergeLift(params.exId) : realOpen(type, params));

  const openLayers = nav.layers.filter(l => !l.leaving);
  const top = openLayers[openLayers.length - 1];
  return (
    <AppProvider value={app}>
      <div className="app" inert={top ? '' : undefined}>
        {!data ? <Welcome onStart={adopt} /> : (
          <>
            {tab === 'today' && <TodayPage />}
            {tab === 'lifts' && <LiftsPage filter={filter} setFilter={setFilter} />}
            {tab === 'history' && <HistoryPage day={day} setDay={setDay} />}
            {draft && <ActiveBar />}
            <nav className="tabs" aria-label="Main">
              {TABS.map(t => (
                <button key={t.id} aria-current={tab === t.id ? 'page' : undefined} onClick={() => { if (t.id === 'history') setDay(null); setTab(t.id); }}>
                  <Icon name={t.icon} size={24} />{t.label}
                </button>
              ))}
            </nav>
          </>
        )}
      </div>
      {nav.layers.map(layer => {
        const { view: View, up, sheet } = LAYERS[layer.type];
        return <Layer key={layer.key} layer={layer} up={up} sheet={sheet} covered={top && layer !== top}><View {...layer.params} layerKey={layer.key} /></Layer>;
      })}
      <div className="toasts" role="status">
        {toasts.map(t => (
          <div key={t.id} className={`toast${t.leaving ? ' leaving' : ''}`}>
            <span>{t.message}</span>
            {t.action && <button onClick={() => { setToasts(list => list.filter(x => x.id !== t.id)); t.action.run(); }}>{t.action.label}</button>}
          </div>
        ))}
      </div>
    </AppProvider>
  );
}

function download(file, name) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ---------- First run ----------

function Welcome({ onStart }) {
  const { importBackup, toast } = useApp();
  const [bundled, setBundled] = useState(null);
  useEffect(() => { fetchBundledData().then(setBundled); }, []);
  const last = bundled && getLibrary(bundled).flatMap(ex => ex.sessions.map(s => s.date)).sort().pop();
  return (
    <div className="page">
      <div className="scroll" style={{ paddingTop: 'calc(var(--top) + 48px)' }}>
        <h1 className="headline">Your gym log</h1>
        <p className="muted" style={{ marginBottom: 28 }}>Everything you log stays on this phone. If you have used the app before, restore your backup to pick up where you left off.</p>
        <div style={{ display: 'grid', gap: 10 }}>
          <button className="btn primary block" onClick={importBackup}><Icon name="download" size={18} /> Restore from a backup</button>
          {bundled && <button className="btn block" onClick={() => onStart(bundled, 'History loaded')}>Use the built-in history, up to {formatDate(last)}</button>}
          <button className="btn block" onClick={() => { onStart(emptyData(), 'Ready. Start a workout and add your lifts as you go.'); }}>Start empty</button>
        </div>
      </div>
    </div>
  );
}

// ---------- If something breaks ----------

// The log matters more than the app: whatever goes wrong, leave a way to get it off the phone.
class Safety extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    const save = () => download(new File([localStorage.getItem('gym_data') || '{}'], 'gym-data.json', { type: 'application/json' }), `gym-backup-${todayStr()}.json`);
    return (
      <div className="page"><div className="scroll" style={{ paddingTop: 'calc(var(--top) + 48px)' }}>
        <h1 className="headline">Something went wrong</h1>
        <p className="muted" style={{ marginBottom: 20 }}>Your log is still on this phone. Reload to try again, and save a backup first to be safe.</p>
        <div style={{ display: 'grid', gap: 10 }}>
          <button className="btn primary block" onClick={() => location.reload()}>Reload</button>
          <button className="btn block" onClick={save}>Save a backup</button>
        </div>
        <pre className="coach" style={{ marginTop: 20 }}>{String(this.state.error && this.state.error.message)}</pre>
      </div></div>
    );
  }
}

function start() {
  const loaded = loadData();
  installEdgeSwipe();
  createRoot(document.getElementById('root')).render(<Safety><App initial={loaded ? loaded.data : null} /></Safety>);
}
start();
