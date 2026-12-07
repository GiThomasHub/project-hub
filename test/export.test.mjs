import test from 'node:test';
import assert from 'node:assert/strict';
import { todosToMarkdown, fmtDate } from '../src/js/export.js';

const T = [
  { id: '1', kind: 'todo', title: 'Erstes\nTodo', done: false, due_at: new Date(2026, 11, 24, 0, 0).toISOString(), due_has_time: false, tags: ['a', 'b'] },
  { id: '2', kind: 'todo', title: 'Zweites', done: true },
  { id: '3', kind: 'todo', title: 'Drittes', done: false, due_at: new Date(2026, 11, 25, 9, 5).toISOString(), due_has_time: true },
  { id: '4', kind: 'note', title: 'Notiz', done: false },
];

test('Aufzählung, nur offene, Fälligkeit absolut, Notizen ausgeschlossen', () => {
  assert.equal(todosToMarkdown(T), '- Erstes Todo (bis 24.12.2026)\n- Drittes (bis 25.12.2026 09:05)');
});
test('Nummeriert und Checkliste', () => {
  assert.equal(todosToMarkdown(T, { style: 'numbered', withDue: false }), '1. Erstes Todo\n2. Drittes');
  assert.equal(todosToMarkdown(T, { style: 'check', withDue: false, onlyOpen: false }), '- [ ] Erstes Todo\n- [x] Zweites\n- [ ] Drittes');
});
test('Tags und Projektüberschrift', () => {
  assert.equal(todosToMarkdown(T.slice(0, 1), { withDue: false, withTags: true, projectName: 'Alpha' }), '## Alpha\n\n- Erstes Todo #a #b');
  assert.equal(todosToMarkdown([]), '');
  assert.equal(fmtDate(null), '');
});
