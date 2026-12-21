// Timeline eines Projekts: Ziele mit Zieldatum, darunter optional die Subziele; Todos lassen sich Zielen zuordnen.
import { h, modal, field, toast, confirmDialog } from '../ui.js';
import { iconEl } from '../icons.js';
import { buildTimeline, formatTarget, byTarget } from '../timeline.js';

const STATUS_LABEL = { done: 'erledigt', overdue: 'überfällig', today: 'heute', open: '' };

export function timelineCard(ctx, p) {
  const { app } = ctx;
  const goals = app.goalsOf(p.id);
  const showSubs = p.timeline_subgoals !== false;
  const nodes = buildTimeline(goals, app.S.items.filter((i) => i.project_id === p.id), { subgoals: showSubs });
  const subsToggle = h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: showSubs || null, onchange: async (e) => { await app.actions.updateProject(p.id, { timeline_subgoals: e.target.checked }); await app.reload(); } }), 'Subziele anzeigen');

  const node = (n) => {
    const g = n.goal;
    return h('li', { class: `tl-item tl-${n.status} tl-l${n.level}` },
      h('button', { type: 'button', class: 'tl-dot', role: 'checkbox', 'aria-checked': String(!!g.done), title: g.done ? 'Als offen markieren' : 'Als erledigt markieren', 'aria-label': `${g.title} erledigt`,
        onclick: async () => { await app.actions.updateGoal(g.id, { done: !g.done }); ctx.rerender(); } }),
      h('div', { class: 'tl-body' },
        h('div', { class: 'tl-line' },
          g.target_date && h('span', { class: 'tl-date' }, formatTarget(g.target_date)),
          h('button', { type: 'button', class: 'tl-title', onclick: () => goalDialog(ctx, p, { goal: g }) }, g.title),
          STATUS_LABEL[n.status] && h('span', { class: `badge ${n.status === 'overdue' ? 'overdue' : n.status === 'today' ? 'today' : ''}` }, STATUS_LABEL[n.status])),
        n.total > 0 && h('div', { class: 'tl-progress' }, h('progress', { max: String(n.total), value: String(n.done), 'aria-label': 'Fortschritt der Todos' }), h('span', { class: 'muted small' }, `${n.done}/${n.total} Todos`)),
        !showSubs && n.subCount > 0 && h('div', { class: 'muted small' }, `${n.subCount} Subziel${n.subCount === 1 ? '' : 'e'} ausgeblendet`),
        n.level === 0 && showSubs && n.subCount === 0 && h('button', { type: 'button', class: 'link small', onclick: () => goalDialog(ctx, p, { parent: g }) }, '+ Subziel')));
  };
  return h('div', { class: 'card timeline' },
    h('div', { class: 'card-head' }, h('h3', null, 'Timeline'), h('div', { class: 'row' }, subsToggle,
      h('button', { type: 'button', title: 'Neues Ziel', onclick: () => goalDialog(ctx, p, {}) }, '+ Ziel'))),
    nodes.length ? h('ol', { class: 'tl' }, nodes.map(node)) : h('p', { class: 'muted small' }, 'Noch keine Ziele: Datum und Bezeichnung festhalten, Subziele anhängen und Todos zuordnen.'));
}

// Ziel anlegen oder bearbeiten. Hauptziele zeigen ihre Subziele und können neue anlegen.
export function goalDialog(ctx, p, { goal = null, parent = null }) {
  const { app } = ctx;
  const isSub = !!(parent || goal?.parent_id);
  modal(goal ? (isSub ? 'Subziel' : 'Ziel') : (parent ? 'Neues Subziel' : 'Neues Ziel'), (body, close) => {
    const title = h('input', { maxlength: 200, value: goal?.title || '', placeholder: 'z. B. Beta-Version veröffentlichen', onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); save(); } } });
    const date = h('input', { type: 'date', value: goal?.target_date || '' });
    const done = h('input', { type: 'checkbox', checked: goal?.done || null });
    let saving = false;
    const save = async () => {
      if (saving) return;
      if (!title.value.trim()) return toast('Bezeichnung fehlt', 'error');
      saving = true;
      try {
        const fields = { title: title.value.trim(), target_date: date.value || null, done: done.checked };
        if (goal) await app.actions.updateGoal(goal.id, fields);
        else await app.actions.createGoal(p.id, { ...fields, parent_id: parent?.id || null });
        close(); ctx.rerender();
      } finally { saving = false; }
    };
    const subs = goal && !goal.parent_id ? app.goalsOf(p.id).filter((g) => g.parent_id === goal.id).sort(byTarget) : [];
    body.append(field('Ziel', title), h('div', { class: 'row' }, h('div', { class: 'grow' }, field('Zieldatum', date))),
      h('label', { class: 'row' }, done, 'Erledigt'));
    if (goal && !isSub) {
      body.append(h('h3', null, 'Subziele'),
        subs.length ? h('ul', { class: 'list' }, subs.map((s) => h('li', { class: 'item' },
          h('div', { class: 'grow' }, h('button', { type: 'button', class: 'link', onclick: () => { close(); goalDialog(ctx, p, { goal: s }); } }, s.title), ' ', h('span', { class: 'muted small' }, formatTarget(s.target_date))),
          s.done && h('span', { class: 'badge' }, 'erledigt')))) : h('p', { class: 'muted small' }, 'Noch keine Subziele.'),
        h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => { close(); goalDialog(ctx, p, { parent: goal }); } }, '+ Subziel')));
    }
    body.append(h('div', { class: 'row between' },
      goal ? h('button', { class: 'danger', onclick: async () => {
        const n = app.goalsOf(p.id).filter((g) => g.parent_id === goal.id).length;
        if (!(await confirmDialog(`${isSub ? 'Subziel' : 'Ziel'} «${goal.title}»${n ? ` samt ${n} Subziel${n === 1 ? '' : 'en'}` : ''} löschen? Zugeordnete Todos bleiben erhalten.`))) return;
        await app.actions.deleteGoal(goal.id); close(); ctx.rerender();
      } }, 'Löschen') : h('span'),
      h('div', { class: 'row' }, h('button', { onclick: close }, 'Abbrechen'), h('button', { class: 'primary', onclick: save }, 'Speichern'))));
    setTimeout(() => title.focus(), 0);
  }, { small: true });
}
