import test from 'node:test';
import assert from 'node:assert/strict';
import { snippetsOf, cleanCode, putSnippet, removeSnippet, snippetLang, MAX_CODE } from '../src/js/snippets.js';

test('Code bleibt mit Einrückung und Zeilen erhalten', () => {
  assert.equal(cleanCode('\r\n\n  if x:\r\n    y()\n\n'), '  if x:\n    y()');
  assert.equal(cleanCode('   \n '), '');
});

test('Snippets anfügen, ersetzen, löschen', () => {
  assert.deepEqual(snippetsOf({}), []);
  assert.deepEqual(snippetsOf({ snippets: [null, { id: 'x' }] }), []);
  let list = putSnippet([], { id: 'a', title: ' Deploy ', code: 'a\n' });
  list = putSnippet(list, { id: 'b', title: '', code: 'b'.repeat(MAX_CODE + 5) });
  assert.deepEqual([list[0], list[1].code.length], [{ id: 'a', title: 'Deploy', code: 'a', info: '' }, MAX_CODE]);
  list = putSnippet(list, { id: 'a', title: 'neu', code: 'c' });
  assert.deepEqual(list.map((s) => s.id + s.code.slice(0, 1)), ['ac', 'bb']);
  assert.deepEqual(removeSnippet(list, 'a').map((s) => s.id), ['b']);
});

test('Beschriftung des Kastens', () => {
  assert.deepEqual(['git pull', '# Kommentar\nPR=45\ngh pr checks $PR', '-- neu\nalter table x;', 'export const a = 1;', 'print(1)'].map(snippetLang), ['bash', 'bash', 'sql', 'code', 'code']);
});
