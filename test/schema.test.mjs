import test from 'node:test';
import assert from 'node:assert/strict';
import { expectedSchema, readMigrations, checkSchema } from '../scripts/check-schema.mjs';

test('Migrationen: Spalten aus create table und add column werden erkannt', () => {
  const s = expectedSchema(readMigrations());
  for (const c of ['id', 'group_id', 'recur', 'done_note']) assert.ok(s.items.includes(c), c);
  assert.ok(s.github_repos.includes('hidden'));
  assert.ok(s.github_repos.includes('sort_key'));
  for (const c of ['draft_prs', 'open_issues', 'language', 'archived', 'ci_status', 'ci_url', 'facts', 'facts_pushed_at']) assert.ok(s.github_repos.includes(c), c);
  assert.ok(s.items.includes('github_pr'));
  assert.ok(s.projects.includes('icon'));
  for (const c of ['progress_note', 'progress_note_at', 'show_links', 'show_progress', 'is_secret']) assert.ok(s.projects.includes(c), c);
  assert.ok(s.project_groups.includes('project_id'));
  assert.ok(s.mcp_tokens.includes('token_hash') && s.items.includes('created_by'));
  for (const c of ['parent_id', 'title', 'target_date', 'done', 'sort_key']) assert.ok(s.project_goals.includes(c), c);
  assert.ok(s.items.includes('goal_id'));
  assert.ok(s.items.includes('links'));
  for (const c of ['show_timeline', 'timeline_subgoals', 'snippets', 'show_snippets', 'snippet_categories']) assert.ok(s.projects.includes(c), c);
  assert.ok(s.projects.includes('is_favorite'));
  assert.ok(!s.items.includes('check'));
});

const answer = (status, code) => ({ ok: status < 300, status, json: async () => ({ code, message: 'x' }) });
const fake = (missing) => async (url) => {
  const [, table, cols] = /\/rest\/v1\/(\w+)\?select=([\w,]+)/.exec(url);
  return cols.split(',').some((c) => missing.includes(`${table}.${c}`)) ? answer(400, '42703') : answer(401, '42501');
};
const opts = (fetchFn) => ({ url: 'https://x.test', key: 'k', fetchFn });

test('Fehlende Spalte wird gemeldet', async () => {
  const fetchFn = fake(['items.column_that_does_not_exist', 'items.done_note']);
  const problems = await checkSchema({ items: ['id', 'done_note'] }, opts(fetchFn));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^items: 400 42703/);
});

test('Vollständiges Schema ist ok', async () => {
  assert.deepEqual(await checkSchema({ items: ['id'] }, opts(fake(['items.column_that_does_not_exist']))), []);
});

test('Antwort, die nichts beweist, lässt die Prüfung scheitern', async () => {
  const problems = await checkSchema({ items: ['id'] }, opts(async () => answer(401, undefined)));
  assert.equal(problems.length, 1);
});
