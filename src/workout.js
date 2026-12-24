// ==================== WORKOUT IN PROGRESS ====================
// Everything that can happen to a workout while it is open, as plain functions on a draft:
//   { catId, date, startTime, lastLoggedAt, exStates: [{ id, name, sets, note, order }], removed, source }
//
// Nothing here touches logged history. Adding, swapping or removing an exercise changes the draft only; history is
// written once, by applyDraft, when the workout is saved.
//   removed — template exercises taken out of this workout, so finishing can offer to update the template
//   source  — set when the draft came from a saved workout ({ catId, date, ids }); saving replaces that workout
import {
  uuid, todayStr, deepClone, ensureData, getExercise, getTemplateIds, getTemplateExercises, getWorkoutEntries, getLibrary
} from './data.js';
import { normalizeWorkoutOrders, getNextWorkoutOrder, getPositiveOrder, hasLoggedExerciseData, isLoggedSet } from './stats.js';
import { getProgress } from './progress.js';

const DEFAULT_SETS = 3;
const emptySet = (weight = 0) => ({ id: uuid(), weight, reps: 0, effort: 0 });

// The sets to start an exercise with: as many as last time, at the weight today's goal asks for.
export function planSets(data, exId, date) {
  const ex = getExercise(data, exId);
  const goal = ex ? getProgress(data, ex, { before: date }).goal : null;
  return goal ? goal.sets.map(g => emptySet(g.weight)) : Array.from({ length: DEFAULT_SETS }, () => emptySet());
}

function newItem(data, exId, date) {
  const ex = getExercise(data, exId);
  return { id: exId, name: ex ? ex.name : 'Exercise', sets: planSets(data, exId, date), note: '', order: null };
}

export function createDraft(data, catId, { date = todayStr(), now = Date.now() } = {}) {
  return {
    catId, date, startTime: now, lastLoggedAt: null, removed: [], source: null,
    exStates: getTemplateExercises(data, catId).map(ex => newItem(data, ex.id, date))
  };
}

// Open a saved workout again: exactly what was logged, in the order it was done. `withTemplate` also lists the
// exercises of the template that were not done, for carrying on with a workout saved too early.
export function draftFromWorkout(data, catId, date, { withTemplate = false, now = Date.now() } = {}) {
  const logged = getWorkoutEntries(data, catId, date)
    .map(({ ex, session }, i) => ({ ex, session, i }))
    .sort((a, b) => (getPositiveOrder(a.session.order) || a.i + 1) - (getPositiveOrder(b.session.order) || b.i + 1) || a.i - b.i)
    .map(({ ex, session }) => ({
      id: ex.id, name: ex.name, note: session.note || '', order: getPositiveOrder(session.order),
      sets: (session.sets || []).filter(s => withTemplate || Number(s.reps) > 0).map(s => ({ id: uuid(), weight: Number(s.weight) || 0, reps: Number(s.reps) || 0, effort: Number(s.effort) || 0 }))
    }));
  const ids = logged.map(e => e.id);
  const rest = withTemplate ? getTemplateIds(data, catId).filter(id => !ids.includes(id)).map(id => newItem(data, id, date)) : [];
  return {
    catId, date, startTime: now, lastLoggedAt: null, removed: [],
    source: { catId, date, ids },
    exStates: normalizeWorkoutOrders([...logged, ...rest])
  };
}

// Drafts written by the previous version (or half-written ones) are brought to this shape instead of being dropped.
export function restoreDraft(raw, data) {
  if (!raw || typeof raw !== 'object' || !raw.catId || !Array.isArray(raw.exStates)) return null;
  return {
    catId: raw.catId,
    date: raw.date || todayStr(),
    startTime: raw.startTime || Date.now(),
    lastLoggedAt: raw.lastLoggedAt || null,
    removed: Array.isArray(raw.removed) ? raw.removed : [],
    source: raw.source || null,
    exStates: normalizeWorkoutOrders(raw.exStates.filter(ex => ex && ex.id).map(ex => {
      const lib = getExercise(data, ex.id);
      return {
        id: ex.id, name: lib ? lib.name : ex.name || 'Exercise', note: ex.note || '', order: getPositiveOrder(ex.order),
        sets: (ex.sets || []).map(s => ({ id: s.id || uuid(), weight: Number(s.weight) || 0, reps: Number(s.reps) || 0, effort: Number(s.effort) || 0 }))
      };
    }))
  };
}

const withItems = (draft, exStates) => ({ ...draft, exStates: normalizeWorkoutOrders(exStates) });
const patchItem = (draft, index, fn) => withItems(draft, draft.exStates.map((ex, i) => (i === index ? fn(ex) : ex)));

// "2 of 5 lifts done": a lift counts once every one of its sets is logged.
export const liftsDone = draft => `${draft.exStates.filter(isItemDone).length} of ${draft.exStates.length} ${draft.exStates.length === 1 ? 'lift' : 'lifts'} done`;

export const loggedCount = ex => ex.sets.filter(isLoggedSet).length;
export const isItemDone = ex => ex.sets.length > 0 && loggedCount(ex) === ex.sets.length;
export const draftHasSets = draft => !!draft && draft.exStates.some(hasLoggedExerciseData);

// ---------- Sets ----------

// Log (or correct) a set. A new weight carries over to the sets after it that were waiting at the old one.
export function logSet(draft, index, setIndex, { weight, reps, effort = 0 }, now = Date.now()) {
  const next = patchItem(draft, index, ex => {
    const old = Number(ex.sets[setIndex].weight);
    const sets = ex.sets.map((s, i) => {
      if (i === setIndex) return { ...s, weight, reps, effort };
      return i > setIndex && !isLoggedSet(s) && Number(s.weight) === old ? { ...s, weight } : s;
    });
    const order = getPositiveOrder(ex.order) || (sets.some(isLoggedSet) ? getNextWorkoutOrder(normalizeWorkoutOrders(draft.exStates)) : null);
    return { ...ex, sets, order };
  });
  return { ...next, lastLoggedAt: now };
}

export const clearSet = (draft, index, setIndex) =>
  patchItem(draft, index, ex => ({ ...ex, sets: ex.sets.map((s, i) => (i === setIndex ? { ...s, reps: 0, effort: 0 } : s)) }));

export const addSet = (draft, index) =>
  patchItem(draft, index, ex => ({ ...ex, sets: [...ex.sets, emptySet(ex.sets.length ? ex.sets[ex.sets.length - 1].weight : 0)] }));

export const removeSet = (draft, index, setIndex) =>
  patchItem(draft, index, ex => ({ ...ex, sets: ex.sets.filter((_, i) => i !== setIndex) }));

export const setNote = (draft, index, note) => patchItem(draft, index, ex => ({ ...ex, note }));

// ---------- Exercises ----------

export function addExercise(draft, data, exId) {
  if (draft.exStates.some(ex => ex.id === exId)) return draft;
  return { ...withItems(draft, [...draft.exStates, newItem(data, exId, draft.date)]), removed: draft.removed.filter(id => id !== exId) };
}

export function removeExercise(draft, index) {
  const { id } = draft.exStates[index];
  return { ...withItems(draft, draft.exStates.filter((_, i) => i !== index)), removed: [...new Set([...draft.removed, id])] };
}

// Do something else instead. Sets already logged stay with the exercise they were done on, and the new one follows it.
export function swapExercise(draft, data, index, exId) {
  if (draft.exStates.some(ex => ex.id === exId)) return draft;
  const old = draft.exStates[index];
  const kept = old.sets.filter(isLoggedSet);
  const items = [...draft.exStates];
  items.splice(index, 1, ...(kept.length ? [{ ...old, sets: kept }] : []), newItem(data, exId, draft.date));
  const removed = draft.removed.filter(id => id !== exId);
  return { ...withItems(draft, items), removed: kept.length ? removed : [...new Set([...removed, old.id])] };
}

// Move an exercise up (-1) or down (+1). Between two exercises already done, that corrects the order they were done in.
export function moveExercise(draft, index, direction) {
  const to = index + direction;
  if (to < 0 || to >= draft.exStates.length) return draft;
  const items = [...draft.exStates];
  const a = { ...items[index] };
  const b = { ...items[to] };
  if (getPositiveOrder(a.order) && getPositiveOrder(b.order)) [a.order, b.order] = [b.order, a.order];
  items[index] = b;
  items[to] = a;
  return withItems(draft, items);
}

// Keep an open workout pointing at the right exercises after a merge in the library.
export function remapDraft(draft, idMap) {
  if (!draft) return draft;
  const items = [];
  draft.exStates.forEach(ex => {
    const id = idMap[ex.id] || ex.id;
    const twin = items.find(i => i.id === id);
    if (!twin) { items.push({ ...ex, id }); return; }
    const logged = [...twin.sets.filter(isLoggedSet), ...ex.sets.filter(isLoggedSet)];
    if (logged.length) twin.sets = logged;
    twin.note = [twin.note, ex.note].filter(Boolean).join(' · ');
    twin.order = getPositiveOrder(twin.order) || getPositiveOrder(ex.order);
  });
  const source = draft.source ? { ...draft.source, ids: [...new Set(draft.source.ids.map(id => idMap[id] || id))] } : null;
  return { ...withItems(draft, items), removed: draft.removed.map(id => idMap[id] || id), source };
}

export function dropFromDraft(draft, exId) {
  if (!draft) return draft;
  return { ...withItems(draft, draft.exStates.filter(ex => ex.id !== exId)), removed: draft.removed.filter(id => id !== exId) };
}

// ---------- Finishing ----------

// How the template would change if this workout became the new normal, or null when it already matches.
export function getTemplateChange(data, draft) {
  const template = getTemplateIds(data, draft.catId);
  const present = draft.exStates.map(ex => ex.id);
  const added = present.filter(id => !template.includes(id));
  const removed = draft.removed.filter(id => template.includes(id) && !present.includes(id));
  if (!added.length && !removed.length) return null;
  const next = [...template];
  added.forEach(id => { // sits after whatever came before it in the workout, which puts a swap in the old one's place
    const before = present.slice(0, present.indexOf(id)).reverse().find(p => next.includes(p));
    next.splice(before ? next.indexOf(before) + 1 : 0, 0, id);
  });
  return { added, removed, exerciseIds: next.filter(id => !removed.includes(id)) };
}

export const workoutKey = (catId, date) => `${catId}|${date}`;

export function getWorkoutMinutes(data, catId, date) {
  const meta = data.workoutMeta && data.workoutMeta[workoutKey(catId, date)];
  return meta && meta.minutes > 0 ? meta.minutes : null;
}

export function setWorkoutMinutes(data, catId, date, minutes) {
  data.workoutMeta = { ...(data.workoutMeta || {}) };
  if (minutes > 0) data.workoutMeta[workoutKey(catId, date)] = { minutes: Math.round(minutes) };
  else delete data.workoutMeta[workoutKey(catId, date)];
}

// Write a finished (or edited) workout into history. Returns new data; the input is untouched.
//   - only sets with reps are saved
//   - a second workout of the same kind on the same day adds to the first, never replaces it
//   - an exercise that has left the library is put back, so nothing logged is ever dropped
export function applyDraft(data, draft, { template = null } = {}) {
  const next = deepClone(data);
  const { catId, date, source } = draft;
  const report = { saved: 0, combined: 0, restored: [] };

  if (source) {
    getLibrary(next).forEach(ex => {
      if (source.ids.includes(ex.id)) ex.sessions = (ex.sessions || []).filter(s => !(s.date === source.date && s.catId === source.catId));
    });
  }

  const items = normalizeWorkoutOrders(draft.exStates).filter(hasLoggedExerciseData).sort((a, b) => a.order - b.order);
  const offset = getWorkoutEntries(next, catId, date).length;
  items.forEach((item, i) => {
    let ex = getExercise(next, item.id);
    if (!ex) {
      ex = { id: item.id, name: item.name || 'Exercise', repRange: '', sessions: [] };
      next.exercises.push(ex);
      report.restored.push(ex.name);
    }
    const sets = item.sets.filter(isLoggedSet).map(s => ({ weight: Number(s.weight) || 0, reps: Number(s.reps), effort: Number(s.effort) || 0 }));
    const note = String(item.note || '').trim();
    const same = (ex.sessions || []).find(s => s.date === date && s.catId === catId);
    if (same) {
      same.sets = [...(same.sets || []), ...sets];
      same.note = [same.note, note].filter(Boolean).join(' · ');
      report.combined += 1;
    } else {
      ex.sessions = [...(ex.sessions || []), { date, catId, note, order: offset + i + 1, sets }];
    }
    report.saved += 1;
  });

  // Time from start to the last set, so forgetting to press Finish does not log a five-hour workout.
  if (!source || source.date !== date) {
    const carried = source ? getWorkoutMinutes(next, source.catId, source.date) : null;
    const timed = !source && draft.startTime != null && draft.lastLoggedAt ? (draft.lastLoggedAt - draft.startTime) / 60000 : null;
    if (source) setWorkoutMinutes(next, source.catId, source.date, null);
    const minutes = (getWorkoutMinutes(next, catId, date) || 0) + (carried || timed || 0);
    if (minutes >= 1) setWorkoutMinutes(next, catId, date, minutes);
  }
  if (source && !items.length) setWorkoutMinutes(next, source.catId, source.date, null);
  if (template) next.templates[catId] = { exerciseIds: template };
  return { data: ensureData(next), report };
}
