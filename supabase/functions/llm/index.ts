// LLM-Aktionen mit dem eigenen Claude-Key des Nutzers. Ergebnis wird validiert und als Vorschlag gespeichert.
import { json, getUser, rpc, restUser, restService, readJson, errorResponse, HttpError, corsHeaders, fetchRetry } from '../_shared/http.js';
import { ACTIONS, LIMITS, buildPrompt, buildRequest, extractToolResult, sanitizeProposal, costUsd } from '../_shared/llm_core.js';

const env = Deno.env.toObject();
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(env, req) });
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'Nur POST');
    const user = await getUser(env, req);
    if (!user) throw new HttpError(401, 'Nicht angemeldet');
    const body = await readJson(req, 4000);
    if (!ACTIONS.includes(body.action)) throw new HttpError(400, 'Unbekannte Aktion');
    const projectId = body.project_id ?? null;
    if (projectId !== null && !ID.test(projectId)) throw new HttpError(400, 'Ungültige Projekt-ID');

    if (!(await rpc(env, 'svc_rate_limit', { p_user: user.id, p_bucket: 'llm', p_max: 30, p_window_seconds: 3600 }))) {
      throw new HttpError(429, 'Zu viele Anfragen, bitte später erneut versuchen');
    }

    const settings = (await restUser(env, user, 'user_settings?select=llm_tier,llm_effort,monthly_budget_usd&limit=1'))?.[0]
      ?? { llm_tier: 'balanced', llm_effort: 'medium', monthly_budget_usd: 10 };
    const spent = Number(await rpc(env, 'svc_month_spend', { p_user: user.id }));
    if (spent >= Number(settings.monthly_budget_usd)) throw new HttpError(402, 'Monatsbudget erreicht (Einstellungen)');

    const apiKey = await rpc(env, 'svc_read_secret', { p_user: user.id, p_name: 'claude_api_key' });
    if (!apiKey) throw new HttpError(412, 'Kein Claude-API-Key hinterlegt (Einstellungen)');

    // Daten im Namen des Nutzers lesen (RLS). Projekte mit llm_optout werden nie gesendet.
    let project = null;
    let filter = 'project_id=is.null';
    if (projectId) {
      project = (await restUser(env, user, `projects?id=eq.${projectId}&deleted_at=is.null&select=id,name,description,llm_optout&limit=1`))?.[0];
      if (!project) throw new HttpError(404, 'Projekt nicht gefunden');
      if (project.llm_optout) throw new HttpError(403, 'Für dieses Projekt ist KI deaktiviert');
      filter = `project_id=eq.${projectId}`;
    }
    const items = await restUser(env, user,
      `items?${filter}&deleted_at=is.null&select=id,kind,title,body,done,due_at&order=updated_at.desc&limit=${LIMITS.maxItemsInPrompt}`);

    const tier = body.tier || settings.llm_tier;
    const effort = body.effort || settings.llm_effort;
    const p = buildPrompt(body.action, project, items);

    let attempt = 0; let truncated = false; let result = null; let usage = null; let call = null; let reason = '';
    while (attempt < 2 && !result) {
      const built = buildRequest({ tier, effort, system: p.system, user: p.user, nItems: p.count, truncatedBefore: truncated });
      call = built.call;
      const r = await fetchRetry('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify(built.req),
      }, { timeoutMs: LIMITS.timeoutMs, retries: 2 });
      if (r.status === 401) throw new HttpError(412, 'Claude-API-Key ungültig');
      if (!r.ok) { reason = `http_${r.status}`; break; }
      const resp = await r.json();
      usage = resp.usage;
      const ex = extractToolResult(resp);
      if (ex.ok) result = ex.input; else { reason = ex.reason; truncated = ex.reason === 'truncated'; attempt++; }
    }

    const cost = costUsd(call?.tier ?? tier, usage);
    const status = result ? 'ok' : truncated ? 'truncated' : 'error';
    const run = (await restService(env, 'llm_runs', {
      method: 'POST', headers: { prefer: 'return=representation' },
      body: JSON.stringify({
        user_id: user.id, project_id: projectId, action: body.action, model: call?.model ?? '', effort: call?.effort ?? '',
        input_tokens: usage?.input_tokens ?? 0, output_tokens: usage?.output_tokens ?? 0,
        cache_read_tokens: usage?.cache_read_input_tokens ?? 0, cost_usd: cost, stop_reason: reason || 'end_turn', status,
      }),
    }))?.[0];
    if (!result) throw new HttpError(502, 'Die KI hat kein verwertbares Ergebnis geliefert. Bitte erneut versuchen.');

    const clean = sanitizeProposal(result, p.refMap);
    const prop = (await restService(env, 'llm_proposals', {
      method: 'POST', headers: { prefer: 'return=representation' },
      body: JSON.stringify({ user_id: user.id, run_id: run?.id, project_id: projectId, action: body.action, payload: clean }),
    }))?.[0];
    return json(env, req, 200, { proposal_id: prop?.id, proposal: clean, cost_usd: cost, model: call.model });
  } catch (e) {
    return errorResponse(env, req, e);
  }
});
