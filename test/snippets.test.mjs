import test from 'node:test';
import assert from 'node:assert/strict';
import { snippetsOf, cleanCode, putSnippet, removeSnippet, snippetLang, categoriesOf, cleanCategories, moveCategory, groupSnippets, MAX_CODE } from '../src/js/snippets.js';

test('Code bleibt mit Einrückung und Zeilen erhalten', () => {
  assert.equal(cleanCode('\r\n\n  if x:\r\n    y()\n\n'), '  if x:\n    y()');
  assert.equal(cleanCode('   \n '), '');
});

test('Snippets anfügen, ersetzen, löschen', () => {
  assert.deepEqual(snippetsOf({}), []);
  assert.deepEqual(snippetsOf({ snippets: [null, { id: 'x' }] }), []);
  let list = putSnippet([], { id: 'a', title: ' Deploy ', code: 'a\n' });
  list = putSnippet(list, { id: 'b', title: '', code: 'b'.repeat(MAX_CODE + 5) });
  assert.deepEqual([list[0], list[1].code.length], [{ id: 'a', title: 'Deploy', code: 'a', info: '', category: '' }, MAX_CODE]);
  list = putSnippet(list, { id: 'a', title: 'neu', code: 'c' });
  assert.deepEqual(list.map((s) => s.id + s.code.slice(0, 1)), ['ac', 'bb']);
  assert.deepEqual(removeSnippet(list, 'a').map((s) => s.id), ['b']);
});

test('Beschriftung des Kastens', () => {
  assert.deepEqual(['git pull', '# Kommentar\nPR=45\ngh pr checks $PR', '-- neu\nalter table x;', 'export const a = 1;', 'print(1)'].map(snippetLang), ['bash', 'bash', 'sql', 'code', 'code']);
});

test('Kategorien: Reihenfolge, Namen, Zuordnung', () => {
  assert.deepEqual(categoriesOf({ snippet_categories: [null, { id: 'a' }, { id: 'b', name: 'B' }] }), [{ id: 'b', name: 'B' }]);
  assert.deepEqual(cleanCategories([{ id: 'a', name: ' A ' }, { id: 'b', name: '  ' }]), [{ id: 'a', name: 'A' }]);
  const cats = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
  assert.deepEqual(moveCategory(cats, 1, -1).map((c) => c.id), ['b', 'a']);
  assert.equal(moveCategory(cats, 0, -1), cats);
  const groups = groupSnippets([{ id: '1', category: 'b' }, { id: '2' }, { id: '3', category: 'gelöscht' }], cats);
  assert.deepEqual(groups.map((g) => [g.name, g.items.map((s) => s.id).join()]), [['A', ''], ['B', '1'], ['Ohne Kategorie', '2,3']]);
});
