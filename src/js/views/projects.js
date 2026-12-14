import { h, mount, modal, field, toast, projectIcon, iconPicker } from '../ui.js';
import { iconEl } from '../icons.js';
import { dueBucket } from '../util.js';
import { enableDnd } from '../dnd.js';
import { keyBetween } from '../fracindex.js';

export function renderProjects(root, ctx) {
  const { app } = ctx;
  const f = ctx.filters.projects ||= { sortMode: false };
  const rows = app.S.projects.filter((p) => p.status !== 'archived').map((p) => {
    const todos = app.itemsOf(p.id, 'todo').filter((t) => !t.done);
    const over = todos.filter((t) => dueBucket(t.due_at) === 'overdue').length;
    return h('li', { class: 'item', dataset: { id: p.id } },
      f.sortMode && h('span', { class: 'handle', title: 'Ziehen zum Sortieren' }, '⠿'),
      projectIcon(p, { size: 20 }),
      h('a', { class: 'grow', href: `#/project/${p.id}` }, p.name, ' ',
        h('span', { class: 'muted small' }, `${todos.length} offen`), over ? h('span', { class: 'badge overdue' }, `${over} überfällig`) : null,
        p.status === 'paused' ? h('span', { class: 'badge' }, 'pausiert') : null));
  });
  const archived = app.S.projects.filter((p) => p.status === 'archived');
  mount(root,
    h('div', { class: 'row between' }, h('h1', null, 'Projekte'),
      h('div', { class: 'row' },
        h('button', { class: `icon-btn${f.sortMode ? ' active' : ''}`, title: f.sortMode ? 'Sortieren beenden' : 'Sortieren', 'aria-label': f.sortMode ? 'Sortieren beenden' : 'Sortieren', onclick: () => { f.sortMode = !f.sortMode; ctx.rerender(); } }, iconEl('pencil')),
        h('button', { class: 'primary', onclick: () => newProjectDialog(ctx) }, '+ Projekt'))),
    h('div', { class: 'card dropzone', dataset: { zone: 'projects' } }, rows.length ? h('ul', { class: 'list' }, rows) : h('p', { class: 'empty' }, 'Noch keine Projekte.')),
    archived.length ? h('p', { class: 'muted small' }, `${archived.length} archiviert (im Projekt wieder aktivierbar)`) : null);
  if (f.sortMode) {
    enableDnd(root, { zoneSelector: '[data-zone="projects"]', onDrop: async ({ id, before, after }) => {
      const list = app.S.projects.filter((p) => p.status !== 'archived');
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
