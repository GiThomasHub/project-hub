// Datenzugriff des Hub-Connectors. Die Anfrage trägt kein Supabase-JWT, darum Service-Rolle:
// Jede Abfrage bekommt hier fest user_id=eq.<Benutzer>; Werkzeuge kommen nur über diese fünf Funktionen an Daten.
import { restService } from './http.js';

export const TOKEN_RE = /^phub_[A-Za-z0-9_-]{43}$/;
export async function sha256Hex(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Benutzer zum Schlüssel oder null
export async function userForToken(env, authorization) {
  const token = /^Bearer\s+(\S+)$/i.exec(authorization || '')?.[1];
  if (!token || !TOKEN_RE.test(token)) return null;
  const row = (await restService(env, `mcp_tokens?token_hash=eq.${await sha256Hex(token)}&select=id,user_id&limit=1`))?.[0];
  if (!row?.user_id) return null;
  await restService(env, `mcp_tokens?id=eq.${row.id}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ last_used_at: new Date().toISOString() }) });
  return row.user_id;
}

export function mcpDb(env, userId) {
  if (!/^[0-9a-f-]{36}$/i.test(userId)) throw new Error('Benutzer fehlt');
  const mine = `user_id=eq.${userId}`;
  return {
    projects: () => restService(env, `projects?${mine}&deleted_at=is.null&select=id,name,description,status,links,github_repo,progress_note,is_secret,llm_optout,updated_at&order=name.asc&limit=500`),
    items: (query) => restService(env, `items?${mine}&deleted_at=is.null&select=id,kind,title,body,done,due_at,due_has_time,priority,project_id&limit=1000&${query}`),
    insertItem: (row) => restService(env, 'items', { method: 'POST', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ ...row, user_id: userId }) }),
    // Snippets nur für das eine Projekt laden, das sie braucht
    snippets: async (p) => (await restService(env, `projects?${mine}&id=eq.${p.id}&deleted_at=is.null&select=id,snippets,snippet_categories,updated_at&limit=1`))?.[0],
    // Nur ändern, wenn seit dem Lesen niemand anderes geschrieben hat; false = nichts geändert
    async patchProject(p, patch) {
      const rows = await restService(env, `projects?${mine}&id=eq.${p.id}&updated_at=eq.${encodeURIComponent(p.updated_at)}&select=id`, { method: 'PATCH', headers: { prefer: 'return=representation' }, body: JSON.stringify(patch) });
      return rows?.length === 1;
    },
  };
}
