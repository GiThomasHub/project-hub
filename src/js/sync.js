// Offline-first Sync: lokale Änderungen in eine Outbox, Push (idempotent per UUID), Pull per server_ts-Cursor.
import { nowIso } from './util.js';
import { TABLES } from './store.js';

const PUSH_ORDER = ['projects', 'project_groups', 'project_goals', 'items', 'attachments'];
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

  // Früher abgelehnte Änderungen wurden aus der Outbox gestrichen und nur protokolliert: einmalig wieder einreihen.
  async function requeueLegacy() {
    const log = (await store.metaGet('sync_errors')) || [];
    if (!log.length) return;
    const queued = new Set((await store.outboxAll()).map((e) => `${e.table}:${e.id}`));
    for (const f of log) {
      if (queued.has(`${f.table}:${f.id}`)) continue;
      const row = await store.get(f.table, f.id);
      if (row) await store.outboxUpsert(f.table, row);
    }
    await store.metaSet('sync_errors', []);
  }

  // Abgelehnte Änderungen bleiben in der Outbox (mit Fehlertext) und werden bei jedem Durchgang erneut versucht.
  async function push() {
    await requeueLegacy();
    const entries = (await store.outboxAll()).sort((a, b) => PUSH_ORDER.indexOf(a.table) - PUSH_ORDER.indexOf(b.table) || a.seq - b.seq);
    for (const e of entries) {
      const res = await api.upsert(e.table, [stripLocal(e.row)]);
      if (res.ok) { await store.outboxRemove(e.seq, e.row); continue; }
      if (isTemporary(res)) throw new SyncPause(res);
      await store.outboxFail(e.seq, { status: res.status, at: nowIso(), msg: String(res.message || '').slice(0, 200) });
    }
  }

  // Scheitert eine Tabelle dauerhaft, werden die übrigen trotzdem geladen.
  async function pull() {
    let failed = null;
    for (const table of TABLES) {
      let cursor = (await store.metaGet(`cursor:${table}`)) || null;
      for (;;) {
        const res = await api.pull(table, cursor, PAGE);
        if (!res.ok) {
          if (isTemporary(res)) throw new SyncPause(res);
          failed ||= { table, status: res.status };
          break;
        }
        const rows = res.rows;
        // Erst nach der Antwort lesen: was während des Ladens gespeichert wurde, darf nicht überschrieben werden
        const pending = new Map((await store.outboxAll()).map((e) => [`${e.table}:${e.id}`, e.row]));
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
    return failed;
  }

  async function failedEntries() { return (await store.outboxAll()).filter((e) => e.error); }

  // Abgelehnte Änderung aufgeben. Cursor zurücksetzen, damit der Serverstand neu geladen wird.
  async function discard(seq) {
    const e = (await store.outboxAll()).find((x) => x.seq === seq);
    if (!e) return;
    await store.outboxRemove(seq);
    await store.metaSet(`cursor:${e.table}`, null);
  }

  async function runOnce() {
    onStatus({ state: 'syncing' });
    try {
      await push();
      const pullError = await pull();
      const rejected = (await failedEntries()).length;
      if (pullError) onStatus({ state: 'error', ...pullError });
      else if (rejected) onStatus({ state: 'rejected', count: rejected });
      else {
        await store.metaSet('last_sync', nowIso());
        onStatus({ state: 'ok', at: nowIso() });
      }
    } catch (e) {
      if (e instanceof SyncPause) {
        const { status, network } = e.res;
        onStatus({ state: status === 401 ? 'auth' : network ? 'offline' : 'server', status });
      } else { onStatus({ state: 'error', message: e?.message }); throw e; }
    }
  }

  // Läuft bereits ein Durchgang, wird genau ein weiterer nachgeschoben (Änderungen während des Laufs gehen nicht verloren).
  function sync() {
    if (running) { again = true; return running; }
    running = (async () => { do { again = false; await runOnce(); } while (again); })().finally(() => { running = null; });
    return running;
  }

  async function pendingCount() { return (await store.outboxAll()).length; }
  return { mutate, sync, push, pull, pendingCount, failedEntries, discard };
}

// Vorübergehend = später unverändert erneut versuchen und den Durchgang abbrechen.
const isTemporary = (res) => res.network || res.status === 401 || res.status === 429 || res.status >= 500;

class SyncPause extends Error { constructor(res) { super('sync pausiert'); this.res = res; } }

// Nur Spalten senden, die in der DB existieren (keine lokalen Hilfsfelder mit "_")
function stripLocal(row) {
  const o = {};
  for (const [k, v] of Object.entries(row)) if (!k.startsWith('_')) o[k] = v;
  return o;
}
