import test from 'node:test';
import assert from 'node:assert/strict';
import { factsFromTree, hasNodeEngine, enrichFacts, isPrWorkflow, missingEcosystems, ciFromRuns, eachLimit } from '../supabase/functions/_shared/repo_facts.js';
import { planPrTodos, prTitle, todayFrom } from '../supabase/functions/_shared/pr_todos.js';
import { HUB_BRANCH } from '../supabase/functions/_shared/github.js';
import { evalGrid, repoMatches, prUrl, deployState } from '../src/js/repogrid.js';
import { workflowStates, alertState, protectionState } from '../supabase/functions/_shared/repo_live.js';

test('Facts: Dateien im Wurzelordner, Workflows, eingecheckte .env', () => {
  const f = factsFromTree(['README.md', 'CLAUDE.md', 'docs/setup.sh', '.github/workflows/ci.yml', 'app/.env', '.env.example', 'uv.lock']);
  assert.deepEqual([f.readme, f.claude_md, f.setup_sh, f.ci, f.dependabot, f.env_committed, f.env_example, f.python, f.uv], [true, true, false, true, false, true, true, true, true]);
  assert.equal(factsFromTree(['.env.example', '.env.sample', 'src/env.js', '.envrc']).env_committed, false);
  assert.equal(factsFromTree(['.env.production']).env_committed, true);
});

test('CI: nur der neuste Commit, pro Workflow der jüngste Lauf, rot gewinnt', () => {
  const run = (id, sha, conclusion, status = 'completed') => ({ workflow_id: id, head_sha: sha, conclusion, status, html_url: `u${id}` });
  assert.equal(ciFromRuns([run(1, 'b', 'success'), run(1, 'b', 'failure'), run(2, 'a', 'failure')]).status, 'success');
  assert.deepEqual(ciFromRuns([run(1, 'b', 'success'), run(2, 'b', 'failure')]), { status: 'failure', url: 'u2' });
  assert.equal(ciFromRuns([run(1, 'b', null, 'in_progress'), run(2, 'b', 'success')]).status, 'running');
  assert.equal(ciFromRuns([run(1, 'b', 'skipped')]).status, null);
  assert.equal(ciFromRuns([]).status, null);
});

test('eachLimit arbeitet alles ab und hält die Grenze ein', async () => {
  let now = 0; let max = 0; const seen = [];
  await eachLimit([1, 2, 3, 4, 5, 6, 7], 3, async (x) => { now++; max = Math.max(max, now); await new Promise((r) => setTimeout(r, 2)); seen.push(x); now--; });
  assert.equal(seen.length, 7); assert.equal(max, 3);
});

const today = '2026-12-23T23:00:00.000Z';
const repo = (full_name, prs, extra = {}) => ({ full_name, prs, complete: prs !== null, hidden: false, archived: false, ...extra });
const pr = (number, extra = {}) => ({ number, title: `T${number}`, head: 'feat/x', ...extra });
const item = (id, github_pr, extra = {}) => ({ id, github_pr, done: false, deleted_at: null, due_at: today, due_has_time: false, ...extra });
const plan = (repos, items = [], projects = []) => planPrTodos({ repos, items, projects, today });

test('Offener PR wird Todo mit heute, im Projekt des Repos (Drafts auch)', () => {
  const { create } = plan([repo('O/Hub', [pr(3, { draft: true })])], [], [{ id: 'alt', github_repo: 'o/hub', status: 'archived' }, { id: 'p', github_repo: 'o/hub', status: 'active' }]);
  assert.deepEqual(create, [{ github_pr: 'O/Hub#3', title: 'PR Hub#3 prüfen: T3', project_id: 'p', due_at: today }]);
  assert.equal(plan([repo('o/r', [pr(1)])]).create[0].project_id, null);
  assert.ok(prTitle('o/r', { number: 1, title: 'x'.repeat(900) }).length <= 500);
});

test('Kein Todo: schon bekannt (auch erledigt oder gelöscht), ausgeblendet, archiviert, eigener todo.md-PR', () => {
  assert.equal(plan([repo('o/r', [pr(1), pr(2), pr(3)])], [item('a', 'o/r#1'), item('b', 'o/r#2', { done: true }), item('c', 'o/r#3', { deleted_at: 'x' })]).create.length, 0);
  assert.equal(plan([repo('o/r', [pr(1)], { hidden: true }), repo('o/s', [pr(1)], { archived: true }), repo('o/t', [pr(1, { head: HUB_BRANCH })])]).create.length, 0);
});

test('Gemergte PRs werden abgehakt, aber nie bei unklarer Abfrage', () => {
  const items = [item('zu', 'o/r#1'), item('offen', 'o/r#2'), item('fehler', 'o/x#1'), item('weg', 'o/weg#1'), item('viele', 'o/v#999')];
  const r = plan([repo('o/r', [pr(2)]), repo('o/x', null), repo('o/v', [pr(1)], { complete: false })], items);
  assert.deepEqual(r.close, ['zu']);
});

test('Noch offene PRs von gestern rücken auf heute, selbst geplante bleiben', () => {
  const items = [item('gestern', 'o/r#1', { due_at: '2026-12-22T23:00:00.000Z' }), item('spaeter', 'o/r#2', { due_at: '2026-12-28T23:00:00.000Z' }), item('zeit', 'o/r#3', { due_at: '2026-12-22T15:00:00.000Z', due_has_time: true }), item('ohne', 'o/r#4', { due_at: null })];
  assert.deepEqual(plan([repo('o/r', [pr(1), pr(2), pr(3), pr(4)])], items).roll, ['gestern']);
});

test('Tagesbeginn vom Gerät, unplausible Werte werden ersetzt', () => {
  const now = new Date('2026-12-24T10:00:00Z');
  assert.equal(todayFrom(today, now), today);
  for (const bad of [undefined, 5, 'x', '2020-01-01T00:00:00Z', '2027-01-01T00:00:00Z']) assert.equal(todayFrom(bad, now), '2026-12-24T00:00:00.000Z');
});

const BASE = ['README.md', 'CLAUDE.md', '.gitignore', '.github/workflows/ci.yml', '.github/dependabot.yml'];
const grid = (language, extra = []) => evalGrid({ language, facts: factsFromTree([...BASE, ...extra]) });
const must = (g) => g.checks.filter((c) => c.level === 'must');
const keys = (g) => must(g).map((c) => c.key);
const score = (g) => `${g.ok}/${g.total}`;

test('Grundraster: Punkte je nach Stack', () => {
  const docs = grid(null); const site = grid('HTML');
  assert.deepEqual([score(docs), score(site), docs.title], ['6/6', '6/6', 'Grundraster: Pflicht erfüllt · 2 Empfehlungen']);
  const js = grid('JavaScript', ['src/app.js']);
  assert.deepEqual([score(js), keys(js).slice(6)], ['6/8', ['setup_sh', 'env_example']]);
  assert.match(js.checks.find((c) => c.key === 'env_example').hint, /Kommentar/);
  const node = grid('TypeScript', ['package.json', 'pnpm-lock.yaml', 'setup.sh', '.env.example']);
  assert.deepEqual([score(node), node.title.endsWith('· Node'), keys(node).slice(8)], ['10/11', true, ['package_json', 'node_lock', 'node_version']]);
  assert.equal(grid('JavaScript', ['package.json', '.nvmrc']).checks.find((c) => c.key === 'node_version').ok, true);
  const py = evalGrid({ language: null, facts: factsFromTree(['README.md', 'requirements.txt', '.env']) });
  assert.equal(py.total, 11);
  assert.match(py.checks.find((c) => c.key === 'uv').hint, /pip/);
  assert.equal(py.checks.find((c) => c.key === 'env_safe').ok, false);
  const both = grid('Python', ['package.json']);
  assert.deepEqual([score(both), both.title.endsWith('· Python + Node')], ['7/14', true]);
  assert.equal(evalGrid({ facts: null }), null);
});

test('Node-Version aus engines, alte Angaben ohne Node-Felder', () => {
  assert.equal(hasNodeEngine('{"engines":{"node":">=22"}}'), true);
  for (const t of ['{}', '{"engines":{"npm":"11"}}', 'kein json', undefined]) assert.equal(hasNodeEngine(t), false);
  const { v, node, package_json, package_json_sub, node_lock, node_version, ...old } = factsFromTree([...BASE, 'package.json']);
  assert.equal(evalGrid({ language: 'JavaScript', facts: old }).total, 8);
});

test('Grundraster: Node ohne package.json im Hauptverzeichnis fällt auf', () => {
  const check = (g) => g.checks.find((c) => c.key === 'package_json');
  const sub = grid('TypeScript', ['frontend/package.json']);
  assert.deepEqual([sub.title.endsWith('· Node'), check(sub).ok, check(sub).hint], [true, false, 'liegt nur in einem Unterordner']);
  for (const trace of ['package-lock.json', '.nvmrc']) assert.deepEqual([check(grid('JavaScript', [trace])).ok, check(grid('JavaScript', [trace])).hint], [false, null]);
  // Beispiele, Vorlagen, Abhängigkeiten und Deno-Funktionen machen noch kein Node-Projekt
  for (const other of ['examples/app/package.json', 'assets/package.json', 'node_modules/x/package.json', 'supabase/functions/f/package.json']) assert.equal(check(grid('JavaScript', [other])), undefined, other);
  // Zwischengespeicherte Angaben der Version 2 bleiben erfüllt
  const { package_json, package_json_sub, ...v2 } = factsFromTree([...BASE, 'package.json']);
  assert.equal(check(evalGrid({ language: 'JavaScript', facts: v2 })).ok, true);
});

test('Grundraster: Empfehlungen je Stack, getrennt gezählt', () => {
  const should = (g) => g.checks.filter((c) => c.level === 'should').map((c) => c.key);
  assert.deepEqual(should(grid(null)), ['security_md', 'pr_template']);
  assert.deepEqual(should(grid('Python')), ['security_md', 'pr_template', 'precommit', 'tests', 'ruff']);
  assert.deepEqual(should(grid('TypeScript')), ['security_md', 'pr_template', 'precommit', 'tests', 'eslint', 'tsconfig']);
  const full = grid('TypeScript', ['SECURITY.md', '.github/pull_request_template.md', '.husky/pre-commit', 'src/a.test.ts', 'biome.json', 'tsconfig.json']);
  assert.equal(full.recommended, 0);
  assert.equal(grid('JavaScript', ['node_modules/x/test/a.js']).checks.find((c) => c.key === 'tests').ok, false);
});

test('Dependabot-Abdeckung und CI bei Pull Requests', async () => {
  assert.equal(isPrWorkflow('on:\n  pull_request:\n  push:\n'), true);
  assert.equal(isPrWorkflow('on: [push, pull_request]\n'), true);
  assert.equal(isPrWorkflow('on: pull_request\n'), true);
  assert.equal(isPrWorkflow('on:\n  push:\n    branches: [main] # nicht bei pull_request: nur main\n'), false);
  const facts = { ci: true, package_json: true, python: true };
  assert.deepEqual(missingEcosystems(facts, 'updates:\n  - package-ecosystem: "github-actions"\n  - package-ecosystem: uv\n'), ['npm oder bun']);
  const paths = ['package.json', '.github/dependabot.yml', '.github/workflows/deploy.yml', 'pyproject.toml'];
  const files = { 'package.json': '{"engines":{"node":"22"},"eslintConfig":{}}', '.github/dependabot.yml': '- package-ecosystem: npm\n', '.github/workflows/deploy.yml': 'on:\n  push:\n', 'pyproject.toml': '[tool.ruff]\n' };
  const f = await enrichFacts(factsFromTree(paths), paths, async (path) => files[path]);
  assert.deepEqual([f.node_version, f.eslint, f.ruff, f.ci_pr, f.dependabot_missing], [true, true, true, false, ['github-actions', 'pip oder uv']]);
  const g = evalGrid({ language: 'Python', facts: f });
  assert.deepEqual([g.checks.find((c) => c.key === 'ci').ok, g.checks.find((c) => c.key === 'ci').hint], [false, 'kein Workflow läuft bei Pull Requests']);
  assert.match(g.checks.find((c) => c.key === 'dependabot_all').hint, /github-actions/);
});

test('Laufende Angaben: Workflows, Alerts, Schutz des Standardbranchs', async () => {
  const wf = (id, name, state = 'active') => ({ id, name, state, path: `.github/workflows/${name}.yml`, html_url: 'https://github.com/o/a' });
  const run = (workflow_id, conclusion, status = 'completed') => ({ workflow_id, conclusion, status, html_url: 'https://github.com/o/a/r' });
  const states = workflowStates([wf(1, 'CI'), wf(2, 'Deploy'), wf(3, 'alt', 'disabled_inactivity'), wf(4, 'nie'), wf(5, 'weg', 'deleted')], [run(1, 'success'), run(1, 'failure'), run(2, 'failure')]);
  assert.deepEqual(states.map((w) => w.status), ['success', 'failure', 'inactive', 'none']);
  assert.deepEqual(deployState(states).status, 'failure');
  const denied = (detail) => () => { throw Object.assign(new Error('403'), { status: 403, detail }); };
  assert.equal((await alertState(denied('Dependabot alerts are disabled for this repository.'))).state, 'off');
  assert.equal((await alertState(denied('Resource not accessible by personal access token'))).state, 'denied');
  await assert.rejects(alertState(denied('API rate limit exceeded')));
  assert.deepEqual(await alertState(async () => [{ security_advisory: { severity: 'high' } }, { security_advisory: { severity: 'low' } }]), { state: 'ok', total: 2, critical: 0, high: 1, more: false });
  const gh = (rules) => ({ branchRules: async () => rules });
  assert.equal(await protectionState(gh([{ type: 'pull_request' }]), 'o/a', 'main', false), 'protected');
  assert.equal(await protectionState(gh([{ type: 'deletion' }]), 'o/a', 'main', false), 'open');
  assert.equal(await protectionState(gh([]), 'o/a', 'main', true), 'unreadable');
  assert.equal(await protectionState({ branchRules: denied('Upgrade to GitHub Pro or make this repository public') }, 'o/a', 'main', false), 'unavailable');

  const repo = { language: null, default_branch: 'main', facts: { ...factsFromTree(BASE), live: { protection: 'open', workflows: states, alerts: { state: 'denied' } } } };
  const g = evalGrid(repo); const c = (k) => g.checks.find((x) => x.key === k);
  assert.deepEqual([c('protection').ok, c('workflows_ok').ok, c('workflows_ok').hint, c('alerts').ok], [false, false, 'Deploy, alt', null]);
  assert.equal(score(g), '6/8'); // nicht Prüfbares zählt nicht
  assert.ok(repoMatches({ full_name: 'o/a', facts: { live: { alerts: { state: 'ok', critical: 1, high: 0 } } } }, 'attention', new Map()));
});

test('Filter und PR-Adresse', () => {
  const now = new Date('2026-12-24T10:00:00Z'); const linked = new Map([['o/a', {}]]);
  const m = (r, f) => repoMatches({ full_name: 'o/a', open_prs: 0, open_issues: 0, pushed_at: '2026-12-01T00:00:00Z', ...r }, f, linked, now);
  assert.deepEqual([m({}, 'attention'), m({ open_prs: 1 }, 'attention'), m({ open_issues: 1 }, 'attention'), m({ ci_status: 'failure' }, 'attention'), m({ open_prs: 1, archived: true }, 'attention')], [false, true, true, true, false]);
  assert.deepEqual([m({}, 'noproject'), m({ full_name: 'o/b' }, 'noproject'), m({}, 'inactive'), m({ pushed_at: '2026-06-01T00:00:00Z' }, 'inactive')], [false, true, false, true]);
  assert.equal(prUrl('o/r#12'), 'https://github.com/o/r/pull/12');
  for (const bad of [null, 'x', 'o/r#1/../../evil', 'javascript:alert(1)']) assert.equal(prUrl(bad), null);
});
