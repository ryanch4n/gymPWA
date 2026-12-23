// ==================== CONSTANTS ====================
export const DB_KEY = 'gym_data';
export const DRAFT_KEY = 'gym_workout_draft';
export const V1_BACKUP_KEY = 'gym_data_v1_backup';
// Still 2: everything added since (settings, per-lift rules, workout minutes) is an optional extra field, so an older
// copy of the app can open this data and older backups open here.
export const DATA_VERSION = 2;
export const UNDO_KEY = 'gym_data_undo';
// `color` is the category's fixed hue for the Home calendar (see --cat-* in the stylesheet). The five hues
// were validated for normal vision and contrast on both themes; because five hues cannot be told apart
// under every color-vision deficiency, calendar cells always pair the color with the category icon.
export const CATEGORIES = [
  { id:'push', name:'Push', iconName:'chevrons-up', color:'var(--cat-push)' },
  { id:'pull', name:'Pull', iconName:'chevrons-down', color:'var(--cat-pull)' },
  { id:'legs', name:'Legs', iconName:'footprints', color:'var(--cat-legs)' },
  { id:'shoulders_arms', name:'Shldrs/Arms', iconName:'biceps-flexed', color:'var(--cat-shoulders_arms)' },
  { id:'abs', name:'Abs', iconName:'target', color:'var(--cat-abs)' }
];
export const REST_PRESETS = [30, 60, 90, 120, 150]; // seconds: 0:30 steps up to 2:30
export const EFFORT_LABELS = ['Clean','Hard','Very Hard'];
// ==================== HELPERS ====================
export function uuid() {
  return crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

export function dateToStr(d) {
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
}

export function todayStr() {
  return dateToStr(new Date());
}

export function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return dateToStr(d);
}

export function formatDate(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-US', { month:'short', day:'numeric', year:'numeric' });
}

export function formatMonthDay(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-US', { month:'short', day:'numeric' });
}

// "today", "yesterday", "3 days ago", or the short date beyond two weeks.
export function formatRelativeDay(dateStr, today = todayStr()) {
  const days = Math.round((new Date(today + 'T00:00:00') - new Date(dateStr + 'T00:00:00')) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  return formatMonthDay(dateStr);
}

export function formatWeekdayDate(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-US', { weekday:'short', month:'short', day:'numeric' });
}

// ==================== DATA LAYER ====================
// Data shape (version 2):
// {
//   version: 2,
//   exercises: [                     // the exercise library — one entry per exercise, shared by every workout
//     { id, name, repRange, sessions: [ { date, catId, note, order, sets:[{weight,reps,effort}], stats?, workoutStats? } ] }
//   ],
//   templates: {                     // the default workout for each category: ordered library ids
//     push: { exerciseIds: [...] }, pull: {...}, legs: {...}, shoulders_arms: {...}, abs: {...}
//   },
//   cardio: [ { id, date, type: 'treadmill', minutes, miles, mph, incline, calories, note } ],  // numbers or null
//   settings: { rule: {...}, rest: {...} },          // optional; see progress.js for the rule
//   workoutMeta: { 'push|2026-01-05': { minutes } }, // optional
//   _lastSaved, _lastExport
// }
// An exercise may also carry `rule`: its own overrides of settings.rule.
// Sessions live on the library exercise and carry the catId of the workout they were logged in,
// so an exercise can sit in several templates (e.g. Lateral Raises in Push and Shldrs/Arms) with one
// unified history, and removing it from a template never touches that history.

export function deepClone(x) {
  return JSON.parse(JSON.stringify(x));
}

export function emptyData() {
  const templates = {};
  CATEGORIES.forEach(c => { templates[c.id] = { exerciseIds: [] }; });
  return { version: DATA_VERSION, exercises: [], templates, cardio: [] };
}

// --- Cardio (treadmill) records ---
export const CARDIO_FIELDS = ['minutes', 'miles', 'mph', 'incline', 'calories'];

export function toNumberOrNull(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function normalizeCardioEntry(e) {
  const entry = { id: e.id || uuid(), date: String(e.date || todayStr()).slice(0, 10), type: e.type || 'treadmill', note: String(e.note || '').trim() };
  CARDIO_FIELDS.forEach(f => { entry[f] = toNumberOrNull(e[f]); });
  return entry;
}

export function getCardio(data) {
  return (data && data.cardio) || [];
}

export function getCardioEntry(data, id) {
  return getCardio(data).find(e => e.id === id);
}

export function cardioHasData(e) {
  return CARDIO_FIELDS.some(f => Number(e[f]) > 0);
}

// "12:00 /mi" from minutes and miles.
export function formatPace(minutes, miles) {
  if (!(minutes > 0) || !(miles > 0)) return '';
  const perMile = minutes / miles;
  const m = Math.floor(perMile);
  const s = Math.round((perMile - m) * 60);
  return `${m}:${String(s).padStart(2, '0')} /mi`;
}

export function formatNum(n, decimals = 1) {
  if (n == null || !Number.isFinite(n)) return '';
  return Number(n.toFixed(decimals)).toString();
}

// "30 min · 2.5 mi · 5 mph · 3% incline · 320 kcal"
export function describeCardio(e, { pace = false } = {}) {
  const parts = [];
  if (e.minutes > 0) parts.push(`${formatNum(e.minutes)} min`);
  if (e.miles > 0) parts.push(`${formatNum(e.miles, 2)} mi`);
  if (e.mph > 0) parts.push(`${formatNum(e.mph)} mph`);
  if (e.incline > 0) parts.push(`${formatNum(e.incline)}% incline`);
  if (e.calories > 0) parts.push(`${Math.round(e.calories)} kcal`);
  if (pace) { const p = formatPace(e.minutes, e.miles); if (p) parts.push(p); }
  return parts.join(' · ');
}

export function upsertCardioEntry(data, entry) {
  const next = normalizeCardioEntry(entry);
  const list = getCardio(data).filter(e => e.id !== next.id);
  list.push(next);
  list.sort((a, b) => a.date.localeCompare(b.date));
  data.cardio = list;
  return next;
}

export function removeCardioEntry(data, id) {
  data.cardio = getCardio(data).filter(e => e.id !== id);
}

export function normalizeName(name) {
  return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function isV2Data(d) {
  return !!d && typeof d === 'object' && d.version === DATA_VERSION && Array.isArray(d.exercises) && !!d.templates && typeof d.templates === 'object';
}

// Legacy shape: { push: { exercises: [...] }, pull: {...}, ... } with exercises owned by a category.
export function isV1Data(d) {
  return !!d && typeof d === 'object' && !Array.isArray(d) && CATEGORIES.some(c => d[c.id] && Array.isArray(d[c.id].exercises));
}

// Legacy single-category export: { version, category, exercises }
export function isV1CategoryFile(d) {
  return !!d && typeof d === 'object' && Array.isArray(d.exercises) && CATEGORIES.some(c => c.id === d.category);
}

// Make a v2 object structurally sound: every template exists, ids resolve, sessions are sorted arrays.
export function ensureData(d) {
  const data = d && typeof d === 'object' ? d : emptyData();
  data.version = DATA_VERSION;
  if (!Array.isArray(data.exercises)) data.exercises = [];
  data.exercises = data.exercises.filter(ex => ex && typeof ex === 'object');
  data.exercises.forEach(ex => {
    if (!ex.id) ex.id = uuid();
    ex.name = String(ex.name || '').trim() || 'Untitled';
    if (typeof ex.repRange !== 'string') ex.repRange = '';
    if (!Array.isArray(ex.sessions)) ex.sessions = [];
    ex.sessions.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  });
  const ids = new Set(data.exercises.map(ex => ex.id));
  if (!data.templates || typeof data.templates !== 'object') data.templates = {};
  CATEGORIES.forEach(c => {
    const list = Array.isArray(data.templates[c.id]?.exerciseIds) ? data.templates[c.id].exerciseIds : [];
    data.templates[c.id] = { exerciseIds: [...new Set(list.filter(id => ids.has(id)))] };
  });
  data.cardio = (Array.isArray(data.cardio) ? data.cardio : [])
    .filter(e => e && typeof e === 'object' && e.date)
    .map(normalizeCardioEntry)
    .sort((a, b) => a.date.localeCompare(b.date));
  return data;
}

// Merge one v1 category block ({ exercises: [{ id, name, repRange, active, sessions }] }) into a v2 object.
// Replaces that category's template and the sessions logged in it. Exercises are matched by id, then by
// name, so the same exercise living in two categories collapses into one library entry. Ids that were
// folded into another entry are recorded in idMap (old → kept).
export function mergeCategoryIntoData(data, catId, v1cat, idMap = {}, merges = []) {
  data.exercises.forEach(ex => { ex.sessions = (ex.sessions || []).filter(s => s.catId !== catId); });
  const exerciseIds = [];
  (v1cat.exercises || []).forEach(v1ex => {
    const srcId = v1ex.id || uuid();
    const name = String(v1ex.name || '').trim() || 'Untitled';
    let target = data.exercises.find(ex => ex.id === srcId);
    if (target) {
      target.name = name;
      if (v1ex.repRange) target.repRange = v1ex.repRange;
    } else {
      target = data.exercises.find(ex => normalizeName(ex.name) === normalizeName(name));
      if (target) {
        idMap[srcId] = target.id;
        merges.push({ name: target.name, catId });
        if (!target.repRange && v1ex.repRange) target.repRange = v1ex.repRange;
      } else {
        target = { id: srcId, name, repRange: v1ex.repRange || '', sessions: [] };
        data.exercises.push(target);
      }
    }
    (v1ex.sessions || []).forEach(s => { target.sessions.push({ ...s, catId }); });
    if (v1ex.active !== false && !exerciseIds.includes(target.id)) exerciseIds.push(target.id);
  });
  data.templates[catId] = { exerciseIds };
  return ensureData(data);
}

export function migrateV1Data(v1) {
  const data = emptyData();
  const idMap = {};
  const merges = [];
  CATEGORIES.forEach(c => { if (v1[c.id]) mergeCategoryIntoData(data, c.id, v1[c.id], idMap, merges); });
  if (v1._lastSaved) data._lastSaved = v1._lastSaved;
  if (v1._lastExport) data._lastExport = v1._lastExport;
  return { data, idMap, merges };
}

// Bring any stored/imported blob to the current shape.
export function upgradeData(raw) {
  if (isV2Data(raw)) return { data: ensureData(raw), idMap: {}, merges: [], migrated: false };
  if (isV1Data(raw)) return { ...migrateV1Data(raw), migrated: true };
  return { data: emptyData(), idMap: {}, merges: [], migrated: false };
}

export function describeMerges(merges) {
  if (!merges.length) return '';
  const names = [...new Set(merges.map(m => m.name))];
  return `Merged duplicate exercise${names.length !== 1 ? 's' : ''}: ${names.join(', ')}`;
}

// A minimized workout keeps its own copy of exercise ids; keep them pointing at the surviving entries.
export function remapDraftIds(idMap) {
  if (!idMap || Object.keys(idMap).length === 0) return;
  const draft = loadDraft();
  if (!draft || !Array.isArray(draft.exStates)) return;
  draft.exStates = draft.exStates.map(ex => idMap[ex.id] ? { ...ex, id: idMap[ex.id] } : ex);
  saveDraft(draft);
}

// Returns { data, merges } or null when nothing is stored yet. Upgrades legacy data in place,
// keeping a one-time copy of the old blob under V1_BACKUP_KEY.
export function loadData() {
  let raw = null;
  try {
    const str = localStorage.getItem(DB_KEY);
    if (str) raw = JSON.parse(str);
  } catch(e) {}
  if (!raw) return null;
  const upgraded = upgradeData(raw);
  if (upgraded.migrated) {
    saveData(upgraded.data);
    remapDraftIds(upgraded.idMap);
    try { localStorage.setItem(V1_BACKUP_KEY, JSON.stringify(raw)); } catch(e) {}
  }
  return upgraded;
}

// Per-session stats are derived, so they are added to exports and left out of storage (they tripled its size).
export function saveData(data) {
  data._lastSaved = todayStr();
  localStorage.setItem(DB_KEY, JSON.stringify(data, (k, v) => (k === 'stats' || k === 'workoutStats' ? undefined : v)));
}

// A copy of everything from just before the last big change (import, reset, merge, delete), so it can be undone.
export function saveUndoPoint(data, reason) {
  try { localStorage.setItem(UNDO_KEY, JSON.stringify({ at: Date.now(), reason, data })); return true; } catch(e) { return false; }
}
export function loadUndoPoint() {
  try {
    const p = JSON.parse(localStorage.getItem(UNDO_KEY));
    return p && isV2Data(p.data) ? p : null;
  } catch(e) { return null; }
}
export function clearUndoPoint() {
  localStorage.removeItem(UNDO_KEY);
}

export function saveDraft(draft) {
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch(e) {}
}
export function loadDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch(e) { return null; }
}
export function clearDraft() {
  localStorage.removeItem(DRAFT_KEY);
}

// The history bundled with the app (data.json, either shape), offered on first run. null when it cannot be read.
export async function fetchBundledData() {
  try {
    const raw = await (await fetch('data.json')).json();
    return isV2Data(raw) || isV1Data(raw) ? upgradeData(raw).data : null;
  } catch(e) { return null; }
}

// What an import file holds, before anything is replaced:
//   { kind: 'all', data, merges } | { kind: 'workout', catId, count, raw } | null when it is not a gym file
export function readImport(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (isV2Data(raw)) return { kind: 'all', data: ensureData(deepClone(raw)), merges: [] };
  if (isV1CategoryFile(raw)) return { kind: 'workout', catId: raw.category, count: raw.exercises.length, raw };
  if (isV1Data(raw)) { const { data, merges } = migrateV1Data(deepClone(raw)); return { kind: 'all', data, merges }; }
  return null;
}

export function countSessions(data) {
  return getLibrary(data).reduce((n, ex) => n + (ex.sessions || []).length, 0);
}

// --- Library / template accessors ---
export function getLibrary(data) {
  return (data && data.exercises) || [];
}

export function getSortedLibrary(data) {
  return [...getLibrary(data)].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

export function getExercise(data, exId) {
  return getLibrary(data).find(e => e.id === exId);
}

export function findExerciseByName(data, name, excludeId = null) {
  const n = normalizeName(name);
  if (!n) return null;
  return getLibrary(data).find(e => e.id !== excludeId && normalizeName(e.name) === n) || null;
}

export function getTemplateIds(data, catId) {
  return data?.templates?.[catId]?.exerciseIds || [];
}

export function getTemplateExercises(data, catId) {
  return getTemplateIds(data, catId).map(id => getExercise(data, id)).filter(Boolean);
}

// Which workouts (category ids) include this exercise.
export function getExerciseCategoryIds(data, exId) {
  return CATEGORIES.filter(c => getTemplateIds(data, c.id).includes(exId)).map(c => c.id);
}

export function getCategoryName(catId) {
  const c = CATEGORIES.find(c => c.id === catId);
  return c ? c.name : catId;
}

// Add/remove an exercise from templates so that it is in exactly `catIds` (appended at the end when added).
export function setExerciseTemplates(data, exId, catIds) {
  CATEGORIES.forEach(c => {
    const list = getTemplateIds(data, c.id);
    const has = list.includes(exId);
    const want = catIds.includes(c.id);
    if (want && !has) data.templates[c.id] = { exerciseIds: [...list, exId] };
    if (!want && has) data.templates[c.id] = { exerciseIds: list.filter(id => id !== exId) };
  });
}

// Fold `sourceId` into `targetId`: sessions move over (same-day same-workout sessions combine their sets),
// templates point at the target, and the source is deleted.
export function mergeExercises(data, sourceId, targetId) {
  const source = getExercise(data, sourceId);
  const target = getExercise(data, targetId);
  if (!source || !target || sourceId === targetId) return data;
  (source.sessions || []).forEach(s => {
    const clash = (target.sessions || []).find(t => t.date === s.date && t.catId === s.catId);
    if (clash) {
      clash.sets = [...(clash.sets || []), ...(s.sets || [])];
      if (s.note && !clash.note) clash.note = s.note;
    } else {
      target.sessions.push(s);
    }
  });
  if (!target.repRange && source.repRange) target.repRange = source.repRange;
  CATEGORIES.forEach(c => {
    const list = [...getTemplateIds(data, c.id)];
    const idx = list.indexOf(sourceId);
    if (idx === -1) return;
    if (list.includes(targetId)) list.splice(idx, 1);
    else list[idx] = targetId;
    data.templates[c.id] = { exerciseIds: list };
  });
  data.exercises = data.exercises.filter(ex => ex.id !== sourceId);
  return ensureData(data);
}

// Every session logged in workout `catId` on `date`, across the whole library (template membership is
// irrelevant here — a removed exercise still belongs to the workouts it was done in). Sorted by template
// position then library position; that order is the fallback when a session carries no explicit order.
export function getWorkoutEntries(data, catId, date) {
  const templateIds = getTemplateIds(data, catId);
  const entries = [];
  getLibrary(data).forEach((ex, libIndex) => {
    const session = (ex.sessions || []).find(s => s.date === date && s.catId === catId);
    if (!session) return;
    const tIdx = templateIds.indexOf(ex.id);
    entries.push({ ex, session, sortKey: tIdx >= 0 ? tIdx : templateIds.length + libIndex });
  });
  return entries.sort((a, b) => a.sortKey - b.sortKey).map(({ ex, session }) => ({ ex, session }));
}

// Distinct workout dates for a category, newest first.
export function getWorkoutDates(data, catId) {
  const dates = new Set();
  getLibrary(data).forEach(ex => (ex.sessions || []).forEach(s => { if (s.catId === catId) dates.add(s.date); }));
  return [...dates].sort((a, b) => b.localeCompare(a));
}
