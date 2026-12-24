// Reine Logik der GitHub-Seite (testbar): Grundraster und Filter. Die Facts liefert die Edge Function github-sync.
const DAY = 86400000;
export const INACTIVE_DAYS = 90;

// [Schlüssel, Anzeige, Aufgabe falls offen, nur Python]
const CHECKS = [
  ['readme', 'README.md', 'README.md anlegen'],
  ['claude_md', 'CLAUDE.md', 'CLAUDE.md anlegen'],
  ['gitignore', '.gitignore', '.gitignore anlegen'],
  ['ci', 'CI-Workflow', 'CI-Workflow einrichten'],
  ['dependabot', 'Dependabot', 'Dependabot einrichten'],
  ['env_safe', 'Keine .env eingecheckt', '.env aus dem Repo entfernen und betroffene Schlüssel ersetzen'],
  ['setup_sh', 'setup.sh', 'setup.sh anlegen', true],
  ['pyproject', 'pyproject.toml', 'pyproject.toml anlegen', true],
  ['uv', 'uv (uv.lock)', 'Auf uv umstellen (uv.lock)', true],
  ['python_version', '.python-version', '.python-version anlegen', true],
  ['env_example', '.env.example', '.env.example anlegen', true],
];

export const isPython = (r) => r.language === 'Python' || !!r.facts?.python;

// Nur passende Punkte zählen: Python-Prüfungen gelten nur für Python-Repos. null = noch keine Angaben.
export function evalGrid(r) {
  if (!r.facts || r.facts.truncated) return null;
  const f = { ...r.facts, env_safe: !r.facts.env_committed };
  const checks = CHECKS.filter(([, , , py]) => !py || isPython(r)).map(([key, label, todo]) => ({ key, label, todo, ok: !!f[key],
    hint: key === 'uv' && !f.uv && f.requirements ? 'vermutlich pip/venv (requirements.txt)' : null }));
  return { checks, ok: checks.filter((c) => c.ok).length, total: checks.length };
}

export const REPO_FILTERS = [['all', 'Alle'], ['attention', 'Braucht Aufmerksamkeit'], ['noproject', 'Ohne Projekt'], ['inactive', 'Lange inaktiv']];

export function repoMatches(r, filter, linked, now = new Date()) {
  if (filter === 'attention') return !r.archived && (r.open_prs > 0 || r.open_issues > 0 || r.ci_status === 'failure' || !!r.facts?.env_committed);
  if (filter === 'noproject') return !linked.has(r.full_name);
  if (filter === 'inactive') return !r.archived && !!r.pushed_at && now - new Date(r.pushed_at) > INACTIVE_DAYS * DAY;
  return true;
}

// "owner/repo#12" -> Adresse des Pull Requests (nur gültige Schlüssel)
export function prUrl(key) {
  const m = /^([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)#(\d{1,9})$/.exec(key || '');
  return m ? `https://github.com/${m[1]}/pull/${m[2]}` : null;
}
