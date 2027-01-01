// Hub-Connector: führt die Edge Function mcp gegen eine kleine Nachbildung der Datenbank aus.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { zurichParts, zurichToIso, addDaysTo } from '../supabase/functions/_shared/zurich.js';
import { sha256Hex, mcpDb, TOKEN_RE } from '../supabase/functions/_shared/mcp_db.js';
import { TOOLS } from '../supabase/functions/_shared/mcp_tools.js';

const A = '00000000-0000-4000-8000-0000000000a1'; const B = '00000000-0000-4000-8000-0000000000b2';
const TOKEN = `phub_${'A'.repeat(43)}`;
const pid = (n) => `10000000-0000-4000-8000-00000000000${n}`;
let db; let handler; let log; let limits; const origFetch = globalThis.fetch;

function reset() {
  log = []; limits = {};
  const p = (id, name, extra = {}) => ({ id, user_id: A, name, description: '', status: 'active', links: [], is_secret: false, llm_optout: false, deleted_at: null, updated_at: '2026-12-01T00:00:00+00:00', ...extra });
  const i = (id, title, extra = {}) => ({ id, user_id: A, kind: 'todo', title, body: '', done: false, due_at: null, due_has_time: false, priority: 0, project_id: null, deleted_at: null, ...extra });
  const day = (n, t) => zurichToIso(addDaysTo(zurichParts(new Date()).date, n), t);
  db = {
    mcp_tokens: [],
    projects: [p(pid(1), 'Hub'), p(pid(2), 'Garten'), p(pid(3), 'Tresor', { is_secret: true }), p(pid(4), 'Mandat', { llm_optout: true }), p(pid(5), 'Alt', { status: 'archived' }), p(pid(6), 'Fremdprojekt', { user_id: B })],
    items: [i('t1', 'Heute', { due_at: day(0), project_id: pid(1) }), i('t2', 'Gestern', { due_at: day(-1) }), i('t3', 'In drei Tagen', { due_at: day(3, '17:30'), due_has_time: true }), i('t4', 'Ohne Datum'),
      i('g1', 'GEHEIM', { due_at: day(0), project_id: pid(3) }), i('g2', 'GESPERRT', { due_at: day(0), project_id: pid(4) }), i('g3', 'ARCHIV', { due_at: day(0), project_id: pid(5) }), i('b1', 'FREMD', { user_id: B, due_at: day(0) })],
  };
}

// Nur was der Connector braucht: eq/is-Filter, INSERT, PATCH
async function fakeRest(url, init = {}) {
  const u = new URL(url); const res = (b, s = 200) => new Response(b === undefined ? '' : JSON.stringify(b), { status: s });
  assert.equal(u.host, 'sb.test');
  if (u.pathname.endsWith('/svc_rate_limit')) { const b = JSON.parse(init.body); limits[b.p_bucket] = (limits[b.p_bucket] || 0) + 1; return res(limits[b.p_bucket] <= b.p_max); }
  const table = u.pathname.split('/').pop(); const method = init.method || 'GET';
  log.push({ table, method, search: u.search });
  if (method === 'POST') { db[table].push({ deleted_at: null, ...JSON.parse(init.body) }); return res(undefined, 201); }
  const rows = db[table].filter((r) => [...u.searchParams].every(([k, v]) => (v.startsWith('eq.') ? String(r[k]) === v.slice(3) : v === 'is.null' ? r[k] == null : true)));
  if (method === 'PATCH') { rows.forEach((r) => Object.assign(r, JSON.parse(init.body))); return res(rows); }
  return res(rows);
}

before(async () => {
  globalThis.Deno = { env: { toObject: () => ({ SUPABASE_URL: 'https://sb.test', SUPABASE_SERVICE_ROLE_KEY: 'svc' }) }, serve: (h) => { handler = h; } };
  const dir = new URL('../supabase/functions/mcp/', import.meta.url);
  const code = stripTypeScriptTypes(fs.readFileSync(new URL('index.ts', dir), 'utf8'), { mode: 'strip' }).replace(/from '(\.\.[^']+)'/g, (_, p) => `from '${new URL(p, dir).href}'`);
  await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  globalThis.fetch = fakeRest;
});
after(() => { globalThis.fetch = origFetch; delete globalThis.Deno; });

async function setup() { reset(); db.mcp_tokens.push({ id: 'k1', user_id: A, token_hash: await sha256Hex(TOKEN) }); }
async function post(body, { token = TOKEN, headers = {}, method = 'POST' } = {}) {
  const r = await handler(new Request('https://sb.test/functions/v1/mcp', { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined }));
  const t = await r.text();
  return { status: r.status, body: t ? JSON.parse(t) : null, headers: r.headers };
}
const call = async (name, args) => {
  const r = await post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  const c = r.body.result; return { error: c.isError ? c.content[0].text : null, out: c.isError ? null : JSON.parse(c.content[0].text) };
};

test('Ohne gültigen Schlüssel kein Zugriff, auch nicht auf die Werkzeugliste', async () => {
  await setup();
  const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
  for (const token of [null, 'x', `phub_${'B'.repeat(43)}`, `phub_${'A'.repeat(42)}`, `${TOKEN}'or'1'='1`]) assert.equal((await post(list, { token })).status, 401, String(token));
  assert.ok(!log.some((l) => l.table !== 'mcp_tokens'));
  db.mcp_tokens = []; assert.equal((await post(list)).status, 401, 'entzogener Schlüssel');
});

test('Fremde Herkunft, falsche Methode, zu grosse und kaputte Anfragen werden abgelehnt', async () => {
  await setup();
  const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
  assert.equal((await post(ping, { headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await post(ping, { headers: { origin: 'https://claude.ai' } })).status, 200);
  assert.equal((await post(null, { method: 'GET' })).status, 405);
  assert.equal((await post(`"${'x'.repeat(100001)}"`)).status, 413);
  assert.equal((await post('{')).status, 400);
  assert.equal((await post([ping])).status, 400);
});

test('Ältere Clients: initialize, initialized, tools/list', async () => {
  await setup();
  const r = await post({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {} } });
  assert.equal(r.body.result.protocolVersion, '2025-06-18');
  assert.equal((await post({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '1999-01-01' } })).body.result.protocolVersion, '2025-11-25');
  const n = await post({ jsonrpc: '2.0', method: 'notifications/initialized' }); assert.equal(n.status, 202); assert.equal(n.body, null);
  const t = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { headers: { 'mcp-protocol-version': '2025-06-18' } });
  assert.deepEqual(t.body.result.tools.map((x) => x.name), TOOLS.map((x) => x.name));
  assert.equal(t.body.result.resultType, undefined);
});

test('Aktuelle Fassung 2026-07-28: Version pro Anfrage, discover, Kopfzeilen müssen passen', async () => {
  await setup();
  const meta = (v = '2026-07-28') => ({ _meta: { 'io.modelcontextprotocol/protocolVersion': v, 'io.modelcontextprotocol/clientCapabilities': {} } });
  const h = (method, extra = {}) => ({ headers: { 'mcp-protocol-version': '2026-07-28', 'mcp-method': method, ...extra } });
  const d = await post({ jsonrpc: '2.0', id: 'd', method: 'server/discover', params: meta() }, h('server/discover'));
  assert.equal(d.body.result.resultType, 'complete'); assert.ok(d.body.result.supportedVersions.includes('2026-07-28')); assert.equal(d.body.result.cacheScope, 'private');
  const l = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: meta() }, h('tools/list')); assert.ok(l.body.result.ttlMs > 0);
  const req = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_projects', arguments: {}, ...meta() } };
  assert.equal((await post(req, h('tools/call', { 'mcp-name': 'list_projects' }))).body.result.isError, false);
  for (const bad of [h('tools/list', { 'mcp-name': 'list_projects' }), h('tools/call'), h('tools/call', { 'mcp-name': 'create_todo' })]) { const r = await post(req, bad); assert.equal(r.status, 400); assert.equal(r.body.error.code, -32020); }
  const v = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: meta('2030-01-01') }, { headers: { 'mcp-protocol-version': '2030-01-01', 'mcp-method': 'tools/list' } });
  assert.equal(v.status, 400); assert.equal(v.body.error.code, -32022); assert.ok(v.body.error.data.supported.length);
  assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'items/delete', params: meta() }, h('items/delete'))).status, 404);
});

test('Lesen: heute und überfällig; geheime, gesperrte, archivierte und fremde Einträge kommen nirgends vor', async () => {
  await setup();
  assert.deepEqual((await call('list_todos', { filter: 'today' })).out.todos.map((t) => t.title), ['Gestern', 'Heute']);
  assert.deepEqual((await call('list_todos', { filter: 'overdue' })).out.todos.map((t) => t.title), ['Gestern']);
  const week = (await call('list_todos', { filter: 'week' })).out.todos; assert.equal(week.at(-1).due_time, '17:30');
  const all = JSON.stringify([(await call('list_todos', {})).out, (await call('list_projects', {})).out, (await call('get_project', { project: 'Hub' })).out]);
  for (const leak of ['GEHEIM', 'GESPERRT', 'ARCHIV', 'FREMD', 'Tresor', 'Mandat', 'Fremdprojekt']) assert.ok(!all.includes(leak), leak);
  assert.match((await call('get_project', { project: 'Tresor' })).error, /nicht gefunden/);
  assert.match((await call('list_todos', { project: pid(6) })).error, /nicht gefunden/);
  assert.ok(log.filter((l) => l.table !== 'mcp_tokens').every((l) => l.search.includes(`user_id=eq.${A}`)), 'Abfrage ohne Benutzerfilter');
});

test('Anlegen: Todo mit Schweizer Zeit, Projekt, Chat-Link und Markierung; Besitzer ist immer der Benutzer', async () => {
  await setup();
  const r = await call('create_todo', { title: 'Offerte\nsenden', project: 'gar', due_date: '2027-07-01', due_time: '17:30', priority: 'urgent', details: 'Text', chat_url: 'https://claude.ai/chat/a(1)' });
  assert.equal(r.error, null);
  const row = db.items.at(-1);
  assert.deepEqual([row.title, row.project_id, row.due_at, row.due_has_time, row.priority, row.created_by, row.user_id, row.kind], ['Offerte senden', pid(2), '2027-07-01T15:30:00.000Z', true, 2, 'claude', A, 'todo']);
  assert.ok(row.body.startsWith('Text\n\n[Chat](https://claude.ai/chat/'));
  await call('create_note', { title: 'N', text: 'Inhalt' }); assert.deepEqual([db.items.at(-1).kind, db.items.at(-1).due_at, db.items.at(-1).project_id], ['note', null, null]);
});

test('Ungültige Eingaben schreiben nichts', async () => {
  await setup(); const n = db.items.length;
  const bad = [{}, { title: ' ' }, { title: 5 }, { title: 'x', user_id: B }, { title: 'x', project: 'Tresor' }, { title: 'x', project: pid(6) }, { title: 'x', due_date: '2027-02-31' }, { title: 'x', due_time: '10:00' }, { title: 'x', due_date: '2027-02-01', due_time: '25:00' },
    { title: 'x', chat_url: 'javascript:alert(1)' }, { title: 'x', priority: 'max' }, { title: 'x'.repeat(501) }, { title: 'x', __proto__x: 'y' }, [], 'x'];
  for (const a of bad) assert.ok((await call('create_todo', a)).error, JSON.stringify(a).slice(0, 60));
  assert.equal(db.items.length, n);
  assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'delete_todo', arguments: { id: 't1' } } })).body.error.code, -32602);
});

test('Projekt-Link: ergänzen, nicht doppelt, nicht über eine gleichzeitige Änderung schreiben', async () => {
  await setup(); const p = db.projects[0];
  p.links = [{ url: 'https://a.ch/', title: 'A' }];
  assert.equal((await call('add_project_link', { project: 'Hub', url: 'https://claude.ai/chat/1', title: 'Chat' })).out.added, true);
  assert.deepEqual(p.links.map((l) => l.url), ['https://a.ch/', 'https://claude.ai/chat/1']);
  assert.equal((await call('add_project_link', { project: 'Hub', url: 'https://claude.ai/chat/1' })).out.added, false);
  assert.match((await call('add_project_link', { project: 'Hub', url: 'http://a.ch' })).error, /https/);
  const m = mcpDb({ SUPABASE_URL: 'https://sb.test' }, A);
  assert.equal(await m.patchProject({ ...p, updated_at: '2020-01-01T00:00:00+00:00' }, { links: [] }), false); assert.equal(p.links.length, 2);
});

test('Grenze für neue Einträge und keine Interna in Fehlern', async () => {
  await setup(); limits['mcp-write'] = 60; const n = db.items.length;
  assert.match((await call('create_todo', { title: 'x' })).error, /Zu viele/); assert.equal(db.items.length, n);
  limits.mcp = 600; assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping' })).status, 429);
  await setup(); db.items = null; const err = console.error; console.error = () => {};
  try { assert.equal((await call('list_todos', {})).error, 'Interner Fehler im Project Hub'); } finally { console.error = err; }
});

test('Werkzeuge: kein Löschen, Lesen als lesend markiert, Schema ohne Zusatzfelder', () => {
  assert.ok(!TOOLS.some((t) => /delete|remove|update|complete/.test(t.name)));
  for (const t of TOOLS) { assert.equal(t.inputSchema.additionalProperties, false); assert.equal(t.annotations.readOnlyHint, /^(list|get)_/.test(t.name)); assert.equal(t.annotations.destructiveHint, false); }
});

test('Schweizer Zeit: Winter, Sommer, Umstellung', () => {
  assert.equal(zurichToIso('2026-12-24'), '2026-12-23T23:00:00.000Z');
  assert.equal(zurichToIso('2026-07-01', '08:15'), '2026-07-01T06:15:00.000Z');
  assert.equal(zurichToIso('2027-03-28'), '2027-03-27T23:00:00.000Z'); assert.equal(zurichToIso('2027-03-28', '12:00'), '2027-03-28T10:00:00.000Z');
  assert.equal(zurichToIso('2027-10-31', '12:00'), '2027-10-31T11:00:00.000Z');
  assert.equal(zurichToIso('2027-02-29'), null); assert.equal(zurichToIso('x'), null);
});

test('Schlüssel aus der App passt zum Format und Hash des Servers', async () => {
  const src = fs.readFileSync(new URL('../src/js/views/connector.js', import.meta.url), 'utf8').replace(/^import .*$/gm, '');
  const m = await import(`data:text/javascript;base64,${Buffer.from(src).toString('base64')}`);
  const t = m.newToken(); assert.match(t, TOKEN_RE); assert.notEqual(t, m.newToken());
  assert.match(m.newToken(new Uint8Array(32).fill(255)), TOKEN_RE);
  assert.equal(await m.hashToken(t), await sha256Hex(t));
});

test('Code-Snippet: anlegen mit Kategorie, nichts doppelt, keine Keys, nicht in gesperrte Projekte', async () => {
  await setup(); const p = db.projects[0];
  const first = await call('add_code_snippet', { project: 'Hub', title: ' Deploy ', code: '\r\n  supabase functions deploy mcp\r\n\n', info: 'Nach dem Merge', category: 'Deployment' });
  assert.deepEqual([first.error, first.out.added, first.out.category], [null, true, 'Deployment']);
  assert.equal(p.show_snippets, true);
  assert.deepEqual([p.snippets[0].title, p.snippets[0].code, p.snippets[0].category], ['Deploy', '  supabase functions deploy mcp', p.snippet_categories[0].id]);
  assert.equal((await call('add_code_snippet', { project: 'Hub', title: 'deploy', code: 'anders' })).out.added, false);
  assert.equal((await call('add_code_snippet', { project: 'Hub', title: 'anders', code: '  supabase functions deploy mcp' })).out.added, false);
  await call('add_code_snippet', { project: 'Hub', title: 'Pull', code: 'git pull', category: 'deployment' });
  await call('add_code_snippet', { project: 'Hub', title: 'Status', code: 'git status' });
  assert.deepEqual([p.snippet_categories.length, p.snippets.length, p.snippets[1].category === p.snippets[0].category, p.snippets[2].category], [1, 3, true, '']);
  const seen = (await call('get_project', { project: 'Hub' })).out;
  assert.deepEqual([seen.code_snippet_categories, seen.code_snippets[0]], [['Deployment'], { title: 'Deploy', category: 'Deployment' }]);
  // Fake-Schlüssel erst zur Laufzeit zusammensetzen, damit der Secret-Check der CI nicht anschlägt
  for (const secret of [`sk-ant-${'a'.repeat(30)}`, `ghp_${'b'.repeat(36)}`, ['sb', 'secret', 'c'.repeat(20)].join('_'), TOKEN]) assert.match((await call('add_code_snippet', { project: 'Hub', title: 'x', code: `export K=${secret}` })).error, /Platzhalter/);
  for (const project of ['Tresor', 'Mandat', 'Alt', pid(6)]) assert.match((await call('add_code_snippet', { project, title: 'x', code: 'x' })).error, /nicht gefunden/);
  assert.equal(p.snippets.length, 3);
  p.snippets = Array.from({ length: 50 }, (_, n) => ({ id: String(n), title: `t${n}`, code: `c${n}` }));
  assert.match((await call('add_code_snippet', { project: 'Hub', title: 'zu viel', code: 'z' })).error, /50 Snippets/);
});
