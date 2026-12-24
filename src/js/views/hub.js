// Hub: Startseite mit Überblick; Bearbeitet wird in den jeweiligen Ansichten, der Hub führt nur dorthin.
import { h, mount, projectIcon } from '../ui.js';
import { itemRow } from '../components.js';
import { PROJECT_SORT_KEYS, sortProjects, favoritesFirst } from '../sorting.js';
import { iconEl } from '../icons.js';
import { getPref, formatDate } from '../util.js';
import { formatTarget } from '../timeline.js';
import { TILES, hubProjects, dueNow, upcomingGoals, projectSummary, weekStrip, statusNotes, recentProjects, hiddenTiles, setTileHidden, recentIds } from '../hub.js';

const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const STATUS_LABEL = { done: 'erledigt', overdue: 'überfällig', today: 'heute', open: '' };

const tile = (key, title, ...kids) => h('section', { class: 'card hub-tile', dataset: { tile: key } }, h('h2', null, title), ...kids);
const more = (href, label) => h('a', { class: 'small hub-more', href }, label);

export function renderHub(root, ctx) {
  const { app } = ctx;
  const now = new Date();
  const hidden = new Set(hiddenTiles());
  const projects = hubProjects(app.S.projects);
  const items = app.visibleItems();
  const goals = app.S.goals.filter((g) => projects.some((p) => p.id === g.project_id));
  const tiles = [];

  // Kachel 1: Heute und überfällig, mit Abhaken direkt hier
  if (!hidden.has('today')) {
    const due = dueNow(items, now);
    const shown = due.slice(0, 7);
    tiles.push(tile('today', `Heute und überfällig ${due.length ? `(${due.length})` : ''}`.trim(),
      shown.length ? h('ul', { class: 'list' }, shown.map((i) => itemRow(ctx, i, { showProject: true }))) : h('p', { class: 'empty' }, 'Nichts Dringendes.'),
      due.length > shown.length && h('p', { class: 'muted small' }, `+ ${due.length - shown.length} weitere`),
      more('#/overview', 'Alle Todos anzeigen')));
  }

  // Kachel 2: Projektkarten
  if (!hidden.has('projects')) {
    const sort = getPref('sort:projects', PROJECT_SORT_KEYS, 'open');
    const sums = new Map(projects.map((p) => [p.id, projectSummary(p, items, goals, now)]));
    const ordered = favoritesFirst(sortProjects(projects, sort, (p) => sums.get(p.id).open));
    const cards = ordered.slice(0, 8).map((p) => {
      const s = sums.get(p.id);
      return h('li', { class: 'hub-project' },
        h('a', { class: 'hub-project-link', href: `#/project/${p.id}` },
          h('span', { class: 'hub-project-name' }, projectIcon(p, { size: 18 }), h('span', null, p.name), p.is_favorite && h('span', { class: 'fav-mark', title: 'Favorit' }, iconEl('star', { size: 14 }))),
          h('span', { class: 'muted small hub-meta' }, `${s.open} offen`, s.overdue ? h('span', { class: 'badge overdue' }, `${s.overdue} überfällig`) : null),
          s.total > 0 && h('progress', { max: String(s.total), value: String(s.done), 'aria-label': `Fortschritt ${p.name}` }),
          s.next && h('span', { class: 'muted small hub-next' }, `Ziel: ${formatTarget(s.next.goal.target_date)} · ${s.next.goal.title}`)));
    });
    tiles.push(tile('projects', 'Projekte',
      cards.length ? h('ul', { class: 'hub-projects' }, cards) : h('p', { class: 'empty' }, 'Noch keine Projekte. Unter «Projekte» das erste anlegen.'),
      more('#/projects', ordered.length > 8 ? `Alle Projekte (${ordered.length})` : 'Zu den Projekten')));
  }

  // Kachel 3: anstehende Ziele aller Projekte (nur Projekte mit eingeblendeter Timeline)
  if (!hidden.has('goals')) {
    const rows = upcomingGoals(projects, goals, items, now, 6);
    tiles.push(tile('goals', 'Anstehende Ziele',
      rows.length ? h('ul', { class: 'list hub-goals' }, rows.map((r) => h('li', { class: 'item' },
        h('div', { class: 'grow' },
          h('div', null, h('span', { class: 'muted small' }, `${formatTarget(r.goal.target_date)} `), h('a', { href: `#/project/${r.project.id}` }, r.goal.title),
            STATUS_LABEL[r.status] && h('span', { class: `badge ${r.status === 'overdue' ? 'overdue' : 'today'}` }, STATUS_LABEL[r.status])),
          h('div', { class: 'muted small' }, r.project.name, r.total > 0 ? ` · ${r.done}/${r.total} Todos` : ''),
          r.total > 0 && h('progress', { max: String(r.total), value: String(r.done), 'aria-label': 'Fortschritt' }))))) : h('p', { class: 'empty' }, 'Keine Ziele mit Datum. Timeline im Projekt unter dem Titel einblenden.')));
  }

  // Kachel 5: zuletzt geöffnet (Chips ganz oben)
  const recent = hidden.has('recent') ? [] : recentProjects(recentIds(), app.S.projects);
  // Kachel 6: Wochenstreifen
  if (!hidden.has('week')) {
    tiles.push(tile('week', 'Diese Woche', h('div', { class: 'week-strip' }, weekStrip(items, now).map((d) =>
      h('a', { class: `week-day${d.today ? ' today' : ''}`, href: '#/planner', title: `${d.count} offen` },
        h('span', { class: 'muted small' }, WEEKDAYS[d.date.getDay()]), h('strong', null, String(d.date.getDate())),
        h('span', { class: d.count ? 'badge' : 'muted small' }, String(d.count)))))));
  }
  // Kachel 7: Stand-Notizen
  if (!hidden.has('status')) {
    const notes = statusNotes(app.S.projects, now);
    if (notes.length) {
      tiles.push(tile('status', 'Aktueller Stand', h('ul', { class: 'list' }, notes.map((n) => h('li', { class: 'item' }, projectIcon(n.project, { size: 18 }),
        h('div', { class: 'grow' }, h('a', { href: `#/project/${n.project.id}` }, n.project.name),
          h('div', { class: 'note-line muted small' }, n.line),
          n.at && h('div', { class: `small ${n.days > 14 ? 'stale' : 'muted'}` }, `${formatDate(n.at)}${n.days > 14 ? ` · vor ${n.days} Tagen` : ''}`)))))));
    }
  }

  // Kachel 8: Sync-Hinweis, nur wenn etwas wartet oder nicht stimmt (Anzahl kommt asynchron)
  const syncBox = h('div', { class: 'card hub-sync', role: 'status', hidden: true });
  if (!hidden.has('sync')) {
    const bad = ['offline', 'server', 'rejected', 'error', 'auth'].includes(app.S.status?.state);
    ctx.sync.pendingCount().then((n) => {
      if (!n && !bad) return;
      syncBox.hidden = false;
      syncBox.replaceChildren(h('span', null, n ? `${n} Änderung${n === 1 ? '' : 'en'} noch nicht übertragen. ` : 'Synchronisation gestört. '),
        h('button', { type: 'button', onclick: () => ctx.sync.sync().catch(() => {}) }, 'Jetzt synchronisieren'), ' ', h('a', { href: '#/settings' }, 'Details'));
    }).catch(() => {});
  }

  const config = h('details', { class: 'hub-config' }, h('summary', { class: 'muted small' }, 'Kacheln anpassen'),
    h('div', { class: 'show-row' }, TILES.map(([key, label]) => h('label', { class: 'show-toggle' },
      h('input', { type: 'checkbox', checked: !hidden.has(key) || null, onchange: (e) => { setTileHidden(key, !e.target.checked); ctx.rerender(); } }), label))),
    h('p', { class: 'muted small' }, 'Gilt für dieses Gerät.'));

  mount(root, h('h1', null, 'Hub'), syncBox,
    recent.length > 0 && h('div', { class: 'hub-recent', role: 'group', 'aria-label': 'Zuletzt geöffnet' }, h('span', { class: 'muted small' }, 'Zuletzt:'),
      recent.map((p) => h('a', { class: 'chip', href: `#/project/${p.id}` }, projectIcon(p, { size: 14 }), ` ${p.name}`))),
    h('div', { class: 'hub-grid' }, tiles), config);
}
