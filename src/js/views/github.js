import { h, mount, toast } from '../ui.js';

export async function renderGithub(root, ctx) {
  const { app, api } = ctx;
  mount(root, h('h1', null, 'GitHub'), h('p', { class: 'muted' }, 'Lade …'));
  let repos = []; let hasToken = false;
  try {
    repos = await api.select('github_repos?select=*&order=pushed_at.desc.nullslast&limit=200');
    hasToken = (await api.select('user_secrets?select=name&name=eq.github_token')).length > 0;
  } catch { toast('GitHub-Daten nicht ladbar (offline?)', 'error'); }
  const linked = new Map(app.S.projects.filter((p) => p.github_repo).map((p) => [p.github_repo, p]));
  const refresh = h('button', { class: 'primary', onclick: async (e) => {
    e.target.disabled = true; e.target.textContent = 'Aktualisiere …';
    try { const r = await api.fn('github-sync', {}); toast(`${r.repos} Repos, ${r.ticked} Todos abgehakt`, 'ok'); await app.reload(); await renderGithub(root, ctx); }
    catch (err) { toast(err.message, 'error'); e.target.disabled = false; e.target.textContent = 'Aktualisieren'; }
  } }, 'Aktualisieren');
  mount(root, h('div', { class: 'row between' }, h('h1', null, 'GitHub'), hasToken ? refresh : h('a', { href: '#/settings' }, 'Token hinterlegen →')),
    !hasToken && h('p', { class: 'muted' }, 'Hinterlege in den Einstellungen einen fine-grained Token (Contents: Read & Write, Pull requests: Read & Write, Metadata: Read) nur für die gewünschten Repos.'),
    h('div', { class: 'card' }, repos.length ? h('ul', { class: 'list' }, repos.map((r) => {
      const p = linked.get(r.full_name);
      return h('li', { class: 'item' }, h('div', { class: 'grow' },
        h('a', { href: `https://github.com/${r.full_name}`, target: '_blank', rel: 'noopener noreferrer' }, r.full_name), ' ', r.private ? h('span', { class: 'badge' }, 'privat') : null,
        r.description && h('div', { class: 'muted small' }, r.description),
        h('div', { class: 'meta' }, r.pushed_at && h('span', null, `Letzter Push ${new Date(r.pushed_at).toLocaleDateString('de-CH')}`))),
        p ? h('a', { href: `#/project/${p.id}` }, `→ ${p.name}`) : h('button', { onclick: async () => { const np = await app.actions.createProject({ name: r.full_name.split('/')[1], github_repo: r.full_name }); await app.reload(); location.hash = `#/project/${np.id}`; } }, 'Als Projekt anlegen'));
    })) : h('p', { class: 'empty' }, 'Noch keine Repos geladen. «Aktualisieren» drücken.')));
}
