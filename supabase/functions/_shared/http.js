// Gemeinsame Helfer für Edge Functions (Deno). Keine Secrets im Code: alles aus der Umgebung.
export function corsHeaders(env, req) {
  const allowed = (env.ALLOWED_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
  const origin = req.headers.get('origin') || '';
  const ok = allowed.includes(origin);
  return {
    'access-control-allow-origin': ok ? origin : (allowed[0] || 'null'),
    'access-control-allow-headers': 'authorization, apikey, content-type',
    'access-control-allow-methods': 'POST, OPTIONS',
    vary: 'origin',
  };
}

export function json(env, req, status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(env, req), 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

// Nutzer anhand des JWT bestimmen (Supabase Auth prüft Signatur und Ablauf)
export async function getUser(env, req) {
  const auth = req.headers.get('authorization') || '';
  if (!/^Bearer\s+\S+/.test(auth)) return null;
  const r = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { authorization: auth, apikey: env.SUPABASE_ANON_KEY } });
  if (!r.ok) return null;
  const u = await r.json();
  return u?.id ? { id: u.id, email: u.email, auth } : null;
}

export async function rpc(env, name, args) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error(`rpc ${name}: ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

// Abfrage im Namen des Nutzers (RLS greift)
export async function restUser(env, user, path, init = {}) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: env.SUPABASE_ANON_KEY, authorization: user.auth, 'content-type': 'application/json', ...(init.headers || {}) },
  });
  if (!r.ok) throw new Error(`rest ${path.split('?')[0]}: ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

// Abfrage mit Service-Rolle (nur für Daten, die der Nutzer nicht schreiben darf)
export async function restService(env, path, init = {}) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'content-type': 'application/json', ...(init.headers || {}) },
  });
  if (!r.ok) throw new Error(`rest ${path.split('?')[0]}: ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

export async function readJson(req, maxBytes = 20000) {
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, 'Anfrage zu gross');
  try { return JSON.parse(text || '{}'); } catch { throw new HttpError(400, 'Ungültiges JSON'); }
}

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// Fehler nie mit internen Details nach aussen geben
export function errorResponse(env, req, e) {
  if (e instanceof HttpError) return json(env, req, e.status, { error: e.message });
  console.error('unerwarteter Fehler:', e?.message);
  return json(env, req, 500, { error: 'Interner Fehler' });
}

// Fetch mit Timeout und eigener Retry-Schleife (SDK-Retries sind aus)
export async function fetchRetry(url, init, { timeoutMs = 90000, retries = 2 } = {}) {
  let lastErr;
  for (let a = 0; a <= retries; a++) {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetch(url, { ...init, signal: ctl.signal });
      if (r.status === 429 || r.status >= 500) { lastErr = new Error(`status ${r.status}`); }
      else return r;
    } catch (e) {
      lastErr = e;
      if (e?.name === 'AbortError' && a >= 1) break; // Timeout höchstens einmal wiederholen
    } finally { clearTimeout(to); }
    await new Promise((res) => setTimeout(res, 800 * (a + 1)));
  }
  throw lastErr || new Error('fetch fehlgeschlagen');
}
