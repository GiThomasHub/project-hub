import { h, mount } from '../ui.js';
import { itemRow, prSwitch, prsShown } from '../components.js';
import { withoutPrs } from '../hub.js';
import { buildDays, groupPlan } from '../planlogic.js';

const WD = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const DEFAULT_DAYS = 7; const MAX_DAYS = 28; const MORE_STEP = 7;

// Nur Ansicht: Die Zuteilung zu einem Tag erfolgt in der Detailkarte (Fällig am), nicht per Drag and Drop.
export function renderPlanner(root, ctx) {
  const { app } = ctx;
  const f = ctx.filters.planner ||= { start: 0, count: DEFAULT_DAYS, scope: 'all' };
  const now = new Date();
  const days = buildDays(now, f.start, f.count);
  const shown = app.S.projects.filter((p) => !p.is_secret && p.status !== 'archived'); // geheime/archivierte Projekte nur im Projekt selbst
  if (f.scope !== 'all' && f.scope !== 'private' && !shown.some((p) => p.id === f.scope)) f.scope = 'all';
  const scopeSel = h('select', { class: 'compact', 'aria-label': 'Projekt', onchange: (e) => { f.scope = e.target.value; ctx.rerender(); } },
    h('option', { value: 'all' }, 'Alle Projekte'), h('option', { value: 'private' }, 'Privat'), shown.map((p) => h('option', { value: p.id }, p.name)));
  scopeSel.value = f.scope;
  const todos = withoutPrs(app.visibleItems(), prsShown()).filter((i) => f.scope === 'all' || (f.scope === 'private' ? !i.project_id : i.project_id === f.scope));
  const g = groupPlan(todos, now, days);
  const todayKey = days.find((d) => d.date.toDateString() === now.toDateString())?.key;

  const col = (d) => {
    const list = g.byDay[d.key];
    return h('div', { class: `daycol${d.key === todayKey ? ' today' : ''}` },
      h('h3', null, h('span', null, d.key === todayKey ? 'Heute' : WD[d.date.getDay()], ' ', h('span', { class: 'muted' }, `${d.date.getDate()}.${d.date.getMonth() + 1}.`)), h('span', { class: 'muted small' }, list.length || '')),
      list.length ? h('ul', { class: 'list' }, list.map((i) => itemRow(ctx, i, { showProject: true }))) : h('p', { class: 'empty' }, 'Nichts geplant'));
  };

  const step = Math.max(1, f.count);
  mount(root,
    h('div', { class: 'row between' }, h('h1', null, 'Planung'), scopeSel),
    h('div', { class: 'row' }, h('button', { onclick: () => { f.start -= step; ctx.rerender(); }, 'aria-label': 'Früher' }, '‹'),
      h('button', { onclick: () => { f.start = 0; ctx.rerender(); } }, 'Heute'), h('button', { onclick: () => { f.start += step; ctx.rerender(); }, 'aria-label': 'Später' }, '›'), prSwitch(ctx)),
    g.overdue.length ? h('div', { class: 'card' }, h('h3', null, `Überfällig (${g.overdue.length})`), h('ul', { class: 'list' }, g.overdue.map((i) => itemRow(ctx, i, { showProject: true })))) : null,
    h('div', { class: 'planner' }, days.map(col)),
    h('div', { class: 'more' },
      f.count < MAX_DAYS && h('button', { onclick: () => { f.count = Math.min(MAX_DAYS, f.count + MORE_STEP); ctx.rerender(); } }, 'Mehr Tage anzeigen'),
      f.count > DEFAULT_DAYS && h('button', { onclick: () => { f.count = DEFAULT_DAYS; ctx.rerender(); } }, 'Weniger anzeigen')));
}
