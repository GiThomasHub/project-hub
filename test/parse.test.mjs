import test from 'node:test';
import assert from 'node:assert/strict';
import { parseQuickAdd } from '../src/js/parse.js';
import { dayKey } from '../src/js/util.js';

const NOW = new Date(2026, 11, 7, 10, 0, 0); // Montag, 07.12.2026
const p = (s) => parseQuickAdd(s, NOW);

test('Titel, Projekt, Tags, Priorität, Aufwand', () => {
  const r = p('Steuererklärung abgeben @privat #finanzen #Steuern !! ~1h30m');
  assert.equal(r.title, 'Steuererklärung abgeben');
  assert.equal(r.project, 'privat');
  assert.deepEqual(r.tags, ['finanzen', 'steuern']);
  assert.equal(r.priority, 2);
  assert.equal(r.estMinutes, 90);
  assert.equal(r.kind, 'todo');
});

test('Projekt in Anführungszeichen', () => {
  assert.equal(p('x @"Mein Projekt" y').project, 'Mein Projekt');
});

test('Datumsformen', () => {
  assert.equal(dayKey(p('a heute').due), '2026-12-07');
  assert.equal(dayKey(p('a morgen').due), '2026-12-08');
  assert.equal(dayKey(p('a übermorgen').due), '2026-12-09');
  assert.equal(dayKey(p('a bis Freitag').due), '2026-12-11');
  assert.equal(dayKey(p('a Montag').due), '2026-12-14'); // gleicher Wochentag → nächste Woche
  assert.equal(dayKey(p('a am 24.12.').due), '2026-12-24');
  assert.equal(dayKey(p('a 1.3.').due), '2027-03-01'); // schon vorbei → nächstes Jahr
  assert.equal(dayKey(p('a 15.01.2027').due), '2027-01-15');
  assert.equal(dayKey(p('a in 3 Tagen').due), '2026-12-10');
  assert.equal(dayKey(p('a in 2 Wochen').due), '2026-12-21');
});

test('Uhrzeit', () => {
  const r = p('Anruf bis Freitag 17:00');
  assert.equal(r.title, 'Anruf');
  assert.equal(r.hasTime, true);
  assert.equal(r.due.getHours(), 17);
  assert.equal(p('x um 9 Uhr').due.getDate(), 8); // 9 Uhr ist schon vorbei → morgen
  assert.equal(p('x morgen').hasTime, false);
});

test('Notizen haben nie ein Datum', () => {
  const r = p('Idee für Logo /notiz morgen');
  assert.equal(r.kind, 'note');
  assert.equal(r.due, null);
  assert.equal(p('Notiz: Einkaufsliste').kind, 'note');
});

test('Ungültiges wird nicht verschluckt oder erfunden', () => {
  assert.equal(p('x 31.02.').due, null);
  assert.equal(p('x 31.02.').title, 'x 31.02.'.trim());
  assert.equal(p('Ab 25 Uhr').due, null);
  assert.equal(p('').title, '');
  assert.equal(p('Rechnung ! bezahlen').priority, 1);
});

test('Titel bleibt erhalten, wenn nur Steuerzeichen eingegeben wurden', () => {
  assert.equal(p('#tag').title, '');
});

test('/notizen und /notiz sind gleichwertig', () => {
  assert.equal(p('Idee /notizen').kind, 'note');
  assert.equal(p('Idee /notizen').title, 'Idee');
  assert.equal(p('Idee /notiz').kind, 'note');
});

import { parseTagInput } from '../src/js/util.js';
test('Tag-Eingabe wird bereinigt', () => {
  assert.deepEqual(parseTagInput('#Front-End, backend  #backend'), ['front-end', 'backend']);
  assert.deepEqual(parseTagInput('  '), []);
  assert.deepEqual(parseTagInput('a<b>c ä_ö'), ['abc', 'ä_ö']);
  assert.equal(parseTagInput('x'.repeat(80))[0].length, 30);
});
