// Repo-Übersicht mit Facts aktualisieren, offene PRs als Todos führen und in todo.md abgehakte Todos zurück in den Hub übernehmen.
import { json, getUser, rpc, restUser, restService, readJson, errorResponse, HttpError, corsHeaders } from '../_shared/http.js';
import { makeGh, explainGithubError } from '../_shared/github.js';
import { parseChecks, shortId } from '../_shared/todo_md.js';
import { factsFromTree, enrichFacts, FACTS_VERSION, ciFromRuns, eachLimit } from '../_shared/repo_facts.js';
import { liveInfo } from '../_shared/repo_live.js';
import { planPrTodos, todayFrom } from '../_shared/pr_todos.js';

const env = Deno.env.toObject();
const MAX_DETAIL = 60; // Details nur für die zuletzt gepushten Repos

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(env, req) });
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'Nur POST');
    const user = await getUser(env, req);
    if (!user) throw new HttpError(401, 'Nicht angemeldet');
    const body = await readJson(req, 1000);
    if (!(await rpc(env, 'svc_rate_limit', { p_user: user.id, p_bucket: 'gh-sync', p_max: 20, p_window_seconds: 3600 }))) {
      throw new HttpError(429, 'Zu viele Anfragen');
    }
    const token = await rpc(env, 'svc_read_secret', { p_user: user.id, p_name: 'github_token' });
    if (!token) throw new HttpError(412, 'Kein GitHub-Token hinterlegt (Einstellungen)');
    const gh = makeGh(token);

    const repos = await gh.listRepos();
    const now = new Date().toISOString();
    const known = new Map((await restUser(env, user, 'github_repos?select=full_name,hidden,open_prs,draft_prs,open_issues,ci_status,ci_url,facts,facts_pushed_at&limit=1000')).map((r) => [r.full_name, r]));
    const prItems = await restUser(env, user, 'items?github_pr=not.is.null&select=id,github_pr,done,deleted_at,due_at,due_has_time&order=created_at.desc&limit=1000');
    const withOpenTodo = new Set(prItems.filter((i) => !i.done && !i.deleted_at).map((i) => i.github_pr.split('#')[0]));

    let ciDenied = false;
    const rows: any[] = repos.map((r: any) => {
      const k = known.get(r.full_name);
      return { ...r, hidden: !!k?.hidden, prs: null, complete: false, open_prs: k?.open_prs ?? 0, draft_prs: k?.draft_prs ?? 0, open_issues: k?.open_issues ?? 0,
        ci_status: k?.ci_status ?? null, ci_url: k?.ci_url ?? null, facts: k?.facts ?? null, facts_pushed_at: k?.facts_pushed_at ?? null };
    });
    const active = rows.filter((r) => !r.hidden && !r.archived).slice(0, MAX_DETAIL); // Liste ist nach Push sortiert
    const detail = [...active, ...rows.filter((r) => withOpenTodo.has(r.full_name) && !active.includes(r))];
    await eachLimit(detail, 6, async (r) => {
      // Jeder Teil für sich: scheitert einer (z. B. fehlende Berechtigung), bleiben die bisherigen Werte stehen
      try {
        const needPulls = r.issues_total > 0 || !r.has_issues || withOpenTodo.has(r.full_name);
        r.prs = needPulls ? await gh.openPulls(r.full_name) : [];
        if (r.prs) {
          r.complete = r.prs.length < 100;
          r.open_prs = r.prs.length; r.draft_prs = r.prs.filter((p) => p.draft).length;
          r.open_issues = r.has_issues ? Math.max(0, r.issues_total - r.prs.length) : 0;
        }
      } catch { /* PRs nicht lesbar */ }
      if (!r.default_branch) return;
      try {
        if (!r.facts || r.facts.v !== FACTS_VERSION || Date.parse(r.facts_pushed_at) !== Date.parse(r.pushed_at)) {
          const files = await gh.listFiles(r.full_name, r.default_branch);
          if (files) {
            const facts = await enrichFacts(factsFromTree(files.paths, files.truncated), files.paths, async (path: string) => (await gh.getFile(r.full_name, path, r.default_branch))?.text ?? null);
            r.facts = { ...facts, live: r.facts?.live }; r.facts_pushed_at = r.pushed_at;
          }
        }
      } catch { /* leeres Repo oder kein Leserecht */ }
      let runs: any[] | null = null;
      if (!r.facts?.ci) { r.ci_status = null; r.ci_url = null; }
      else if (!ciDenied) {
        try { runs = await gh.latestRuns(r.full_name, r.default_branch); const ci = ciFromRuns(runs); r.ci_status = ci.status; r.ci_url = ci.url; }
        catch (e: any) { if (e?.status === 403) ciDenied = true; }
      }
      if (r.facts) r.facts = { ...r.facts, live: await liveInfo(gh, r, runs) };
    });

    if (rows.length) {
      await restService(env, 'github_repos?on_conflict=user_id,full_name', {
        method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(rows.map((r) => ({
          user_id: user.id, full_name: r.full_name, description: r.description, private: r.private, pushed_at: r.pushed_at, default_branch: r.default_branch,
          language: r.language, archived: r.archived, open_prs: r.open_prs, draft_prs: r.draft_prs, open_issues: r.open_issues,
          ci_status: r.ci_status, ci_url: r.ci_url, facts: r.facts, facts_pushed_at: r.facts_pushed_at, synced_at: now,
        }))),
      });
    }

    const projects = await restUser(env, user, 'projects?deleted_at=is.null&github_repo=not.is.null&select=id,github_repo,status&order=created_at.asc');

    // Offene PRs als Todos mit Fälligkeit heute; abhaken, sobald der PR gemerged oder geschlossen ist
    const today = todayFrom(body.today);
    const plan = planPrTodos({ repos: rows, items: prItems, projects, today });
    if (plan.create.length) {
      await restUser(env, user, 'items?on_conflict=user_id,github_pr', {
        method: 'POST', headers: { prefer: 'resolution=ignore-duplicates,return=minimal' },
        body: JSON.stringify(plan.create.map((t) => ({ id: crypto.randomUUID(), kind: 'todo', due_has_time: false, updated_at: now, ...t }))),
      });
    }
    const patchItems = async (ids: string[], patch: Record<string, unknown>) => {
      for (let i = 0; i < ids.length; i += 100) {
        await restUser(env, user, `items?id=in.(${ids.slice(i, i + 100).join(',')})&done=eq.false`, {
          method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ ...patch, updated_at: now }),
        });
      }
    };
    await patchItems(plan.roll, { due_at: today });
    await patchItems(plan.close, { done: true, done_at: now });

    // Abhaken zurücklesen (nur Standardbranch, "erledigt" gewinnt, nie wieder öffnen)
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
    return json(env, req, 200, {
      repos: repos.length, ticked, skipped, private: repos.filter((r) => r.private).length,
      pr_new: plan.create.length, pr_closed: plan.close.length, ci_denied: ciDenied,
    });
  } catch (e) {
    const msg = explainGithubError(e);
    return errorResponse(env, req, msg ? new HttpError(502, msg) : e);
  }
});
