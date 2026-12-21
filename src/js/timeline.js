// Reine Logik der Timeline (testbar): Ziele eines Projekts ordnen und Fortschritt aus den zugeordneten Todos berechnen.
import { sortByKey } from './util.js';

// Nach Zieldatum aufsteigend (ohne Datum zuletzt), dann nach Reihenfolge.
export function byTarget(a, b) {
  if (!a.target_date !== !b.target_date) return a.target_date ? -1 : 1;
  if (a.target_date !== b.target_date) return a.target_date < b.target_date ? -1 : 1;
  return sortByKey(a, b);
}

// Zählt zugeordnete Todos (offen/erledigt); Notizen und gelöschte Einträge zählen nicht.
function count(items, ids) {
  let total = 0; let done = 0;
  for (const i of items) if (i.kind === 'todo' && i.goal_id && ids.has(i.goal_id)) { total += 1; if (i.done) done += 1; }
  return { total, done };
}

// Flache Liste in Anzeigereihenfolge: Hauptziel, darunter (wenn gewünscht) seine Subziele.
// Fortschritt eines Hauptziels = eigene Todos plus die seiner Subziele (auch wenn Subziele ausgeblendet sind).
export function buildTimeline(goals, items, { subgoals = true, today = new Date() } = {}) {
  const ids = new Set(goals.map((g) => g.id));
  const mains = goals.filter((g) => !g.parent_id || !ids.has(g.parent_id)).sort(byTarget);
  const todayKey = localKey(today);
  const status = (g) => (g.done ? 'done' : g.target_date && g.target_date < todayKey ? 'overdue' : g.target_date === todayKey ? 'today' : 'open');
  const out = [];
  for (const m of mains) {
    const subs = goals.filter((g) => g.parent_id === m.id).sort(byTarget);
    out.push({ goal: m, level: 0, status: status(m), subCount: subs.length, ...count(items, new Set([m.id, ...subs.map((s) => s.id)])) });
    if (subgoals) for (const s of subs) out.push({ goal: s, level: 1, status: status(s), subCount: 0, ...count(items, new Set([s.id])) });
  }
  return out;
}

function localKey(d) { const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; }

// "2026-12-24" -> "24.12.2026" (ohne Zeitzonenumrechnung, das Zieldatum ist ein reines Datum)
export function formatTarget(d) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || '');
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
}
