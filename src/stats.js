// ==================== STATS ====================
import {
  CATEGORIES, addDays, todayStr, deepClone, emptyData, ensureData, getCardio, getLibrary, getTemplateIds, getWorkoutEntries
} from './data.js';

// --- Rolling calendar (Home tab) ---

// Every distinct workout (catId + date) across the library.
export function getAllWorkouts(data) {
  const seen = new Map();
  getLibrary(data).forEach(ex => (ex.sessions || []).forEach(s => {
    if (!s.catId || !s.date) return;
    const key = s.catId + '|' + s.date;
    if (!seen.has(key)) seen.set(key, { catId: s.catId, date: s.date });
  }));
  return [...seen.values()];
}

// Sunday-first weekday index (0 = Sunday … 6 = Saturday).
export function weekdayIndex(dateStr) {
  return new Date(dateStr + 'T00:00:00').getDay();
}

// Everything logged on each day between two dates: Map(date -> { workouts: [{ catId, date }], cardio: [entry] }).
export function getDays(data, from, to) {
  const order = CATEGORIES.map(c => c.id);
  const days = new Map();
  const day = date => { if (!days.has(date)) days.set(date, { workouts: [], cardio: [] }); return days.get(date); };
  getAllWorkouts(data).filter(w => w.date >= from && w.date <= to).forEach(w => day(w.date).workouts.push(w));
  getCardio(data).filter(e => e.date >= from && e.date <= to).forEach(e => day(e.date).cardio.push(e));
  days.forEach(d => d.workouts.sort((x, y) => order.indexOf(x.catId) - order.indexOf(y.catId)));
  return days;
}

// The Sunday-first weeks covering a month ('2026-02'), each cell with what was logged that day.
export function buildMonth(data, month, today = todayStr()) {
  const first = `${month}-01`;
  const last = addDays(addDays(first, 31).slice(0, 7) + '-01', -1);
  const start = addDays(first, -weekdayIndex(first));
  const end = addDays(last, 6 - weekdayIndex(last));
  const days = getDays(data, start, end);
  const cells = [];
  for (let d = start; d <= end; d = addDays(d, 1)) {
    cells.push({ date: d, inMonth: d.slice(0, 7) === month, isToday: d === today, isFuture: d > today, ...(days.get(d) || { workouts: [], cardio: [] }) });
  }
  return { month, first, last, cells };
}

export function getPreviousSessionBefore(exercise, dateStr) {
  if (!exercise.sessions || !exercise.sessions.length) return null;
  return [...exercise.sessions]
    .filter(s => s.date < dateStr)
    .sort((a, b) => b.date.localeCompare(a.date))[0] || null;
}

// A set counts once it has reps. Weight may be 0: that is a bodyweight set.
export function isLoggedSet(set) {
  return !!set && Number(set.reps) > 0 && Number(set.weight) >= 0;
}

export function getValidSets(sets = []) {
  return (sets || []).filter(isLoggedSet);
}

export function hasLoggedExerciseData(ex) {
  return getValidSets(ex.sets || []).length > 0;
}

export function getSetE1rm(set) {
  return Number(set.weight) * (1 + Number(set.reps) / 30);
}

export function getSessionMetrics(sets = []) {
  const valid = getValidSets(sets);
  const volume = valid.reduce((sum, set) => sum + Number(set.weight) * Number(set.reps), 0);
  const reps = valid.reduce((sum, set) => sum + Number(set.reps), 0);
  return {
    hasData: valid.length > 0,
    sets: valid.length,
    reps,
    volume,
    bestE1rm: valid.length > 0 ? Math.max(...valid.map(getSetE1rm)) : 0
  };
}

export function getPctChange(current, previous) {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0 || current <= 0) return null;
  return ((current - previous) / previous) * 100;
}

export function getPositiveOrder(order) {
  const n = Number(order);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

export function getOrderSortValue(item, fallbackIndex) {
  return getPositiveOrder(item.order) || fallbackIndex + 1;
}

export function getNextWorkoutOrder(exStates) {
  const maxOrder = exStates.reduce((max, ex) => {
    const order = getPositiveOrder(ex.order);
    return order ? Math.max(max, order) : max;
  }, 0);
  return maxOrder + 1;
}

export function normalizeWorkoutOrders(exStates) {
  const ordered = exStates
    .map((ex, index) => ({ ex, index, order: getPositiveOrder(ex.order), hasData: hasLoggedExerciseData(ex) }))
    .filter(item => item.hasData)
    .sort((a, b) => {
      if (a.order && b.order) return a.order - b.order || a.index - b.index;
      if (a.order) return -1;
      if (b.order) return 1;
      return a.index - b.index;
    });

  const orderByIndex = new Map();
  ordered.forEach((item, index) => orderByIndex.set(item.index, index + 1));

  return exStates.map((ex, index) => ({
    ...ex,
    order: orderByIndex.get(index) || null
  }));
}

export function getExerciseSessionSummary(currentSets, previousSets) {
  const current = getSessionMetrics(currentSets);
  const previous = getSessionMetrics(previousSets || []);
  return {
    current,
    previous,
    volumePct: getPctChange(current.volume, previous.volume),
    repsPct: getPctChange(current.reps, previous.reps),
    strengthPct: getPctChange(current.bestE1rm, previous.bestE1rm)
  };
}

export function buildWorkoutSummary(items) {
  const summaries = items.map((item, index) => ({
    ...item,
    originalIndex: index,
    ...getExerciseSessionSummary(item.sets, item.prevSets)
  }))
    .filter(item => item.current.hasData)
    .sort((a, b) => {
      const orderDiff = getOrderSortValue(a, a.originalIndex) - getOrderSortValue(b, b.originalIndex);
      return orderDiff || a.originalIndex - b.originalIndex;
    });

  const totals = summaries.reduce((acc, item) => {
    acc.exerciseCount += 1;
    acc.sets += item.current.sets;
    acc.reps += item.current.reps;
    acc.volume += item.current.volume;
    acc.prevSets += item.previous.sets;
    acc.prevReps += item.previous.reps;
    acc.prevVolume += item.previous.volume;
    return acc;
  }, { exerciseCount: 0, sets: 0, reps: 0, volume: 0, prevSets: 0, prevReps: 0, prevVolume: 0 });

  const strengthDeltas = summaries
    .map(item => item.strengthPct)
    .filter(pct => pct != null && Number.isFinite(pct));

  return {
    items: summaries,
    totals,
    volumePct: getPctChange(totals.volume, totals.prevVolume),
    repsPct: getPctChange(totals.reps, totals.prevReps),
    strengthPct: strengthDeltas.length > 0
      ? strengthDeltas.reduce((sum, pct) => sum + pct, 0) / strengthDeltas.length
      : null,
    comparableCount: strengthDeltas.length
  };
}

// Summary of the workout logged in `catId` on `date`.
export function getWorkoutSummaryFor(data, catId, date) {
  return buildWorkoutSummary(getWorkoutEntries(data, catId, date).map(({ ex, session }) => {
    const prevSession = getPreviousSessionBefore(ex, date);
    return {
      id: ex.id,
      name: ex.name,
      order: session.order,
      sets: session.sets || [],
      prevSets: prevSession ? prevSession.sets || [] : []
    };
  }));
}

export function roundStat(value, decimals = 1) {
  if (value == null || !Number.isFinite(value)) return null;
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

export function serializeExerciseStats(summary) {
  return {
    sets: summary.current.sets,
    reps: summary.current.reps,
    volume: roundStat(summary.current.volume),
    bestE1rm: roundStat(summary.current.bestE1rm),
    previous: {
      sets: summary.previous.sets,
      reps: summary.previous.reps,
      volume: roundStat(summary.previous.volume),
      bestE1rm: roundStat(summary.previous.bestE1rm)
    },
    change: {
      volumePct: roundStat(summary.volumePct),
      repsPct: roundStat(summary.repsPct),
      strengthPct: roundStat(summary.strengthPct)
    }
  };
}

export function serializeWorkoutStats(summary) {
  return {
    exerciseCount: summary.totals.exerciseCount,
    sets: summary.totals.sets,
    reps: summary.totals.reps,
    volume: roundStat(summary.totals.volume),
    previous: {
      sets: summary.totals.prevSets,
      reps: summary.totals.prevReps,
      volume: roundStat(summary.totals.prevVolume)
    },
    change: {
      volumePct: roundStat(summary.volumePct),
      repsPct: roundStat(summary.repsPct),
      strengthPct: roundStat(summary.strengthPct)
    },
    comparableExercises: summary.comparableCount
  };
}

// Recompute the cached per-session stats and normalize workout orders. A "workout" is every session
// sharing the same catId + date, whichever exercises (in the template or not) they belong to.
export function getDataWithComputedStats(data, { lastExport = false } = {}) {
  const next = ensureData(deepClone(data || emptyData()));
  if (lastExport) next._lastExport = todayStr();

  const workoutKey = (s) => `${s.catId || ''}|${s.date}`;
  const groups = new Map();
  getLibrary(next).forEach((ex, libIndex) => {
    (ex.sessions || []).forEach(session => {
      const key = workoutKey(session);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ ex, session, libIndex });
    });
  });

  // Normalize the 1..n order within each workout.
  groups.forEach((entries, key) => {
    const catId = key.split('|')[0];
    const templateIds = getTemplateIds(next, catId);
    entries
      .filter(entry => getSessionMetrics(entry.session.sets || []).hasData)
      .map(entry => {
        const tIdx = templateIds.indexOf(entry.ex.id);
        return { ...entry, order: getPositiveOrder(entry.session.order), fallback: tIdx >= 0 ? tIdx : templateIds.length + entry.libIndex };
      })
      .sort((a, b) => {
        if (a.order && b.order) return a.order - b.order || a.fallback - b.fallback;
        if (a.order) return -1;
        if (b.order) return 1;
        return a.fallback - b.fallback;
      })
      .forEach((entry, index) => { entry.session.order = index + 1; });
  });

  const summaryByKey = new Map();
  groups.forEach((entries, key) => {
    const [catId, date] = key.split('|');
    summaryByKey.set(key, getWorkoutSummaryFor(next, catId, date));
  });

  getLibrary(next).forEach(ex => {
    (ex.sessions || []).forEach(session => {
      const prevSession = getPreviousSessionBefore(ex, session.date);
      const exerciseSummary = getExerciseSessionSummary(session.sets || [], prevSession ? prevSession.sets || [] : []);
      session.stats = serializeExerciseStats(exerciseSummary);
      session.workoutStats = serializeWorkoutStats(summaryByKey.get(workoutKey(session)));
    });
  });

  return next;
}
