import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryStore } from '../src/js/store.js';
import { createSync } from '../src/js/sync.js';

// Fake-Server mit LWW und server_ts wie der DB-Trigger
function fakeServer() {
  const tables = { projects: new Map(), project_groups: new Map(), project_goals: new Map(), items: new Map(), attachments: new Map() };
  let clock = 0; let online = true; let reject = null;
  const ts = () => `2026-12-07T10:00:00.${String(++clock).padStart(6, '0')}+00:00`;
  const api = {
    async upsert(table, rows) {
      if (!online) return { ok: false, network: true, status: 0 };
      if (reject) return { ok: false, status: reject, message: 'abgelehnt' };
      for (const r of rows) {
        const old = tables[table].get(r.id);
        if (old && r.updated_at < old.updated_at) continue; // veraltet verworfen
        tables[table].set(r.id, { ...r, server_ts: ts() });
      }
      return { ok: true };
    },
    async pull(table, cursor, limit) {
      if (!online) return { ok: false, network: true, status: 0 };
      const rows = [...tables[table].values()].filter((r) => !cursor || r.server_ts >= cursor).sort((a, b) => (a.server_ts < b.server_ts ? -1 : 1)).slice(0, limit);
      return { ok: true, rows: structuredClone(rows) };
    },
  };
  return { api, tables, setOnline: (v) => { online = v; }, setReject: (v) => { reject = v; } };
}
const device = (server) => { const store = memoryStore(); return { store, sync: createSync({ store, api: server.api }) }; };
const ID1 = '11111111-1111-4111-8111-111111111111';

test('Offline erfassen, später senden, kein Duplikat nach Pull', async () => {
  const s = fakeServer(); const d = device(s);
  s.setOnline(false);
  await d.sync.mutate('items', { id: ID1, title: 'Offline-Todo', kind: 'todo', done: false });
  await d.sync.sync();
  assert.equal(await d.sync.pendingCount(), 1);
  s.setOnline(true);
  await d.sync.sync();
  assert.equal(await d.sync.pendingCount(), 0);
  assert.equal(s.tables.items.size, 1);
  assert.equal((await d.store.getAll('items')).length, 1);
});

test('Zwei Geräte: neuere Änderung gewinnt, veraltete wird verworfen und überschrieben', async () => {
  const s = fakeServer(); const a = device(s); const b = device(s);
  await a.sync.mutate('items', { id: ID1, title: 'v1', kind: 'todo' });
  await a.sync.sync(); await b.sync.sync();
  s.setOnline(false);
  await b.sync.mutate('items', { id: ID1, title: 'B-alt' });
  await new Promise((r) => setTimeout(r, 5));
  await a.sync.mutate('items', { id: ID1, title: 'A-neu' });
  s.setOnline(true);
  await a.sync.sync();
  // B hat seine Änderung früher gemacht (älteres updated_at) → serverseitig verworfen
  await b.sync.sync();
  assert.equal(s.tables.items.get(ID1).title, 'A-neu');
  assert.equal((await b.store.get('items', ID1)).title, 'A-neu');
});

test('Lokale unsendbare Änderung wird vom Pull nicht überschrieben', async () => {
  const s = fakeServer(); const a = device(s); const b = device(s);
  await a.sync.mutate('items', { id: ID1, title: 'start', kind: 'todo' }); await a.sync.sync(); await b.sync.sync();
  await new Promise((r) => setTimeout(r, 5));
  await a.sync.mutate('items', { id: ID1, title: 'A' }); await a.sync.sync();
  await new Promise((r) => setTimeout(r, 5));
  s.setOnline(false);
  await b.sync.mutate('items', { id: ID1, title: 'B-lokal-neuer' });
  s.setOnline(true);
  // Pull allein (ohne Push) darf die lokale, neuere Änderung nicht überschreiben
  await b.sync.pull();
  assert.equal((await b.store.get('items', ID1)).title, 'B-lokal-neuer');
  await b.sync.sync();
  assert.equal(s.tables.items.get(ID1).title, 'B-lokal-neuer');
});

test('Mehrere Änderungen an einer Zeile werden in der Outbox zusammengefasst', async () => {
  const s = fakeServer(); const d = device(s); s.setOnline(false);
  for (let i = 0; i < 5; i++) await d.sync.mutate('items', { id: ID1, title: `t${i}`, kind: 'todo' });
  assert.equal(await d.sync.pendingCount(), 1);
  assert.equal((await d.store.outboxAll())[0].row.title, 't4');
});

test('Reihenfolge: Projekt vor Item (Fremdschlüssel)', async () => {
  const s = fakeServer(); const d = device(s); s.setOnline(false);
  const calls = [];
  const orig = s.api.upsert; s.api.upsert = async (t, r) => { calls.push(t); return orig(t, r); };
  await d.sync.mutate('items', { id: ID1, project_id: '22222222-2222-4222-8222-222222222222', title: 'x', kind: 'todo' });
  await d.sync.mutate('projects', { id: '22222222-2222-4222-8222-222222222222', name: 'P' });
  s.setOnline(true); calls.length = 0; await d.sync.sync();
  assert.deepEqual(calls.slice(0, 2), ['projects', 'items']);
});

test('Abgelehnte Zeile bleibt erhalten, blockiert andere nicht und geht nach der Korrektur raus', async () => {
  const s = fakeServer(); const d = device(s); const states = [];
  const sync = createSync({ store: d.store, api: s.api, onStatus: (x) => states.push(x.state) });
  const orig = s.api.upsert;
  s.api.upsert = async (t, r) => (t === 'items' && r[0].id === ID1 ? { ok: false, status: 400, message: 'Spalte fehlt' } : orig(t, r));
  const ID2 = '33333333-3333-4333-8333-333333333333';
  await d.store.outboxUpsert('items', { id: ID1, title: 'abgelehnt', updated_at: '2026-01-01T00:00:00Z' });
  await d.store.outboxUpsert('items', { id: ID2, title: 'gut', updated_at: '2026-01-01T00:00:00Z' });
  await sync.sync();
  assert.ok(s.tables.items.has(ID2));
  assert.equal((await sync.failedEntries())[0].error.msg, 'Spalte fehlt');
  assert.equal(states.at(-1), 'rejected');
  s.api.upsert = orig; // Migration eingespielt
  await sync.sync();
  assert.equal(await sync.pendingCount(), 0);
  assert.ok(s.tables.items.has(ID1));
  assert.equal(states.at(-1), 'ok');
});

test('Altes Fehlerprotokoll: lokale Zeile wird nachgesendet, Protokoll geleert', async () => {
  const s = fakeServer(); const d = device(s);
  await d.store.put('items', { id: ID1, title: 'früher gestrichen', updated_at: '2026-01-01T00:00:00Z' });
  await d.store.metaSet('sync_errors', [{ table: 'items', id: ID1, status: 400 }, { table: 'items', id: ID1, status: 400 }]);
  await d.sync.sync();
  assert.equal(s.tables.items.get(ID1).title, 'früher gestrichen');
  assert.deepEqual(await d.store.metaGet('sync_errors'), []);
});

test('Fehlende Tabelle: übrige Tabellen werden trotzdem geladen, Status ist nicht "offline"', async () => {
  const s = fakeServer(); const d = device(s); const states = [];
  const orig = s.api.pull;
  s.api.pull = async (t, c, l) => (t === 'project_groups' ? { ok: false, status: 404 } : orig(t, c, l));
  s.tables.items.set(ID1, { id: ID1, title: 'vom Server', updated_at: '2026-01-01T00:00:00Z', server_ts: '2026-01-01T00:00:00Z' });
  await createSync({ store: d.store, api: s.api, onStatus: (x) => states.push(x) }).sync();
  assert.equal((await d.store.getAll('items')).length, 1);
  assert.deepEqual(states.at(-1), { state: 'error', table: 'project_groups', status: 404 });
});

test('Verworfene Änderung verlässt die Outbox', async () => {
  const s = fakeServer(); const d = device(s); s.setReject(400);
  await d.sync.mutate('items', { id: ID1, title: 'kaputt', kind: 'todo' });
  await d.sync.sync();
  await d.sync.discard((await d.sync.failedEntries())[0].seq);
  assert.equal(await d.sync.pendingCount(), 0);
});

test('Server-Fehler 500 und 401 pausieren, Outbox bleibt erhalten', async () => {
  const s = fakeServer(); const d = device(s);
  const states = [];
  const sync = createSync({ store: d.store, api: s.api, onStatus: (x) => states.push(x.state) });
  s.setReject(500);
  await d.store.outboxUpsert('items', { id: ID1, title: 'x', updated_at: '2026-01-01T00:00:00Z' });
  await sync.sync();
  assert.equal(await sync.pendingCount(), 1);
  assert.ok(states.includes('server'));
  s.setReject(null); s.setOnline(false);
  await sync.sync();
  assert.equal(states.at(-1), 'offline');
});

test('Pull paginiert über mehrere Seiten', async () => {
  const s = fakeServer(); const a = device(s); const b = device(s);
  for (let i = 0; i < 1200; i++) {
    const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    s.tables.items.set(id, { id, title: String(i), kind: 'todo', updated_at: '2026-12-07T09:00:00Z', server_ts: `2026-12-07T10:00:00.${String(i + 1).padStart(6, '0')}+00:00` });
  }
  await b.sync.sync();
  assert.equal((await b.store.getAll('items')).length, 1200);
});

test('409 (Fremdschlüssel) wird wiederholt, nicht sofort verworfen', async () => {
  const s = fakeServer(); const d = device(s);
  s.setReject(409);
  await d.store.outboxUpsert('items', { id: ID1, title: 'x', updated_at: '2026-01-01T00:00:00Z' });
  await d.sync.sync(); await d.sync.sync();
  assert.equal(await d.sync.pendingCount(), 1);
  s.setReject(null); await d.sync.sync();
  assert.equal(await d.sync.pendingCount(), 0);
});

test('Speichern während des Ladens: der ältere Serverstand überschreibt die neue Eingabe nicht', async () => {
  const s = fakeServer(); const d = device(s);
  await d.sync.mutate('projects', { id: ID1, name: 'alt' });
  await d.sync.sync();
  await new Promise((r) => setTimeout(r, 5)); // eigener Zeitstempel für die zweite Änderung
  const pull = s.api.pull;
  let during = null;
  s.api.pull = async (table, cursor, limit) => {
    const res = await pull(table, cursor, limit);
    if (table === 'projects' && !during) {
      during = d.sync.mutate('projects', { id: ID1, name: 'neu' }); // Antwort ist unterwegs, noch mit dem alten Stand
      await during;
      assert.equal((await d.store.get('projects', ID1)).name, 'neu');
    }
    return res;
  };
  const seen = [];
  const put = d.store.bulkPut;
  d.store.bulkPut = async (table, rows) => { seen.push(...rows.map((r) => r.name)); return put.call(d.store, table, rows); };
  await d.sync.sync();
  assert.equal(seen[0] === 'alt', false, 'alter Stand darf nicht über die neue Eingabe geschrieben werden');
  assert.equal((await d.store.get('projects', ID1)).name, 'neu');
});
