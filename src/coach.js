// Your recent history as text, for pasting into a chat with an AI coach.
import { EFFORT_LABELS, getExercise, getTemplateExercises, getCategoryName, todayStr } from './data.js';
import { getPositiveOrder, getValidSets, hasLoggedExerciseData } from './stats.js';
import { getProgress, getRule, formatWeight } from './progress.js';

const setText = s => `${Number(s.weight) > 0 ? `${formatWeight(s.weight)} lb` : 'bodyweight'} x ${s.reps} [${EFFORT_LABELS[s.effort || 0]}]`;

function ruleText(rule) {
  const build = rule.style === 'step' ? `I add one rep to one set each session, lowest set first, until every set reaches ${rule.target}` : rule.style === 'lead' ? `I push set 1 to ${rule.target} reps first, then round the other sets out to ${rule.target}` : `I add a rep to every set until they reach ${rule.target}`;
  const up = rule.levelUp === 'near' ? `Once set 1 is at ${rule.target} and the others are at ${rule.nearReps} or more` : `Once every set is at ${rule.target}`;
  return `${build}. ${up}, I add weight and restart around ${rule.restart} reps.`;
}

export function buildCoachPrompt(data, catId, draft = null) {
  const date = draft ? draft.date : todayStr();
  const lifts = draft ? draft.exStates.map(e => getExercise(data, e.id)).filter(Boolean) : getTemplateExercises(data, catId);
  const lines = [
    `I'm doing a ${getCategoryName(catId)} workout today (${date}).`, '',
    `How I progress: ${ruleText(getRule(data))}`, '',
    'Effort scale:',
    '- Clean: controlled, no pauses.',
    '- Hard: tough or grindy, at most one pause.',
    '- Very hard: more than one pause, or close to failure.', '',
    'Order is the sequence I did the exercises in. Later exercises are done more tired, so take changes in order into account.', '',
    'My recent history:', ''
  ];
  lifts.forEach(ex => {
    const rule = getRule(data, ex);
    const p = getProgress(data, ex, { before: date });
    lines.push(`${ex.name} (${rule.restart} to ${rule.target} reps)`);
    if (p.goal) lines.push(`  App's goal for today: ${p.goal.title}. ${p.goal.hint}${p.stuck ? ` No gain in ${p.sinceGain} sessions.` : ''}`);
    if (!p.points.length) lines.push('  No sessions yet.');
    p.points.slice(-5).reverse().forEach(pt => {
      const order = getPositiveOrder(pt.session.order);
      lines.push(`  ${pt.date}${order ? `, order ${order}` : ''}${pt.catId !== catId ? ` (${getCategoryName(pt.catId)} day)` : ''}: ${pt.sets.map(setText).join(', ')}`);
    });
    lines.push('');
  });
  const today = draft ? draft.exStates.filter(hasLoggedExerciseData).sort((a, b) => (a.order || 99) - (b.order || 99)) : [];
  if (today.length) {
    lines.push('Logged so far today:');
    today.forEach(ex => lines.push(`  ${ex.order ? `${ex.order}. ` : ''}${ex.name}: ${getValidSets(ex.sets).map(setText).join(', ')}`));
    lines.push('');
  }
  lines.push(
    'Give me short, specific coaching for today:',
    '- For each exercise: hold, add reps or add weight, and by how much. Take effort into account.',
    '- Where am I stalling, and what would you change?',
    '- How long should I rest between sets of each exercise?',
    '- What should I focus on next session?'
  );
  return lines.join('\n');
}
