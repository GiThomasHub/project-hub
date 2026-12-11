import { h, toast } from '../ui.js';
import { field } from '../ui.js';
import { iconEl } from '../icons.js';

const TIERS = [['fast', 'Schnell (Haiku)'], ['balanced', 'Ausgewogen (Sonnet)'], ['deep', 'Tief (Opus)'], ['frontier', 'Frontier (Fable)']];
const EFFORTS = [['low', 'niedrig'], ['medium', 'mittel'], ['high', 'hoch'], ['xhigh', 'sehr hoch'], ['max', 'maximal']];
const ACTIONS = [
  ['challenge', 'alert', 'Challenge me', 'Hinterfragt Annahmen, Risiken und Lücken'],
  ['inputs', 'bulb', 'Zusätzliche Inputs', 'Schlägt fehlende Infos, Ideen und nächste Schritte vor'],
  ['structure', 'list', 'Strukturieren', 'Schärft Titel, gliedert Notizen in Todos, fasst Doppeltes zusammen'],
  ['breakdown', 'branch', 'Zerlegen', 'Teilt offene Todos in kleine Schritte'],
];
const TYPE_LABEL = { risk: 'Risiko', question: 'Frage', gap: 'Lücke', idea: 'Idee' };

export function llmPanel(ctx, project) {
  const { app, api } = ctx;
  const set = app.S.settings || { llm_tier: 'balanced', llm_effort: 'medium' };
  const tier = h('select', null, TIERS.map(([v, l]) => h('option', { value: v }, l))); tier.value = set.llm_tier;
  const effort = h('select', null, EFFORTS.map(([v, l]) => h('option', { value: v }, l))); effort.value = set.llm_effort;
  const out = h('div');
  const box = h('div', { class: 'card' }, h('h3', null, 'KI-Assistent'));

  if (project?.llm_optout) {
    box.append(h('p', { class: 'muted' }, 'Für dieses Projekt ist KI deaktiviert (Projekt-Einstellungen).'));
    return box;
  }
  box.append(h('p', { class: 'muted small' }, 'Sendet Titel und Texte dieses Projekts an die Claude-API von Anthropic (USA) mit deinem eigenen Key. Keine Anhänge. Ergebnisse sind Vorschläge; nichts wird ohne deine Bestätigung gespeichert.'),
    h('div', { class: 'row' }, h('div', { class: 'grow' }, field('Modell', tier)), h('div', { class: 'grow' }, field('Aufwand', effort))));
  const buttons = ACTIONS.map(([action, ic, label, tip]) => h('button', { title: tip, onclick: async (e) => {
    buttons.forEach((b) => { b.disabled = true; });
    out.replaceChildren(h('p', { class: 'muted', role: 'status' }, 'Denke nach … (bis zu 90 Sekunden)'));
    try {
      const r = await api.fn('llm', { action, project_id: project?.id ?? null, tier: tier.value, effort: effort.value });
      renderProposal(ctx, out, r, project);
    } catch (err) {
      out.replaceChildren(h('p', { role: 'alert', class: 'badge overdue' }, err.message));
      toast(err.message, 'error');
    } finally { buttons.forEach((b) => { b.disabled = false; }); }
    void e;
  } }, iconEl(ic), ` ${label}`));
  box.append(h('div', { class: 'row' }, buttons), out);
  return box;
}

function renderProposal(ctx, out, r, project) {
  const { app, api } = ctx;
  const p = r.proposal;
  const checks = [];
  const row = (kind, label, payload) => {
    const c = h('input', { type: 'checkbox', checked: true, 'aria-label': 'Übernehmen' });
    checks.push({ c, kind, payload });
    return h('label', { class: 'finding' }, c, h('span', null, label));
  };
  const nodes = [h('p', null, h('strong', null, p.summary || 'Ergebnis'))];
  if (p.findings.length) nodes.push(h('h3', null, 'Erkenntnisse'), ...p.findings.map((f) => h('div', { class: 'finding' }, h('span', { class: 'badge' }, TYPE_LABEL[f.type]), h('span', null, f.text))));
  if (p.new_items.length) nodes.push(h('h3', null, 'Neue Einträge'), ...p.new_items.map((n) => row('new', [n.kind === 'note' ? iconEl('note', { size: 14 }) : '☐', ` ${n.title}${n.body ? ` – ${n.body.slice(0, 160)}` : ''}`], n)));
  if (p.edits.length) nodes.push(h('h3', null, 'Änderungen'), ...p.edits.map((e) => {
    const it = app.S.items.find((i) => i.id === e.item_id);
    return row('edit', `✎ «${it?.title ?? '?'}» → ${e.title ?? ''}${e.body !== undefined ? ' (Text neu)' : ''}`, e);
  }));
  if (p.dropped) nodes.push(h('p', { class: 'muted small' }, `${p.dropped} ungültige Teile der KI-Antwort wurden verworfen.`));
  nodes.push(h('p', { class: 'muted small' }, `Modell ${r.model} · ca. ${Number(r.cost_usd).toFixed(4)} USD (Schätzung)`));
  const actionable = p.new_items.length + p.edits.length > 0;
  nodes.push(h('div', { class: 'row' },
    actionable && h('button', { class: 'primary', onclick: async () => {
      let n = 0;
      for (const { c, kind, payload } of checks) {
        if (!c.checked) continue;
        if (kind === 'new') { await app.actions.createItem({ kind: payload.kind, title: payload.title, body: payload.body || '', priority: payload.priority ?? 0, tags: payload.tags || [], project_id: project?.id ?? null }); n++; }
        else { const { item_id, ...patch } = payload; await app.actions.updateItem(item_id, patch); n++; }
      }
      if (r.proposal_id) api.patch(`llm_proposals?id=eq.${r.proposal_id}`, { status: 'accepted', updated_at: new Date().toISOString() }).catch(() => {});
      toast(`${n} Vorschläge übernommen`, 'ok'); out.replaceChildren();
    } }, 'Ausgewählte übernehmen'),
    h('button', { onclick: () => { if (r.proposal_id) api.patch(`llm_proposals?id=eq.${r.proposal_id}`, { status: 'rejected', updated_at: new Date().toISOString() }).catch(() => {}); out.replaceChildren(); } }, 'Verwerfen')));
  out.replaceChildren(...nodes);
}
