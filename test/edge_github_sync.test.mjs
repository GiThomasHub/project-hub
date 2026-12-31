// Führt die Edge Function github-sync gegen nachgestellte GitHub- und Supabase-Antworten aus.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const fnDir = new URL('../supabase/functions/github-sync/', import.meta.url);
let loads = 0;
async function loadHandler() {
  let handler;
  globalThis.Deno = { env: { toObject: () => ({ SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'svc', ALLOWED_ORIGIN: 'https://app.test' }) }, serve: (h) => { handler = h; } };
  const code = stripTypeScriptTypes(fs.readFileSync(new URL('index.ts', fnDir), 'utf8'), { mode: 'strip' }).replace(/from '(\.\.[^']+)'/g, (_, p) => `from '${new URL(p, fnDir).href}'`);
  await import(`data:text/javascript;base64,${Buffer.from(`${code}\n// Laden ${++loads}`).toString('base64')}`);
  return handler;
}

test('github-sync: Facts speichern, PR-Todos anlegen und abhaken, fehlende CI-Berechtigung verkraften', async () => {
  const handler = await loadHandler();
  const writes = [];
  const gh = {
    '/user/repos': [
      { full_name: 'o/app', private: true, pushed_at: '2026-12-24T08:00:00Z', default_branch: 'main', language: 'Python', has_issues: true, open_issues_count: 3 },
      { full_name: 'o/leer', private: false, pushed_at: '2026-01-01T08:00:00Z', default_branch: 'main', has_issues: true, open_issues_count: 0 }],
    '/repos/o/app/pulls': [{ number: 7, title: 'Neu', draft: true, head: { ref: 'feat/x' } }],
    '/repos/o/app/git/trees/main': { tree: [{ type: 'blob', path: 'README.md' }, { type: 'blob', path: '.github/workflows/ci.yml' }, { type: 'tree', path: 'src' }] },
    '/repos/o/leer/git/trees/main': 409, '/repos/o/app/actions/runs': 403,
  };
  const db = {
    github_repos: [{ full_name: 'o/app', hidden: false, facts: null }],
    items: [{ id: 'alt', github_pr: 'o/app#5', done: false, deleted_at: null, due_at: null, due_has_time: false }],
    projects: [{ id: 'p1', github_repo: 'o/app', status: 'active' }],
  };
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url); const res = (b, s = 200) => new Response(b === undefined ? '' : JSON.stringify(b), { status: s });
    if (u.host === 'api.github.com') { const v = gh[u.pathname]; return typeof v === 'number' ? res({ message: 'nein' }, v) : v ? res(v) : res({}, 404); }
    if (u.pathname === '/auth/v1/user') return res({ id: 'u1' });
    if (u.pathname.endsWith('svc_rate_limit')) return res(true);
    if (u.pathname.endsWith('svc_read_secret')) return res('token');
    const table = u.pathname.split('/').pop();
    if ((init.method || 'GET') === 'GET') return res(table === 'items' && !u.search.includes('github_pr') ? [] : db[table]);
    writes.push({ table, method: init.method, search: u.search, auth: init.headers.authorization, body: JSON.parse(init.body) });
    return res(undefined, 201);
  };
  const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
  try {
    const r = await handler(new Request('https://x.test', { method: 'POST', headers: { authorization: 'Bearer jwt' }, body: JSON.stringify({ today: midnight.toISOString() }) }));
    const out = await r.json();
    assert.equal(r.status, 200, JSON.stringify(out));
    assert.deepEqual([out.repos, out.pr_new, out.pr_closed, out.ci_denied], [2, 1, 1, true]);
    const [app, leer] = writes.find((w) => w.table === 'github_repos').body;
    assert.deepEqual([app.open_prs, app.draft_prs, app.open_issues, app.facts.readme, app.language, app.ci_status], [1, 1, 2, true, 'Python', null]);
    assert.deepEqual(Object.keys(app).sort(), Object.keys(leer).sort()); // PostgREST verlangt gleiche Spalten in allen Zeilen
    assert.ok(!('hidden' in app), 'hidden gehört dem Nutzer');
    const created = writes.find((w) => w.table === 'items' && w.method === 'POST');
    assert.equal(created.auth, 'Bearer jwt'); // im Namen des Nutzers, RLS greift
    assert.deepEqual([created.body[0].github_pr, created.body[0].project_id, created.body[0].due_at], ['o/app#7', 'p1', midnight.toISOString()]);
    const closed = writes.find((w) => w.table === 'items' && w.method === 'PATCH');
    assert.match(decodeURIComponent(closed.search), /id=in\.\(alt\)&done=eq\.false/); assert.equal(closed.body.done, true);
  } finally { globalThis.fetch = orig; delete globalThis.Deno; }
});

test('github-sync: ältere Angaben neu einlesen und engines.node aus package.json lesen', async () => {
  const handler = await loadHandler();
  const pushed = '2026-12-24T08:00:00Z';
  const gh = {
    '/user/repos': [{ full_name: 'o/web', pushed_at: pushed, default_branch: 'main', language: 'JavaScript', has_issues: true, open_issues_count: 0 }],
    '/repos/o/web/git/trees/main': { tree: [{ type: 'blob', path: 'package.json' }] },
    '/repos/o/web/contents/package.json': { type: 'file', sha: 's', content: Buffer.from('{"engines":{"node":">=22"}}').toString('base64') },
    '/repos/o/web/branches': [{ name: 'main' }, { name: 'alt' }],
    '/repos/o/web/rules/branches/main': [{ type: 'pull_request' }],
    '/repos/o/web/dependabot/alerts': [{ security_advisory: { severity: 'critical' } }],
  };
  let rows;
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url); const res = (b, s = 200) => new Response(b === undefined ? '' : JSON.stringify(b), { status: s });
    if (u.host === 'api.github.com') return gh[u.pathname] ? res(gh[u.pathname]) : res({}, 404);
    if (u.pathname === '/auth/v1/user') return res({ id: 'u1' });
    if (u.pathname.endsWith('svc_rate_limit')) return res(true);
    if (u.pathname.endsWith('svc_read_secret')) return res('token');
    const table = u.pathname.split('/').pop();
    if ((init.method || 'GET') === 'GET') return res(table === 'github_repos' ? [{ full_name: 'o/web', facts: { readme: false }, facts_pushed_at: pushed }] : []);
    if (table === 'github_repos') rows = JSON.parse(init.body);
    return res(undefined, 201);
  };
  try {
    const r = await handler(new Request('https://x.test', { method: 'POST', headers: { authorization: 'Bearer jwt' }, body: '{}' }));
    assert.equal(r.status, 200);
    assert.deepEqual([rows[0].facts.v, rows[0].facts.node, rows[0].facts.node_version, rows[0].facts.node_lock], [4, true, true, false]);
    const live = rows[0].facts.live; // laufende Angaben bei jedem Abgleich, auch ohne neuen Push
    assert.deepEqual([live.protection, live.branches.n, live.alerts.critical, live.workflows], ['protected', 1, 1, []]);
  } finally { globalThis.fetch = orig; delete globalThis.Deno; }
});
