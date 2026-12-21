import { h, mount, toast } from '../ui.js';
import { iconEl } from '../icons.js';

export async function renderGithub(root, ctx, force = false) {
  const { app, api } = ctx;
  const f = ctx.filters.github ||= { showHidden: false };
  // Repo-Liste nur beim ersten Öffnen laden (oder nach «Aktualisieren»); automatische Neuzeichnungen (Sync) nutzen den Zwischenspeicher,
  // sonst flackert die Seite bei jedem Sync mit «Lade …».
  if (!f.loaded || force) {
    if (!f.loaded) mount(root, h('h1', null, 'GitHub'), h('p', { class: 'muted' }, 'Lade …'));
    try {
      f.repos = await api.select('github_repos?select=*&order=pushed_at.desc.nullslast&limit=300');
      f.hasToken = (await api.select('user_secrets?select=name&name=eq.github_token')).length > 0;
      f.loaded = true;
    } catch { toast('GitHub-Daten nicht ladbar (offline?)', 'error'); f.repos ||= []; f.hasToken ||= false; }
  }
  const repos = f.repos; const hasToken = f.hasToken;
  const linked = new Map(app.S.projects.filter((p) => p.github_repo).map((p) => [p.github_repo, p]));
  const hiddenCount = repos.filter((r) => r.hidden).length;
  const visible = repos.filter((r) => f.showHidden || !r.hidden);
  const privateCount = repos.filter((r) => r.private).length;

  const refresh = h('button', { class: 'primary', onclick: async (e) => {
    e.target.disabled = true; e.target.textContent = 'Aktualisiere …';
    try {
      const r = await api.fn('github-sync', {});
      toast(`${r.repos} Repos (${r.private} privat), ${r.ticked} Todos abgehakt${r.skipped ? `, ${r.skipped} Repo(s) übersprungen` : ''}`, 'ok');
      await app.reload(); await renderGithub(root, ctx, true);
    } catch (err) { toast(err.message, 'error'); e.target.disabled = false; e.target.textContent = 'Aktualisieren'; }
  } }, 'Aktualisieren');

  const setHidden = async (r, hidden) => {
    try { await api.patch(`github_repos?full_name=eq.${encodeURIComponent(r.full_name)}`, { hidden }); r.hidden = hidden; await renderGithub(root, ctx); }
    catch (err) { toast(err.message, 'error'); }
  };

  mount(root, h('div', { class: 'row between' }, h('h1', null, 'GitHub'), hasToken ? refresh : h('a', { href: '#/settings' }, 'Token hinterlegen →')),
    !hasToken && h('p', { class: 'muted' }, 'Hinterlege in den Einstellungen einen fine-grained Token (Contents: Read and write, Pull requests: Read and write, Metadata: Read) für die gewünschten Repos.'),
    hasToken && repos.length > 0 && privateCount === 0 && h('p', { class: 'badge today' }, 'Es werden nur öffentliche Repos angezeigt. Erstelle den Token mit «All repositories» oder wähle die privaten Repos aus (Einstellungen).'),
    hiddenCount > 0 && h('div', { class: 'row' }, h('button', { class: 'ghost', onclick: () => { f.showHidden = !f.showHidden; renderGithub(root, ctx); } }, `${f.showHidden ? '▾' : '▸'} Ausgeblendete anzeigen (${hiddenCount})`)),
    h('div', { class: 'card' }, visible.length ? h('ul', { class: 'list' }, visible.map((r) => {
      const p = linked.get(r.full_name);
      return h('li', { class: `item${r.hidden ? ' repo-hidden' : ''}` }, h('div', { class: 'grow' },
        h('a', { href: `https://github.com/${r.full_name}`, target: '_blank', rel: 'noopener noreferrer' }, r.full_name), ' ', r.private ? h('span', { class: 'badge' }, 'privat') : null,
        r.description && h('div', { class: 'muted small' }, r.description),
        h('div', { class: 'meta' }, r.pushed_at && h('span', null, `Letzter Push ${new Date(r.pushed_at).toLocaleDateString('de-CH')}`))),
        p ? h('a', { href: `#/project/${p.id}` }, `→ ${p.name}`) : h('button', { onclick: async () => { const np = await app.actions.createProject({ name: r.full_name.split('/')[1], github_repo: r.full_name }); await app.reload(); location.hash = `#/project/${np.id}`; } }, 'Als Projekt anlegen'),
        h('button', { class: 'icon-btn', title: r.hidden ? 'Wieder einblenden' : 'Ausblenden', 'aria-label': r.hidden ? 'Wieder einblenden' : 'Ausblenden', onclick: () => setHidden(r, !r.hidden) }, iconEl('eye')));
    })) : h('p', { class: 'empty' }, repos.length ? 'Alle Repos sind ausgeblendet.' : 'Noch keine Repos geladen. «Aktualisieren» drücken.')));
}
