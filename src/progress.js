// ==================== PROGRESSION ====================
// One rule and one number drive every verdict, goal and chart in the app.
//
// The rule (Settings > Progression, with per-lift overrides):
//   1. Push set 1 until it reaches the target reps (15 by default).
//   2. Round the other sets out to the same target.
//   3. Then add weight and start again from the restart reps (8 by default).
//
// The number is a lift's *level*, in pounds. Each set sits between its own weight and the next weight up: the
// restart reps are worth exactly the weight, and every extra rep moves it one notch toward the next weight. The
// target reps land one notch short of it, so finishing a weight and stepping up is always a rise:
//
//     90 lb x 8 = 90.0    90 x 12 = 92.5    90 x 15 = 94.4    95 x 8 = 95.0
//
// A session's level is the average over its sets, so one more rep on set 3 counts as much as one more on set 1.
// The up / held / down verdict is the sign of the change in level, which is also what the chart plots: the two
// cannot disagree.
import { getLibrary, getCardio, getWorkoutEntries, addDays, todayStr, CATEGORIES } from './data.js';
import { getValidSets, getSetE1rm, getAllWorkouts, getPositiveOrder, weekdayIndex } from './stats.js';

export const STALL_SESSIONS = 3; // this many sessions in a row without a gain reads as stuck
const EPS = 1e-6;

export const DEFAULT_RULE = {
  target: 15,       // reps every set works up to
  restart: 8,       // reps to aim for after adding weight
  style: 'lead',    // 'lead': max set 1, then round out the rest | 'even': add a rep to every set | 'step': one rep on one set each time, lowest first
  levelUp: 'all',   // 'all': every set at the target | 'near': set 1 at the target, the rest at nearReps or more
  nearReps: 12,
  cleanOnly: false  // true: Hard sets at the target are repeated clean before adding weight
};

const clampInt = (v, lo, hi, fallback) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

export function normalizeRule(raw = {}) {
  const r = { ...DEFAULT_RULE, ...(raw && typeof raw === 'object' ? raw : {}) };
  const target = clampInt(r.target, 3, 50, DEFAULT_RULE.target);
  const restart = clampInt(r.restart, 1, target - 1, Math.min(DEFAULT_RULE.restart, target - 1));
  return {
    target,
    restart,
    style: ['even', 'step'].includes(r.style) ? r.style : 'lead',
    levelUp: r.levelUp === 'near' ? 'near' : 'all',
    nearReps: clampInt(r.nearReps, restart, target, Math.max(restart, Math.min(DEFAULT_RULE.nearReps, target))),
    cleanOnly: r.cleanOnly === true,
    step: Number(r.step) > 0 ? Number(r.step) : null // null: work it out from the weights this lift has used
  };
}

// The rule for one lift: the app-wide rule with that lift's own overrides on top.
export function getRule(data, exercise = null) {
  return normalizeRule({ ...((data && data.settings && data.settings.rule) || {}), ...((exercise && exercise.rule) || {}) });
}

export function hasOwnRule(exercise) {
  return !!(exercise && exercise.rule && Object.keys(exercise.rule).length);
}

// ---------- Weights ----------

export function formatWeight(w) {
  const n = Number(w);
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

// Smallest gap between weights this lift has used, snapped to a plate-friendly step.
export function inferWeightStep(weights) {
  let step = Infinity;
  for (let i = 1; i < weights.length; i++) step = Math.min(step, weights[i] - weights[i - 1]);
  if (!Number.isFinite(step) || step <= 0) return 5;
  if (step <= 2.5) return 2.5;
  if (step <= 5) return 5;
  return 10;
}

// The weights available on a lift: everything it has been logged at, plus a step for going past them. Cable stacks
// rarely move in even steps (27 -> 30, 42.5 -> 47.5), so a nearby weight already used beats weight + step.
export function getLadder(exercise, rule, extraSets = []) {
  const all = [...((exercise && exercise.sessions) || []).flatMap(s => s.sets || []), ...extraSets];
  const weights = [...new Set(getValidSets(all).map(s => Number(s.weight)).filter(w => w > 0))].sort((a, b) => a - b);
  return { weights, step: rule.step || inferWeightStep(weights), fixed: !!rule.step };
}

export function nextWeight(ladder, w) {
  if (!ladder.fixed) {
    const used = ladder.weights.find(x => x > w + EPS);
    if (used && used - w <= Math.max(ladder.step * 2, w * 0.1) + EPS) return used;
  }
  return w + ladder.step;
}

export function previousWeight(ladder, w) {
  if (!ladder.fixed) {
    const used = [...ladder.weights].reverse().find(x => x < w - EPS);
    if (used && w - used <= Math.max(ladder.step * 2, w * 0.1) + EPS) return used;
  }
  return Math.max(0, w - ladder.step);
}

// ---------- Level ----------

// Reps past the target keep counting for a little, but can never be worth as much as the next weight.
function repFraction(reps, rule) {
  const notches = rule.target - rule.restart + 1;
  if (reps <= rule.target) return (reps - rule.restart) / notches;
  const over = reps - rule.target;
  return (notches - 1 + over / (over + 2)) / notches;
}

export function setLevel(set, rule, ladder) {
  const w = Number(set.weight);
  return w + (nextWeight(ladder, w) - w) * repFraction(Number(set.reps), rule);
}

const cleanSets = sets => getValidSets(sets).map(s => ({ weight: Number(s.weight), reps: Number(s.reps), effort: Number(s.effort) || 0 }));

// "60×11,11,10" for straight sets, "50×12, 55×9, 60×6" when the weight changes between sets, "12, 10, 8" for bodyweight.
export function describeSets(sets) {
  const valid = getValidSets(sets);
  if (!valid.length) return '';
  const weights = [...new Set(valid.map(s => Number(s.weight)))];
  if (weights.length === 1) {
    const reps = valid.map(s => Number(s.reps)).join(', ');
    return weights[0] > 0 ? `${formatWeight(weights[0])} × ${reps}` : `${reps} reps`;
  }
  return valid.map(s => (Number(s.weight) > 0 ? `${formatWeight(s.weight)}×${s.reps}` : `BW×${s.reps}`)).join(', ');
}

const signed = n => (n > 0 ? `+${formatWeight(n)}` : `−${formatWeight(-n)}`);
const plural = (n, word) => `${n} ${word}${Math.abs(n) === 1 ? '' : 's'}`;

// Compare sets with what each of them was last time. `reference[i]` is the last performance of set i.
//   change   — movement in level (0 when nothing can be compared)
//   status   — 'up' | 'same' | 'down' | 'first'
//   leveled  — up, with more weight on at least half the sets
//   detail   — the reason in a few words
//   perSet   — each set's own movement
export function compareSets(sets, reference, rule, ladder, { partial = false } = {}) {
  if (!reference.length) return { status: 'first', change: 0, leveled: false, detail: '', perSet: sets.map(() => null) };
  const perSet = sets.map((s, i) => {
    const ref = s && reference[i];
    if (!ref) return null;
    return { change: setLevel(s, rule, ladder) - setLevel(ref, rule, ladder), weight: s.weight - ref.weight, reps: s.reps - ref.reps, index: i };
  });
  const matched = perSet.filter(Boolean);
  if (!matched.length) return { status: 'same', change: 0, leveled: false, detail: '', perSet };
  const total = matched.reduce((sum, m) => sum + m.change, 0);
  const change = total / reference.length;
  const status = total > EPS ? 'up' : total < -EPS ? 'down' : 'same';
  const heavier = matched.filter(m => m.weight > 0);
  const lighter = matched.filter(m => m.weight < 0);
  const leveled = status === 'up' && heavier.length * 2 >= matched.length;

  let detail = '';
  const weightChanged = [...heavier, ...lighter];
  if (weightChanged.length) {
    const same = weightChanged.length === matched.length && matched.every(m => m.weight === matched[0].weight);
    detail = same ? `${signed(matched[0].weight)} lb`
      : weightChanged.length === 1 ? `Set ${weightChanged[0].index + 1} ${signed(weightChanged[0].weight)} lb`
      : heavier.length && lighter.length ? 'mixed weights'
      : `${heavier.length ? 'heavier' : 'lighter'} on ${plural(weightChanged.length, 'set')}`;
    if (status === 'down' && heavier.length && !lighter.length) {
      const lost = matched.filter(m => !m.weight).reduce((sum, m) => sum + m.reps, 0);
      detail += lost < 0 ? `, ${signed(lost)} ${lost === -1 ? 'rep' : 'reps'} on the rest` : ', too few reps';
    }
    if (status === 'up' && lighter.length && !heavier.length) detail += ', more reps';
  } else {
    const moved = matched.filter(m => m.reps !== 0);
    const net = moved.reduce((sum, m) => sum + m.reps, 0);
    if (moved.length === 1) detail = `Set ${moved[0].index + 1} ${signed(net)}`;
    else if (net !== 0) detail = `${net > 0 ? '+' : '−'}${plural(Math.abs(net), 'rep')}`;
    else if (moved.length) detail = 'reps moved between sets';
    else {
      const effort = matched.reduce((sum, m) => sum + sets[m.index].effort - reference[m.index].effort, 0);
      detail = effort < 0 ? 'cleaner' : effort > 0 ? 'harder' : '';
    }
  }
  const missing = reference.length - sets.filter(Boolean).length;
  if (!partial && missing > 0) detail = [detail, `${plural(missing, 'set')} short`].filter(Boolean).join(', ');
  return { status, change, leveled, detail, perSet };
}

// Every session of a lift, oldest first, each with its level and verdict against the sessions before it.
//
// A session is compared set by set with the last time each set was done, so cutting a workout short holds the level
// instead of faking a drop (or, worse, a rise from only counting the best sets), and the next full session is still
// measured against real numbers.
const historyCache = new WeakMap();
export function getHistory(data, exercise) {
  const rule = getRule(data, exercise);
  const key = JSON.stringify(rule);
  const hit = historyCache.get(exercise);
  if (hit && hit.key === key && hit.sessions === exercise.sessions) return hit.value;
  const ladder = getLadder(exercise, rule);
  const sessions = [...(exercise.sessions || [])].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const points = [];
  let carry = [];        // the last performance of each set
  let level = 0;
  let topWeight = 0;     // heaviest set so far
  const bestReps = [];   // [{ weight, reps }] for rep records
  sessions.forEach(session => {
    const sets = cleanSets(session.sets);
    if (!sets.length) return;
    const cmp = compareSets(sets, carry, rule, ladder);
    const first = carry.length === 0;
    const levels = sets.map(s => setLevel(s, rule, ladder));
    level = first ? levels.reduce((a, b) => a + b, 0) / levels.length : level + cmp.change;
    const top = Math.max(...sets.map(s => s.weight));
    const weightPr = !first && top > topWeight + EPS;
    const repPr = !first && sets.some(s => {
      const before = bestReps.filter(b => b.weight >= s.weight - EPS);
      return bestReps.some(b => Math.abs(b.weight - s.weight) < EPS) && s.reps > Math.max(...before.map(b => b.reps));
    });
    points.push({
      date: session.date, catId: session.catId, session, sets, level,
      reference: carry, status: cmp.status, change: cmp.change, leveled: cmp.leveled, detail: cmp.detail, perSet: cmp.perSet,
      weightPr, repPr, isPr: weightPr || repPr,
      topWeight: top,
      totalReps: sets.reduce((sum, s) => sum + s.reps, 0),
      volume: sets.reduce((sum, s) => sum + s.weight * s.reps, 0),
      e1rm: Math.max(...sets.map(getSetE1rm))
    });
    topWeight = Math.max(topWeight, top);
    sets.forEach(s => bestReps.push({ weight: s.weight, reps: s.reps }));
    carry = [...sets, ...carry.slice(sets.length)];
  });
  const value = { points, rule, ladder, bodyweight: points.length > 0 && topWeight === 0 };
  historyCache.set(exercise, { key, sessions: exercise.sessions, value });
  return value;
}

function carryAfter(points) {
  const last = points[points.length - 1];
  return last ? [...last.sets, ...last.reference.slice(last.sets.length)] : [];
}

const setList = idx => {
  const n = idx.map(i => i + 1);
  if (n.length === 1) return `set ${n[0]}`;
  if (n.length === 2) return `sets ${n[0]} and ${n[1]}`;
  return `sets ${n[0]}–${n[n.length - 1]}`;
};

// What to do next, from the last performance of each set.
//   stage 'push'  — set 1 is below the target: get more out of it, hold the others
//         'round' — set 1 is there: bring the others up ('even' style: every set that is below)
//         'level' — done at this weight: add weight and restart
//         'own'   — done, but not clean, and the rule asks for clean sets first
export function goalFromSets(reference, rule, ladder) {
  if (!reference.length) return null;
  const { target, restart } = rule;
  const reps = reference.map(s => s.reps);
  const finished = rule.levelUp === 'near'
    ? reps[0] >= target && reps.every(r => r >= rule.nearReps)
    : reps.every(r => r >= target);
  const bodyweight = reference.every(s => s.weight === 0);
  const hold = s => ({ weight: s.weight, reps: Math.min(target, s.reps), kind: 'hold' });
  const push = s => ({ weight: s.weight, reps: s.reps + 1, kind: 'up' });
  let stage, sets, title, hint, short;

  if (finished && bodyweight) {
    stage = 'level';
    sets = reference.map(push);
    title = 'Add weight, or keep adding reps';
    short = 'Add weight';
    hint = `Every set reached ${target}.`;
  } else if (finished && rule.cleanOnly && reference.some(s => s.effort > 0)) {
    stage = 'own';
    sets = reference.map(s => ({ weight: s.weight, reps: s.reps, kind: 'clean' }));
    title = 'Repeat it with every set clean';
    short = 'Repeat it clean';
    hint = `Your reps are there. ${plural(reference.filter(s => s.effort > 0).length, 'set')} felt hard last time.`;
  } else if (finished) {
    stage = 'level';
    sets = reference.map(s => ({ weight: nextWeight(ladder, s.weight), reps: restart, kind: 'level' }));
    const weights = [...new Set(sets.map(s => s.weight))];
    title = weights.length === 1 ? `Level up to ${formatWeight(weights[0])} lb` : 'Level up every set';
    short = weights.length === 1 ? `Level up to ${formatWeight(weights[0])}` : 'Level up';
    hint = `Aim for ${restart} or more on each set.`;
  } else if (rule.style === 'step') {
    // One rep on one set each session: the lowest set, the earliest one when they are level.
    // 13/13/13 -> 14/13/13 -> 14/14/13 -> 14/14/14 -> 15/14/14 ...
    const low = Math.min(...reps);
    const at = reps.indexOf(low);
    stage = 'push';
    sets = reference.map((s, i) => (i === at ? push(s) : hold(s)));
    title = `Push set ${at + 1} to ${low + 1}`;
    short = title;
    hint = reference.length > 1 ? `Match your other sets. One more rep on one set each time, up to ${target}.` : `Working up to ${target}.`;
  } else if (rule.style === 'lead' && reps[0] < target) {
    stage = 'push';
    sets = reference.map((s, i) => (i === 0 ? push(s) : hold(s)));
    title = `Push set 1 to ${reps[0] + 1}`;
    short = title;
    hint = reference.length > 1 ? `Then match your other sets. Set 1 is working up to ${target}.` : `Working up to ${target}.`;
  } else {
    const lagging = reps.map((r, i) => (r < target ? i : -1)).filter(i => i >= 0);
    stage = 'round';
    sets = reference.map(s => (s.reps < target ? push(s) : hold(s)));
    title = rule.style === 'lead' && reps[0] >= target ? `Round out ${setList(lagging)}`
      : lagging.length === 1 ? `Add a rep to set ${lagging[0] + 1}` : lagging.length === reps.length ? 'Add a rep to every set' : `Add a rep to ${setList(lagging)}`;
    short = title;
    hint = `Any extra rep counts. ${plural(lagging.reduce((sum, i) => sum + target - reps[i], 0), 'rep')} to go before more weight.`;
  }
  return { stage, sets, title, short, hint };
}

export function getProgress(data, exercise, { before = null } = {}) {
  const history = getHistory(data, exercise);
  const points = before ? history.points.filter(p => p.date < before) : history.points;
  const reference = carryAfter(points);
  let sinceGain = 0;
  for (let i = points.length - 1; i > 0 && points[i].status !== 'up'; i--) sinceGain++;
  return {
    ...history, points, reference,
    last: points[points.length - 1] || null,
    sinceGain,
    stuck: sinceGain >= STALL_SESSIONS,
    goal: goalFromSets(reference, history.rule, history.ladder)
  };
}

// A lift in the middle of a workout. Sets keep their position, so logging set 2 before set 1 still compares like
// with like. Until every planned set is in, the verdict covers only what has been logged.
export function getLiveProgress(data, exercise, liveSets, date) {
  const rule = getRule(data, exercise);
  const progress = getProgress(data, exercise, { before: date });
  const ladder = getLadder(exercise, rule, liveSets);
  const slots = (liveSets || []).map(s => (Number(s.reps) > 0 ? { weight: Number(s.weight) || 0, reps: Number(s.reps), effort: Number(s.effort) || 0 } : null));
  const logged = slots.filter(Boolean);
  let live = null;
  if (logged.length) {
    const complete = logged.length === slots.length;
    const cmp = compareSets(slots, progress.reference, rule, ladder, { partial: !complete });
    const base = progress.last ? progress.last.level : logged.reduce((sum, s) => sum + setLevel(s, rule, ladder), 0) / logged.length;
    const goal = progress.goal;
    // A set meets its goal by reaching the goal's level, so going heavier than asked is never a miss.
    const goalMet = !!goal && goal.sets.every((g, i) => g.kind === 'hold' ||
      (slots[i] && setLevel(slots[i], rule, ladder) >= setLevel(g, rule, ladder) - EPS && (g.kind !== 'clean' || slots[i].effort === 0)));
    const top = Math.max(...logged.map(s => s.weight));
    const earlier = progress.points;
    live = {
      ...cmp, sets: logged, slots, complete, goalMet,
      level: base + cmp.change,
      weightPr: earlier.length > 0 && top > Math.max(...earlier.map(p => p.topWeight)) + EPS,
      next: goalFromSets([...logged, ...progress.reference.slice(logged.length)], rule, ladder)
    };
  }
  return { ...progress, rule, ladder, live };
}

// The verdict on one saved session.
export function getSessionPoint(data, exercise, session) {
  return getHistory(data, exercise).points.find(p => p.session === session)
    || getHistory(data, exercise).points.find(p => p.date === session.date && p.catId === session.catId) || null;
}

export const STATUS_LABEL = { level: 'Leveled up', up: 'Up', same: 'Held', down: 'Down', first: 'First time' };
export function verdictKey(p) {
  return p && p.leveled ? 'level' : (p && p.status) || 'same';
}

// ---------- Workouts ----------

export function getWorkoutReview(data, catId, date) {
  const entries = getWorkoutEntries(data, catId, date)
    .map(({ ex, session }, index) => ({ ex, session, index, point: getSessionPoint(data, ex, session) }))
    .filter(e => e.point)
    .sort((a, b) => (getPositiveOrder(a.session.order) || a.index + 1) - (getPositiveOrder(b.session.order) || b.index + 1) || a.index - b.index);
  return { entries, counts: countVerdicts(entries.map(e => e.point)) };
}

export function countVerdicts(points) {
  const counts = { level: 0, up: 0, same: 0, down: 0, first: 0, pr: 0 };
  points.forEach(p => { counts[verdictKey(p)] += 1; if (p.weightPr) counts.pr += 1; });
  counts.gained = counts.level + counts.up;
  return counts;
}

// Where every lift trained in the last `days` days stands, by its most recent session.
export function getStanding(data, { days = 30, today = todayStr() } = {}) {
  const start = addDays(today, -(days - 1));
  const lifts = getLibrary(data)
    .map(ex => ({ ex, progress: getProgress(data, ex, { before: addDays(today, 1) }) }))
    .filter(({ progress }) => progress.last && progress.last.date >= start);
  const groups = { level: [], up: [], same: [], down: [], first: [] };
  lifts.forEach(l => groups[verdictKey(l.progress.last)].push(l));
  return { start, today, lifts, groups, stuck: lifts.filter(l => l.progress.stuck) };
}

// The workout whose turn it is: the one left longest among those trained in the last six weeks.
export function getNextUp(data, today = todayStr()) {
  const last = {};
  getAllWorkouts(data).forEach(w => { if (w.date <= today && (!last[w.catId] || w.date > last[w.catId])) last[w.catId] = w.date; });
  const candidates = CATEGORIES.map(c => c.id).filter(id => ((data.templates[id] || {}).exerciseIds || []).length);
  const recent = candidates.filter(id => last[id] && last[id] >= addDays(today, -42)).sort((a, b) => last[a].localeCompare(last[b]));
  const catId = recent[0] || candidates[0] || null;
  return catId ? { catId, last: last[catId] || null } : null;
}

// Verdicts in reading order for a row of dots: gains first, drops last.
const VERDICT_ORDER = ['level', 'up', 'same', 'first', 'down'];
export function sortedVerdicts(points) {
  return points.map(verdictKey).sort((a, b) => VERDICT_ORDER.indexOf(a) - VERDICT_ORDER.indexOf(b));
}
