import { h, mount, modal, field, toast, projectIcon, iconPicker, sortControl } from '../ui.js';
import { iconEl } from '../icons.js';
import { dueBucket, getPref, setPref, formatDate } from '../util.js';
import { PROJECT_SORTS, PROJECT_SORT_KEYS, sortProjects, splitFavorites } from '../sorting.js';
import { favoriteButton } from '../components.js';
import { enableDnd } from '../dnd.js';
import { keyBetween } from '../fracindex.js';

export function renderProjects(root, ctx) {
  const { app } = ctx;
  const f = ctx.filters.projects ||= { sortMode: false, sort: getPref('sort:projects', PROJECT_SORT_KEYS, 'open') };
  const active = app.S.projects.filter((p) => p.status !== 'archived');
  const openTodos = new Map(active.map((p) => [p.id, app.itemsOf(p.id, 'todo').filter((t) => !t.done)]));
  const sortSel = sortControl({ label: 'Sortieren nach', options: PROJECT_SORTS, value: f.sort, onChange: (v) => {
    f.sort = v; setPref('sort:projects', v);
    if (v !== 'manual') f.sortMode = false;
    ctx.rerender();
  } });
  const row = (p) => {
    const todos = openTodos.get(p.id);
    const over = todos.filter((t) => dueBucket(t.due_at) === 'overdue').length;
    // Stand nur als Zeile, wenn er angezeigt werden soll (nicht bei ausgeblendetem Stand und nicht bei geheimen Projekten)
    const note = p.show_progress === false || p.is_secret ? null : (p.progress_note || '').trim().split('\n').find((l) => l.trim());
    return h('li', { class: 'item', dataset: { id: p.id } },
      f.sortMode && h('span', { class: 'handle', title: 'Ziehen zum Sortieren' }, '⠿'),
      projectIcon(p, { size: 20 }),
      h('div', { class: 'grow' },
        h('a', { href: `#/project/${p.id}` }, p.name, ' ',
          h('span', { class: 'muted small' }, `${todos.length} offen`), over ? h('span', { class: 'badge overdue' }, `${over} überfällig`) : null,
          p.status === 'paused' ? h('span', { class: 'badge' }, 'pausiert') : null,
          p.is_secret ? h('span', { class: 'badge', title: 'Geheim: Todos und Notizen nur im Projekt' }, iconEl('lock', { size: 12 }), ' geheim') : null),
        // Letzter Stand als eine Zeile: Überblick über viele Projekte, ohne jedes zu öffnen
        note && h('div', { class: 'note-line muted small', title: 'Aktueller Stand' }, p.progress_note_at ? `${formatDate(p.progress_note_at)} · ${note}` : note)),
      favoriteButton(ctx, p));
  };
  // Favoriten als eigene Tabelle zuoberst; jedes Projekt erscheint nur einmal. Ohne Favoriten bleibt es bei einer Liste.
  const [favorites, others] = splitFavorites(sortProjects(active, f.sort, (p) => openTodos.get(p.id).length));
  const table = (zone, list) => h('div', { class: 'card dropzone', dataset: { zone } }, h('ul', { class: 'list' }, list.map(row)));
  const archived = app.S.projects.filter((p) => p.status === 'archived');
  mount(root,
    h('div', { class: 'row between' }, h('h1', null, 'Projekte'), h('button', { class: 'primary', onclick: () => newProjectDialog(ctx) }, '+ Projekt')),
    // Sortierung rechts über der Liste; der Stift (Reihenfolge ziehen) erscheint nur bei «Manuell», links der Auswahl
    h('div', { class: 'sortbar' },
      f.sort === 'manual' && h('button', { class: `icon-btn${f.sortMode ? ' active' : ''}`, title: f.sortMode ? 'Sortieren beenden' : 'Reihenfolge ändern', 'aria-label': f.sortMode ? 'Sortieren beenden' : 'Reihenfolge ändern', onclick: () => { f.sortMode = !f.sortMode; ctx.rerender(); } }, iconEl('pencil')),
      sortSel),
    favorites.length > 0 && [h('h2', { class: 'fav-title' }, 'Favoriten'), table('favorites', favorites), others.length > 0 && h('h2', { class: 'fav-title' }, 'Weitere Projekte')],
    others.length ? table('projects', others) : !favorites.length && h('div', { class: 'card' }, h('p', { class: 'empty' }, 'Noch keine Projekte.')),
    archived.length ? h('details', { class: 'archive' }, h('summary', { class: 'muted' }, `Archiviert (${archived.length})`),
      h('div', { class: 'card' }, h('ul', { class: 'list' }, archived.map((p) => h('li', { class: 'item' },
        projectIcon(p, { size: 20 }),
        h('div', { class: 'grow' }, h('a', { href: `#/project/${p.id}` }, p.name)),
        h('button', { onclick: async () => { await app.actions.updateProject(p.id, { status: 'active' }); await app.reload(); toast('Projekt wiederhergestellt', 'ok'); } }, 'Wiederherstellen')))))) : null);
  if (f.sortMode) {
    enableDnd(root, { zoneSelector: '.dropzone', onDrop: async ({ id, zone, before, after }) => {
      const list = active; // app.S.projects ist bereits nach sort_key geordnet
      const a = before ? list.find((p) => p.id === before)?.sort_key : null; const b = after ? list.find((p) => p.id === after)?.sort_key : null;
      await app.actions.updateProject(id, { sort_key: keyBetween(a ?? null, b ?? null), is_favorite: zone === 'favorites' }); // in die andere Tabelle ziehen = Stern setzen/entfernen
      await app.reload();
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
