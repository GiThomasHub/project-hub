import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTimeline, formatTarget } from '../src/js/timeline.js';

const g = (id, target_date, parent_id = null, done = false) => ({ id, title: id, target_date, parent_id, done, sort_key: id });
const todo = (id, goal_id, done = false) => ({ id, kind: 'todo', goal_id, done });
const today = new Date(2026, 11, 21);

test('Reihenfolge: Hauptziele nach Datum (ohne Datum zuletzt), Subziele darunter', () => {
  const goals = [g('spaet', '2027-03-01'), g('ohne', null), g('frueh', '2026-12-24'), g('sub-b', '2027-02-01', 'spaet'), g('sub-a', '2027-01-01', 'spaet')];
  const rows = buildTimeline(goals, [], { today });
  assert.deepEqual(rows.map((r) => `${r.level}:${r.goal.id}`), ['0:frueh', '0:spaet', '1:sub-a', '1:sub-b', '0:ohne']);
});

test('Subziele ausblenden: nur Hauptziele, Anzahl bleibt bekannt', () => {
  const goals = [g('a', '2026-12-24'), g('s1', '2026-12-23', 'a'), g('s2', '2026-12-22', 'a')];
  const rows = buildTimeline(goals, [], { subgoals: false, today });
  assert.deepEqual(rows.map((r) => r.goal.id), ['a']);
  assert.equal(rows[0].subCount, 2);
});

test('Fortschritt: Hauptziel zählt eigene Todos und die der Subziele; Notizen zählen nicht', () => {
  const goals = [g('a', '2026-12-24'), g('s', '2026-12-23', 'a')];
  const items = [todo('1', 'a', true), todo('2', 'a'), todo('3', 's', true), todo('4', null), { id: '5', kind: 'note', goal_id: 'a', done: false }];
  const [main, sub] = buildTimeline(goals, items, { today });
  assert.deepEqual([main.total, main.done], [3, 2]);
  assert.deepEqual([sub.total, sub.done], [1, 1]);
  assert.equal(buildTimeline(goals, items, { subgoals: false, today })[0].total, 3);
});

test('Status: erledigt, überfällig, heute, offen', () => {
  const goals = [g('d', '2026-12-01', null, true), g('u', '2026-12-20'), g('h', '2026-12-21'), g('o', '2026-12-22'), g('k', null)];
  const st = Object.fromEntries(buildTimeline(goals, [], { today }).map((r) => [r.goal.id, r.status]));
  assert.deepEqual(st, { d: 'done', u: 'overdue', h: 'today', o: 'open', k: 'open' });
});

test('Zieldatum wird ohne Zeitzonenverschiebung formatiert', () => {
  assert.equal(formatTarget('2026-12-24'), '24.12.2026');
  assert.equal(formatTarget(null), '');
});
