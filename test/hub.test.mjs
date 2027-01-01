import test from 'node:test';
import assert from 'node:assert/strict';
import { dueNow, upcomingGoals, projectSummary, weekStrip, statusNotes, recentProjects, pushRecent, hubProjects, todayList, noteFromText, syncProblem, withoutPrs } from '../src/js/hub.js';

const now = new Date(2026, 11, 21, 10, 0);
const at = (d, h = 0, m = 0) => new Date(2026, 11, d, h, m).toISOString();
const todo = (id, day, extra = {}) => ({ id, kind: 'todo', done: false, due_at: day ? at(day, 9) : null, sort_key: id, ...extra });

test('Heute und überfällig: überfällige zuerst, heute ohne Uhrzeit zählt mit, erledigte/Notizen/ohne Datum nicht', () => {
  const items = [todo('h2', 21, { due_at: at(21, 15), due_has_time: true }), todo('h1', 21, { due_at: at(21, 0), due_has_time: false }), todo('u', 18), todo('m', 22), todo('x', null),
    todo('d', 21, { done: true }), { id: 'n', kind: 'note', due_at: at(20, 9) }];
  assert.deepEqual(dueNow(items, now).map((i) => i.id), ['u', 'h2', 'h1']);
});

test('geheime und archivierte Projekte fallen heraus', () => {
  const ps = [{ id: 'a' }, { id: 's', is_secret: true }, { id: 'z', status: 'archived' }];
  assert.deepEqual(hubProjects(ps).map((p) => p.id), ['a']);
  assert.deepEqual(recentProjects(['s', 'a', 'z', 'gone'], ps).map((p) => p.id), ['a']);
  assert.deepEqual(statusNotes([{ id: 's', is_secret: true, progress_note: 'x' }], now), []);
});

test('Ziele: aller Projekte (auch mit früher ausgeblendeter Timeline), ohne erledigte, nach Datum, mit Fortschritt', () => {
  const ps = [{ id: 'p1', show_timeline: true }, { id: 'p2', show_timeline: false }];
  const g = (id, project_id, target_date, extra = {}) => ({ id, project_id, target_date, parent_id: null, done: false, sort_key: id, ...extra });
  const goals = [g('b', 'p1', '2027-02-01'), g('a', 'p1', '2027-01-01'), g('x', 'p1', '2026-12-01', { done: true }), g('n', 'p1', null), g('h', 'p2', '2026-12-30')];
  const items = [todo('1', null, { project_id: 'p1', goal_id: 'a', done: true }), todo('2', null, { project_id: 'p1', goal_id: 'a' })];
  const rows = upcomingGoals(ps, goals, items, now);
  assert.deepEqual(rows.map((r) => r.goal.id), ['h', 'a', 'b']);
  assert.deepEqual([rows[1].done, rows[1].total], [1, 2]);
  assert.equal(upcomingGoals(ps, goals, items, now, 1).length, 1);
});

test('Projektkarte: offen, erledigt, überfällig, nächstes Ziel', () => {
  const p = { id: 'p', show_timeline: true };
  const items = [todo('1', 18, { project_id: 'p' }), todo('2', 25, { project_id: 'p' }), todo('3', null, { project_id: 'p', done: true }), todo('4', 18, { project_id: 'other' })];
  const goals = [{ id: 'g', project_id: 'p', target_date: '2027-01-05', parent_id: null, done: false, sort_key: 'g' }];
  const s = projectSummary(p, items, goals, now);
  assert.deepEqual([s.open, s.done, s.total, s.overdue, s.next.goal.id], [2, 1, 3, 1, 'g']);
  assert.equal(projectSummary({ id: 'p', show_timeline: false }, items, goals, now).next.goal.id, 'g');
});

test('Wochenstreifen: sieben Tage ab heute mit Zählung', () => {
  const w = weekStrip([todo('1', 21), todo('2', 21), todo('3', 23), todo('4', 20), todo('5', 29)], now);
  assert.equal(w.length, 7);
  assert.deepEqual(w.map((d) => d.count), [2, 0, 1, 0, 0, 0, 0]);
  assert.deepEqual(w.map((d) => d.today), [true, false, false, false, false, false, false]);
});

test('Stand-Notizen: neueste zuerst, Alter in Tagen, leere fehlen', () => {
  const ps = [{ id: 'a', progress_note: '\nzeile', progress_note_at: at(1) }, { id: 'b', progress_note: 'neu', progress_note_at: at(20) }, { id: 'c', progress_note: 'x', show_progress: false }, { id: 'd', progress_note: '  ' }];
  const n = statusNotes(ps, now);
  assert.deepEqual(n.map((x) => x.project.id), ['b', 'a', 'c']);
  assert.deepEqual([n[0].days, n[1].days, n[1].line], [1, 20, 'zeile']);
});

test('zuletzt geöffnet: neueste vorne, ohne Doppelte, begrenzt', () => {
  assert.deepEqual(pushRecent(['a', 'b', 'c'], 'b'), ['b', 'a', 'c']);
  assert.equal(pushRecent(['1', '2', '3'], '4', 3).length, 3);
});

test('Heute und überfällig: PR-Todos lassen sich ausblenden', () => {
  const now = new Date(2026, 11, 28, 12);
  const due = new Date(2026, 11, 28).toISOString();
  const items = [{ id: 'a', kind: 'todo', done: false, due_at: due }, { id: 'b', kind: 'todo', done: false, due_at: due, github_pr: 'o/r#1' }];
  assert.deepEqual(todayList(items, now).map((i) => i.id).sort(), ['a', 'b']);
  assert.deepEqual(todayList(items, now, false).map((i) => i.id), ['a']);
});

test('Schnelle Notiz: erste Zeile ist der Titel, nichts wird gedeutet, leer ergibt null', () => {
  assert.deepEqual(noteFromText('  Idee #1 @privat !!\n\nmehr dazu\nund noch mehr '), { kind: 'note', title: 'Idee #1 @privat !!', body: 'mehr dazu\nund noch mehr' });
  assert.equal(noteFromText(' \n '), null);
  const long = '😀'.repeat(300);
  const n = noteFromText(long);
  assert.equal([...n.title].length, 200);
  assert.equal(n.body, long);
});

test('Sync-Hinweis: nicht während eines Durchgangs, nur bei Problemen', () => {
  for (const s of ['syncing', 'ok', 'idle', undefined]) assert.equal(syncProblem(s), false, String(s));
  for (const s of ['offline', 'server', 'rejected', 'error', 'auth']) assert.equal(syncProblem(s), true, s);
});

test('PR-Schalter: aus blendet auch erledigte PR-Todos aus, andere bleiben', () => {
  const items = [{ id: 'a' }, { id: 'b', github_pr: 'o/r#1' }, { id: 'c', done: true, github_pr: 'o/r#2' }];
  assert.deepEqual(withoutPrs(items, false).map((i) => i.id), ['a']);
  assert.equal(withoutPrs(items).length, 3);
});
