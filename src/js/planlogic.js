// Reine Logik der Planung (testbar): Tage und Zuordnung der Todos zu Tagen.
import { addDays, startOfDay, dayKey, sortByKey, dueHasTime } from './util.js';

export function buildDays(now, start, count) {
  const first = addDays(startOfDay(now), start);
  return [...Array(count)].map((_, i) => { const d = addDays(first, i); return { date: d, key: dayKey(d) }; });
}

export function dueKey(it) { return it.due_at ? dayKey(new Date(it.due_at)) : null; }

// Reihenfolge im Tag: Einträge mit Uhrzeit nach Zeit, danach ohne Uhrzeit nach sort_key
export function sortDay(items) {
  const timed = items.filter((i) => dueHasTime(i)).sort((a, b) => (a.due_at < b.due_at ? -1 : a.due_at > b.due_at ? 1 : 0));
  return [...timed, ...items.filter((i) => !dueHasTime(i)).sort(sortByKey)];
}

export function groupPlan(todos, now, days) {
  const open = todos.filter((i) => i.kind === 'todo' && !i.done);
  const todayStart = startOfDay(now).getTime();
  const byDay = Object.fromEntries(days.map((d) => [d.key, []]));
  const overdue = []; const nodate = [];
  for (const i of open) {
    if (!i.due_at) { nodate.push(i); continue; }
    const k = dueKey(i);
    if (k in byDay) byDay[k].push(i);
    else if (startOfDay(new Date(i.due_at)).getTime() < todayStart) overdue.push(i);
  }
  for (const k of Object.keys(byDay)) byDay[k] = sortDay(byDay[k]);
  overdue.sort((a, b) => (a.due_at < b.due_at ? -1 : 1));
  return { byDay, overdue, nodate: nodate.sort(sortByKey) };
}
