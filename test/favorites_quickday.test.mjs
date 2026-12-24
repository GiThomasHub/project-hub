import test from 'node:test';
import assert from 'node:assert/strict';
import { parseQuickAdd, withQuickDay, quickDayOf } from '../src/js/parse.js';
import { splitFavorites, favoritesFirst, sortProjects } from '../src/js/sorting.js';
import { dayKey } from '../src/js/util.js';

const now = new Date(2026, 11, 30, 14, 0); // Monats- und Jahreswechsel
const p = (t) => parseQuickAdd(t, now);

test('Schnellbutton setzt den Tag ohne Uhrzeit', () => {
  assert.deepEqual([0, 1, 2].map((n) => dayKey(withQuickDay(p('Steuern'), n, now).due)), ['2026-12-30', '2026-12-31', '2027-01-01']);
  assert.equal(withQuickDay(p('Steuern'), 1, now).hasTime, false);
  assert.equal(withQuickDay(p('Steuern'), null, now).due, null);
});

test('Schnellbutton hat Vorrang vor dem Text, die Uhrzeit bleibt', () => {
  const r = withQuickDay(p('Anrufen heute 17:30'), 2, now);
  assert.deepEqual([dayKey(r.due), r.due.getHours(), r.due.getMinutes(), r.hasTime, r.title], ['2027-01-01', 17, 30, true, 'Anrufen']);
  assert.equal(dayKey(withQuickDay(p('Anrufen 09:00'), 0, now).due), '2026-12-30'); // nur Uhrzeit wäre sonst morgen
});

test('Notizen bleiben ohne Datum', () => assert.equal(withQuickDay(p('Idee /notiz'), 0, now).due, null));

test('Datum im Text markiert den passenden Button', () => {
  assert.deepEqual(['x heute', 'x morgen 8:00', 'x übermorgen', 'x in 5 Tagen', 'x'].map((t) => quickDayOf(p(t), now)), [0, 1, 2, null, null]);
});

test('Favoriten zuerst, Sortierung innerhalb der Teile bleibt', () => {
  const ps = [{ id: '1', name: 'C' }, { id: '2', name: 'B', is_favorite: true }, { id: '3', name: 'A' }, { id: '4', name: 'A2', is_favorite: true }].map((x) => ({ sort_key: 'a', ...x }));
  assert.deepEqual(favoritesFirst(sortProjects(ps, 'alpha')).map((x) => x.name), ['A2', 'B', 'A', 'C']);
  assert.deepEqual(splitFavorites([{ id: 'x' }]).map((l) => l.length), [0, 1]);
});
