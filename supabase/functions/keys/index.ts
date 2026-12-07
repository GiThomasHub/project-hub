// Speichert/löscht Claude-API-Key und GitHub-Token im Vault. Werte werden nie zurückgegeben.
import { json, getUser, rpc, readJson, errorResponse, HttpError, corsHeaders } from '../_shared/http.js';

const env = Deno.env.toObject();
const FORMAT = {
  claude_api_key: /^sk-ant-[A-Za-z0-9_\-]{20,300}$/,
  github_token: /^(github_pat_[A-Za-z0-9_]{20,300}|gh[pous]_[A-Za-z0-9]{20,300})$/,
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(env, req) });
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'Nur POST');
    const user = await getUser(env, req);
    if (!user) throw new HttpError(401, 'Nicht angemeldet');
    if (!(await rpc(env, 'svc_rate_limit', { p_user: user.id, p_bucket: 'keys', p_max: 20, p_window_seconds: 3600 }))) {
      throw new HttpError(429, 'Zu viele Anfragen');
    }
    const body = await readJson(req, 2000);
    const name = body.name;
    if (!(name in FORMAT)) throw new HttpError(400, 'Unbekannter Schlüsselname');
    if (body.action === 'delete') {
      await rpc(env, 'svc_delete_secret', { p_user: user.id, p_name: name });
      return json(env, req, 200, { ok: true });
    }
    if (body.action !== 'set' || typeof body.value !== 'string') throw new HttpError(400, 'Ungültige Aktion');
    const value = body.value.trim();
    if (!FORMAT[name as keyof typeof FORMAT].test(value)) throw new HttpError(400, 'Format des Schlüssels ungültig');
    const hint = `${value.slice(0, 7)}…${value.slice(-4)}`;
    await rpc(env, 'svc_store_secret', { p_user: user.id, p_name: name, p_value: value, p_hint: hint });
    return json(env, req, 200, { ok: true, hint });
  } catch (e) {
    return errorResponse(env, req, e);
  }
});
