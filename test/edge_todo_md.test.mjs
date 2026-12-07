import test from 'node:test';
import assert from 'node:assert/strict';
import { renderBlock, mergeIntoFile, parseChecks, shortId, BEGIN, END } from '../supabase/functions/_shared/todo_md.js';

const todos = [
  { id: '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa', title: 'Offen\nzweite Zeile <!-- x -->', done: false, due_at: '2026-12-24T10:00:00Z' },
  { id: '22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb', title: 'Fertig', done: true },
  { id: '33333333-cccc-4ccc-8ccc-cccccccccccc', title: 'Gelöscht', done: false, deleted_at: 'x' },
];

test('Block enthält IDs, keine Zeilenumbrüche/Kommentarausbrüche in Titeln', () => {
  const b = renderBlock('Proj', todos, '2026-12-07T10:00:00Z');
  assert.match(b, /- \[ \] Offen zweite Zeile  x \(bis 2026-12-24\) <!-- id:11111111 -->/);
  assert.match(b, /- \[x\] Fertig <!-- id:22222222 -->/);
  assert.ok(!b.includes('Gelöscht'));
});

test('merge ersetzt nur den Hub-Block und lässt den Rest unverändert', () => {
  const b1 = renderBlock('P', todos, '2026-12-07T10:00:00Z');
  const file = `# Mein Todo\nhandgeschrieben\n\n${b1}\n\nNach dem Block\n`;
  const b2 = renderBlock('P', [todos[1]], '2026-12-08T10:00:00Z');
  const out = mergeIntoFile(file, b2);
  assert.ok(out.startsWith('# Mein Todo\nhandgeschrieben\n\n'));
  assert.ok(out.endsWith('\n\nNach dem Block\n'));
  assert.equal(out.split(BEGIN).length, 2);
  assert.equal(mergeIntoFile(out, b2), out); // idempotent
});

test('merge in leere oder fremde Datei hängt den Block an', () => {
  const b = renderBlock('P', todos, '2026-12-07T10:00:00Z');
  assert.ok(mergeIntoFile('', b).startsWith(BEGIN));
  assert.ok(mergeIntoFile('# x', b).startsWith('# x\n\n' + BEGIN));
  assert.ok(mergeIntoFile('# x\n', b).includes(END));
});

test('parseChecks liest Häkchen nur im Block und per ID', () => {
  const b = renderBlock('P', todos, '2026-12-07T10:00:00Z').replace('- [ ] Offen', '- [x] Offen');
  const file = `- [x] Fremd <!-- id:deadbeef -->\n${b}`;
  const c = parseChecks(file);
  assert.deepEqual(c, { [shortId(todos[0].id)]: true, [shortId(todos[1].id)]: true });
  assert.deepEqual(parseChecks('nichts'), {});
});
