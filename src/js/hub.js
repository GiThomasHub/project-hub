// Reine Logik des Hub (testbar): Auswahl und Aufbereitung der Kacheln. Geheime und archivierte Projekte kommen nie vor.
import { dueBucket, startOfDay, addDays, dayKey } from './util.js';
import { byDue } from './sorting.js';
import { buildTimeline } from './timeline.js';
import { byTarget } from './timeline.js';

export const TILES = [['today', 'Heute und überfällig'], ['note', 'Schnelle Notiz'], ['projects', 'Projekte'], ['goals', 'Anstehende Ziele'], ['recent', 'Zuletzt geöffnet'], ['week', 'Diese Woche'], ['status', 'Aktueller Stand'], ['sync', 'Sync-Hinweis']];
const TILE_KEYS = TILES.map(([k]) => k);

// Projekte, die der Hub zeigen darf
export const hubProjects = (projects) => projects.filter((p) => !p.is_secret && p.status !== 'archived');

// Todos mit Fälligkeit heute oder früher (auch heute ohne Uhrzeit); überfällige zuerst, danach nach Fälligkeit.
export function dueNow(items, now = new Date()) {
  const list = items.filter((i) => i.kind === 'todo' && !i.done && i.due_at && ['overdue', 'today'].includes(dueBucket(i.due_at, now)));
  const rank = (i) => (dueBucket(i.due_at, now) === 'overdue' ? 0 : 1);
  return list.sort((a, b) => rank(a) - rank(b) || byDue(a, b));
}

// Liste der Kachel «Heute und überfällig»; showPrs = false lässt die automatisch angelegten PR-Todos weg
export const todayList = (items, now = new Date(), showPrs = true) => dueNow(withoutPrs(items, showPrs), now);
export const withoutPrs = (items, showPrs = true) => (showPrs ? items : items.filter((i) => !i.github_pr));

// Freitext zur Notiz: erste Zeile ist der Titel, der Rest der Text. Ohne Deutung von #, @ oder !!. null = leer.
export function noteFromText(text) {
  const all = String(text || '').trim();
  if (!all) return null;
  const [first, ...rest] = all.split(/\r?\n/);
  const chars = [...first.trim()];
  if (chars.length <= 200) return { kind: 'note', title: chars.join(''), body: rest.join('\n').trim() };
  return { kind: 'note', title: `${chars.slice(0, 199).join('')}…`, body: all };
}

// Sync-Hinweis nur bei einem echten Problem. «syncing» zählt nicht: sonst blitzt er nach jeder Änderung kurz auf.
export const syncProblem = (state) => ['offline', 'server', 'rejected', 'error', 'auth'].includes(state);

// Zeilen aller (nicht erledigten) Ziele mit Datum über alle Projekte, deren Timeline eingeblendet ist; nach Datum, höchstens `limit`.
export function upcomingGoals(projects, goals, items, now = new Date(), limit = 6) {
  const rows = [];
  for (const p of hubProjects(projects).filter((x) => x.show_timeline === true)) {
    const mine = goals.filter((g) => g.project_id === p.id);
    for (const r of buildTimeline(mine, items.filter((i) => i.project_id === p.id), { subgoals: true, today: now })) {
      if (!r.goal.done && r.goal.target_date) rows.push({ ...r, project: p });
    }
  }
  return rows.sort((a, b) => byTarget(a.goal, b.goal)).slice(0, limit);
}

// Kennzahlen pro Projekt für die Karten
export function projectSummary(p, items, goals, now = new Date()) {
  const todos = items.filter((i) => i.project_id === p.id && i.kind === 'todo');
  const open = todos.filter((i) => !i.done);
  const next = p.show_timeline === true ? upcomingGoals([p], goals, items, now, 1)[0] || null : null;
  return { project: p, open: open.length, done: todos.length - open.length, total: todos.length,
    overdue: open.filter((i) => dueBucket(i.due_at, now) === 'overdue').length, next };
}

// Sieben Tage ab heute mit der Anzahl offener Todos je Tag
export function weekStrip(items, now = new Date()) {
  const start = startOfDay(now);
  const counts = new Map();
  for (const i of items) if (i.kind === 'todo' && !i.done && i.due_at) counts.set(dayKey(new Date(i.due_at)), (counts.get(dayKey(new Date(i.due_at))) || 0) + 1);
  return Array.from({ length: 7 }, (_, n) => { const d = addDays(start, n); return { date: d, key: dayKey(d), count: counts.get(dayKey(d)) || 0, today: n === 0 }; });
}

// Projekte mit Stand-Notiz (nicht ausgeblendet), zuletzt gespeicherte zuerst; days = Alter in Tagen
export function statusNotes(projects, now = new Date(), limit = 5) {
  return hubProjects(projects).filter((p) => p.show_progress !== false && (p.progress_note || '').trim())
    .map((p) => ({ project: p, line: p.progress_note.trim().split('\n').find((l) => l.trim()), at: p.progress_note_at || null,
      days: p.progress_note_at ? Math.max(0, Math.round((startOfDay(now) - startOfDay(new Date(p.progress_note_at))) / 86400000)) : null }))
    .sort((a, b) => (b.at || '').localeCompare(a.at || '')).slice(0, limit);
}

// Zuletzt geöffnete Projekte: Reihenfolge der IDs aus dem Speicher, nur sichtbare
export const recentProjects = (ids, projects, limit = 5) => {
  const ok = new Map(hubProjects(projects).map((p) => [p.id, p]));
  return ids.filter((id) => ok.has(id)).slice(0, limit).map((id) => ok.get(id));
};
export const pushRecent = (ids, id, max = 8) => [id, ...ids.filter((x) => x !== id)].slice(0, max);

// Lokale Einstellungen (pro Gerät/Browser, wie die Sortierung): ausgeblendete Kacheln und zuletzt geöffnete Projekte
const read = (key, fallback) => { try { const v = JSON.parse(globalThis.localStorage?.getItem(`ph:${key}`) ?? 'null'); return Array.isArray(v) ? v : fallback; } catch { return fallback; } };
const write = (key, v) => { try { globalThis.localStorage?.setItem(`ph:${key}`, JSON.stringify(v)); } catch { /* privater Modus */ } };
export const hiddenTiles = () => read('hub:hidden', []).filter((k) => TILE_KEYS.includes(k));
export const setTileHidden = (key, hidden) => write('hub:hidden', [...new Set(hiddenTiles().filter((k) => k !== key).concat(hidden ? [key] : []))]);
export const recentIds = () => read('hub:recent', []).filter((x) => typeof x === 'string');
export const rememberProject = (id) => write('hub:recent', pushRecent(recentIds(), id));
