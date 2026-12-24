// Schreibt todo.md (nur den Hub-Block) auf den Branch project-hub/todo und hält einen Draft-PR offen. Nie auf main.
import { json, getUser, rpc, restUser, readJson, errorResponse, HttpError, corsHeaders } from '../_shared/http.js';
import { makeGh, HUB_BRANCH, isRepoName, explainGithubError } from '../_shared/github.js';
import { renderBlock, mergeIntoFile } from '../_shared/todo_md.js';

const env = Deno.env.toObject();
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(env, req) });
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'Nur POST');
    const user = await getUser(env, req);
    if (!user) throw new HttpError(401, 'Nicht angemeldet');
    const body = await readJson(req, 1000);
    if (!ID.test(body.project_id || '')) throw new HttpError(400, 'Ungültige Projekt-ID');
    if (!(await rpc(env, 'svc_rate_limit', { p_user: user.id, p_bucket: 'gh-push', p_max: 30, p_window_seconds: 3600 }))) {
      throw new HttpError(429, 'Zu viele Anfragen');
    }
    const project = (await restUser(env, user, `projects?id=eq.${body.project_id}&deleted_at=is.null&select=id,name,github_repo&limit=1`))?.[0];
    if (!project) throw new HttpError(404, 'Projekt nicht gefunden');
    if (!isRepoName(project.github_repo)) throw new HttpError(400, 'Dem Projekt ist kein GitHub-Repo zugeordnet');
    const token = await rpc(env, 'svc_read_secret', { p_user: user.id, p_name: 'github_token' });
    if (!token) throw new HttpError(412, 'Kein GitHub-Token hinterlegt (Einstellungen)');

    // Ohne PR-Todos: die stehen schon auf GitHub, und jeder neue PR würde sonst wieder den todo.md-PR ändern
    const todos = await restUser(env, user,
      `items?project_id=eq.${project.id}&kind=eq.todo&deleted_at=is.null&github_pr=is.null&select=id,title,done,due_at,deleted_at&order=sort_key.asc&limit=500`);
    const gh = makeGh(token);
    const repo = await gh.getRepo(project.github_repo);
    if (!repo) throw new HttpError(404, 'Repo nicht gefunden oder kein Zugriff');
    if (!repo.permissions?.push) throw new HttpError(403, 'Token hat keinen Schreibzugriff auf das Repo');
    const base = repo.default_branch;

    await gh.ensureBranch(project.github_repo, base);
    const existing = await gh.getFile(project.github_repo, 'todo.md', HUB_BRANCH);
    const block = renderBlock(project.name, todos, new Date().toISOString());
    const next = mergeIntoFile(existing?.text ?? '', block);
    if (existing && existing.text === next) {
      const pr = await gh.ensureDraftPr(project.github_repo, base, 'todo.md aktualisieren (Project Hub)', 'Automatisch erzeugt aus Project Hub. Bitte prüfen und selbst mergen.');
      return json(env, req, 200, { changed: false, pr_url: pr.url });
    }
    await gh.putFile(project.github_repo, 'todo.md', next, 'chore: todo.md aus Project Hub aktualisieren', existing?.sha);
    const pr = await gh.ensureDraftPr(project.github_repo, base, 'todo.md aktualisieren (Project Hub)', 'Automatisch erzeugt aus Project Hub. Bitte prüfen und selbst mergen.');
    return json(env, req, 200, { changed: true, pr_url: pr.url, branch: HUB_BRANCH });
  } catch (e) {
    const msg = explainGithubError(e);
    return errorResponse(env, req, msg ? new HttpError(502, msg) : e);
  }
});
