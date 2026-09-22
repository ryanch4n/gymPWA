// Data-layer tests for the exercise library / template model and the v1 → v2 migration.
// Runs with plain Node (no dependencies), from the repo root:   node --test
//
// The data layer in index.html is plain JS (no JSX), so we slice those sections out of the
// page script and evaluate them in a sandbox with a fake localStorage.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const script = html.match(/<script type="text\/babel">([\s\S]*?)<\/script>/)[1];

function section(from, to) {
  const start = script.indexOf(from);
  const end = script.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `could not find section ${from} .. ${to}`);
  return script.slice(start, end);
}

// Constants (up to the icon component) + helpers + data layer (up to the first component).
const source = [
  section('// ==================== CONSTANTS', '// ==================== ICONS'),
  section('// ==================== HELPERS', '// ==================== COMPONENTS')
].join('\n');

function makeSandbox() {
  const store = {};
  const sandbox = {
    console,
    crypto: require('node:crypto'),
    localStorage: {
      getItem: k => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; }
    }
  };
  vm.createContext(sandbox);
  // `const` declarations are not context globals; expose everything we need explicitly.
  vm.runInContext(source + `
    this.CATEGORIES = CATEGORIES; this.DB_KEY = DB_KEY; this.DRAFT_KEY = DRAFT_KEY; this.V1_BACKUP_KEY = V1_BACKUP_KEY;
  `, sandbox);
  sandbox.__store = store;
  return sandbox;
}

const S = makeSandbox();
const catIds = S.CATEGORIES.map(c => c.id);
const clone = x => JSON.parse(JSON.stringify(x));
const eq = (a, b, msg) => assert.equal(JSON.stringify(a), JSON.stringify(b), msg);
const countSessions = d => S.getLibrary(d).reduce((n, ex) => n + ex.sessions.length, 0);

// Fixture: the seed shipped with the app (legacy per-category shape, with "Lateral Raises" in two categories).
const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'data.json'), 'utf8'));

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

test('rolling calendar: whole Sun–Sat weeks around the last 30 days, workouts placed, totals and levels', () => {
  const { data } = S.migrateV1Data(legacyFixture());
  // add a second push workout with double the volume, and a same-day shoulders workout
  const bench = S.getExercise(data, 'a');
  bench.sessions.push({ date: '2026-01-20', catId: 'push', note: '', order: 1, sets: [{ weight: 100, reps: 20, effort: 0 }] });
  S.getExercise(data, 'b').sessions.push({ date: '2026-01-20', catId: 'shoulders_arms', note: '', order: 1, sets: [{ weight: 15, reps: 10, effort: 0 }] });

  const cal = S.buildRollingCalendar(data, { days: 30, today: '2026-01-21' }); // a Wednesday
  assert.equal(cal.windowStart, '2025-12-23');
  assert.equal(S.weekdayIndex(cal.gridStart), 0, 'grid starts on a Sunday');
  assert.equal(S.weekdayIndex(cal.gridEnd), 6, 'grid ends on a Saturday');
  assert.equal(cal.gridStart, '2025-12-21');
  assert.equal(cal.gridEnd, '2026-01-24');
  assert.equal(cal.cells.length % 7, 0);
  assert.equal(cal.cells.filter(c => c.inWindow).length, 30, 'exactly 30 days are live');
  assert.equal(cal.cells.filter(c => c.isToday).length, 1);
  assert.ok(!cal.cells.find(c => c.date === '2026-01-24').inWindow, 'future days are outside the window');
  assert.ok(!cal.cells.find(c => c.date === '2025-12-21').inWindow, 'padding days before the window are dim');

  // 2025-12-01 (Old Dips) is outside the window; in-window workouts: push 01-05, shoulders 01-08, push 01-12, push+shoulders 01-20
  assert.equal(cal.totals.workouts, 5);
  eq(cal.totals.byCat, { push: 3, pull: 0, legs: 0, shoulders_arms: 2, abs: 0 });
  assert.equal(cal.totals.thisWeek, 2, 'Sun 01-18 .. today: the two 01-20 workouts');
  const day20 = cal.cells.find(c => c.date === '2026-01-20');
  eq(day20.workouts.map(w => w.catId), ['push', 'shoulders_arms'], 'two workouts on one day, in category order');
  // volume 100×20 = 2000 is the biggest push → level 4; 01-05 push (100×10 + 15×12 = 1180) → ceil(0.59×4) = 3
  assert.equal(day20.workouts[0].level, 4);
  assert.equal(cal.cells.find(c => c.date === '2026-01-05').workouts[0].level, 3);
  assert.equal(cal.totals.sets, 6);
  assert.equal(cal.totals.volume, 1180 + 225 + 1050 + 2000 + 150);
  eq(S.getAllWorkouts(data).map(w => `${w.catId}|${w.date}`).sort(), ['push|2025-12-01', 'push|2026-01-05', 'push|2026-01-12', 'push|2026-01-20', 'shoulders_arms|2026-01-08', 'shoulders_arms|2026-01-20']);
  assert.equal(S.addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(S.addDays('2026-12-31', 1), '2027-01-01');
});

// ---- Progression model
function exerciseWith(repRange, sessionSpecs) {
  // sessionSpecs: [{ date, sets: [[weight, reps, effort?], ...] }]
  return { id: 'x', name: 'X', repRange, sessions: sessionSpecs.map(s => ({
    date: s.date, catId: 'push', note: '', order: 1,
    sets: s.sets.map(([weight, reps, effort = 0]) => ({ weight, reps, effort }))
  })) };
}

test('progression: rep range parsing, weight step inference, set descriptions', () => {
  eq(S.parseRepRange('8-12 Reps'), { lo: 8, hi: 12 });
  eq(S.parseRepRange('6-10 / 12-15 Reps'), { lo: 6, hi: 10 });
  eq(S.parseRepRange('6-10, 12-15 Reps'), { lo: 6, hi: 10 });
  assert.equal(S.parseRepRange('Til Failure'), null);
  assert.equal(S.parseRepRange(''), null);
  assert.equal(S.inferWeightStep(exerciseWith('', [{ date: '2026-01-01', sets: [[50, 10], [55, 8], [60, 6]] }])), 5);
  assert.equal(S.inferWeightStep(exerciseWith('', [{ date: '2026-01-01', sets: [[15, 12]] }, { date: '2026-01-08', sets: [[17.5, 10]] }])), 2.5);
  assert.equal(S.inferWeightStep(exerciseWith('', [{ date: '2026-01-01', sets: [[100, 10]] }])), 5, 'default when only one weight ever used');
  assert.equal(S.inferWeightStep(exerciseWith('', [{ date: '2026-01-01', sets: [[45, 10]] }, { date: '2026-01-08', sets: [[65, 10]] }])), 10);
  assert.equal(S.describeSets([{ weight: 60, reps: 11 }, { weight: 60, reps: 11 }, { weight: 60, reps: 10 }]), '60×11,11,10');
  assert.equal(S.describeSets([{ weight: 50, reps: 12 }, { weight: 55, reps: 9 }]), '50×12, 55×9');
  assert.equal(S.describeSets([{ weight: 62.5, reps: 8 }, { weight: 0, reps: 0 }]), '62.5×8', 'empty sets ignored');
  assert.equal(S.formatWeight(62.5), '62.5');
  assert.equal(S.formatWeight(60), '60');
});

test('progression: session statuses, PRs and plateau detection', () => {
  const ex = exerciseWith('8-12 Reps', [
    { date: '2026-01-05', sets: [[60, 10], [60, 10], [60, 10]] },
    { date: '2026-01-12', sets: [[60, 11], [60, 11], [60, 10]] }, // up (+ PR)
    { date: '2026-01-19', sets: [[60, 11], [60, 11], [60, 10]] }, // same
    { date: '2026-01-26', sets: [[60, 11], [60, 11], [60, 9]] },  // down (fewer total reps, same weight)
    { date: '2026-02-02', sets: [[60, 11], [60, 11], [60, 10]] }, // up? total reps back up → up
    { date: '2026-02-09', sets: [[60, 11], [60, 11], [60, 10]] }, // same
    { date: '2026-02-16', sets: [[60, 11], [60, 11], [60, 10]] }, // same
    { date: '2026-02-23', sets: [[60, 11], [60, 11], [60, 10]] }  // same → 3 flat
  ]);
  const p = S.getExerciseProgress(ex);
  eq(p.points.map(x => x.status), ['first', 'up', 'same', 'down', 'up', 'same', 'same', 'same']);
  eq(p.points.map(x => x.isPr), [false, true, false, false, false, false, false, false]);
  assert.equal(p.flatStreak, 3);
  assert.equal(p.isPlateau, true);
  assert.equal(p.total, 8);
  assert.equal(S.getExerciseProgress(ex, { count: 3 }).points.length, 3, 'count limits the window');
  assert.equal(S.getExerciseProgress(ex, { before: '2026-01-12' }).total, 1, 'before excludes later sessions');
  const short = S.getExerciseProgress(exerciseWith('8-12 Reps', [{ date: '2026-01-05', sets: [[60, 10]] }]));
  assert.equal(short.flatStreak, 0);
  assert.equal(short.isPlateau, false);
  // status helpers on saved data
  const { data } = S.migrateV1Data(legacyFixture());
  const bench = S.getExercise(data, 'a');
  eq(S.getSessionStatus(bench, bench.sessions[1]), { status: 'up', detail: '+5 lb', isPr: true }, '105×10 beats 100×10');
  eq(S.getSessionStatus(bench, bench.sessions[0]), { status: 'first', detail: '', isPr: false });
  const review = S.getWorkoutReview(data, 'push', '2026-01-12');
  assert.equal(review.entries.length, 1);
  eq(review.counts, { up: 1, same: 0, down: 0, first: 0, pr: 1 });
});

test('progression: goals follow double progression and the effort scale', () => {
  const reps = S.getExerciseGoal(exerciseWith('8-12 Reps', [{ date: '2026-01-05', sets: [[60, 11], [60, 11], [60, 10]] }]));
  assert.equal(reps.type, 'reps');
  assert.equal(reps.label, '60 × 12,12,11');
  eq(reps.sets, [{ weight: 60, reps: 12 }, { weight: 60, reps: 12 }, { weight: 60, reps: 11 }]);

  const weight = S.getExerciseGoal(exerciseWith('8-12 Reps', [
    { date: '2026-01-05', sets: [[57.5, 12], [57.5, 12], [57.5, 12]] },
    { date: '2026-01-12', sets: [[60, 12], [60, 12], [60, 12]] }
  ]));
  assert.equal(weight.type, 'weight');
  assert.equal(weight.label, '62.5 × 8+', 'step inferred from the 57.5 → 60 move');
  eq(weight.sets, [{ weight: 62.5, reps: 8 }, { weight: 62.5, reps: 8 }, { weight: 62.5, reps: 8 }]);

  const hard = S.getExerciseGoal(exerciseWith('8-12 Reps', [{ date: '2026-01-05', sets: [[60, 12, 2], [60, 12, 2], [60, 12, 0]] }]));
  assert.equal(hard.type, 'consolidate');
  assert.equal(hard.label, '60 × 12 clean');

  const noRange = S.getExerciseGoal(exerciseWith('', [{ date: '2026-01-05', sets: [[15, 12], [15, 12]] }]));
  assert.equal(noRange.type, 'reps');
  assert.equal(noRange.label, '15 × 13', 'no rep range: never suggests weight, just one more rep');

  const capped = S.getExerciseGoal(exerciseWith('8-12 Reps', [{ date: '2026-01-05', sets: [[60, 12], [60, 12], [60, 9]] }]));
  assert.equal(capped.label, '60 × 12,12,10', 'sets already at the top stay there');

  const pyramid = S.getExerciseGoal(exerciseWith('8-12 Reps', [{ date: '2026-01-05', sets: [[50, 12], [55, 9], [60, 6]] }]));
  assert.equal(pyramid.label, '+1 rep per set');
  eq(pyramid.sets, [{ weight: 50, reps: 12 }, { weight: 55, reps: 10 }, { weight: 60, reps: 7 }]);

  assert.equal(S.getExerciseGoal(exerciseWith('8-12 Reps', [])), null, 'no history, no goal');
  assert.equal(S.getExerciseGoal(exerciseWith('8-12 Reps', [{ date: '2026-01-05', sets: [[0, 0]] }])), null, 'empty session, no goal');
});

test('progression: live view tracks the goal set by set', () => {
  const ex = exerciseWith('8-12 Reps', [
    { date: '2026-01-05', sets: [[60, 10], [60, 10], [60, 10]] },
    { date: '2026-01-12', sets: [[60, 11], [60, 11], [60, 10]] }
  ]);
  const idle = S.getLiveProgress(ex, [{ weight: 60, reps: 0 }, { weight: 60, reps: 0 }, { weight: 60, reps: 0 }], '2026-01-19');
  assert.equal(idle.live, null, 'nothing logged yet');
  assert.equal(idle.goal.label, '60 × 12,12,11');
  assert.equal(idle.points.length, 2);

  const partial = S.getLiveProgress(ex, [{ weight: 60, reps: 12 }, { weight: 60, reps: 0 }, { weight: 60, reps: 0 }], '2026-01-19');
  assert.equal(partial.live.setsHit, 1);
  assert.equal(partial.live.goalMet, false);
  assert.equal(partial.live.complete, false, 'two sets still empty');
  const partialLow = S.getLiveProgress(ex, [{ weight: 60, reps: 10 }, { weight: 60, reps: 0 }, { weight: 60, reps: 0 }], '2026-01-19');
  assert.equal(partialLow.live.status, 'down', 'raw comparison says down…');
  assert.equal(partialLow.live.complete, false, '…but the session is not complete, so the UI withholds it');
  const doneLow = S.getLiveProgress(ex, [{ weight: 60, reps: 10 }, { weight: 60, reps: 10 }, { weight: 60, reps: 10 }], '2026-01-19');
  assert.equal(doneLow.live.complete, true);
  assert.equal(doneLow.live.status, 'down');
  assert.equal(partial.live.status, 'up', 'one set of 12 already beats the previous best e1RM');
  assert.equal(partial.live.isPr, true);

  const done = S.getLiveProgress(ex, [{ weight: 60, reps: 12 }, { weight: 60, reps: 12 }, { weight: 60, reps: 11 }], '2026-01-19');
  assert.equal(done.live.setsHit, 3);
  assert.equal(done.live.goalMet, true);

  const heavier = S.getLiveProgress(ex, [{ weight: 65, reps: 9 }, { weight: 65, reps: 9 }, { weight: 65, reps: 9 }], '2026-01-19');
  assert.equal(heavier.live.goalMet, false, 'more weight but fewer reps than the goal sets does not tick the box');
  assert.equal(heavier.live.status, 'up', 'but a heavier weight inside the rep range is the step the program wanted');
  assert.equal(heavier.live.detail, '+5 lb');
  const sideways = S.getLiveProgress(ex, [{ weight: 65, reps: 8 }], '2026-01-19');
  assert.equal(sideways.live.status, 'up', '65×8 after 60×11,11,10 is a weight step with the reps still in range');
  // mid-session the comparison is set-for-set against the last session, so set 1 alone can read as ahead
  assert.equal(partial.live.detail, '+1 rep', 'set 1: 12 vs last time\'s set 1 of 11');
  const twoSets = S.getLiveProgress(ex, [{ weight: 60, reps: 11 }, { weight: 60, reps: 11 }, { weight: 60, reps: 0 }], '2026-01-19');
  assert.equal(twoSets.live.status, 'same', 'level with last time after two sets');
  assert.equal(twoSets.live.complete, false);

  // editing a past session: history is strictly before that date
  const editing = S.getLiveProgress(ex, ex.sessions[1].sets, '2026-01-12');
  assert.equal(editing.points.length, 1);
  assert.equal(editing.live.status, 'up');
});

test('progression: double progression counts weight steps and cleaner sets as progress, not e1RM noise', () => {
  // Cable Row, 8-12 reps: two sessions at 125, a step to 130 with a Hard last set, then 130 repeated clean.
  const row = exerciseWith('8-12 Reps', [
    { date: '2026-08-26', sets: [[125, 14], [125, 14], [125, 13]] },
    { date: '2026-09-03', sets: [[125, 14], [125, 14], [125, 13]] },
    { date: '2026-09-08', sets: [[130, 12], [130, 12], [130, 12, 1]] },
    { date: '2026-09-20', sets: [[130, 12], [130, 12], [130, 12]] }
  ]);
  const p = S.getExerciseProgress(row);
  eq(p.points.map(x => x.status), ['first', 'same', 'up', 'up'], '125×14 → 130×12 is a weight step (Epley calls it −0.7%), the clean repeat is an improvement');
  eq(p.points.map(x => x.detail), ['', '', '+5 lb', 'cleaner']);
  assert.equal(p.flatStreak, 0);
  assert.equal(p.isPlateau, false);
  assert.equal(p.atLimit, false, 'last session was all clean');
  assert.equal(S.getExerciseProgress(row, { before: '2026-09-20' }).atLimit, true, 'the Hard set on 09-08 means at the limit that day');

  // goals: after the Hard top-of-range session, own it clean first; after the clean repeat, add weight
  const afterHard = S.getExerciseGoal(row, { before: '2026-09-20' });
  assert.equal(afterHard.type, 'consolidate');
  assert.equal(afterHard.label, '130 × 12 clean');
  const afterClean = S.getExerciseGoal(row);
  assert.equal(afterClean.type, 'weight');
  assert.equal(afterClean.label, '135 × 8+');
  // hard sets at the top keep asking for a clean repeat, however many sessions it takes — never "add weight"
  row.sessions.push({ date: '2026-09-27', catId: 'push', note: '', order: 1, sets: [{ weight: 130, reps: 12, effort: 0 }, { weight: 130, reps: 12, effort: 1 }, { weight: 130, reps: 12, effort: 1 }] });
  const held = S.getExerciseProgress(row);
  assert.equal(held.last.status, 'same');
  assert.equal(held.last.detail, 'harder');
  const heldGoal = S.getExerciseGoal(row);
  assert.equal(heldGoal.type, 'consolidate');
  assert.equal(heldGoal.label, '130 × 12 clean');
  assert.match(heldGoal.hint, /2 of 3 weren.t clean/);

  // Alt Bicep Curl: stuck at 32.5×12 with two Hard sets for three sessions → own it, at your limit — not 35
  const curl = exerciseWith('8-12 Reps', [
    { date: '2026-08-26', sets: [[35, 11], [35, 11], [35, 11]] },
    { date: '2026-09-03', sets: [[32.5, 12], [32.5, 12], [32.5, 12, 1]] },
    { date: '2026-09-08', sets: [[32.5, 12], [32.5, 12, 1], [32.5, 12, 1]] },
    { date: '2026-09-20', sets: [[32.5, 12], [32.5, 12, 1], [32.5, 12, 1]] }
  ]);
  const curlProgress = S.getExerciseProgress(curl);
  eq(curlProgress.points.map(x => x.status), ['first', 'down', 'same', 'same']);
  assert.equal(curlProgress.flatStreak, 3);
  assert.equal(curlProgress.atLimit, true);
  const curlGoal = S.getExerciseGoal(curl);
  assert.equal(curlGoal.type, 'consolidate');
  assert.equal(curlGoal.label, '32.5 × 12 clean');
  assert.equal(S.describePlateau(curlProgress, curlGoal), 'Flat ×3 — at your limit; own it clean or take a lighter week');
  assert.equal(S.describePlateau(curlProgress, curlGoal, { short: true }), 'Flat ×3 · at limit');

  // well past the top of the range (14s in an 8-12 range) the weight step is due even with a Hard set
  const pull = exerciseWith('8-12 Reps', [
    { date: '2026-09-08', sets: [[70, 14], [70, 14], [70, 14, 1]] },
    { date: '2026-09-20', sets: [[70, 14], [70, 14], [70, 14, 1]] }
  ]);
  const pullGoal = S.getExerciseGoal(pull);
  assert.equal(pullGoal.type, 'weight');
  assert.equal(pullGoal.label, '75 × 8+');
  assert.match(pullGoal.hint, /past the top/i);
  assert.equal(S.getExerciseGoal(exerciseWith('8-12 Reps', [{ date: '2026-09-20', sets: [[70, 13], [70, 13], [70, 13, 1]] }])).type, 'consolidate', 'one rep over the top with a Hard set is still a consolidate');

  // plateau wording follows what would break it
  const plateau = { isPlateau: true, flatStreak: 4, atLimit: true };
  assert.equal(S.describePlateau(plateau, { type: 'weight' }), 'Flat ×4 — add weight');
  assert.equal(S.describePlateau(plateau, { type: 'consolidate' }), 'Flat ×4 — at your limit; own it clean or take a lighter week');
  assert.equal(S.describePlateau(plateau, { type: 'reps' }), 'Flat ×4 — at your limit; take a lighter week or drop a step and rebuild');
  assert.equal(S.describePlateau(plateau, { type: 'reps' }, { short: true }), 'Flat ×4 · at limit');
  assert.equal(S.describePlateau(plateau, { type: 'weight' }, { short: true }), 'Flat ×4 · add weight');
  assert.equal(S.describePlateau({ ...plateau, atLimit: false }, { type: 'reps' }), 'Flat ×4 — push it');
  assert.equal(S.describePlateau({ isPlateau: false, flatStreak: 1 }, { type: 'reps' }), '');
  // a consolidation goal is only ticked off by clean sets
  const rowHard = exerciseWith('8-12 Reps', [{ date: '2026-09-08', sets: [[130, 12], [130, 12], [130, 12, 1]] }]);
  const liveHard = S.getLiveProgress(rowHard, [{ weight: 130, reps: 12, effort: 0 }, { weight: 130, reps: 12, effort: 1 }, { weight: 130, reps: 12, effort: 0 }], '2026-09-20');
  assert.equal(liveHard.goal.type, 'consolidate');
  assert.equal(liveHard.live.setsHit, 2);
  assert.equal(liveHard.live.goalMet, false);

  // the other branches of describeChange
  const snap = sets => S.getSessionSnapshot({ date: '2026-01-01', sets: sets.map(([weight, reps, effort = 0]) => ({ weight, reps, effort })) });
  const range = { lo: 8, hi: 12 };
  eq(S.describeChange(snap([[70, 5], [70, 5], [70, 5]]), snap([[60, 12], [60, 12], [60, 12]]), range), { status: 'down', detail: '-3%' }, 'too big a jump: reps out of the range and strength down');
  eq(S.describeChange(snap([[65, 8], [65, 8], [65, 7]]), snap([[60, 12], [60, 12], [60, 12]]), range), { status: 'up', detail: '+5 lb' }, 'most sets reached the bottom of the range');
  eq(S.describeChange(snap([[125, 14]]), snap([[130, 12]]), range), { status: 'same', detail: '' }, 'lighter for more reps is a wash');
  eq(S.describeChange(snap([[100, 12]]), snap([[130, 12]]), range), { status: 'down', detail: '-23%' }, 'a real deload shows as down');
  eq(S.describeChange(snap([[60, 10], [60, 10], [60, 9]]), snap([[60, 10], [60, 10], [60, 10]]), range), { status: 'down', detail: '−1 rep' });
  eq(S.describeChange(snap([[60, 12], [60, 12], [60, 12]]), snap([[60, 10], [60, 10], [60, 10]]), range), { status: 'up', detail: '+6 reps' });
  eq(S.describeChange(snap([[60, 10, 2]]), snap([[60, 10, 0]]), range), { status: 'same', detail: 'harder' });
  eq(S.describeChange(snap([[65, 6]]), snap([[60, 10]]), null), { status: 'up', detail: '+5 lb' }, 'without a rep range any heavier set counts');
  eq(S.describeChange(null, snap([[60, 10]])), { status: 'same', detail: '' });
  eq(S.describeChange(snap([[60, 10]]), null), { status: 'first', detail: '' });
  assert.equal(S.compareSnapshots(snap([[130, 12]]), snap([[125, 14]]), range), 'up');
  eq(S.snapshotPrefix(snap([[60, 10], [60, 9], [60, 8]]), 2).reps, [10, 9]);
  assert.equal(S.snapshotPrefix(snap([[60, 10]]), 3).setCount, 1, 'asking for more sets than exist returns the snapshot itself');
});

test('status dots sort by outcome: up (PRs first), then flat/new, then down', () => {
  const sorted = S.sortStatusEntries([
    { name: 'a', status: 'same' }, { name: 'b', status: 'down' }, { name: 'c', status: 'up' },
    { name: 'd', status: 'first' }, { name: 'e', status: 'up', isPr: true }, { name: 'f', status: 'down' }
  ]);
  eq(sorted.map(e => e.name), ['e', 'c', 'a', 'd', 'b', 'f']);
  eq(S.sortStatusEntries([]), []);
});

test('home summary: lift mix, PRs and workouts per week over the last 30 days', () => {
  const { data } = S.migrateV1Data(legacyFixture());
  // fixture: Bench 01-05 (first) → 01-12 105×10 (up, PR); Lateral Raises 01-05 push → 01-08 shoulders (up? 15×15 vs 15×12 → up, PR); Old Dips 2025-12-01 (outside window)
  const summary = S.getProgressSummary(data, { days: 30, today: '2026-01-21' });
  eq(summary.lifts.map(l => l.name), ['Bench', 'Lateral Raises'], 'only lifts trained in the window, Old Dips excluded');
  eq(summary.counts, { up: 2, same: 0, down: 0, stalled: 0, total: 2 });
  assert.equal(summary.prs, 2);
  eq(summary.lastPr, { id: 'a', name: 'Bench', date: '2026-01-12' });
  // weeks: rolling 7-day buckets ending today (12-25..12-31, 01-01..01-07, 01-08..01-14, 01-15..01-21);
  // lift workouts 01-05 push, 01-08 shoulders, 01-12 push → [0, 1, 2, 0], none in the last week
  eq(summary.weeks.map(w => w.count), [0, 1, 2, 0]);
  eq(summary.weeks.map(w => `${w.start}..${w.end}`), ['2025-12-25..2025-12-31', '2026-01-01..2026-01-07', '2026-01-08..2026-01-14', '2026-01-15..2026-01-21']);
  assert.equal(summary.perWeek, 0.75);
  assert.equal(summary.thisWeek, 0);
  S.upsertCardioEntry(data, { date: '2026-01-21', minutes: 20 });
  const withRun = S.getProgressSummary(data, { days: 30, today: '2026-01-21' });
  assert.equal(withRun.thisWeek, 1, 'treadmill counts toward showing up');
  assert.equal(withRun.weeks[3].count, 1);
  // a stalled lift shows up in the counts (three repeats of 01-12's 105×10 at the same effort)
  const flat = S.getExercise(data, 'a');
  ['2026-01-14', '2026-01-16', '2026-01-18'].forEach(d => flat.sessions.push({ date: d, catId: 'push', note: '', order: 1, sets: [{ weight: 105, reps: 10, effort: 1 }] }));
  const stalled = S.getProgressSummary(data, { days: 30, today: '2026-01-21' });
  assert.equal(stalled.counts.stalled, 1);
  assert.equal(stalled.lifts.find(l => l.id === 'a').status, 'same');
  assert.equal(S.getProgressSummary(S.emptyData(), { today: '2026-01-21' }).counts.total, 0);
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

  // calendar: cells carry cardio, totals count it, lifts unaffected
  const cal = S.buildRollingCalendar(data, { days: 30, today: '2026-01-21' });
  eq(cal.cells.find(c => c.date === '2026-01-19').cardio.map(e => e.minutes), [45]);
  eq(cal.cells.find(c => c.date === '2026-01-21').cardio.map(e => e.miles), [2]);
  assert.equal(cal.totals.workouts, 0);
  eq(cal.totals.cardio, { count: 2, minutes: 65, miles: 2, thisWeek: 2 });
  const older = S.buildRollingCalendar(data, { days: 30, today: '2026-03-01' });
  assert.equal(older.totals.cardio.count, 0, 'outside the window');

  S.removeCardioEntry(data, saved.id);
  eq(data.cardio.map(e => e.date), ['2026-01-21']);
  // survives a stats recompute and a v2 round trip
  const recomputed = S.getDataWithComputedStats(data);
  assert.equal(recomputed.cardio.length, 1);
  assert.equal(S.upgradeData(clone(recomputed)).data.cardio.length, 1);
});

test('loadData upgrades storage in place, keeps a v1 copy and remaps the minimized-workout draft', () => {
  const sb = makeSandbox();
  sb.__store[sb.DB_KEY] = JSON.stringify(legacyFixture());
  sb.saveDraft({ catId: 'shoulders_arms', date: '2026-01-15', startTime: 1, exStates: [{ id: 'd', name: 'lateral raises', sets: [] }] });
  const loaded = sb.loadData();
  assert.ok(loaded.migrated && sb.isV2Data(loaded.data));
  assert.ok(sb.isV2Data(JSON.parse(sb.__store[sb.DB_KEY])), 'storage now v2');
  assert.ok(sb.isV1Data(JSON.parse(sb.__store[sb.V1_BACKUP_KEY])), 'v1 copy kept');
  assert.equal(sb.loadDraft().exStates[0].id, 'b', 'draft points at the surviving exercise');
  assert.equal(sb.loadData().migrated, false, 'second load is a plain read');
  sb.__store[sb.DB_KEY] = '';
  assert.equal(sb.loadData(), null, 'nothing stored');
});
