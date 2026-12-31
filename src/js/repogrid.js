// Reine Logik der GitHub-Seite (testbar): Grundraster und Filter. Die Facts liefert die Edge Function github-sync.
const DAY = 86400000;
export const INACTIVE_DAYS = 90;

// [Schlüssel, Anzeige, Aufgabe falls offen, gilt für: ohne = alle Repos, 'code', 'python', 'node', 'js' oder 'ts']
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

// Empfehlungen: zählen getrennt und werden nicht als Todos angelegt
const RECOMMENDED = [
  ['security_md', 'SECURITY.md', 'SECURITY.md anlegen'],
  ['pr_template', 'PR-Vorlage', 'PR-Vorlage anlegen'],
  ['precommit', 'pre-commit (oder husky, lefthook)', 'pre-commit einrichten', 'code'],
  ['tests', 'Tests', 'Tests anlegen', 'code'],
  ['ruff', 'Ruff', 'Ruff einrichten', 'python'],
  ['eslint', 'ESLint oder Biome', 'ESLint oder Biome einrichten', 'js'],
  ['tsconfig', 'tsconfig.json', 'tsconfig.json anlegen', 'ts'],
];

// Gruppen in Anzeigereihenfolge; 'all' = Punkte ohne Einschränkung
export const GRID_GROUPS = [['all', 'Allgemein'], ['code', 'Code'], ['python', 'Python'], ['node', 'Node'], ['js', 'JavaScript / TypeScript']];

export const isPython = (r) => r.language === 'Python' || !!r.facts?.python;
export const isNode = (r) => !!r.facts?.node;
// Reine Auszeichnung oder Doku ist kein Code: dort gibt es nichts einzurichten
const MARKUP = ['HTML', 'CSS', 'SCSS', 'TeX'];
export const isCode = (r) => isPython(r) || isNode(r) || (!!r.language && !MARKUP.includes(r.language));

const BROKEN = ['failure', 'inactive'];
export const severe = (a) => (a?.state === 'ok' ? a.critical + a.high : 0);

// Gesamtstand der Deploy-Workflows: rot vor läuft vor grün
export function deployState(workflows = []) {
  const list = workflows.filter((w) => w.deploy);
  const pick = ['failure', 'inactive', 'running', 'success'].map((s) => list.find((w) => w.status === s)).find(Boolean);
  return pick ? { status: pick.status === 'inactive' ? 'failure' : pick.status, url: pick.url } : null;
}

// Punkte aus den laufenden Angaben (facts.live). ok = null: nicht prüfbar, zählt nicht.
function liveChecks(r) {
  const live = r.facts.live || {};
  const branch = r.default_branch || 'main';
  const out = [];
  const add = (key, label, todo, ok, hint = null) => out.push({ key, label, todo, ok, hint, group: 'all', level: 'must' });
  if (live.protection) {
    add('protection', `${branch} geschützt (Ruleset mit PR-Pflicht)`, `Ruleset für ${branch} mit PR-Pflicht anlegen`,
      live.protection === 'protected' ? true : live.protection === 'open' ? false : null,
      live.protection === 'unreadable' ? 'geschützt, PR-Pflicht aber nicht lesbar (klassische Branch Protection)' : live.protection === 'unavailable' ? 'bei privaten Repos nur mit GitHub Pro' : null);
  }
  if (live.workflows?.length) {
    const broken = live.workflows.filter((w) => BROKEN.includes(w.status));
    add('workflows_ok', 'Workflows grün und aktiv', 'Rote oder deaktivierte Workflows reparieren', !broken.length, broken.map((w) => w.name).join(', ') || null);
  }
  const a = live.alerts;
  if (a) {
    add('alerts', 'Keine hohen Dependabot-Alerts', a.state === 'off' ? 'Dependabot-Alerts aktivieren' : 'Hohe und kritische Dependabot-Alerts beheben',
      a.state === 'ok' ? !severe(a) : a.state === 'off' ? false : null,
      a.state === 'off' ? 'Alerts sind in den Repo-Einstellungen nicht aktiviert' : a.state === 'denied' ? 'Token-Recht «Dependabot alerts: Read» fehlt' : severe(a) ? `${severe(a)} hoch oder kritisch` : null);
  }
  const missing = r.facts.dependabot_missing;
  if (r.facts.dependabot && missing) add('dependabot_all', 'Dependabot deckt alle Paketarten ab', `Dependabot ergänzen: ${missing.join(', ')}`, !missing.length, missing.length ? `fehlt: ${missing.join(', ')}` : null);
  return out;
}

// Nur passende Punkte zählen. null = noch keine Angaben. ok/total/open = Pflicht, recommended = offene Empfehlungen.
export function evalGrid(r) {
  if (!r.facts || r.facts.truncated) return null;
  const facts = r.facts;
  // Angaben vor Version 3: «node» hiess «package.json im Hauptverzeichnis»; vor Version 4 zählte jeder Workflow als CI
  const f = { ...facts, package_json: facts.package_json ?? facts.node, ci: facts.ci_pr ?? facts.ci, env_safe: !facts.env_committed };
  const applies = { code: isCode(r), python: isPython(r), node: isNode(r), js: ['JavaScript', 'TypeScript'].includes(r.language), ts: r.language === 'TypeScript' };
  const hint = (key) => {
    if (f[key]) return null;
    if (key === 'uv' && f.requirements) return 'vermutlich pip/venv (requirements.txt)';
    if (key === 'package_json' && f.package_json_sub) return 'liegt nur in einem Unterordner';
    if (key === 'ci' && facts.ci) return 'kein Workflow läuft bei Pull Requests';
    return key === 'env_example' ? 'ohne Variablen genügt ein Kommentar darin' : null;
  };
  const from = (list, level) => list.filter(([key, , , scope]) => (!scope || applies[scope]) && (level === 'must' || key in facts))
    .map(([key, label, todo, scope]) => ({ key, label, todo, level, group: scope === 'ts' ? 'js' : scope || 'all', ok: !!f[key], hint: hint(key) }));
  const checks = [...from(CHECKS, 'must'), ...liveChecks(r), ...from(RECOMMENDED, 'should')];
  const must = checks.filter((c) => c.level === 'must' && c.ok !== null);
  const ok = must.filter((c) => c.ok).length;
  const open = must.length - ok;
  const recommended = checks.filter((c) => c.level === 'should' && !c.ok).length;
  const stack = [applies.python && 'Python', applies.node && 'Node'].filter(Boolean).join(' + ');
  const title = ['Grundraster: ' + (open ? `${open} ${open === 1 ? 'Pflichtpunkt' : 'Pflichtpunkte'} offen` : 'Pflicht erfüllt'),
    recommended && `${recommended} ${recommended === 1 ? 'Empfehlung' : 'Empfehlungen'}`, stack].filter(Boolean).join(' · ');
  return { checks, ok, total: must.length, open, recommended, title };
}

export const REPO_FILTERS = [['all', 'Alle'], ['attention', 'Braucht Aufmerksamkeit'], ['noproject', 'Ohne Projekt'], ['inactive', 'Lange inaktiv']];

export function repoMatches(r, filter, linked, now = new Date()) {
  if (filter === 'attention') return !r.archived && (r.open_prs > 0 || r.open_issues > 0 || r.ci_status === 'failure' || !!r.facts?.env_committed
    || severe(r.facts?.live?.alerts) > 0 || r.facts?.live?.secrets?.total > 0);
  if (filter === 'noproject') return !linked.has(r.full_name);
  if (filter === 'inactive') return !r.archived && !!r.pushed_at && now - new Date(r.pushed_at) > INACTIVE_DAYS * DAY;
  return true;
}

// "owner/repo#12" -> Adresse des Pull Requests (nur gültige Schlüssel)
export function prUrl(key) {
  const m = /^([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)#(\d{1,9})$/.exec(key || '');
  return m ? `https://github.com/${m[1]}/pull/${m[2]}` : null;
}
