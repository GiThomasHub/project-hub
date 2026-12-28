import { h, mount, field, toast, confirmDialog } from '../ui.js';
import { connectorCard } from './connector.js';

const TIER_HELP = 'Schnell = günstig, für Routine. Ausgewogen = Standard. Tief/Frontier = gründlicher, teurer. Aufwand steuert, wie viel das Modell nachdenkt (Haiku höchstens «hoch»). Preise ändern sich: bitte auf der Anthropic-Preisseite prüfen.';

export async function renderSettings(root, ctx) {
  const { app, api, store } = ctx;
  mount(root, h('h1', null, 'Einstellungen'), h('p', { class: 'muted' }, 'Lade …'));
  let secrets = [];
  try { secrets = await api.select('user_secrets?select=name,hint,updated_at'); } catch { /* offline */ }
  let spent = null;
  try {
    const since = new Date(); since.setDate(1); since.setHours(0, 0, 0, 0);
    const runs = await api.select(`llm_runs?select=cost_usd&created_at=gte.${encodeURIComponent(since.toISOString())}`);
    spent = runs.reduce((s, r) => s + Number(r.cost_usd), 0);
  } catch { /* offline */ }
  const s = app.S.settings || { llm_tier: 'balanced', llm_effort: 'medium', monthly_budget_usd: 10 };

  const keyCard = (name, label, placeholder, help) => {
    const have = secrets.find((x) => x.name === name);
    const input = h('input', { type: 'password', autocomplete: 'off', placeholder, spellcheck: 'false' });
    return h('div', { class: 'card' }, h('h3', null, label),
      h('p', { class: 'muted small' }, help),
      have ? h('p', null, `Hinterlegt: `, h('span', { class: 'kbd' }, have.hint)) : h('p', { class: 'muted' }, 'Nicht hinterlegt.'),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, input),
        h('button', { class: 'primary', onclick: async () => {
          try { await api.fn('keys', { action: 'set', name, value: input.value }); input.value = ''; toast('Gespeichert (verschlüsselt, nie wieder lesbar)', 'ok'); renderSettings(root, ctx); }
          catch (e) { toast(e.message, 'error'); }
        } }, 'Speichern'),
        have && h('button', { onclick: async () => { if (await confirmDialog('Schlüssel entfernen?', 'Entfernen')) { await api.fn('keys', { action: 'delete', name }); renderSettings(root, ctx); } } }, 'Entfernen')));
  };

  const tier = h('select', null, [['fast', 'Schnell (Haiku)'], ['balanced', 'Ausgewogen (Sonnet)'], ['deep', 'Tief (Opus)'], ['frontier', 'Frontier (Fable)']].map(([v, l]) => h('option', { value: v }, l))); tier.value = s.llm_tier;
  const effort = h('select', null, [['low', 'niedrig'], ['medium', 'mittel'], ['high', 'hoch'], ['xhigh', 'sehr hoch'], ['max', 'maximal']].map(([v, l]) => h('option', { value: v }, l))); effort.value = s.llm_effort;
  const budget = h('input', { type: 'number', min: 0, max: 1000, step: 1, value: s.monthly_budget_usd });
  const failed = await ctx.sync.failedEntries();
  const retry = async () => { await ctx.sync.sync().catch(() => {}); renderSettings(root, ctx); };
  const failedCard = failed.length > 0 && h('div', { class: 'card' }, h('h3', null, `Nicht übertragen (${failed.length})`),
    h('p', { class: 'muted small' }, 'Diese Änderungen liegen nur auf diesem Gerät. Sie werden bei jedem Sync erneut versucht.'),
    h('ul', { class: 'list' }, failed.map((f) => h('li', { class: 'item' },
      h('div', { class: 'grow' }, h('div', null, f.row.title || f.row.name || f.table), h('div', { class: 'muted small' }, `${f.table} · ${f.error.status} · ${f.error.msg}`)),
      h('button', { onclick: async () => { if (await confirmDialog('Diese Änderung verwerfen? Sie wird nie an den Server gesendet.', 'Verwerfen')) { await ctx.sync.discard(f.seq); await retry(); } } }, 'Verwerfen')))),
    h('button', { class: 'primary', onclick: retry }, 'Erneut senden'));

  const connector = await connectorCard(ctx, () => renderSettings(root, ctx));

  mount(root, h('h1', null, 'Einstellungen'),
    failedCard,
    h('div', { class: 'card' }, h('h3', null, 'Konto'), h('p', null, api.user?.email || '–'),
      h('div', { class: 'row' }, h('button', { onclick: async () => { await api.signOut(); location.hash = '#/'; location.reload(); } }, 'Abmelden'))),
    keyCard('claude_api_key', 'Claude-API-Key', 'sk-ant-…', 'Dein eigener Key von console.anthropic.com. Wird serverseitig verschlüsselt gespeichert und nur von der KI-Funktion verwendet.'),
    connector,
    h('div', { class: 'card' }, h('h3', null, 'KI-Standardwerte'), h('p', { class: 'muted small' }, TIER_HELP),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, field('Modell', tier)), h('div', { class: 'grow' }, field('Aufwand', effort)), h('div', { class: 'grow' }, field('Monatsbudget (USD)', budget))),
      spent !== null && h('p', { class: 'muted small' }, `Verbrauch diesen Monat (Schätzung): ${spent.toFixed(2)} USD`),
      h('button', { class: 'primary', onclick: async () => { try { await app.actions.saveSettings({ llm_tier: tier.value, llm_effort: effort.value, monthly_budget_usd: Math.max(0, Math.min(1000, +budget.value || 0)) }); toast('Gespeichert', 'ok'); } catch (e) { toast(e.message, 'error'); } } }, 'Speichern')),
    keyCard('github_token', 'GitHub-Token', 'github_pat_…', 'Fine-grained Token, nur für die gewünschten Repos: Contents R/W, Pull requests R/W, Actions R (für den CI-Status), Metadata R. todo.md wird nie auf den Standardbranch geschrieben, sondern auf project-hub/todo mit Draft-PR.'),
    h('div', { class: 'card' }, h('h3', null, 'Daten'),
      h('div', { class: 'row' },
        h('button', { onclick: async () => {
          const data = { exported_at: new Date().toISOString(), projects: await store.getAll('projects'), items: await store.getAll('items'), attachments: await store.getAll('attachments'), project_groups: await store.getAll('project_groups'), project_goals: await store.getAll('project_goals') };
          const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })), download: `project-hub-export-${new Date().toISOString().slice(0, 10)}.json` });
          a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        } }, 'Export (JSON)'),
        h('button', { onclick: async () => { const n = await ctx.sync.pendingCount(); if (await confirmDialog(`Lokalen Cache leeren und neu vom Server laden? ${n ? `${n} noch nicht gesendete Änderungen gehen verloren.` : 'Alle Änderungen sind übertragen.'}`, 'Leeren')) { await store.clear(); location.reload(); } } }, 'Lokalen Cache zurücksetzen'))));
}
