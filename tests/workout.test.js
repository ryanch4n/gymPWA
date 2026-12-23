// The open workout: adding, swapping and removing exercises, and saving without ever losing a set.
import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyData, getExercise, getTemplateIds, getWorkoutEntries, countSessions } from '../src/data.js';
import {
  createDraft, draftFromWorkout, restoreDraft, logSet, clearSet, addSet, removeSet, addExercise, removeExercise, swapExercise, moveExercise,
  remapDraft, dropFromDraft, getTemplateChange, applyDraft, getWorkoutMinutes, draftHasSets
} from '../src/workout.js';
import { lift } from './helpers.js';

const DAY = '2026-01-08';
function gym() {
  const data = emptyData();
  data.exercises = [
    lift('bench', ['2026-01-01', [80, 15], [80, 13], [80, 10]]),
    lift('fly', ['2026-01-01', [90, 15], [90, 15], [90, 15]]),
    lift('dips', ['2026-01-01', [0, 12], [0, 10]]),
    lift('press', ['2026-01-01', [40, 10]])
  ];
  data.templates.push.exerciseIds = ['bench', 'fly', 'dips'];
  return data;
}
const start = data => createDraft(data, 'push', { date: DAY, now: 0 });
const ids = draft => draft.exStates.map(e => e.id);
const log = (draft, i, si, weight, reps) => logSet(draft, i, si, { weight, reps, effort: 0 }, 60000 * 30);
const setsOf = (data, id, date = DAY) => ((getExercise(data, id).sessions.find(s => s.date === date) || {}).sets || []).map(s => [s.weight, s.reps]);

test('a workout starts from the goals: same weight while building reps, the next weight when it is time', () => {
  const d = start(gym());
  assert.deepEqual(d.exStates.map(e => e.sets.map(s => s.weight)), [[80, 80, 80], [95, 95, 95], [0, 0]]);
  assert.ok(d.exStates.every(e => e.sets.every(s => s.reps === 0)), 'nothing counts until it is logged');
  assert.equal(draftHasSets(d), false);
});

test('logging: order follows what was done first, and a changed weight carries to the sets still to come', () => {
  let d = log(start(gym()), 1, 0, 100, 8);
  assert.deepEqual(d.exStates[1].sets.map(s => s.weight), [100, 100, 100]);
  d = log(d, 0, 0, 80, 15);
  assert.deepEqual(d.exStates.map(e => e.order), [2, 1, null]);
  d = log(d, 1, 2, 95, 8);
  assert.deepEqual(d.exStates[1].sets.map(s => s.weight), [100, 100, 95], 'only later sets follow');
  assert.equal(clearSet(d, 0, 0).exStates[0].order, null);
});

test('an added set waits to be logged instead of counting as done', () => {
  const d = addSet(log(start(gym()), 0, 0, 80, 15), 0);
  assert.deepEqual(d.exStates[0].sets.map(s => [s.weight, s.reps]), [[80, 15], [80, 0], [80, 0], [80, 0]]);
  assert.equal(removeSet(d, 0, 3).exStates[0].sets.length, 3);
});

test('adding, removing and swapping mid-workout never touches history', () => {
  const data = gym();
  const before = JSON.stringify(data);
  let d = start(data);
  d = addExercise(d, data, 'press');
  assert.deepEqual(ids(d), ['bench', 'fly', 'dips', 'press']);
  assert.equal(addExercise(d, data, 'press'), d, 'no doubles');
  d = removeExercise(d, 1);
  assert.deepEqual([ids(d), d.removed], [['bench', 'dips', 'press'], ['fly']]);
  d = addExercise(d, data, 'fly');
  assert.deepEqual(d.removed, []);
  assert.equal(JSON.stringify(data), before);
  const saved = applyDraft(data, removeExercise(log(d, 0, 0, 80, 15), 1)).data;
  assert.equal(countSessions(saved), countSessions(data) + 1);
  assert.deepEqual(setsOf(saved, 'fly', '2026-01-01'), [[90, 15], [90, 15], [90, 15]]);
});

test('swapping keeps sets already logged on the exercise they were done on', () => {
  const data = gym();
  const clean = swapExercise(start(data), data, 1, 'press');
  assert.deepEqual([ids(clean), clean.removed], [['bench', 'press', 'dips'], ['fly']]);
  const half = swapExercise(log(start(data), 1, 0, 95, 8), data, 1, 'press');
  assert.deepEqual(ids(half), ['bench', 'fly', 'press', 'dips']);
  assert.equal(half.exStates[1].sets.length, 1);
  assert.deepEqual(half.removed, []);
});

test('finishing offers the template change, with a swap taking the old place', () => {
  const data = gym();
  assert.equal(getTemplateChange(data, log(start(data), 0, 0, 80, 15)), null);
  let d = swapExercise(start(data), data, 1, 'press');
  assert.deepEqual(getTemplateChange(data, d).added, ['press'], 'a swap is never offered as a removal alone, logged or not');
  d = log(d, 1, 0, 40, 11);
  const change = getTemplateChange(data, d);
  assert.deepEqual(change, { added: ['press'], removed: ['fly'], exerciseIds: ['bench', 'press', 'dips'] });
  const kept = applyDraft(data, d).data;
  assert.deepEqual(getTemplateIds(kept, 'push'), ['bench', 'fly', 'dips'], 'template untouched unless asked');
  const updated = applyDraft(data, d, { template: change.exerciseIds }).data;
  assert.deepEqual(getTemplateIds(updated, 'push'), ['bench', 'press', 'dips']);
  assert.equal(getExercise(updated, 'fly').sessions.length, 1, 'history stays');
});

test('saving writes only real sets, bodyweight included', () => {
  const data = gym();
  let d = log(start(data), 2, 0, 0, 12);
  d = log(d, 0, 1, 80, 14);
  const { data: saved, report } = applyDraft(data, d);
  assert.deepEqual(setsOf(saved, 'dips'), [[0, 12]]);
  assert.deepEqual(setsOf(saved, 'bench'), [[80, 14]]);
  assert.deepEqual(setsOf(saved, 'fly'), []);
  assert.equal(report.saved, 2);
  assert.deepEqual(getWorkoutEntries(saved, 'push', DAY).map(e => [e.ex.id, e.session.order]), [['bench', 2], ['dips', 1]]);
});

test('a second workout on the same day adds to the first', () => {
  const data = applyDraft(gym(), log(log(log(start(gym()), 0, 0, 80, 12), 0, 1, 80, 12), 0, 2, 80, 12)).data;
  const again = log(createDraft(data, 'push', { date: DAY, now: 0 }), 0, 0, 80, 5);
  const { data: saved, report } = applyDraft(data, again);
  assert.deepEqual(setsOf(saved, 'bench'), [[80, 12], [80, 12], [80, 12], [80, 5]]);
  assert.equal(report.combined, 1);
});

test('reopening a saved workout replaces it, including sets and exercises taken out', () => {
  const data = applyDraft(gym(), log(log(start(gym()), 0, 0, 80, 12), 1, 0, 95, 9)).data;
  let d = draftFromWorkout(data, 'push', DAY);
  assert.deepEqual(ids(d), ['bench', 'fly']);
  assert.deepEqual(ids(draftFromWorkout(data, 'push', DAY, { withTemplate: true })), ['bench', 'fly', 'dips']);
  d = removeExercise(log(d, 0, 0, 80, 13), 1);
  const saved = applyDraft(data, d).data;
  assert.deepEqual(setsOf(saved, 'bench'), [[80, 13]]);
  assert.deepEqual(setsOf(saved, 'fly'), []);
  assert.deepEqual(setsOf(saved, 'fly', '2026-01-01').length, 3, 'other days are untouched');
});

test('moving a workout to another day moves it, and joins what is already there', () => {
  const data = applyDraft(gym(), log(start(gym()), 0, 0, 80, 12)).data;
  const moved = applyDraft(data, { ...draftFromWorkout(data, 'push', DAY), date: '2026-01-01' }).data;
  assert.deepEqual(setsOf(moved, 'bench'), []);
  assert.deepEqual(setsOf(moved, 'bench', '2026-01-01'), [[80, 15], [80, 13], [80, 10], [80, 12]]);
});

test('an exercise merged or deleted while the workout is open keeps its sets', () => {
  const data = gym();
  const d = log(log(start(data), 0, 0, 80, 15), 1, 0, 95, 8);
  const merged = remapDraft(d, { fly: 'bench' });
  assert.deepEqual(ids(merged), ['bench', 'dips']);
  assert.deepEqual(merged.exStates[0].sets.map(s => [s.weight, s.reps]), [[80, 15], [95, 8]]);
  const gone = { ...data, exercises: data.exercises.filter(e => e.id !== 'fly') };
  const { data: saved, report } = applyDraft(gone, d);
  assert.deepEqual(report.restored, ['fly']);
  assert.deepEqual(setsOf(saved, 'fly'), [[95, 8]]);
  assert.deepEqual(ids(dropFromDraft(d, 'fly')), ['bench', 'dips']);
});

test('moving an exercise that is already done corrects the order it was done in', () => {
  const data = gym();
  const d = log(log(start(data), 0, 0, 80, 15), 1, 0, 95, 8);
  const m = moveExercise(d, 1, -1);
  assert.deepEqual(m.exStates.map(e => [e.id, e.order]), [['fly', 1], ['bench', 2], ['dips', null]]);
  assert.equal(moveExercise(d, 0, -1), d);
});

test('time runs to the last set, and survives editing', () => {
  const data = gym();
  const saved = applyDraft(data, log(start(data), 0, 0, 80, 15)).data;
  assert.equal(getWorkoutMinutes(saved, 'push', DAY), 30);
  const edited = applyDraft(saved, log(draftFromWorkout(saved, 'push', DAY), 0, 0, 80, 14)).data;
  assert.equal(getWorkoutMinutes(edited, 'push', DAY), 30);
  const moved = applyDraft(saved, { ...draftFromWorkout(saved, 'push', DAY), date: '2026-01-09' }).data;
  assert.deepEqual([getWorkoutMinutes(moved, 'push', DAY), getWorkoutMinutes(moved, 'push', '2026-01-09')], [null, 30]);
});

test('a workout left open in the previous version of the app opens in this one', () => {
  const data = gym();
  const old = { catId: 'push', date: DAY, startTime: 5, exStates: [
    { id: 'bench', name: 'Bench', repRange: '8-12 Reps', collapsed: true, lastSets: [], note: 'n', order: 1, sets: [{ id: 'a', weight: 80, reps: 12, effort: 1 }, { id: 'b', weight: 80, reps: 0, effort: 0 }] }
  ] };
  const d = restoreDraft(old, data);
  assert.deepEqual(d.exStates[0].sets.map(s => [s.weight, s.reps, s.effort]), [[80, 12, 1], [80, 0, 0]]);
  assert.deepEqual([d.startTime, d.removed, d.exStates[0].order], [5, [], 1]);
  assert.equal(restoreDraft({ junk: true }, data), null);
});
