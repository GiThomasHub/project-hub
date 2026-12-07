import { h, mount } from '../ui.js';
import { itemRow } from '../components.js';
import { addDays, startOfDay, dayKey, sortByKey } from '../util.js';
import { enableDnd } from '../dnd.js';

const WD = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

function mondayOf(d) { const x = startOfDay(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }

export function renderPlanner(root, ctx) {
  const { app } = ctx;
  const f = ctx.filters.planner ||= { offset: 0, scope: 'all' };
  const monday = addDays(mondayOf(new Date()), f.offset * 7);
  const days = [...Array(7)].map((_, i) => addDays(monday, i));
  const keys = days.map(dayKey);
  const scopeSel = h('select', { onchange: (e) => { f.scope = e.target.value; ctx.rerender(); } },
    h('option', { value: 'all' }, 'Alle Projekte'), h('option', { value: 'private' }, '🔒 Privat'), app.S.projects.map((p) => h('option', { value: p.id }, p.name)));
  scopeSel.value = f.scope;
  const todos = app.S.items.filter((i) => i.kind === 'todo' && !i.done)
    .filter((i) => f.scope === 'all' || (f.scope === 'private' ? !i.project_id : i.project_id === f.scope));
  const inDay = (k) => todos.filter((i) => i.plan_day === k).sort(sortByKey);
  const unplanned = todos.filter((i) => !i.plan_day).sort(sortByKey);
  const earlier = todos.filter((i) => i.plan_day && i.plan_day < dayKey(startOfDay(new Date()))).sort(sortByKey);

  const col = (d, k) => h('div', { class: `daycol dropzone${k === dayKey(new Date()) ? ' today' : ''}`, dataset: { zone: `day:${k}` } },
    h('h3', null, `${WD[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}.`),
    h('ul', { class: 'list' }, inDay(k).map((i) => itemRow(ctx, i, { handle: true, showProject: true }))));

  mount(root,
    h('div', { class: 'row between' }, h('h1', null, 'Planung'),
      h('div', { class: 'row' }, h('button', { onclick: () => { f.offset--; ctx.rerender(); } }, '‹'), h('button', { onclick: () => { f.offset = 0; ctx.rerender(); } }, 'Diese Woche'),
        h('button', { onclick: () => { f.offset++; ctx.rerender(); } }, '›'), scopeSel)),
    h('p', { class: 'muted small' }, 'Todos per Griff (⠿) auf einen Tag ziehen. Das Fälligkeitsdatum bleibt unverändert; die Planung ist dein Arbeitstag.'),
    h('div', { class: 'planner' }, days.map((d, i) => col(d, keys[i]))),
    earlier.length ? h('div', { class: 'card dropzone', dataset: { zone: 'earlier' } }, h('h3', null, `Früher geplant, nicht erledigt (${earlier.length})`), h('ul', { class: 'list' }, earlier.map((i) => itemRow(ctx, i, { handle: true, showProject: true })))) : null,
    h('div', { class: 'card dropzone', dataset: { zone: 'backlog' } }, h('h3', null, `Ungeplant (${unplanned.length})`),
      unplanned.length ? h('ul', { class: 'list' }, unplanned.slice(0, 100).map((i) => itemRow(ctx, i, { handle: true, showProject: true }))) : h('p', { class: 'empty' }, 'Alles eingeplant.')));

  enableDnd(root, { onDrop: ({ id, zone, before, after }) => {
    const plan_day = zone.startsWith('day:') ? zone.slice(4) : null;
    const list = zone.startsWith('day:') ? inDay(plan_day) : zone === 'earlier' ? earlier : unplanned;
    app.actions.moveItem(id, { list, before, after, plan_day });
  } });
}
