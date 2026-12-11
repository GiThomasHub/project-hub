// Offline-first Sync: lokale Änderungen in eine Outbox, Push (idempotent per UUID), Pull per server_ts-Cursor.
import { nowIso } from './util.js';
import { TABLES } from './store.js';

const PUSH_ORDER = ['projects', 'project_groups', 'items', 'attachments'];
const PAGE = 500;

export function createSync({ store, api, onChange = () => {}, onStatus = () => {} }) {
  let running = null;
  let again = false;

  // Lokal speichern + in die Outbox. Der Aufrufer liefert die geänderten Felder.
  async function mutate(table, patch) {
    const prev = patch.id ? await store.get(table, patch.id) : undefined;
    const row = { ...(prev || {}), ...patch, updated_at: nowIso() };
    await store.put(table, row);
    await store.outboxUpsert(table, row);
    onChange(table, row);
    queueMicrotask(() => sync().catch(() => {}));
    return row;
  }

  async function push() {
    const entries = (await store.outboxAll()).sort((a, b) => PUSH_ORDER.indexOf(a.table) - PUSH_ORDER.indexOf(b.table) || a.seq - b.seq);
    for (const e of entries) {
      const res = await api.upsert(e.table, [stripLocal(e.row)]);
      if (res.ok) { await store.outboxRemove(e.seq, e.row); continue; }
      if (res.status === 401 || res.status === 429 || res.status >= 500 || res.network) throw new SyncPause(res);
      if (res.status === 409) { // Fremdschlüssel evtl. noch nicht angekommen: wenige Wiederholungen, dann aufgeben
        const k = `tries:${e.table}:${e.id}`;
        const n = ((await store.metaGet(k)) || 0) + 1;
        await store.metaSet(k, n);
        if (n < 5) throw new SyncPause(res);
      }
      // Dauerhaft abgelehnt (z. B. Check-Constraint): nicht ewig blockieren, aber sichtbar merken
      const errs = (await store.metaGet('sync_errors')) || [];
      errs.push({ table: e.table, id: e.id, status: res.status, at: nowIso(), msg: String(res.message || '').slice(0, 200) });
      await store.metaSet('sync_errors', errs.slice(-20));
      await store.outboxRemove(e.seq);
    }
  }

  async function pull() {
    const pending = new Map((await store.outboxAll()).map((e) => [`${e.table}:${e.id}`, e.row]));
    for (const table of TABLES) {
      let cursor = (await store.metaGet(`cursor:${table}`)) || null;
      for (;;) {
        const res = await api.pull(table, cursor, PAGE);
        if (!res.ok) throw new SyncPause(res);
        const rows = res.rows;
        const merged = [];
        for (const r of rows) {
          const local = pending.get(`${table}:${r.id}`);
          if (local && local.updated_at > r.updated_at) continue; // lokale, noch nicht gesendete Änderung gewinnt
          merged.push(r);
        }
        if (merged.length) { await store.bulkPut(table, merged); onChange(table, null); }
        if (!rows.length) break;
        const next = rows[rows.length - 1].server_ts;
        const stuck = next === cursor;
        cursor = next;
        await store.metaSet(`cursor:${table}`, cursor);
        if (rows.length < PAGE || stuck) break;
      }
    }
  }

  async function runOnce() {
    onStatus({ state: 'syncing' });
    try {
      await push(); await pull();
      await store.metaSet('last_sync', nowIso());
      onStatus({ state: 'ok', at: nowIso() });
    } catch (e) {
      if (e instanceof SyncPause) onStatus({ state: e.res.status === 401 ? 'auth' : 'offline', status: e.res.status });
      else { onStatus({ state: 'error', message: e?.message }); throw e; }
    }
  }

  // Läuft bereits ein Durchgang, wird genau ein weiterer nachgeschoben (Änderungen während des Laufs gehen nicht verloren).
  function sync() {
    if (running) { again = true; return running; }
    running = (async () => { do { again = false; await runOnce(); } while (again); })().finally(() => { running = null; });
    return running;
  }

  async function pendingCount() { return (await store.outboxAll()).length; }
  return { mutate, sync, push, pull, pendingCount };
}

class SyncPause extends Error { constructor(res) { super('sync pausiert'); this.res = res; } }

// Nur Spalten senden, die in der DB existieren (keine lokalen Hilfsfelder mit "_")
function stripLocal(row) {
  const o = {};
  for (const [k, v] of Object.entries(row)) if (!k.startsWith('_')) o[k] = v;
  return o;
}
