import { h, mount, colorClass } from '../ui.js';
import { itemRow, tagBar, byTag, copyTodosDialog } from '../components.js';
import { iconEl } from '../icons.js';
import { dueBucket, startOfDay, sortByKey, getPref, setPref } from '../util.js';
import { ITEM_SORTS, ITEM_SORT_KEYS, sortItems, byDue } from '../sorting.js';
import { enableDnd } from '../dnd.js';

export function renderOverview(root, ctx, route) {
  const { app } = ctx;
  const f = ctx.filters.overview ||= { scope: 'all', kind: 'todo', showDone: false, sortMode: false, sort: getPref('sort:overview', ITEM_SORT_KEYS, 'project') };
  const scopeSel = h('select', { class: 'compact', 'aria-label': 'Bereich', onchange: (e) => { f.scope = e.target.value; ctx.rerender(); } },
    h('option', { value: 'all' }, 'Alle'), h('option', { value: 'private' }, 'Privat (ohne Projekt)'),
    app.S.projects.map((p) => h('option', { value: p.id }, p.name)));
  scopeSel.value = f.scope;
  const sortSel = h('select', { class: 'compact', 'aria-label': 'Sortieren nach', title: 'Sortieren nach', onchange: (e) => {
    f.sort = e.target.value; setPref('sort:overview', f.sort);
    if (f.sort !== 'manual') f.sortMode = false;
    ctx.rerender();
  } }, ITEM_SORTS.map(([v, label]) => h('option', { value: v }, label)));
  sortSel.value = f.sort;
  const tab = (k, label) => h('button', { class: f.kind === k ? 'active' : '', onclick: () => { f.kind = k; ctx.rerender(); } }, label);

  const inScope = (i) => f.scope === 'all' || (f.scope === 'private' ? !i.project_id : i.project_id === f.scope);
  const scoped = app.S.items.filter(inScope).filter((i) => i.kind === f.kind);
  const all = byTag(scoped, f.tag);
  const kids = [h('div', { class: 'row between' }, h('h1', null, f.kind === 'todo' ? 'Übersicht' : 'Notizen'), h('div', { class: 'row' }, sortSel, scopeSel)),
    h('div', { class: 'row between' }, h('div', { class: 'tabs' }, tab('todo', 'Todos'), tab('note', 'Notizen')),
      h('div', { class: 'row' },
        f.kind === 'todo' && h('button', { class: `icon-btn${f.sortMode ? ' active' : ''}`, title: f.sortMode ? 'Sortieren beenden' : 'Sortieren', 'aria-label': f.sortMode ? 'Sortieren beenden' : 'Sortieren', onclick: () => { f.sortMode = !f.sortMode; if (f.sortMode) { f.sort = 'manual'; setPref('sort:overview', f.sort); } ctx.rerender(); } }, iconEl('pencil')),
        f.kind === 'todo' && h('button', { class: 'icon-btn', title: 'Todos kopieren', 'aria-label': 'Todos kopieren', onclick: () => copyTodosDialog(all, f.scope === 'all' || f.scope === 'private' ? null : app.projectById(f.scope)?.name) }, iconEl('clipboard')))),
    tagBar(ctx, scoped, f)];

  if (f.kind === 'note') {
    const notes = f.sort === 'manual' ? [...all].sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1)) : sortItems(all, f.sort, app.projectById);
    kids.push(h('div', { class: 'card' }, notes.length ? h('ul', { class: 'list' }, notes.map((n) => itemRow(ctx, n, { showProject: true }))) : h('p', { class: 'empty' }, 'Keine Notizen. Mit dem + unten erfassen (Text /notiz).')));
    mount(root, ...kids); return;
  }

  const open = all.filter((i) => !i.done);
  const now = new Date();
  const sections = [
    ['overdue', 'Überfällig', open.filter((i) => dueBucket(i.due_at, now) === 'overdue')],
    ['today', 'Heute', open.filter((i) => dueBucket(i.due_at, now) === 'today')],
    ['soon', 'Diese Woche', open.filter((i) => dueBucket(i.due_at, now) === 'soon')],
    ['later', 'Später', open.filter((i) => dueBucket(i.due_at, now) === 'later')],
    ['none', 'Ohne Datum', open.filter((i) => !i.due_at)],
  ];
  for (const [key, label, list] of sections) {
    if (!list.length && key !== 'none') continue;
    // Manuell = bisheriges Verhalten (nach Fälligkeit, "Ohne Datum" nach Ziehreihenfolge); sonst gewählte Sortierung in jedem Abschnitt.
    const ordered = f.sort === 'manual' ? [...list].sort(key === 'none' ? sortByKey : byDue) : sortItems(list, f.sort, app.projectById);
    kids.push(h('h2', null, `${label} `, h('span', { class: 'muted small' }, ordered.length)),
      h('div', { class: `card dropzone`, dataset: { zone: key } }, ordered.length
        ? h('ul', { class: 'list' }, ordered.map((i) => itemRow(ctx, i, { showProject: f.scope === 'all', handle: f.sortMode && key === 'none' })))
        : h('p', { class: 'empty' }, 'Nichts offen.')));
  }
  const done = all.filter((i) => i.done).sort((a, b) => ((a.done_at || '') < (b.done_at || '') ? 1 : -1));
  kids.push(h('div', { class: 'row' }, h('button', { class: 'ghost', onclick: () => { f.showDone = !f.showDone; ctx.rerender(); } }, `${f.showDone ? '▾' : '▸'} Erledigt (${done.length})`)));
  if (f.showDone) kids.push(h('div', { class: 'card' }, h('ul', { class: 'list' }, done.slice(0, 50).map((i) => itemRow(ctx, i, { showProject: true })))));
  mount(root, ...kids);

  // Sortieren nur in "Ohne Datum", und auch dort nur im Bearbeiten-Modus
  if (f.sortMode) {
    enableDnd(root, { zoneSelector: '[data-zone="none"]', onDrop: ({ id, before, after }) => {
      const list = open.filter((i) => !i.due_at).sort(sortByKey);
      app.actions.moveItem(id, { list, before, after });
    } });
  }
  void startOfDay; void colorClass; void route;
}
