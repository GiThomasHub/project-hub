// Reine Logik der GitHub-Seite (testbar): Grundraster und Filter. Die Facts liefert die Edge Function github-sync.
const DAY = 86400000;
export const INACTIVE_DAYS = 90;

// [Schlüssel, Anzeige, Aufgabe falls offen, gilt für: ohne = alle Repos, 'code', 'python' oder 'node']
const CHECKS = [
  ['readme', 'README.md', 'README.md anlegen'],
  ['claude_md', 'CLAUDE.md', 'CLAUDE.md anlegen'],
  ['gitignore', '.gitignore', '.gitignore anlegen'],
  ['ci', 'CI-Workflow', 'CI-Workflow einrichten'],
  ['dependabot', 'Dependabot', 'Dependabot einrichten'],
  ['env_safe', 'Keine .env eingecheckt', '.env aus dem Repo entfernen und betroffene Schlüssel ersetzen'],
  ['setup_sh', 'setup.sh', 'setup.sh anlegen', 'code'],
  ['env_example', '.env.example', '.env.example anlegen', 'code'],
  ['pyproject', 'pyproject.toml', 'pyproject.toml anlegen', 'python'],
  ['uv', 'uv (uv.lock)', 'Auf uv umstellen (uv.lock)', 'python'],
  ['python_version', '.python-version', '.python-version anlegen', 'python'],
  ['package_json', 'package.json', 'package.json im Hauptverzeichnis anlegen', 'node'],
  ['node_lock', 'Lockfile (package-lock.json o. Ä.)', 'Lockfile committen (z. B. package-lock.json)', 'node'],
  ['node_version', 'Node-Version (.nvmrc oder engines)', 'Node-Version festhalten (.nvmrc oder engines in package.json)', 'node'],
];

// Gruppen in Anzeigereihenfolge; 'all' = Punkte ohne Einschränkung
export const GRID_GROUPS = [['all', 'Allgemein'], ['code', 'Code'], ['python', 'Python'], ['node', 'Node']];

export const isPython = (r) => r.language === 'Python' || !!r.facts?.python;
export const isNode = (r) => !!r.facts?.node;
// Reine Auszeichnung oder Doku ist kein Code: dort gibt es nichts einzurichten
const MARKUP = ['HTML', 'CSS', 'SCSS', 'TeX'];
export const isCode = (r) => isPython(r) || isNode(r) || (!!r.language && !MARKUP.includes(r.language));

// Nur passende Punkte zählen. null = noch keine Angaben.
export function evalGrid(r) {
  if (!r.facts || r.facts.truncated) return null;
  // Angaben vor Version 3: «node» hiess «package.json im Hauptverzeichnis»
  const f = { ...r.facts, package_json: r.facts.package_json ?? r.facts.node, env_safe: !r.facts.env_committed };
  const applies = { code: isCode(r), python: isPython(r), node: isNode(r) };
  const hint = (key) => {
    if (f[key]) return null;
    if (key === 'uv' && f.requirements) return 'vermutlich pip/venv (requirements.txt)';
    if (key === 'package_json' && f.package_json_sub) return 'liegt nur in einem Unterordner';
    return key === 'env_example' ? 'ohne Variablen genügt ein Kommentar darin' : null;
  };
  const checks = CHECKS.filter(([, , , scope]) => !scope || applies[scope]).map(([key, label, todo, scope]) => ({ key, label, todo, group: scope || 'all', ok: !!f[key], hint: hint(key) }));
  const ok = checks.filter((c) => c.ok).length;
  const stack = [applies.python && 'Python', applies.node && 'Node'].filter(Boolean).join(' + ');
  return { checks, ok, total: checks.length, title: `Grundraster ${ok}/${checks.length}${stack ? ` · ${stack}` : ''}` };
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
