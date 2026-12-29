// Reine Logik (testbar): Was sagt der Dateibaum eines Repos über seinen Aufbau, und wie steht es um die CI?
const isEnvFile = (name) => /^\.env(\..+)?$/.test(name) && !/\.(example|sample|template|dist|defaults)$/.test(name);

// Bei neuen Angaben erhöhen: github-sync liest dann auch unveränderte Repos neu ein.
export const FACTS_VERSION = 3;

// Ordner, deren package.json nichts darüber sagt, ob das Repo selbst ein Node-Projekt ist (supabase/functions läuft mit Deno)
const NOT_OWN = /(^|\/)(node_modules|vendor|examples?|fixtures|templates?|assets|tests?|testdata|docs|supabase\/functions)\//i;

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
