import { h, mount } from '../ui.js';
import { itemRow } from '../components.js';
import { enableDnd } from '../dnd.js';
import { buildDays, groupPlan, dueForDrop } from '../planlogic.js';

const WD = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const DEFAULT_DAYS = 3; const MAX_DAYS = 14;

export function renderPlanner(root, ctx) {
  const { app } = ctx;
  const f = ctx.filters.planner ||= { start: 0, count: DEFAULT_DAYS, scope: 'all', showAllNoDate: false };
  const now = new Date();
  const days = buildDays(now, f.start, f.count);
  const scopeSel = h('select', { 'aria-label': 'Projekt', onchange: (e) => { f.scope = e.target.value; ctx.rerender(); } },
    h('option', { value: 'all' }, 'Alle Projekte'), h('option', { value: 'private' }, '🔒 Privat'), app.S.projects.map((p) => h('option', { value: p.id }, p.name)));
  scopeSel.value = f.scope;
  const todos = app.S.items.filter((i) => f.scope === 'all' || (f.scope === 'private' ? !i.project_id : i.project_id === f.scope));
  const g = groupPlan(todos, now, days);
  const todayKey = days.find((d) => d.date.toDateString() === now.toDateString())?.key;

  const col = (d) => {
    const list = g.byDay[d.key];
    return h('div', { class: `daycol dropzone${d.key === todayKey ? ' today' : ''}`, dataset: { zone: `day:${d.key}` } },
      h('h3', null, h('span', null, d.key === todayKey ? 'Heute' : WD[d.date.getDay()], ' ', h('span', { class: 'muted' }, `${d.date.getDate()}.${d.date.getMonth() + 1}.`)), h('span', { class: 'muted small' }, list.length || '')),
      list.length ? h('ul', { class: 'list' }, list.map((i) => itemRow(ctx, i, { handle: true, showProject: true }))) : h('p', { class: 'empty' }, 'Nichts geplant'));
  };

  const step = Math.max(1, f.count);
  const shown = f.showAllNoDate ? g.nodate : g.nodate.slice(0, 8);
  mount(root,
    h('div', { class: 'row between' }, h('h1', null, 'Planung'), scopeSel),
    h('div', { class: 'row between' },
      h('div', { class: 'row' }, h('button', { onclick: () => { f.start -= step; ctx.rerender(); }, 'aria-label': 'Früher' }, '‹'),
        h('button', { onclick: () => { f.start = 0; ctx.rerender(); } }, 'Heute'), h('button', { onclick: () => { f.start += step; ctx.rerender(); }, 'aria-label': 'Später' }, '›')),
      h('span', { class: 'muted small' }, 'Ziehen (⠿) auf einen Tag setzt das Fälligkeitsdatum')),
    g.overdue.length ? h('div', { class: 'card', dataset: { zone: 'overdue' } }, h('h3', null, `Überfällig (${g.overdue.length})`), h('ul', { class: 'list' }, g.overdue.map((i) => itemRow(ctx, i, { handle: true, showProject: true })))) : null,
    h('div', { class: 'planner' }, days.map(col)),
    h('div', { class: 'more' },
      f.count < MAX_DAYS && h('button', { onclick: () => { f.count = Math.min(MAX_DAYS, f.count + 4); ctx.rerender(); } }, 'Mehr Tage anzeigen'), ' ',
      f.count > DEFAULT_DAYS && h('button', { onclick: () => { f.count = DEFAULT_DAYS; ctx.rerender(); } }, 'Weniger anzeigen')),
    h('div', { class: 'card dropzone', dataset: { zone: 'nodate' } }, h('h3', null, `Ohne Datum (${g.nodate.length})`),
      g.nodate.length ? h('ul', { class: 'list' }, shown.map((i) => itemRow(ctx, i, { handle: true, showProject: true }))) : h('p', { class: 'empty' }, 'Alles hat ein Datum.'),
      g.nodate.length > 8 && h('button', { class: 'ghost', onclick: () => { f.showAllNoDate = !f.showAllNoDate; ctx.rerender(); } }, f.showAllNoDate ? 'Weniger anzeigen' : `Alle ${g.nodate.length} anzeigen`)));

  enableDnd(root, { onDrop: ({ id, zone, before, after }) => {
    const item = app.S.items.find((i) => i.id === id);
    if (!item) return;
    if (zone.startsWith('day:')) {
      const key = zone.slice(4);
      app.actions.moveItem(id, { list: g.byDay[key] || [], before, after, ...dueForDrop(item, key) });
    } else if (zone === 'nodate') {
      app.actions.moveItem(id, { list: g.nodate, before, after, due_at: null, due_has_time: false });
    } // Ablegen im Bereich «Überfällig» ändert nichts
  } });
}
