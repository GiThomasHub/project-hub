import { h, mount, toast, sortControl } from '../ui.js';
import { iconEl } from '../icons.js';
import { repoCache, loadRepos, runGithubSync } from '../repos.js';
import { evalGrid, repoMatches, deployState, severe, REPO_FILTERS, GRID_GROUPS } from '../repogrid.js';
import { sortRepos, moveRepo, REPO_SORTS, REPO_SORT_KEYS } from '../sorting.js';
import { enableDnd } from '../dnd.js';
import { formatDate, getPref, setPref } from '../util.js';

const ext = (href, cls, ...kids) => h('a', { href, class: cls, target: '_blank', rel: 'noopener noreferrer' }, ...kids);
const CI = { success: ['CI ok', 'badge ok'], failure: ['CI rot', 'badge overdue'], running: ['CI läuft', 'badge today'] };
const WORKFLOW = { success: 'grün', failure: 'rot', running: 'läuft', inactive: 'von GitHub wegen Inaktivität deaktiviert', disabled: 'deaktiviert', none: 'kein aktueller Lauf auf dem Standardbranch', other: 'abgebrochen oder übersprungen' };
const github = (url, fallback) => (String(url || '').startsWith('https://github.com/') ? url : fallback);
const count = (a, one, many) => `${a.total}${a.more ? '+' : ''} ${a.total === 1 ? one : many}`;

// Kennzahlen eines Repos als verlinkte Badges (auch in der Links-Karte des Projekts verwendet)
export function repoBadges(r) {
  const base = `https://github.com/${r.full_name}`;
  const ci = CI[r.ci_status];
  const live = r.facts?.live || {};
  const deploy = deployState(live.workflows);
  const branch = r.default_branch || 'main';
  return [
    r.open_prs > 0 && ext(`${base}/pulls`, 'badge today', `${r.open_prs} ${r.open_prs === 1 ? 'offener PR' : 'offene PRs'}${r.draft_prs ? ` (${r.draft_prs} Draft)` : ''}`),
    r.open_issues > 0 && ext(`${base}/issues`, 'badge', `${r.open_issues} ${r.open_issues === 1 ? 'Issue' : 'Issues'}`),
    ci && ext(github(r.ci_url, `${base}/actions`), ci[1], ci[0]),
    deploy && ext(github(deploy.url, `${base}/actions`), CI[deploy.status][1], CI[deploy.status][0].replace('CI', 'Deploy')),
    live.alerts?.total > 0 && ext(`${base}/security/dependabot`, severe(live.alerts) ? 'badge overdue' : 'badge today', `${count(live.alerts, 'Alert', 'Alerts')}${severe(live.alerts) ? ` (${severe(live.alerts)} hoch)` : ''}`),
    live.secrets?.total > 0 && ext(`${base}/security/secret-scanning`, 'badge overdue', count(live.secrets, 'Secret-Alert', 'Secret-Alerts')),
    live.code?.total > 0 && ext(`${base}/security/code-scanning`, 'badge today', count(live.code, 'Code-Alert', 'Code-Alerts')),
    live.protection === 'protected' && ext(`${base}/rules`, 'badge ok', `${branch} geschützt`),
    live.protection === 'open' && ext(`${base}/settings/rules`, 'badge today', `${branch} ungeschützt`),
  ];
}

// Liegengebliebenes: Alter des ältesten offenen PRs und Branches neben dem Standardbranch
function activity(r) {
  const live = r.facts?.live || {};
  const days = r.open_prs > 0 && live.oldest_pr ? Math.floor((Date.now() - new Date(live.oldest_pr)) / 86400000) : 0;
  const b = live.branches;
  return [days > 0 && h('span', null, `Ältester PR seit ${days} ${days === 1 ? 'Tag' : 'Tagen'}`),
    b?.n > 0 && h('span', null, `${b.n}${b.more ? '+' : ''} ${b.n === 1 ? 'weiterer Branch' : 'weitere Branches'}`)];
}

// Kennzeichen, Kennzahlen, Sprache und letzter Push: in der GitHub-Ansicht und im Projekt gleich
export const repoFlags = (r) => [r.private ? h('span', { class: 'badge' }, 'privat') : null, r.archived ? h('span', { class: 'badge' }, 'archiviert') : null];
export const repoMeta = (r) => h('div', { class: 'meta' }, repoBadges(r), r.facts?.env_committed && h('span', { class: 'badge overdue' }, '.env eingecheckt'),
  r.language && h('span', null, r.language), r.pushed_at && h('span', null, `Letzter Push ${formatDate(r.pushed_at)}`), activity(r));

// Offene Punkte des Grundrasters als Todos ins verknüpfte Projekt; gleiche offene Todos nicht doppelt anlegen
async function addTodos({ app }, r, p, checks) {
  const have = new Set(app.itemsOf(p.id, 'todo').filter((t) => !t.done).map((t) => t.title));
  const fresh = checks.map((c) => `${r.full_name.split('/')[1]}: ${c.todo}`).filter((t) => !have.has(t));
  for (const title of fresh) await app.actions.createItem({ kind: 'todo', title, project_id: p.id });
  toast(fresh.length ? `${fresh.length} ${fresh.length === 1 ? 'Todo' : 'Todos'} in «${p.name}» angelegt` : 'Schon als Todo vorhanden', fresh.length ? 'ok' : 'info');
}

// Punkte des Grundrasters (g aus evalGrid), die einzelnen Workflows und der Knopf für die offenen Pflichtpunkte
export function gridContent(ctx, r, p, g) {
  const missing = g.checks.filter((c) => c.level === 'must' && c.ok === false);
  const item = (state, unknown, ...kids) => h('li', { class: state === true ? 'grid-ok' : 'grid-miss' }, h('span', { 'aria-hidden': 'true' }, state === true ? '✓' : state === false ? '○' : unknown), ' ', ...kids);
  const point = (c) => item(c.ok, '?', c.label, h('span', { class: 'sr-only' }, c.ok === true ? ' vorhanden' : c.ok === false ? ' fehlt' : ' nicht prüfbar'),
    c.level === 'should' && h('span', { class: 'muted' }, ' (empfohlen)'), c.hint && h('span', { class: 'muted' }, ` – ${c.hint}`));
  const block = (title, rows) => h('div', null, h('div', { class: 'grid-head' }, title), h('ul', { 'aria-label': title }, rows));
  const workflows = r.facts.live?.workflows || [];
  const groups = GRID_GROUPS.map(([key, title]) => [title, g.checks.filter((c) => c.group === key)]).filter(([, list]) => list.length);
  return [h('div', { class: 'grid-groups' },
    workflows.length > 0 && block('Workflows', workflows.map((w) => item(w.status === 'success' ? true : ['failure', 'inactive'].includes(w.status) ? false : null, '–',
      ext(github(w.url, `https://github.com/${r.full_name}/actions`), null, w.name), h('span', { class: 'muted' }, ` – ${WORKFLOW[w.status] || w.status}`)))),
    groups.map(([title, list]) => block(title, list.map(point)))),
    missing.length > 0 && (p
      ? h('button', { type: 'button', onclick: () => addTodos(ctx, r, p, missing) }, `${missing.length} ${missing.length === 1 ? 'offenen Pflichtpunkt' : 'offene Pflichtpunkte'} als Todos anlegen`)
      : h('p', { class: 'muted small' }, 'Mit einem Projekt verknüpft lassen sich offene Pflichtpunkte als Todos anlegen.'))];
}

export async function renderGithub(root, ctx, force = false) {
  const { app, api } = ctx;
  const f = repoCache(ctx);
  // Repo-Liste nur beim ersten Öffnen laden (oder nach «Aktualisieren»); automatische Neuzeichnungen (Sync) nutzen den Zwischenspeicher,
  // sonst flackert die Seite bei jedem Sync mit «Lade …».
  if (!f.loaded || force) {
    if (!f.loaded) mount(root, h('h1', null, 'GitHub'), h('p', { class: 'muted' }, 'Lade …'));
    try { await loadRepos(ctx); } catch { toast('GitHub-Daten nicht ladbar (offline?)', 'error'); }
  }
  const { repos, hasToken } = f;
  const linked = new Map(app.S.projects.filter((p) => p.github_repo).map((p) => [p.github_repo, p]));
  const hiddenCount = repos.filter((r) => r.hidden).length;
  f.sort ||= getPref('sort:github', REPO_SORT_KEYS, 'prs');
  if (f.sort !== 'manual') f.sortMode = false;
  const shown = sortRepos(repos, f.sort).filter((r) => f.showHidden || !r.hidden);
  const visible = shown.filter((r) => repoMatches(r, f.filter, linked));
  const privateCount = repos.filter((r) => r.private).length;

  const refresh = h('button', { class: 'primary', onclick: async (e) => {
    e.target.disabled = true; e.target.textContent = 'Aktualisiere …';
    try {
      const r = await runGithubSync(ctx);
      f.ciDenied = !!r.ci_denied;
      toast([`${r.repos} Repos (${r.private} privat)`, r.pr_new && `${r.pr_new} PR-Todos neu`, r.pr_closed && `${r.pr_closed} PR-Todos erledigt`, r.ticked && `${r.ticked} Todos abgehakt`, r.skipped && `${r.skipped} Repo(s) übersprungen`].filter(Boolean).join(', '), 'ok');
      await ctx.sync.sync(); await app.reload(); await renderGithub(root, ctx, true);
    } catch (err) { toast(err.message, 'error'); e.target.disabled = false; e.target.textContent = 'Aktualisieren'; }
  } }, 'Aktualisieren');

  const setHidden = async (r, hidden) => {
    try { await api.patch(`github_repos?full_name=eq.${encodeURIComponent(r.full_name)}`, { hidden }); r.hidden = hidden; await renderGithub(root, ctx); }
    catch (err) { toast(err.message, 'error'); }
  };

  const grid = (r, p) => {
    const g = evalGrid(r);
    if (!g) return null;
    return h('details', { class: 'repo-grid', open: f.open.has(r.full_name) || null, ontoggle: (e) => { if (e.target.open) f.open.add(r.full_name); else f.open.delete(r.full_name); } },
      h('summary', { class: 'muted small' }, g.title), gridContent(ctx, r, p, g));
  };

  const row = (r) => {
    const p = linked.get(r.full_name);
    return h('li', { class: `item repo-item${r.hidden ? ' repo-hidden' : ''}`, dataset: { id: r.full_name } }, h('div', { class: 'grow' },
      f.sortMode && h('span', { class: 'handle', title: 'Ziehen zum Sortieren' }, '⠿'),
      ext(`https://github.com/${r.full_name}`, null, r.full_name), ' ', repoFlags(r),
      r.description && h('div', { class: 'muted small' }, r.description),
      repoMeta(r),
      grid(r, p)),
      h('div', { class: 'repo-actions' }, p ? h('a', { class: 'btn-project', href: `#/project/${p.id}` }, `→ ${p.name}`) : h('button', { onclick: async () => { const np = await app.actions.createProject({ name: r.full_name.split('/')[1], github_repo: r.full_name }); await app.reload(); location.hash = `#/project/${np.id}`; } }, 'Als Projekt anlegen'),
      h('button', { class: 'icon-btn', title: r.hidden ? 'Wieder einblenden' : 'Ausblenden', 'aria-label': r.hidden ? 'Wieder einblenden' : 'Ausblenden', onclick: () => setHidden(r, !r.hidden) }, iconEl('eye'))));
  };

  const reorder = async ({ id, before, after }) => {
    const byName = new Map(repos.map((r) => [r.full_name, r]));
    try {
      await Promise.all(moveRepo(sortRepos(repos, 'manual'), id, before, after).map(async ({ full_name, sort_key }) => {
        await api.patch(`github_repos?full_name=eq.${encodeURIComponent(full_name)}`, { sort_key });
        byName.get(full_name).sort_key = sort_key;
      }));
    } catch (err) { toast(err.message, 'error'); }
    await renderGithub(root, ctx);
  };

  const card = h('div', { class: 'card dropzone', dataset: { zone: 'repos' } }, visible.length ? h('ul', { class: 'list' }, visible.map(row))
    : h('p', { class: 'empty' }, !repos.length ? 'Noch keine Repos geladen. «Aktualisieren» drücken.' : shown.length ? 'Kein Repo passt zu diesem Filter.' : 'Alle Repos sind ausgeblendet.'));

  mount(root, h('div', { class: 'row between' }, h('h1', null, 'GitHub'), hasToken ? refresh : h('a', { href: '#/settings' }, 'Token hinterlegen →')),
    !hasToken && h('p', { class: 'muted' }, 'Hinterlege in den Einstellungen einen fine-grained Token (Contents: Read and write, Pull requests: Read and write, Actions: Read, Dependabot alerts: Read, Metadata: Read; für öffentliche Repos zusätzlich Secret und Code scanning alerts: Read) für die gewünschten Repos.'),
    hasToken && repos.length > 0 && privateCount === 0 && h('p', { class: 'badge today' }, 'Es werden nur öffentliche Repos angezeigt. Erstelle den Token mit «All repositories» oder wähle die privaten Repos aus (Einstellungen).'),
    f.ciDenied && h('p', { class: 'muted small' }, 'CI-Status fehlt: Der Token braucht zusätzlich «Actions: Read».'),
    repos.some((r) => ['alerts', 'secrets', 'code'].some((k) => r.facts?.live?.[k]?.state === 'denied')) && h('p', { class: 'muted small' }, 'Alerts fehlen: Der Token braucht zusätzlich «Dependabot alerts: Read», für öffentliche Repos auch «Secret scanning alerts: Read» und «Code scanning alerts: Read».'),
    repos.length > 0 && h('div', { class: 'chips', role: 'group', 'aria-label': 'Repos filtern' }, REPO_FILTERS.map(([k, label]) =>
      h('button', { type: 'button', class: `chip${f.filter === k ? ' active' : ''}`, 'aria-pressed': String(f.filter === k), onclick: () => { f.filter = k; renderGithub(root, ctx); } }, `${label} (${shown.filter((r) => repoMatches(r, k, linked)).length})`))),
    // Sortierung rechts über der Liste; der Stift (Reihenfolge ziehen) erscheint nur bei «Manuell», wie bei den Projekten
    repos.length > 0 && h('div', { class: 'sortbar' },
      f.sort === 'manual' && h('button', { class: `icon-btn${f.sortMode ? ' active' : ''}`, title: f.sortMode ? 'Sortieren beenden' : 'Reihenfolge ändern', 'aria-label': f.sortMode ? 'Sortieren beenden' : 'Reihenfolge ändern', onclick: () => { f.sortMode = !f.sortMode; renderGithub(root, ctx); } }, iconEl('pencil')),
      sortControl({ label: 'Sortieren nach', options: REPO_SORTS, value: f.sort, onChange: (v) => { f.sort = v; setPref('sort:github', v); renderGithub(root, ctx); } })),
    card,
    hiddenCount > 0 && h('div', { class: 'row' }, h('button', { class: 'ghost', onclick: () => { f.showHidden = !f.showHidden; renderGithub(root, ctx); } }, `${f.showHidden ? '▾' : '▸'} Ausgeblendete anzeigen (${hiddenCount})`)));
  if (f.sortMode) enableDnd(card, { zoneSelector: '.dropzone', onDrop: reorder });
}
