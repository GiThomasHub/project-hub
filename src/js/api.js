// Schlanker Supabase-Client (Auth per E-Mail-Link, REST, Storage, Edge Functions) ohne Abhängigkeiten.
const SESSION_KEY = 'ph.session';

export function createApi({ url, key, storage = globalThis.localStorage, fetchFn = (...a) => globalThis.fetch(...a), now = () => Date.now() }) {
  let session = load();
  let refreshing = null;

  function load() { try { return JSON.parse(storage.getItem(SESSION_KEY) || 'null'); } catch { return null; } }
  function save(s) { session = s; try { s ? storage.setItem(SESSION_KEY, JSON.stringify(s)) : storage.removeItem(SESSION_KEY); } catch { /* Speicher gesperrt */ } }

  const baseHeaders = () => ({ apikey: key });

  // Rückkehr vom E-Mail-Link: #access_token=…&refresh_token=… oder #error_description=…
  function handleRedirect(hash) {
    const h = String(hash || '').replace(/^#\/?/, '');
    if (!/access_token=|error_description=/.test(h)) return { handled: false };
    const p = new URLSearchParams(h);
    if (p.get('error_description')) return { handled: true, error: p.get('error_description').replace(/\+/g, ' ') };
    const at = p.get('access_token'); const rt = p.get('refresh_token');
    if (!at || !rt) return { handled: true, error: 'Anmeldelink unvollständig' };
    save({ access_token: at, refresh_token: rt, expires_at: now() + (+p.get('expires_in') || 3600) * 1000, user: decodeUser(at) });
    return { handled: true };
  }

  function decodeUser(jwt) {
    try {
      const b = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const j = JSON.parse(decodeURIComponent(escape(atob(b))));
      return { id: j.sub, email: j.email };
    } catch { return null; }
  }

  async function signInWithOtp(email, redirectTo) {
    const q = redirectTo ? `?redirect_to=${encodeURIComponent(redirectTo)}` : '';
    // create_user:false → nur eingeladene (bereits angelegte) Adressen erhalten einen Link
    const r = await fetchFn(`${url}/auth/v1/otp${q}`, { method: 'POST', headers: { ...baseHeaders(), 'content-type': 'application/json' }, body: JSON.stringify({ email, create_user: false }) });
    if (r.ok) return { ok: true };
    const j = await r.json().catch(() => ({}));
    return { ok: false, status: r.status, message: j.msg || j.error_description || j.message || 'Anmeldung fehlgeschlagen' };
  }

  async function refresh() {
    if (!session?.refresh_token) return false;
    refreshing ||= (async () => {
      try {
        const r = await fetchFn(`${url}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', headers: { ...baseHeaders(), 'content-type': 'application/json' }, body: JSON.stringify({ refresh_token: session.refresh_token }) });
        if (!r.ok) { if (r.status === 400 || r.status === 401) save(null); return false; }
        const j = await r.json();
        save({ access_token: j.access_token, refresh_token: j.refresh_token, expires_at: now() + (j.expires_in || 3600) * 1000, user: decodeUser(j.access_token) });
        return true;
      } catch { return false; } finally { refreshing = null; }
    })();
    return refreshing;
  }

  async function token() {
    if (!session) return null;
    if (session.expires_at - now() < 60000) await refresh();
    return session?.access_token || null;
  }

  async function authed(path, init = {}, retry = true) {
    const t = await token();
    if (!t) return { status: 401, ok: false, json: async () => ({}), text: async () => '' };
    const r = await fetchFn(`${url}${path}`, { ...init, headers: { ...baseHeaders(), authorization: `Bearer ${t}`, ...(init.headers || {}) } });
    if (r.status === 401 && retry && (await refresh())) return authed(path, init, false);
    return r;
  }

  async function upsert(table, rows) {
    try {
      const r = await authed(`/rest/v1/${table}?on_conflict=id`, { method: 'POST', headers: { 'content-type': 'application/json', prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows) });
      if (r.ok) return { ok: true };
      const j = await r.json().catch(() => ({}));
      return { ok: false, status: r.status, message: j.message };
    } catch { return { ok: false, network: true, status: 0 }; }
  }

  async function pull(table, cursor, limit) {
    try {
      const f = cursor ? `&server_ts=gte.${encodeURIComponent(cursor)}` : '';
      const r = await authed(`/rest/v1/${table}?select=*&order=server_ts.asc&limit=${limit}${f}`);
      if (!r.ok) return { ok: false, status: r.status };
      return { ok: true, rows: await r.json() };
    } catch { return { ok: false, network: true, status: 0 }; }
  }

  // Fehlertext mit Servermeldung (z. B. fehlende Spalte nach ausstehender Migration)
  async function failText(r, prefix) {
    let m = '';
    try { m = String((await r.json())?.message || '').slice(0, 140); } catch { /* kein JSON */ }
    return `${prefix} (${r.status})${m ? `: ${m}` : ''}`;
  }

  async function select(path) {
    const r = await authed(`/rest/v1/${path}`);
    if (!r.ok) throw new Error(`Abfrage fehlgeschlagen (${r.status})`);
    return r.json();
  }
  async function patch(path, body) {
    const r = await authed(`/rest/v1/${path}`, { method: 'PATCH', headers: { 'content-type': 'application/json', prefer: 'return=minimal' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(await failText(r, 'Speichern fehlgeschlagen'));
  }
  async function insert(table, row) {
    const r = await authed(`/rest/v1/${table}`, { method: 'POST', headers: { 'content-type': 'application/json', prefer: 'return=minimal' }, body: JSON.stringify(row) });
    if (!r.ok) throw new Error(await failText(r, 'Speichern fehlgeschlagen'));
  }
  async function remove(path) {
    const r = await authed(`/rest/v1/${path}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
    if (!r.ok) throw new Error(await failText(r, 'Löschen fehlgeschlagen'));
  }
  async function upsertSingle(table, row, conflict) {
    const r = await authed(`/rest/v1/${table}?on_conflict=${conflict}`, { method: 'POST', headers: { 'content-type': 'application/json', prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(row) });
    if (!r.ok) throw new Error(await failText(r, 'Speichern fehlgeschlagen'));
  }

  async function fn(name, body) {
    const r = await authed(`/functions/v1/${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || `Fehler ${r.status}`); e.status = r.status; throw e; }
    return j;
  }

  async function upload(path, blob, mime) {
    const r = await authed(`/storage/v1/object/attachments/${path}`, { method: 'POST', headers: { 'content-type': mime, 'x-upsert': 'false', 'cache-control': 'max-age=3600' }, body: blob });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.message || `Upload fehlgeschlagen (${r.status})`); }
  }
  async function signedUrl(path, seconds = 300) {
    const r = await authed(`/storage/v1/object/sign/attachments/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ expiresIn: seconds }) });
    if (!r.ok) throw new Error('Link nicht verfügbar');
    const j = await r.json();
    return `${url}/storage/v1${j.signedURL}`;
  }
  async function removeFile(path) {
    await authed(`/storage/v1/object/attachments/${path}`, { method: 'DELETE' });
  }

  async function signOut() {
    try { await authed('/auth/v1/logout', { method: 'POST' }, false); } catch { /* offline: lokal trotzdem abmelden */ }
    save(null);
  }

  return {
    handleRedirect, signInWithOtp, signOut, upsert, pull, select, patch, upsertSingle, insert, remove, fn, upload, signedUrl, removeFile,
    get user() { return session?.user || null; },
    get signedIn() { return !!session; },
  };
}
