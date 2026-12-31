// Reine Logik (testbar): Was sagt der Dateibaum eines Repos über seinen Aufbau, und wie steht es um die CI?
const isEnvFile = (name) => /^\.env(\..+)?$/.test(name) && !/\.(example|sample|template|dist|defaults)$/.test(name);

// Bei neuen Angaben erhöhen: github-sync liest dann auch unveränderte Repos neu ein.
export const FACTS_VERSION = 4;

// Ordner, deren package.json nichts darüber sagt, ob das Repo selbst ein Node-Projekt ist (supabase/functions läuft mit Deno)
const NOT_OWN = /(^|\/)(node_modules|vendor|examples?|fixtures|templates?|assets|tests?|testdata|docs|supabase\/functions)\//i;

// Fremder oder erzeugter Code zählt nicht
const NOT_CODE = /(^|\/)(node_modules|vendor|dist|build)\//i;

// Läuft der Workflow bei Pull Requests? Nur dann ist er eine CI (ein reines Deploy zählt nicht).
export function isPrWorkflow(text) {
  const yml = String(text || '').replace(/(^|\s)#.*$/gm, '$1');
  return /^\s+(pull_request|pull_request_target|merge_group)\s*:/m.test(yml) || /^\s+-\s*pull_request\b/m.test(yml) || /^["']?on["']?\s*:\s*(\[[^\]]*\bpull_request\b|pull_request\b)/m.test(yml);
}

// Paketarten, die das Repo hat, Dependabot aber nicht aktualisiert
export function missingEcosystems(facts, config) {
  const present = new Set([...String(config || '').matchAll(/^\s*(?:-\s*)?package-ecosystem\s*:\s*["']?([\w-]+)/gm)].map((m) => m[1]));
  const need = [facts.ci && ['github-actions'], facts.package_json && ['npm', 'bun'], facts.python && ['pip', 'uv'], facts.docker && ['docker'], facts.go && ['gomod'], facts.cargo && ['cargo']];
  return need.filter((any) => any && !any.some((e) => present.has(e))).map((any) => any.join(' oder '));
}

// Was der Dateibaum allein nicht sagt: einzelne Dateien nachlesen. read(path) liefert den Text oder null.
export async function enrichFacts(facts, paths, read) {
  if (facts.package_json && (!facts.node_version || !facts.eslint)) {
    const text = await read('package.json');
    facts.node_version ||= hasNodeEngine(text);
    try { facts.eslint ||= !!JSON.parse(text).eslintConfig; } catch { /* kein gültiges JSON */ }
  }
  if (facts.python && !facts.ruff && facts.pyproject) facts.ruff = /^\s*\[tool\.ruff/m.test(await read('pyproject.toml') || '');
  const dependabot = paths.find((p) => /^\.github\/dependabot\.ya?ml$/.test(p));
  if (dependabot) facts.dependabot_missing = missingEcosystems(facts, await read(dependabot));
  const workflows = paths.filter((p) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(p));
  if (workflows.length) {
    let pr = false;
    for (const path of workflows.slice(0, 10)) if ((pr = isPrWorkflow(await read(path)))) break;
    if (pr || workflows.length <= 10) facts.ci_pr = pr;
  }
  return facts;
}

// engines.node aus package.json: zählt wie .nvmrc als festgehaltene Node-Version
export function hasNodeEngine(text) {
  try { return !!JSON.parse(text)?.engines?.node; } catch { return false; }
}

// paths: alle Dateipfade des Standardbranchs
export function factsFromTree(paths, truncated = false) {
  const root = new Set(paths.filter((p) => !p.includes('/')).map((p) => p.toLowerCase()));
  const has = (...names) => names.some((n) => root.has(n));
  const base = paths.map((p) => p.slice(p.lastIndexOf('/') + 1));
  // Jedes Node-Projekt muss eine package.json im Hauptverzeichnis führen: Node auch an anderen Spuren erkennen, damit ihr Fehlen auffällt
  const packageJson = has('package.json');
  const packageJsonSub = !packageJson && paths.some((p) => p.toLowerCase().endsWith('/package.json') && !NOT_OWN.test(p));
  const nodeLock = has('package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb');
  const nodeVersion = has('.nvmrc', '.node-version');
  return {
    v: FACTS_VERSION,
    readme: has('readme.md', 'readme', 'readme.rst', 'readme.txt'),
    claude_md: has('claude.md') || paths.includes('.claude/CLAUDE.md'),
    gitignore: has('.gitignore'),
    ci: paths.some((p) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(p)),
    dependabot: paths.some((p) => /^\.github\/dependabot\.ya?ml$/.test(p)),
    env_committed: base.some(isEnvFile),
    env_example: base.some((n) => /^\.env\.(example|sample|template)$/.test(n)),
    setup_sh: has('setup.sh') || paths.includes('scripts/setup.sh'),
    python: has('pyproject.toml', 'requirements.txt', 'setup.py', 'pipfile', 'uv.lock'),
    pyproject: has('pyproject.toml'),
    uv: has('uv.lock'),
    requirements: has('requirements.txt'),
    python_version: has('.python-version'),
    node: packageJson || packageJsonSub || nodeLock || nodeVersion,
    package_json: packageJson,
    package_json_sub: packageJsonSub,
    node_lock: nodeLock,
    node_version: nodeVersion,
    security_md: paths.some((p) => /^(\.github\/|docs\/)?security\.md$/i.test(p)),
    pr_template: paths.some((p) => /^(\.github\/|docs\/)?pull_request_template(\.md$|\/)/i.test(p)),
    precommit: has('.pre-commit-config.yaml', 'lefthook.yml', 'lefthook.yaml', '.lefthook.yml') || paths.some((p) => p.startsWith('.husky/')),
    tests: paths.some((p) => !NOT_CODE.test(p) && /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)test_[^/]+\.py$|_test\.(py|go)$/.test(p)),
    ruff: has('ruff.toml', '.ruff.toml'),
    eslint: [...root].some((n) => /^(eslint\.config\.[cm]?[jt]s|\.eslintrc(\.[a-z]+)?|biome\.jsonc?)$/.test(n)),
    tsconfig: paths.some((p) => !NOT_CODE.test(p) && /(^|\/)tsconfig(\.[\w-]+)?\.json$/.test(p)),
    docker: has('dockerfile'),
    go: has('go.mod'),
    cargo: has('cargo.toml'),
    truncated: !!truncated,
  };
}

// Neuster Commit mit Läufen: rot, sobald ein Workflow scheiterte; pro Workflow zählt nur der jüngste Lauf.
export function ciFromRuns(runs) {
  if (!runs?.length) return { status: null, url: null };
  const sha = runs[0].head_sha;
  const seen = new Set(); const latest = [];
  for (const r of runs) if (r.head_sha === sha && !seen.has(r.workflow_id)) { seen.add(r.workflow_id); latest.push(r); }
  const bad = latest.find((r) => ['failure', 'timed_out', 'startup_failure'].includes(r.conclusion));
  if (bad) return { status: 'failure', url: bad.html_url };
  const busy = latest.find((r) => r.status !== 'completed');
  if (busy) return { status: 'running', url: busy.html_url };
  const good = latest.find((r) => r.conclusion === 'success');
  return good ? { status: 'success', url: good.html_url } : { status: null, url: null };
}

// Aufgaben mit begrenzter Gleichzeitigkeit abarbeiten
export async function eachLimit(list, limit, fn) {
  const queue = [...list];
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, async () => { while (queue.length) await fn(queue.shift()); }));
}
