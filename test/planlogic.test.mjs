import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDays, groupPlan, dueForDrop, sortDay } from '../src/js/planlogic.js';
import { dayKey } from '../src/js/util.js';

const NOW = new Date(2026, 11, 7, 10, 0); // Mo 07.12.2026
const iso = (d, h = 0, m = 0) => new Date(2026, 11, d, h, m).toISOString();

test('buildDays liefert aufeinanderfolgende Tage ab Start', () => {
  const d = buildDays(NOW, 0, 3).map((x) => x.key);
  assert.deepEqual(d, ['2026-12-07', '2026-12-08', '2026-12-09']);
  assert.equal(buildDays(NOW, 3, 1)[0].key, '2026-12-10');
});

test('Gruppierung: Tage, überfällig, ohne Datum; Erledigtes und Notizen fehlen', () => {
  const todos = [
    { id: 'a', kind: 'todo', title: 'a', due_at: iso(8), sort_key: 'b' },
    { id: 'b', kind: 'todo', title: 'b', due_at: iso(8, 9, 0), due_has_time: true, sort_key: 'a' },
    { id: 'c', kind: 'todo', title: 'c', due_at: iso(3), sort_key: 'a' },
    { id: 'd', kind: 'todo', title: 'd', sort_key: 'a' },
    { id: 'e', kind: 'todo', title: 'e', due_at: iso(8), done: true, sort_key: 'a' },
    { id: 'f', kind: 'note', title: 'f' },
    { id: 'g', kind: 'todo', title: 'g', due_at: iso(7, 8, 0), due_has_time: true, sort_key: 'a' }, // heute früher: nicht überfällig
  ];
  const g = groupPlan(todos, NOW, buildDays(NOW, 0, 3));
  assert.deepEqual(g.byDay['2026-12-08'].map((i) => i.id), ['b', 'a']); // mit Uhrzeit zuerst
  assert.deepEqual(g.byDay['2026-12-07'].map((i) => i.id), ['g']);
  assert.deepEqual(g.overdue.map((i) => i.id), ['c']);
  assert.deepEqual(g.nodate.map((i) => i.id), ['d']);
});

test('Verschieben auf einen Tag setzt das Datum und behält die Uhrzeit', () => {
  const r1 = dueForDrop({ due_at: iso(8, 17, 30), due_has_time: true }, '2026-12-12');
  assert.equal(dayKey(new Date(r1.due_at)), '2026-12-12');
  assert.equal(new Date(r1.due_at).getHours(), 17); assert.equal(r1.due_has_time, true);
  const r2 = dueForDrop({ due_at: null, due_has_time: false }, '2026-12-12');
  assert.equal(dayKey(new Date(r2.due_at)), '2026-12-12'); assert.equal(r2.due_has_time, false);
});

test('sortDay ist stabil bei leerer Liste', () => { assert.deepEqual(sortDay([]), []); });
