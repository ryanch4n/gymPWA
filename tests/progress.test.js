// The progression rule, the level behind every verdict, and next goals.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { lift } from './helpers.js';
import { migrateV1Data } from '../src/data.js';
import {
  DEFAULT_RULE, normalizeRule, getRule, getLadder, nextWeight, previousWeight, setLevel, getHistory, getProgress, getLiveProgress,
  describeSets, verdictKey, getWorkoutReview, getStanding, getNextUp
} from '../src/progress.js';

const seed = migrateV1Data(JSON.parse(fs.readFileSync(new URL('../data.json', import.meta.url), 'utf8'))).data;
const history = (ex, data = {}) => getHistory(data, ex).points;
const last = (ex, data) => history(ex, data).at(-1);
const goal = (ex, data = {}) => getProgress(data, ex).goal;
const withRule = rule => ({ settings: { rule } });

test('one more rep on any set is progress, on the chart as well as in the verdict', () => {
  [0, 1, 2].forEach(i => {
    const before = [[80, 13], [80, 12], [80, 10]];
    const after = before.map(([w, r], k) => [w, k === i ? r + 1 : r]);
    const [a, b] = history(lift('x', ['2026-01-01', ...before], ['2026-01-08', ...after]));
    assert.equal(b.status, 'up');
    assert.ok(b.level > a.level, `set ${i + 1} moves the line`);
    assert.equal(b.detail, `Set ${i + 1} +1`);
  });
});

test('the screenshots that showed gains as losses now read as leveling up', () => {
  const row = last(lift('Cable Row', ['2026-12-08', [130, 14], [130, 14], [130, 14]], ['2026-12-15', [135, 9], [135, 8], [135, 10]]));
  assert.equal(verdictKey(row), 'level');
  assert.equal(row.detail, '+5 lb');
  assert.ok(row.change > 0);
  const fly = last(lift('Pec Fly', ['2026-11-30', [90, 15], [90, 15], [90, 15]], ['2026-12-07', [95, 12], [95, 12], [95, 12]]));
  assert.equal(verdictKey(fly), 'level');
  assert.equal(goal(lift('Pec Fly', ['2026-11-30', [90, 15], [90, 15], [90, 15]])).title, 'Level up to 95 lb', 'not another rep at 90');
});

test('on the whole real history, the verdict always matches the plotted direction', () => {
  let compared = 0;
  seed.exercises.forEach(ex => history(ex, seed).forEach((p, i, all) => {
    if (!i) return;
    const moved = p.level - all[i - 1].level;
    assert.equal(p.status, moved > 1e-6 ? 'up' : moved < -1e-6 ? 'down' : 'same', `${ex.name} ${p.date}`);
    compared += 1;
  }));
  assert.ok(compared > 250);
});

test('on the whole real history, more reps at the same weight and heavier sets inside the rule both rise', () => {
  seed.exercises.forEach(ex => history(ex, seed).forEach((p, i, all) => {
    if (!i) return;
    const prev = all[i - 1];
    if (prev.sets.length !== p.sets.length) return;
    const same = p.sets.every((s, k) => s.weight === prev.sets[k].weight);
    if (same && p.totalReps > prev.totalReps) assert.equal(p.status, 'up', `${ex.name} ${p.date}`);
    if (same && p.totalReps < prev.totalReps) assert.equal(p.status, 'down', `${ex.name} ${p.date}`);
    if (p.sets.every((s, k) => s.weight > prev.sets[k].weight && s.reps >= DEFAULT_RULE.restart)) assert.equal(p.status, 'up', `${ex.name} ${p.date}`);
  }));
});

test('level: restart reps are worth the weight, target reps one notch below the next one, and reps never overtake it', () => {
  const rule = normalizeRule();
  const ladder = getLadder(null, rule);
  assert.equal(setLevel({ weight: 90, reps: 8 }, rule, ladder), 90);
  assert.equal(setLevel({ weight: 90, reps: 12 }, rule, ladder), 92.5);
  assert.equal(setLevel({ weight: 90, reps: 15 }, rule, ladder), 94.375);
  let prev = 0;
  for (let reps = 1; reps <= 60; reps++) {
    const level = setLevel({ weight: 90, reps }, rule, ladder);
    assert.ok(level > prev && level < 95, `${reps} reps`);
    prev = level;
  }
});

test('goals follow the rule: max set 1, round out, then level up', () => {
  const g = (...sets) => goal(lift('x', ['2026-01-01', ...sets]));
  const push = g([80, 13], [80, 12], [80, 10]);
  assert.deepEqual([push.stage, push.title, push.sets.map(s => s.reps)], ['push', 'Push set 1 to 14', [14, 12, 10]]);
  const round = g([80, 15], [80, 13], [80, 10]);
  assert.deepEqual([round.stage, round.title, round.sets.map(s => s.reps)], ['round', 'Round out sets 2 and 3', [15, 14, 11]]);
  assert.equal(g([80, 15], [80, 15], [80, 12]).title, 'Round out set 3');
  const level = g([80, 15], [80, 15], [80, 15]);
  assert.deepEqual([level.stage, level.sets.map(s => [s.weight, s.reps])], ['level', [[85, 8], [85, 8], [85, 8]]]);
  assert.equal(goal(lift('new')), null);
});

test('a goal never asks for fewer reps than last time, unless the weight goes up', () => {
  seed.exercises.forEach(ex => {
    const points = history(ex, seed);
    points.forEach((p, i) => {
      const next = getProgress(seed, ex, { before: points[i + 1] ? points[i + 1].date : null }).goal;
      if (!next || next.stage === 'level') return;
      p.sets.forEach((s, k) => assert.ok(next.sets[k].reps >= Math.min(s.reps, DEFAULT_RULE.target), `${ex.name} after ${p.date}`));
    });
  });
});

test('the rule is configurable, app-wide and per lift', () => {
  const sets = [[80, 15], [80, 13], [80, 12]];
  assert.equal(goal(lift('x', ['2026-01-01', ...sets])).stage, 'round', 'default: every set must reach the target');
  assert.equal(goal(lift('x', ['2026-01-01', ...sets]), withRule({ levelUp: 'near' })).stage, 'level', 'near: 15 then 12+');
  const even = goal(lift('x', ['2026-01-01', [80, 11], [80, 10], [80, 10]]), withRule({ style: 'even' }));
  assert.deepEqual(even.sets.map(s => s.reps), [12, 11, 11]);
  assert.equal(even.title, 'Add a rep to every set');
  const hard = lift('x', ['2026-01-01', [80, 15], [80, 15], [80, 15, 2]]);
  assert.equal(goal(hard).stage, 'level', 'effort does not hold you back by default');
  assert.equal(goal(hard, withRule({ cleanOnly: true })).stage, 'own');
  const own = { ...lift('x', ['2026-01-01', [80, 12], [80, 12], [80, 12]]), rule: { target: 12, restart: 6, step: 10 } };
  assert.deepEqual(goal(own).sets.map(s => [s.weight, s.reps]), [[90, 6], [90, 6], [90, 6]]);
  assert.equal(getRule(withRule({ target: 20 }), own).target, 12, 'the lift wins');
});

test('nonsense in settings falls back to something that works', () => {
  const r = normalizeRule({ target: 'abc', restart: 99, style: 'x', nearReps: 40, step: -5 });
  assert.equal(r.target, 15);
  assert.ok(r.restart < r.target);
  assert.ok(r.nearReps <= r.target);
  assert.deepEqual([r.style, r.step], ['lead', null]);
});

test('the next weight comes from what the machine has actually offered', () => {
  const fly = lift('fly', ['2026-01-01', [27, 15]], ['2026-01-02', [30, 8]], ['2026-01-03', [23, 8]]);
  const ladder = getLadder(fly, normalizeRule());
  assert.equal(nextWeight(ladder, 27), 30);
  assert.equal(previousWeight(ladder, 30), 27);
  assert.equal(nextWeight(ladder, 30), 35, 'past everything used: a step up');
  assert.equal(nextWeight(getLadder(fly, normalizeRule({ step: 2.5 })), 27), 29.5, 'a step set by hand wins');
});

test('cutting a workout short holds the level, and the next full one is judged against real numbers', () => {
  const pts = history(lift('x',
    ['2026-01-01', [80, 15], [80, 13], [80, 10]], ['2026-01-08', [80, 15]],
    ['2026-01-15', [80, 15], [80, 13], [80, 11]], ['2026-01-22', [80, 15], [80, 13], [80, 11], [80, 8]]));
  assert.deepEqual(pts.map(p => p.status), ['first', 'same', 'up', 'same']);
  assert.equal(pts[1].detail, '2 sets short');
  assert.equal(pts[2].detail, 'Set 3 +1');
  assert.equal(pts[3].level, pts[2].level, 'an extra set does not drag the average down');
});

test('records: heaviest weight, and most reps at a weight', () => {
  const pts = history(lift('x', ['2026-01-01', [80, 10]], ['2026-01-08', [80, 12]], ['2026-01-15', [80, 11]], ['2026-01-22', [85, 8]], ['2026-01-29', [80, 12]]));
  assert.deepEqual(pts.map(p => [p.repPr, p.weightPr]), [[false, false], [true, false], [false, false], [false, true], [false, false]]);
});

test('stuck means three sessions without a gain', () => {
  const s = (d, r) => [`2026-01-0${d}`, [80, r]];
  assert.equal(getProgress({}, lift('x', s(1, 10), s(2, 10), s(3, 9))).stuck, false);
  const p = getProgress({}, lift('x', s(1, 10), s(2, 10), s(3, 9), s(4, 9)));
  assert.deepEqual([p.sinceGain, p.stuck], [3, true]);
});

test('bodyweight lifts progress by reps', () => {
  const pts = history(lift('x', ['2026-01-01', [0, 10], [0, 8]], ['2026-01-08', [0, 10], [0, 9]]));
  assert.equal(pts[1].status, 'up');
  assert.equal(getHistory({}, lift('x', ['2026-01-01', [0, 10]])).bodyweight, true);
  assert.equal(describeSets([{ weight: 0, reps: 10 }, { weight: 0, reps: 8 }]), '10, 8 reps');
});

test('live: each set is compared with the same set last time, in any order', () => {
  const ex = lift('x', ['2026-01-01', [80, 15], [80, 13], [80, 10]]);
  const live = (...reps) => getLiveProgress({}, ex, reps.map(r => ({ weight: 80, reps: r, effort: 0 })), '2026-01-08').live;
  assert.equal(live(0, 0, 0), null);
  assert.deepEqual([live(15, 0, 0).status, live(15, 0, 0).complete], ['same', false]);
  assert.equal(live(0, 14, 0).status, 'up');
  assert.equal(live(15, 14, 0).detail, 'Set 2 +1');
  const done = live(15, 14, 11);
  assert.deepEqual([done.status, done.complete, done.goalMet, done.next.title], ['up', true, true, 'Round out sets 2 and 3']);
  assert.equal(live(15, 13, 9).status, 'down');
});

test('live: finishing a workout saves the same verdict it showed', () => {
  const before = lift('x', ['2026-01-01', [130, 14], [130, 14], [130, 14]]);
  const sets = [[135, 9], [135, 8], [135, 10]];
  const live = getLiveProgress({}, before, sets.map(([weight, reps]) => ({ weight, reps, effort: 0 })), '2026-01-08').live;
  const saved = last(lift('x', ['2026-01-01', [130, 14], [130, 14], [130, 14]], ['2026-01-08', ...sets]));
  assert.ok(Math.abs(live.level - saved.level) < 1e-9);
  assert.equal(verdictKey(live), verdictKey(saved));
  assert.equal(live.goalMet, true);
});

test('workout review, monthly standing, weeks and whose turn it is', () => {
  const review = getWorkoutReview(seed, 'push', '2026-02-23');
  assert.equal(review.entries.length, 5);
  assert.equal(Object.values({ ...review.counts, pr: 0, gained: 0 }).reduce((a, b) => a + b, 0), 5);
  const standing = getStanding(seed, { today: '2026-02-26' });
  assert.equal(Object.values(standing.groups).flat().length, standing.lifts.length);
  const next = getNextUp(seed, '2026-02-26');
  assert.ok(next.catId && next.last < '2026-02-26');
  assert.equal(getNextUp({ exercises: [], templates: {}, cardio: [] }), null);
});

test('when a heavier set costs the others more than it gained, the reason says so', () => {
  const [, b] = history(lift('row', ['2026-02-17', [140, 13], [140, 12], [140, 9]], ['2026-02-24', [145, 8], [140, 9], [140, 8]]));
  assert.equal(b.status, 'down');
  assert.equal(b.detail, 'Set 1 +5 lb, −4 reps on the rest');
});

test('one at a time: a rep on the lowest set, earliest first', () => {
  const titles = sets => goal(lift('x', ['2026-01-01', ...sets.map(r => [80, r])]), withRule({ style: 'step' }));
  assert.equal(titles([13, 13, 13]).title, 'Push set 1 to 14');
  assert.deepEqual(titles([13, 13, 13]).sets.map(s => s.reps), [14, 13, 13]);
  assert.equal(titles([14, 13, 13]).title, 'Push set 2 to 14');
  assert.equal(titles([14, 14, 13]).title, 'Push set 3 to 14');
  assert.equal(titles([13, 12, 10]).title, 'Push set 3 to 11');
  assert.equal(titles([15, 15, 14]).title, 'Push set 3 to 15');
  assert.equal(titles([15, 15, 15]).stage, 'level');
});
