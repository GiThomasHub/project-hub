// Lokaler Speicher: IndexedDB im Browser, Memory-Variante für Tests. Gleiche Schnittstelle.
export const TABLES = ['projects', 'project_groups', 'items', 'attachments'];

export function memoryStore() {
  const t = { projects: new Map(), project_groups: new Map(), items: new Map(), attachments: new Map() };
  const meta = new Map();
  let outbox = []; let seq = 0;
  return {
    async getAll(table) { return [...t[table].values()]; },
    async get(table, id) { return t[table].get(id); },
    async put(table, row) { t[table].set(row.id, structuredClone(row)); },
    async bulkPut(table, rows) { for (const r of rows) t[table].set(r.id, structuredClone(r)); },
    async outboxAll() { return outbox.map((e) => structuredClone(e)); },
    async outboxUpsert(table, row) {
      const ex = outbox.find((e) => e.table === table && e.id === row.id);
      if (ex) ex.row = structuredClone(row); else outbox.push({ seq: ++seq, table, id: row.id, row: structuredClone(row) });
    },
    async outboxRemove(seqNo, expectedRow) {
      // nur entfernen, wenn zwischenzeitlich nicht erneut geändert wurde
      const e = outbox.find((x) => x.seq === seqNo);
      if (e && (!expectedRow || e.row.updated_at === expectedRow.updated_at)) outbox = outbox.filter((x) => x.seq !== seqNo);
    },
    async outboxFail(seqNo, error) {
      const e = outbox.find((x) => x.seq === seqNo);
      if (e) e.error = error;
    },
    async metaGet(k) { return meta.get(k); },
    async metaSet(k, v) { meta.set(k, v); },
    async clear() { for (const m of Object.values(t)) m.clear(); outbox = []; meta.clear(); },
  };
}

export function idbStore(name = 'project-hub') {
  let dbp;
  const open = () => dbp ||= new Promise((res, rej) => {
    const rq = indexedDB.open(name, 2);
    rq.onupgradeneeded = () => {
      const db = rq.result;
      // Stores, die mit v2 neu dazukamen (z. B. project_groups), fehlen bei Upgrade von v1 -- nur anlegen, was noch fehlt.
      for (const tb of TABLES) if (!db.objectStoreNames.contains(tb)) db.createObjectStore(tb, { keyPath: 'id' });
      if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true }).createIndex('key', ['table', 'id'], { unique: true });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
  const run = async (stores, mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const tx = db.transaction(stores, mode);
      let out;
      Promise.resolve(fn(tx)).then((v) => { out = v; }, rej);
      tx.oncomplete = () => res(out);
      tx.onerror = () => rej(tx.error);
      tx.onabort = () => rej(tx.error);
    });
  };
  const rq = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return {
    getAll: (table) => run([table], 'readonly', (tx) => rq(tx.objectStore(table).getAll())),
    get: (table, id) => run([table], 'readonly', (tx) => rq(tx.objectStore(table).get(id))),
    put: (table, row) => run([table], 'readwrite', (tx) => rq(tx.objectStore(table).put(row))),
    bulkPut: (table, rows) => run([table], 'readwrite', (tx) => { const s = tx.objectStore(table); rows.forEach((r) => s.put(r)); }),
    outboxAll: () => run(['outbox'], 'readonly', (tx) => rq(tx.objectStore('outbox').getAll())),
    outboxUpsert: (table, row) => run(['outbox'], 'readwrite', async (tx) => {
      const s = tx.objectStore('outbox');
      const ex = await rq(s.index('key').get([table, row.id]));
      if (ex) s.put({ ...ex, row }); else s.add({ table, id: row.id, row });
    }),
    outboxRemove: (seq, expectedRow) => run(['outbox'], 'readwrite', async (tx) => {
      const s = tx.objectStore('outbox');
      const e = await rq(s.get(seq));
      if (e && (!expectedRow || e.row.updated_at === expectedRow.updated_at)) s.delete(seq);
    }),
    outboxFail: (seq, error) => run(['outbox'], 'readwrite', async (tx) => {
      const s = tx.objectStore('outbox');
      const e = await rq(s.get(seq));
      if (e) s.put({ ...e, error });
    }),
    metaGet: (k) => run(['meta'], 'readonly', (tx) => rq(tx.objectStore('meta').get(k))),
    metaSet: (k, v) => run(['meta'], 'readwrite', (tx) => rq(tx.objectStore('meta').put(v, k))),
    clear: () => run([...TABLES, 'outbox', 'meta'], 'readwrite', (tx) => { [...TABLES, 'outbox', 'meta'].forEach((s) => tx.objectStore(s).clear()); }),
  };
}
