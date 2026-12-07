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
    if (!r.ok) throw new Error(`github ${method} ${path.split('?')[0]}: ${r.status}`);
    const t = await r.text();
    return { status: r.status, data: t ? JSON.parse(t) : null };
  };
  return {
    async listRepos(maxPages = 3) {
      const all = [];
      for (let p = 1; p <= maxPages; p++) {
        const { data } = await call('GET', `/user/repos?per_page=100&page=${p}&sort=pushed&affiliation=owner,collaborator,organization_member`);
        all.push(...(data || []));
        if (!data || data.length < 100) break;
      }
      return all.map((r) => ({
        full_name: r.full_name, description: r.description ?? null, private: !!r.private,
        pushed_at: r.pushed_at ?? null, default_branch: r.default_branch ?? null,
      }));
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
