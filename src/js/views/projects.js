import { h, mount, modal, field, toast, projectIcon, iconPicker } from '../ui.js';
import { iconEl } from '../icons.js';
import { dueBucket, getPref, setPref, formatDate } from '../util.js';
import { PROJECT_SORTS, PROJECT_SORT_KEYS, sortProjects } from '../sorting.js';
import { enableDnd } from '../dnd.js';
import { keyBetween } from '../fracindex.js';

export function renderProjects(root, ctx) {
  const { app } = ctx;
  const f = ctx.filters.projects ||= { sortMode: false, sort: getPref('sort:projects', PROJECT_SORT_KEYS, 'open') };
  const active = app.S.projects.filter((p) => p.status !== 'archived');
  const openTodos = new Map(active.map((p) => [p.id, app.itemsOf(p.id, 'todo').filter((t) => !t.done)]));
  const sortSel = h('select', { class: 'compact', 'aria-label': 'Sortieren nach', title: 'Sortieren nach', onchange: (e) => {
    f.sort = e.target.value; setPref('sort:projects', f.sort);
    if (f.sort !== 'manual') f.sortMode = false;
    ctx.rerender();
  } }, PROJECT_SORTS.map(([v, label]) => h('option', { value: v }, label)));
  sortSel.value = f.sort;
  const rows = sortProjects(active, f.sort, (p) => openTodos.get(p.id).length).map((p) => {
    const todos = openTodos.get(p.id);
    const over = todos.filter((t) => dueBucket(t.due_at) === 'overdue').length;
    const note = (p.progress_note || '').trim().split('\n').find((l) => l.trim());
    return h('li', { class: 'item', dataset: { id: p.id } },
      f.sortMode && h('span', { class: 'handle', title: 'Ziehen zum Sortieren' }, '⠿'),
      projectIcon(p, { size: 20 }),
      h('div', { class: 'grow' },
        h('a', { href: `#/project/${p.id}` }, p.name, ' ',
          h('span', { class: 'muted small' }, `${todos.length} offen`), over ? h('span', { class: 'badge overdue' }, `${over} überfällig`) : null,
          p.status === 'paused' ? h('span', { class: 'badge' }, 'pausiert') : null),
        // Letzter Stand als eine Zeile: Überblick über viele Projekte, ohne jedes zu öffnen
        note && h('div', { class: 'note-line muted small', title: 'Aktueller Stand' }, p.progress_note_at ? `${formatDate(p.progress_note_at)} · ${note}` : note)));
  });
  const archived = app.S.projects.filter((p) => p.status === 'archived');
  mount(root,
    h('div', { class: 'row between' }, h('h1', null, 'Projekte'),
      h('div', { class: 'row' }, sortSel,
        h('button', { class: `icon-btn${f.sortMode ? ' active' : ''}`, title: f.sortMode ? 'Sortieren beenden' : 'Sortieren', 'aria-label': f.sortMode ? 'Sortieren beenden' : 'Sortieren', onclick: () => { f.sortMode = !f.sortMode; if (f.sortMode) { f.sort = 'manual'; setPref('sort:projects', f.sort); } ctx.rerender(); } }, iconEl('pencil')),
        h('button', { class: 'primary', onclick: () => newProjectDialog(ctx) }, '+ Projekt'))),
    h('div', { class: 'card dropzone', dataset: { zone: 'projects' } }, rows.length ? h('ul', { class: 'list' }, rows) : h('p', { class: 'empty' }, 'Noch keine Projekte.')),
    archived.length ? h('p', { class: 'muted small' }, `${archived.length} archiviert (im Projekt wieder aktivierbar)`) : null);
  if (f.sortMode) {
    enableDnd(root, { zoneSelector: '[data-zone="projects"]', onDrop: async ({ id, before, after }) => {
      const list = active; // app.S.projects ist bereits nach sort_key geordnet
      const a = before ? list.find((p) => p.id === before)?.sort_key : null; const b = after ? list.find((p) => p.id === after)?.sort_key : null;
      await app.actions.updateProject(id, { sort_key: keyBetween(a ?? null, b ?? null) }); await app.reload();
    } });
  }
}

export function newProjectDialog(ctx) {
  modal('Neues Projekt', (body, close) => {
    const name = h('input', { maxlength: 200, placeholder: 'Projektname' });
    const repo = h('input', { placeholder: 'owner/repo (optional)', maxlength: 201 });
    const symbol = iconPicker('folder');
    body.append(field('Name', name), symbol.el, field('GitHub-Repo', repo), h('div', { class: 'row end' }, h('button', { onclick: close }, 'Abbrechen'),
      h('button', { class: 'primary', onclick: async () => {
        if (!name.value.trim()) return toast('Name fehlt', 'error');
        if (repo.value.trim() && !/^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/.test(repo.value.trim())) return toast('Repo-Format: owner/name', 'error');
        const p = await ctx.app.actions.createProject({ name: name.value.trim(), icon: symbol.get(), github_repo: repo.value.trim() || null });
        await ctx.app.reload(); close(); location.hash = `#/project/${p.id}`;
      } }, 'Anlegen')));
  });
}
