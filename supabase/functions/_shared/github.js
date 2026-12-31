// GitHub-REST-Helfer, mit injizierbarem fetch (testbar). Schreibt NIE auf den Standardbranch.
export const HUB_BRANCH = 'project-hub/todo';
const API = 'https://api.github.com';
const REPO_RE = /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/;

export function b64encode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}
export function b64decode(b64) {
  const bin = atob(String(b64).replace(/\n/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export class GithubError extends Error {
  constructor(status, method, path, detail) {
    super(`github ${method} ${path}: ${status}`);
    this.status = status; this.method = method; this.path = path; this.detail = detail;
  }
}

// Verständlicher Text für den Nutzer (nie den Token oder interne Details ausgeben)
export function explainGithubError(e) {
  if (!(e instanceof GithubError)) return null;
  const where = `${e.method} ${e.path}`;
  const tail = e.detail ? ` («${e.detail}»)` : '';
  if (e.status === 401) return 'GitHub lehnt den Token ab (ungültig oder abgelaufen). Bitte in den Einstellungen einen neuen Token speichern.';
  if (e.status === 403 || e.status === 404) return `GitHub verweigert den Zugriff bei ${where}${tail}. Meist fehlt dem Token eine Berechtigung (Contents: Read and write, Pull requests: Read and write, Metadata: Read) oder das Repo ist nicht für den Token freigegeben.`;
  if (e.status === 422) return `GitHub hat die Anfrage abgelehnt bei ${where}${tail}.`;
  return `GitHub-Fehler ${e.status} bei ${where}${tail}.`;
}

export function makeGh(token, f = fetch) {
  const call = async (method, path, body) => {
    const r = await f(`${API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`, accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28', 'content-type': 'application/json', 'user-agent': 'project-hub',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 404) return { status: 404, data: null };
    if (!r.ok) {
      let msg = '';
      try { msg = String((await r.json())?.message || '').slice(0, 160); } catch { /* kein JSON */ }
      throw new GithubError(r.status, method, path.split('?')[0], msg);
    }
    const t = await r.text();
    return { status: r.status, data: t ? JSON.parse(t) : null };
  };
  return {
    async listRepos(maxPages = 3) {
      const all = [];
      for (let p = 1; p <= maxPages; p++) {
        const { data } = await call('GET', `/user/repos?per_page=100&page=${p}&sort=pushed&visibility=all&affiliation=owner,collaborator,organization_member`);
        all.push(...(data || []));
        if (!data || data.length < 100) break;
      }
      return all.map((r) => ({
        full_name: r.full_name, description: r.description ?? null, private: !!r.private,
        pushed_at: r.pushed_at ?? null, default_branch: r.default_branch ?? null,
        language: r.language ?? null, archived: !!r.archived, has_issues: r.has_issues !== false,
        issues_total: r.open_issues_count ?? 0, // GitHub zählt offene PRs hier mit
      }));
    },
    // Offene PRs; null, wenn das Repo nicht abfragbar ist (nicht mit «keine PRs» verwechseln)
    async openPulls(full) {
      assertRepo(full);
      const { data } = await call('GET', `/repos/${full}/pulls?state=open&per_page=100`);
      return Array.isArray(data) ? data.map((p) => ({ number: p.number, title: p.title, draft: !!p.draft, head: p.head?.ref, created_at: p.created_at ?? null })) : null;
    },
    async listFiles(full, branch) {
      assertRepo(full);
      const { data } = await call('GET', `/repos/${full}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
      return data ? { paths: (data.tree || []).filter((t) => t.type === 'blob').map((t) => t.path), truncated: !!data.truncated } : null;
    },
    async latestRuns(full, branch) {
      assertRepo(full);
      const { data } = await call('GET', `/repos/${full}/actions/runs?branch=${encodeURIComponent(branch)}&per_page=50`);
      return data?.workflow_runs || [];
    },
    async listWorkflows(full) {
      assertRepo(full);
      return (await call('GET', `/repos/${full}/actions/workflows?per_page=100`)).data?.workflows || [];
    },
    async listBranches(full) {
      assertRepo(full);
      return (await call('GET', `/repos/${full}/branches?per_page=100`)).data;
    },
    async branchRules(full, branch) {
      assertRepo(full);
      return (await call('GET', `/repos/${full}/rules/branches/${encodeURIComponent(branch)}`)).data;
    },
    // kind: 'dependabot', 'secret-scanning' oder 'code-scanning'
    async alerts(full, kind) {
      assertRepo(full);
      return (await call('GET', `/repos/${full}/${kind}/alerts?state=open&per_page=100`)).data;
    },
    async getRepo(full) {
      assertRepo(full);
      return (await call('GET', `/repos/${full}`)).data;
    },
    async getFile(full, path, ref) {
      assertRepo(full);
      const q = ref ? `?ref=${encodeURIComponent(ref)}` : '';
      const { data } = await call('GET', `/repos/${full}/contents/${path}${q}`);
      if (!data || Array.isArray(data) || data.type !== 'file') return null;
      return { sha: data.sha, text: b64decode(data.content) };
    },
    async ensureBranch(full, defaultBranch) {
      assertRepo(full);
      if (defaultBranch === HUB_BRANCH) throw new Error('Hub-Branch darf nicht der Standardbranch sein');
      const have = await call('GET', `/repos/${full}/git/ref/heads/${HUB_BRANCH}`);
      if (have.data) return false;
      const head = await call('GET', `/repos/${full}/git/ref/heads/${encodeURIComponent(defaultBranch)}`);
      if (!head.data) throw new Error('Standardbranch nicht gefunden');
      await call('POST', `/repos/${full}/git/refs`, { ref: `refs/heads/${HUB_BRANCH}`, sha: head.data.object.sha });
      return true;
    },
    async putFile(full, path, text, message, sha) {
      assertRepo(full);
      await call('PUT', `/repos/${full}/contents/${path}`, { message, content: b64encode(text), branch: HUB_BRANCH, ...(sha ? { sha } : {}) });
    },
    async ensureDraftPr(full, defaultBranch, title, body) {
      assertRepo(full);
      const owner = full.split('/')[0];
      const { data } = await call('GET', `/repos/${full}/pulls?state=open&head=${owner}:${HUB_BRANCH}`);
      if (data && data.length) return { url: data[0].html_url, created: false };
      const pr = await call('POST', `/repos/${full}/pulls`, { title, head: HUB_BRANCH, base: defaultBranch, body, draft: true });
      return { url: pr.data.html_url, created: true };
    },
  };
}

function assertRepo(full) {
  if (!REPO_RE.test(String(full))) throw new Error('Ungültiger Repo-Name');
}
export const isRepoName = (s) => REPO_RE.test(String(s));
