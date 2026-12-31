// Angaben, die sich ohne Push ändern: Workflows, Schutz des Standardbranchs, Alerts, Branches, Alter der PRs.
const FAILED = ['failure', 'timed_out', 'startup_failure'];
const DEPLOY = /deploy|release|publish|pages/i;

// Jeder Workflow mit dem Stand seines jüngsten Laufs auf dem Standardbranch (runs: neuste zuerst)
export function workflowStates(workflows, runs) {
  return workflows.filter((w) => w.state !== 'deleted').map((w) => {
    const run = runs.find((r) => r.workflow_id === w.id);
    const status = w.state === 'disabled_inactivity' ? 'inactive' : w.state !== 'active' ? 'disabled'
      : !run ? 'none' : run.status !== 'completed' ? 'running' : FAILED.includes(run.conclusion) ? 'failure' : run.conclusion === 'success' ? 'success' : 'other';
    return { name: w.name, status, deploy: DEPLOY.test(`${w.name} ${w.path}`), url: run?.html_url || w.html_url || null };
  });
}

// Offene Alerts zählen. off = in GitHub nicht aktiviert, denied = dem Token fehlt das Recht
export async function alertState(load) {
  try {
    const list = await load();
    if (!list) return { state: 'off' };
    const count = (level) => list.filter((a) => (a.security_advisory?.severity || a.rule?.security_severity_level) === level).length;
    return { state: 'ok', total: list.length, critical: count('critical'), high: count('high'), more: list.length >= 100 };
  } catch (e) {
    if (e?.status !== 403 || /rate limit/i.test(e.detail || '')) throw e; // vorübergehend: bisherigen Wert behalten
    return { state: /disabled|not enabled|not available|must be enabled|advanced security/i.test(e.detail || '') ? 'off' : 'denied' };
  }
}

// Nur Rulesets sind mit «Metadata: Read» lesbar, die klassische Branch Protection nicht
export async function protectionState(gh, full, branch, branchProtected) {
  try {
    const rules = await gh.branchRules(full, branch);
    if (!rules) return 'unavailable';
    return rules.some((r) => r.type === 'pull_request') ? 'protected' : branchProtected ? 'unreadable' : 'open';
  } catch (e) {
    if (e?.status === 403 && /upgrade/i.test(e.detail || '')) return 'unavailable'; // privates Repo ohne GitHub Pro
    throw e;
  }
}

// Jeder Teil für sich: scheitert einer, bleibt sein bisheriger Wert. runs = null, wenn sie nicht lesbar sind.
export async function liveInfo(gh, repo, runs) {
  const out = { ...repo.facts.live };
  const part = async (fn) => { try { await fn(); } catch { /* bisherigen Wert behalten */ } };
  const full = repo.full_name;
  if (!repo.facts.ci) out.workflows = [];
  else if (runs) await part(async () => { out.workflows = workflowStates(await gh.listWorkflows(full), runs); });
  let branchProtected = false;
  await part(async () => {
    const list = await gh.listBranches(full);
    if (!list) return;
    branchProtected = !!list.find((b) => b.name === repo.default_branch)?.protected;
    out.branches = { n: list.filter((b) => b.name !== repo.default_branch).length, more: list.length >= 100 };
  });
  await part(async () => { out.protection = await protectionState(gh, full, repo.default_branch, branchProtected); });
  await part(async () => { out.alerts = await alertState(() => gh.alerts(full, 'dependabot')); });
  // Secret- und Code-Scanning gibt es ohne kostenpflichtigen Zusatz nur für öffentliche Repos
  if (repo.private) { delete out.secrets; delete out.code; } else {
    await part(async () => { out.secrets = await alertState(() => gh.alerts(full, 'secret-scanning')); });
    await part(async () => { out.code = await alertState(() => gh.alerts(full, 'code-scanning')); });
  }
  if (repo.prs) out.oldest_pr = repo.prs.map((p) => p.created_at).filter(Boolean).sort()[0] ?? null;
  return out;
}
