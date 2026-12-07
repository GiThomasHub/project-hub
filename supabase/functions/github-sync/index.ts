// Repo-Übersicht aktualisieren und in todo.md abgehakte Todos zurück in den Hub übernehmen.
import { json, getUser, rpc, restUser, restService, errorResponse, HttpError, corsHeaders } from '../_shared/http.js';
import { makeGh, explainGithubError } from '../_shared/github.js';
import { parseChecks, shortId } from '../_shared/todo_md.js';

const env = Deno.env.toObject();

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(env, req) });
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'Nur POST');
    const user = await getUser(env, req);
    if (!user) throw new HttpError(401, 'Nicht angemeldet');
    if (!(await rpc(env, 'svc_rate_limit', { p_user: user.id, p_bucket: 'gh-sync', p_max: 20, p_window_seconds: 3600 }))) {
      throw new HttpError(429, 'Zu viele Anfragen');
    }
    const token = await rpc(env, 'svc_read_secret', { p_user: user.id, p_name: 'github_token' });
    if (!token) throw new HttpError(412, 'Kein GitHub-Token hinterlegt (Einstellungen)');
    const gh = makeGh(token);

    const repos = await gh.listRepos();
    const now = new Date().toISOString();
    if (repos.length) {
      await restService(env, 'github_repos?on_conflict=user_id,full_name', {
        method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(repos.map((r) => ({ ...r, user_id: user.id, synced_at: now }))),
      });
    }

    // Abhaken zurücklesen (nur Standardbranch, "erledigt" gewinnt, nie wieder öffnen)
    const projects = await restUser(env, user, 'projects?deleted_at=is.null&github_repo=not.is.null&select=id,github_repo');
    let ticked = 0; let skipped = 0;
    for (const p of projects) {
      try {
      const meta = repos.find((r) => r.full_name === p.github_repo);
      if (!meta?.default_branch) continue;
      const file = await gh.getFile(p.github_repo, 'todo.md', meta.default_branch);
      if (!file) continue;
      const checks = parseChecks(file.text);
      const todos = await restUser(env, user, `items?project_id=eq.${p.id}&kind=eq.todo&done=eq.false&deleted_at=is.null&select=id`);
      for (const t of todos) {
        if (checks[shortId(t.id)] === true) {
          await restUser(env, user, `items?id=eq.${t.id}`, {
            method: 'PATCH', headers: { prefer: 'return=minimal' },
            body: JSON.stringify({ done: true, done_at: now, updated_at: now, gh_synced_at: now }),
          });
          ticked++;
        }
      }
      } catch { skipped++; } // ein unzugängliches Repo darf den Rest nicht stoppen
    }
    return json(env, req, 200, { repos: repos.length, ticked, skipped, private: repos.filter((r) => r.private).length });
  } catch (e) {
    const msg = explainGithubError(e);
    return errorResponse(env, req, msg ? new HttpError(502, msg) : e);
  }
});
