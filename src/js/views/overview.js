import { h, mount, colorClass, sortControl, tabList } from '../ui.js';
import { itemRow, tagBar, byTag, copyTodosDialog, prSwitch, prsShown } from '../components.js';
import { withoutPrs } from '../hub.js';
import { iconEl } from '../icons.js';
import { dueBucket, startOfDay, sortByKey, getPref, setPref } from '../util.js';
import { itemSortOptions, sortItems, SORT_ALIASES } from '../sorting.js';
import { enableDnd } from '../dnd.js';

export function renderOverview(root, ctx, route) {
  const { app } = ctx;
  const f = ctx.filters.overview ||= { scope: 'all', kind: 'todo', showDone: false, sortMode: false, sorts: {} };
  if (ctx.openNotes) { f.kind = 'note'; f.scope = 'all'; f.tag = null; ctx.openNotes = false; } // Einstieg aus dem Hub
  // Geheime und archivierte Projekte erscheinen weder in der Auswahl noch mit ihren Einträgen (nur im Projekt selbst)
  const shown = app.S.projects.filter((p) => !p.is_secret && p.status !== 'archived');
  if (f.scope !== 'all' && f.scope !== 'private' && !shown.some((p) => p.id === f.scope)) f.scope = 'all';
  const scopeSel = h('select', { class: 'compact', 'aria-label': 'Bereich', onchange: (e) => { f.scope = e.target.value; ctx.rerender(); } },
    h('option', { value: 'all' }, 'Alle'), h('option', { value: 'private' }, 'Privat (ohne Projekt)'),
    shown.map((p) => h('option', { value: p.id }, p.name)));
  scopeSel.value = f.scope;
  // Sortierung je Tabelle (Überfällig, Heute, …, Notizen): Auswahl rechtsbündig über der jeweiligen Tabelle.
  // Standard Projekt; frühere gemeinsame Einstellung gilt als Vorgabe, solange sie für die Tabelle passt.
  const sortOf = (table) => {
    const keys = itemSortOptions(table).map(([k]) => k);
    return (f.sorts[table] ||= getPref(`sort:overview:${table}`, keys, getPref('sort:overview', keys, 'project', SORT_ALIASES), SORT_ALIASES));
  };
  const sortSelect = (table, label) => sortControl({ label: `Sortieren nach (${label})`, options: itemSortOptions(table), value: sortOf(table), onChange: (v) => {
    f.sorts[table] = v; setPref(`sort:overview:${table}`, v);
    if (table === 'none' && v !== 'manual') f.sortMode = false;
    ctx.rerender();
  } });

  const inScope = (i) => f.scope === 'all' || (f.scope === 'private' ? !i.project_id : i.project_id === f.scope);
  const scoped = withoutPrs(app.visibleItems().filter(inScope).filter((i) => i.kind === f.kind), prsShown());
  const all = byTag(scoped, f.tag);
  const kids = [h('div', { class: 'row between' }, h('h1', null, f.kind === 'todo' ? 'Übersicht' : 'Notizen'), scopeSel),
    tabList({ label: 'Übersichtsbereiche', items: [['todo', 'Todos'], ['note', 'Notizen']], active: f.kind, onSelect: (k) => { f.kind = k; ctx.rerender(); } }),
    tagBar(ctx, scoped, f),
    f.kind === 'todo' && h('div', { class: 'row pr-row' }, prSwitch(ctx))];

  if (f.kind === 'note') {
    const notes = sortItems(all, sortOf('notes'), app.projectById);
    kids.push(h('div', { class: 'sortbar' }, sortSelect('notes', 'Notizen')), h('div', { class: 'card' }, notes.length ? h('ul', { class: 'list' }, notes.map((n) => itemRow(ctx, n, { showProject: true }))) : h('p', { class: 'empty' }, 'Keine Notizen. Mit dem + unten erfassen (Text /notiz).')));
    mount(root, ...kids); return;
  }

  const projectName = f.scope === 'all' || f.scope === 'private' ? null : app.projectById(f.scope)?.name;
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
    const ordered = sortItems(list, sortOf(key), app.projectById);
    kids.push(h('div', { class: 'section-head' }, h('h2', null, `${label} `, h('span', { class: 'muted small' }, ordered.length)),
      // Kopieren der Todos dieser Tabelle, links neben der Sortierung (auf dem Handy bleibt es bei der Überschrift, die Sortierung rutscht darunter)
      ordered.length > 0 && h('button', { class: 'icon-btn copy-btn', title: `${label} kopieren`, 'aria-label': `${label} kopieren`, onclick: () => copyTodosDialog(ordered, projectName) }, iconEl('clipboard')),
      h('div', { class: 'row' },
        key === 'none' && sortOf('none') === 'manual' && h('button', { class: `icon-btn${f.sortMode ? ' active' : ''}`, title: f.sortMode ? 'Sortieren beenden' : 'Reihenfolge ändern', 'aria-label': f.sortMode ? 'Sortieren beenden' : 'Reihenfolge ändern', onclick: () => { f.sortMode = !f.sortMode; ctx.rerender(); } }, iconEl('pencil')),
        sortSelect(key, label))),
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
