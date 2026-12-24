// Hub-Connector: Claude liest Projekte und Todos und legt neue an (MCP). Anmeldung mit persönlichem Schlüssel aus den Einstellungen.
// Läuft ohne Supabase-JWT (verify_jwt = false) und prüft den Schlüssel selbst. Keine CORS-Köpfe: Browser sollen hier nichts abfragen.
import { rpc } from '../_shared/http.js';
import { userForToken, mcpDb } from '../_shared/mcp_db.js';
import { handleMcp } from '../_shared/mcp_core.js';

const env = Deno.env.toObject();
const ORIGINS = ['https://claude.ai', 'https://claude.com'];
const MAX_BODY = 100_000;
const send = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });
const rpcError = (code: number, message: string) => ({ jsonrpc: '2.0', id: null, error: { code, message } });

Deno.serve(async (req: Request) => {
  try {
    const origin = req.headers.get('origin');
    if (origin && !ORIGINS.includes(origin)) return send(403, rpcError(-32000, 'Origin nicht erlaubt'));
    if (req.method !== 'POST') return send(405, rpcError(-32000, 'Nur POST'), { allow: 'POST' });
    const user = await userForToken(env, req.headers.get('authorization'));
    if (!user) return send(401, rpcError(-32000, 'Schlüssel fehlt oder ist ungültig'), { 'www-authenticate': 'Bearer' });
    const limit = (bucket: string, max: number) => rpc(env, 'svc_rate_limit', { p_user: user, p_bucket: bucket, p_max: max, p_window_seconds: 3600 });
    if (!(await limit('mcp', 600))) return send(429, rpcError(-32000, 'Zu viele Anfragen'), { 'retry-after': '600' });

    if (Number(req.headers.get('content-length') || 0) > MAX_BODY) return send(413, rpcError(-32600, 'Anfrage zu gross'));
    const text = await req.text();
    if (text.length > MAX_BODY) return send(413, rpcError(-32600, 'Anfrage zu gross'));
    let msg;
    try { msg = JSON.parse(text); } catch { return send(400, rpcError(-32700, 'Ungültiges JSON')); }

    const r = await handleMcp(msg, (h: string) => req.headers.get(h), { db: mcpDb(env, user), allowWrite: () => limit('mcp-write', 60) });
    return send(r.status, r.body);
  } catch (e) {
    console.error('mcp:', (e as Error)?.message);
    return send(500, rpcError(-32603, 'Interner Fehler'));
  }
});
