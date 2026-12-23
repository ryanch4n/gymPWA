// Data-layer tests: the exercise library / template model, the v1 -> v2 migration, calendar, cardio and storage.
// Run with:   npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installStorage } from './helpers.js';
import * as dataLayer from '../src/data.js';
import * as stats from '../src/stats.js';

const S = { ...dataLayer, ...stats };
const catIds = S.CATEGORIES.map(c => c.id);
const clone = x => JSON.parse(JSON.stringify(x));
const eq = (a, b, msg) => assert.equal(JSON.stringify(a), JSON.stringify(b), msg);
const countSessions = d => S.getLibrary(d).reduce((n, ex) => n + ex.sessions.length, 0);

// Fixture: the seed shipped with the app (legacy per-category shape, with "Lateral Raises" in two categories).
const seed = JSON.parse(fs.readFileSync(new URL('../data.json', import.meta.url), 'utf8'));

// A small synthetic legacy dataset that exercises every migration branch.
function legacyFixture() {
  return {
    push: { version: 1, category: 'push', exercises: [
      { id: 'a', name: 'Bench', repRange: '8-12 Reps', active: true, sessions: [
        { date: '2026-01-05', note: '', order: 1, sets: [{ weight: 100, reps: 10, effort: 0 }] },
        { date: '2026-01-12', note: 'pr', order: 1, sets: [{ weight: 105, reps: 10, effort: 1 }] }
      ] },
      { id: 'b', name: 'Lateral Raises', repRange: '', active: true, sessions: [
        { date: '2026-01-05', note: '', order: 2, sets: [{ weight: 15, reps: 12, effort: 0 }] }
      ] },
      { id: 'c', name: 'Old Dips', repRange: '', active: false, sessions: [
        { date: '2025-12-01', note: '', sets: [{ weight: 0, reps: 10, effort: 0 }, { weight: 25, reps: 8, effort: 0 }] }
      ] }
    ] },
    shoulders_arms: { version: 1, category: 'shoulders_arms', exercises: [
      { id: 'd', name: 'lateral raises', repRange: '12-15 Reps', active: true, sessions: [
        { date: '2026-01-08', note: '', order: 1, sets: [{ weight: 15, reps: 15, effort: 0 }] }
      ] },
      { name: 'No Id Curl', repRange: '', active: true, sessions: [] }
    ] },
    _lastSaved: '2026-01-12',
    _lastExport: '2026-01-10'
  };
}

test('detects data shapes', () => {
  assert.ok(S.isV1Data(seed));
  assert.ok(!S.isV2Data(seed));
  assert.ok(S.isV2Data(S.emptyData()));
  assert.ok(S.isV1CategoryFile({ version: 1, category: 'abs', exercises: [] }));
  assert.ok(!S.isV1CategoryFile({ version: 1, category: 'nope', exercises: [] }));
  eq(Object.keys(S.emptyData().templates), catIds);
});

test('migrates the legacy seed without losing a session and merges same-named exercises', () => {
  const rows = catIds.reduce((n, c) => n + (seed[c]?.exercises || []).length, 0);
  const sessions = catIds.reduce((n, c) => n + (seed[c]?.exercises || []).reduce((m, ex) => m + ex.sessions.length, 0), 0);
  const { data, idMap, merges } = S.migrateV1Data(seed);
  assert.ok(S.isV2Data(data));
  assert.equal(countSessions(data), sessions, 'every session survives');
  assert.equal(S.getLibrary(data).length, rows - Object.keys(idMap).length, 'one library entry per distinct name');
  assert.ok(merges.some(m => m.name === 'Lateral Raises'), 'the duplicate Lateral Raises is merged');
  const lr = S.getLibrary(data).filter(ex => S.normalizeName(ex.name) === 'lateral raises');
  assert.equal(lr.length, 1);
  eq(S.getExerciseCategoryIds(data, lr[0].id), ['push', 'shoulders_arms']);
  // every legacy session is reachable and tagged with the workout it came from
  catIds.forEach(c => (seed[c]?.exercises || []).forEach(v1ex => {
    const ex = S.getLibrary(data).find(e => S.normalizeName(e.name) === S.normalizeName(v1ex.name));
    assert.ok(ex, v1ex.name);
    v1ex.sessions.forEach(s => {
      const found = ex.sessions.find(t => t.date === s.date && t.catId === c);
      assert.ok(found, `${v1ex.name} ${c} ${s.date}`);
      eq(found.sets, s.sets);
    });
    if (v1ex.active !== false) assert.ok(S.getTemplateIds(data, c).includes(ex.id), `${v1ex.name} in ${c} template`);
  }));
  // per-category workout dates are unchanged
  catIds.forEach(c => {
    const v1Dates = new Set((seed[c]?.exercises || []).flatMap(ex => ex.sessions.map(s => s.date)));
    assert.equal(S.getWorkoutDates(data, c).length, v1Dates.size, c);
  });
});

test('legacy migration details: ids, inactive exercises, name matching, missing ids, metadata', () => {
  const { data, idMap, merges } = S.migrateV1Data(legacyFixture());
  eq(idMap, { d: 'b' }, 'shoulders Lateral Raises folded into the push one (case-insensitive)');
  eq(merges, [{ name: 'Lateral Raises', catId: 'shoulders_arms' }]);
  assert.ok(S.getExercise(data, 'a') && S.getExercise(data, 'b') && S.getExercise(data, 'c'), 'ids preserved');
  const lr = S.getExercise(data, 'b');
  assert.equal(lr.repRange, '12-15 Reps', 'empty rep range filled from the merged duplicate');
  assert.equal(lr.sessions.length, 2);
  eq(lr.sessions.map(s => s.catId), ['push', 'shoulders_arms'], 'sorted by date, tagged by workout');
  eq(S.getTemplateIds(data, 'push'), ['a', 'b'], 'inactive exercise left out of the template');
  eq(S.getExerciseCategoryIds(data, 'c'), [], 'but kept in the library with its history');
  assert.equal(S.getExercise(data, 'c').sessions.length, 1);
  const noId = S.getLibrary(data).find(ex => ex.name === 'No Id Curl');
  assert.ok(noId && noId.id, 'exercise without an id gets one');
  eq(S.getTemplateIds(data, 'shoulders_arms'), ['b', noId.id]);
  assert.equal(data._lastSaved, '2026-01-12');
  assert.equal(data._lastExport, '2026-01-10');
  catIds.forEach(c => assert.ok(Array.isArray(data.templates[c].exerciseIds)));
});

test('workouts are reconstructed from every exercise, not just the template', () => {
  const { data } = S.migrateV1Data(legacyFixture());
  const entries = S.getWorkoutEntries(data, 'push', '2026-01-05');
  eq(entries.map(e => e.ex.name), ['Bench', 'Lateral Raises']);
  eq(entries.map(e => e.session.order), [1, 2]);
  // the archived "Old Dips" workout still exists as a push workout
  eq(S.getWorkoutDates(data, 'push'), ['2026-01-12', '2026-01-05', '2025-12-01']);
  assert.equal(S.getWorkoutEntries(data, 'push', '2025-12-01')[0].ex.name, 'Old Dips');
  // removing Bench from the template does not change past workouts
  S.setExerciseTemplates(data, 'a', []);
  assert.equal(S.getWorkoutEntries(data, 'push', '2026-01-05').length, 2);
  assert.equal(S.getWorkoutSummaryFor(data, 'push', '2026-01-05').totals.exerciseCount, 2);
  assert.equal(S.getExercise(data, 'a').sessions.length, 2, 'history kept');
});

test('computed stats: orders normalized per workout, previous session comes from any workout', () => {
  const { data } = S.migrateV1Data(legacyFixture());
  const next = S.getDataWithComputedStats(data, { lastExport: true });
  assert.equal(countSessions(next), countSessions(data));
  assert.equal(next._lastExport.length, 10);
  const lr = S.getExercise(next, 'b');
  const shoulders = lr.sessions.find(s => s.catId === 'shoulders_arms');
  assert.equal(shoulders.stats.previous.sets, 1, 'compares against the push session three days earlier');
  assert.equal(shoulders.workoutStats.exerciseCount, 1);
  const push = S.getExercise(next, 'a').sessions.find(s => s.date === '2026-01-05');
  assert.equal(push.workoutStats.exerciseCount, 2);
  // a session with no order gets one; sets with zero weight are ignored for order/data purposes
  const dips = S.getExercise(next, 'c').sessions[0];
  assert.equal(dips.order, 1);
  // idempotent
  eq(S.upgradeData(clone(next)).data, next);
  assert.equal(S.upgradeData(clone(next)).migrated, false);
});

test('template membership and ordering helpers', () => {
  const data = S.emptyData();
  data.exercises.push({ id: 'x', name: 'X', repRange: '', sessions: [] }, { id: 'y', name: 'Y', repRange: '', sessions: [] });
  S.setExerciseTemplates(data, 'x', ['push', 'legs']);
  S.setExerciseTemplates(data, 'y', ['push']);
  eq(S.getTemplateIds(data, 'push'), ['x', 'y']);
  eq(S.getExerciseCategoryIds(data, 'x'), ['push', 'legs']);
  S.setExerciseTemplates(data, 'x', ['legs']);
  eq(S.getTemplateIds(data, 'push'), ['y']);
  eq(S.getTemplateExercises(data, 'legs').map(e => e.name), ['X']);
  assert.equal(S.findExerciseByName(data, '  x ').id, 'x');
  assert.equal(S.findExerciseByName(data, 'x', 'x'), null, 'excludes itself when renaming');
  eq(S.getSortedLibrary(data).map(e => e.name), ['X', 'Y']);
});

test('merging exercises moves history, combines same-day sessions and re-points templates', () => {
  const { data } = S.migrateV1Data(legacyFixture());
  // give Bench a session on the same day/workout as Lateral Raises to exercise the clash path
  S.getExercise(data, 'a').sessions.push({ date: '2026-01-08', catId: 'shoulders_arms', note: 'bench note', order: 2, sets: [{ weight: 50, reps: 5, effort: 0 }] });
  const before = countSessions(data);
  S.mergeExercises(data, 'a', 'b'); // Bench → Lateral Raises
  assert.equal(S.getExercise(data, 'a'), undefined, 'source removed');
  const lr = S.getExercise(data, 'b');
  // Bench and Lateral Raises share two workout days (01-05 push, 01-08 shoulders): those combine into one session each
  assert.equal(countSessions(data), before - 2, 'clashing same-day sessions combined');
  assert.equal(lr.sessions.length, 3); // 01-05, 01-08 (combined) and 01-12
  const combined = lr.sessions.find(s => s.date === '2026-01-08');
  assert.equal(combined.sets.length, 2, 'sets from both sessions kept');
  assert.equal(combined.note, 'bench note');
  assert.equal(lr.sessions.find(s => s.date === '2026-01-05').sets.length, 2);
  assert.ok(lr.sessions.find(s => s.date === '2026-01-12'), 'non-clashing session moved over');
  eq(S.getTemplateIds(data, 'push'), ['b'], 'template slot collapsed (target already present)');
  // re-point when target absent from the template
  const d2 = S.migrateV1Data(legacyFixture()).data;
  S.setExerciseTemplates(d2, 'c', ['legs']);
  S.mergeExercises(d2, 'c', 'a');
  eq(S.getTemplateIds(d2, 'legs'), ['a'], 'target takes over the source slot');
  assert.equal(S.mergeExercises(d2, 'a', 'a'), d2, 'self-merge is a no-op');
});

test('legacy single-category import merges into an existing library by name and replaces that workout', () => {
  const { data } = S.migrateV1Data(legacyFixture());
  const file = { version: 1, category: 'push', exercises: [
    { name: 'BENCH', repRange: '', active: true, sessions: [{ date: '2026-02-01', note: '', sets: [{ weight: 110, reps: 8, effort: 0 }] }] },
    { name: 'Incline Fly', repRange: '10-12 Reps', active: true, sessions: [] }
  ] };
  const idMap = {};
  const out = S.mergeCategoryIntoData(clone(data), 'push', file, idMap);
  const bench = S.getExercise(out, 'a');
  assert.equal(bench.name, 'Bench', 'existing entry kept (matched by name)');
  eq(bench.sessions.map(s => s.date), ['2026-02-01'], 'push sessions replaced by the file');
  assert.equal(S.getExercise(out, 'b').sessions.filter(s => s.catId === 'push').length, 0, 'other push sessions cleared');
  assert.equal(S.getExercise(out, 'b').sessions.filter(s => s.catId === 'shoulders_arms').length, 1, 'other workouts untouched');
  eq(S.getTemplateExercises(out, 'push').map(e => e.name), ['Bench', 'Incline Fly']);
  assert.ok(Object.values(idMap).includes('a'));
});

test('ensureData repairs shape problems', () => {
  const fixed = S.ensureData({ version: 2, exercises: [{ id: 'a', name: '  Row ', sessions: null }, null], templates: { push: { exerciseIds: ['a', 'missing', 'a'] } } });
  eq(fixed.templates.push.exerciseIds, ['a']);
  assert.equal(fixed.exercises.length, 1);
  assert.equal(fixed.exercises[0].name, 'Row');
  eq(fixed.exercises[0].sessions, []);
  catIds.forEach(c => assert.ok(fixed.templates[c]));
  assert.ok(S.isV2Data(S.upgradeData({ garbage: true }).data), 'unknown input yields empty v2 data');
});

test('month calendar: whole Sunday-first weeks, every workout on its day', () => {
  const { data } = S.migrateV1Data(clone(seed));
  S.upsertCardioEntry(data, { date: '2026-02-10', minutes: 20 });
  const feb = S.buildMonth(data, '2026-02', '2026-02-26');
  assert.equal(feb.cells.length % 7, 0);
  assert.equal(S.weekdayIndex(feb.cells[0].date), 0);
  assert.equal(feb.last, '2026-02-28');
  assert.equal(S.buildMonth(data, '2025-12').last, '2025-12-31');
  assert.equal(feb.cells.filter(c => c.inMonth).length, 28);
  const expected = S.getAllWorkouts(data).filter(w => w.date.startsWith('2026-02')).length;
  assert.equal(feb.cells.filter(c => c.inMonth).reduce((n, c) => n + c.workouts.length, 0), expected);
  assert.equal(feb.cells.find(c => c.date === '2026-02-10').cardio.length, 1);
  assert.deepEqual([feb.cells.find(c => c.isToday).date, feb.cells.find(c => c.date === '2026-02-27').isFuture], ['2026-02-26', true]);
});

test('cardio: treadmill records normalize, describe, upsert/remove and land on the calendar', () => {
  assert.equal(S.ensureData({ version: 2, exercises: [], templates: {} }).cardio.length, 0, 'older v2 files get an empty cardio list');
  assert.equal(S.migrateV1Data(legacyFixture()).data.cardio.length, 0, 'v1 migration starts with no cardio');
  const data = S.emptyData();
  const saved = S.upsertCardioEntry(data, { date: '2026-01-20', minutes: '30', miles: '2.5', mph: '', incline: '3', calories: null, note: ' easy ' });
  assert.ok(saved.id, 'gets an id');
  eq({ ...saved, id: 'x' }, { id: 'x', date: '2026-01-20', type: 'treadmill', note: 'easy', minutes: 30, miles: 2.5, mph: null, incline: 3, calories: null });
  assert.equal(S.describeCardio(saved, { pace: true }), '30 min · 2.5 mi · 3% incline · 12:00 /mi');
  assert.equal(S.formatPace(30, 2.5), '12:00 /mi');
  assert.equal(S.formatPace(0, 2.5), '');
  assert.equal(S.describeCardio(S.normalizeCardioEntry({ date: '2026-01-21', mph: 6, minutes: 20.5 })), '20.5 min · 6 mph');
  assert.equal(S.toNumberOrNull('-3'), null, 'negatives rejected');
  assert.ok(S.cardioHasData(saved));
  assert.ok(!S.cardioHasData(S.normalizeCardioEntry({ date: '2026-01-21' })));

  // upsert replaces by id and keeps the list sorted
  S.upsertCardioEntry(data, { id: saved.id, date: '2026-01-19', minutes: 45 });
  S.upsertCardioEntry(data, { date: '2026-01-21', minutes: 20, miles: 2 });
  eq(data.cardio.map(e => e.date), ['2026-01-19', '2026-01-21']);
  assert.equal(S.getCardioEntry(data, saved.id).minutes, 45);

  // days carry their cardio next to any lifting, and nothing from outside the range
  const days = S.getDays(data, '2026-01-20', '2026-01-31');
  eq([...days.keys()], ['2026-01-21']);
  eq(days.get('2026-01-21').cardio.map(e => e.miles), [2]);
  eq(days.get('2026-01-21').workouts, []);

  S.removeCardioEntry(data, saved.id);
  eq(data.cardio.map(e => e.date), ['2026-01-21']);
  // survives a stats recompute and a v2 round trip
  const recomputed = S.getDataWithComputedStats(data);
  assert.equal(recomputed.cardio.length, 1);
  assert.equal(S.upgradeData(clone(recomputed)).data.cardio.length, 1);
});

test('loadData upgrades storage in place, keeps a v1 copy and remaps the open workout', () => {
  const store = installStorage();
  store[S.DB_KEY] = JSON.stringify(legacyFixture());
  S.saveDraft({ catId: 'shoulders_arms', date: '2026-01-15', startTime: 1, exStates: [{ id: 'd', name: 'lateral raises', sets: [] }] });
  const loaded = S.loadData();
  assert.ok(loaded.migrated && S.isV2Data(loaded.data));
  assert.ok(S.isV2Data(JSON.parse(store[S.DB_KEY])), 'storage now v2');
  assert.ok(S.isV1Data(JSON.parse(store[S.V1_BACKUP_KEY])), 'v1 copy kept');
  assert.equal(S.loadDraft().exStates[0].id, 'b', 'draft points at the surviving exercise');
  assert.equal(S.loadData().migrated, false, 'second load is a plain read');
  store[S.DB_KEY] = '';
  assert.equal(S.loadData(), null, 'nothing stored');
});

test('storage leaves derived stats out but keeps every session, setting and unknown field', () => {
  const store = installStorage();
  const { data } = S.migrateV1Data(clone(seed));
  data.settings = { rule: { target: 12 } };
  data.workoutMeta = { 'push|2026-02-23': { minutes: 61 } };
  data.somethingNewer = { keep: true };
  const withStats = S.getDataWithComputedStats(data);
  S.saveData(withStats);
  const back = S.loadData().data;
  assert.equal(countSessions(back), countSessions(data));
  assert.ok(!store[S.DB_KEY].includes('workoutStats'));
  assert.equal(back.settings.rule.target, 12);
  assert.equal(back.workoutMeta['push|2026-02-23'].minutes, 61);
  assert.ok(back.somethingNewer.keep);
  assert.ok(store[S.DB_KEY].length < JSON.stringify(withStats).length / 2, 'less than half the size');
});

test('an import is read without touching anything, and bad files are refused', () => {
  const all = S.readImport(clone(seed));
  assert.equal(all.kind, 'all');
  assert.ok(countSessions(all.data) > 200);
  const v2 = S.readImport(clone(all.data));
  assert.equal(countSessions(v2.data), countSessions(all.data));
  const one = S.readImport({ version: 1, category: 'push', exercises: [{ id: 'z', name: 'Z', sessions: [] }] });
  eq([one.kind, one.catId, one.count], ['workout', 'push', 1]);
  [null, [], 'text', {}, { exercises: 3 }].forEach(bad => assert.equal(S.readImport(bad), null));
});

test('a big change can be undone from the saved copy', () => {
  installStorage();
  const { data } = S.migrateV1Data(clone(seed));
  assert.equal(S.loadUndoPoint(), null);
  assert.ok(S.saveUndoPoint(data, 'import'));
  const p = S.loadUndoPoint();
  assert.equal(p.reason, 'import');
  assert.equal(countSessions(p.data), countSessions(data));
});

test('bodyweight sets count: 0 lb with reps is a set, reps of 0 is not', () => {
  assert.equal(S.getValidSets([{ weight: 0, reps: 12 }, { weight: 50, reps: 0 }, { weight: 50, reps: 8 }]).length, 2);
});
