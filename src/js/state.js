// Zentraler Zustand: lokale Daten, Auswahl, Aktionen. Alle Schreibzugriffe laufen über sync.mutate (Outbox).
import { parseQuickAdd, withQuickDay } from './parse.js';
import { keyBetween } from './fracindex.js';
import { uuid, sortByKey } from './util.js';

export function createState({ sync, store, api }) {
  const S = { projects: [], groups: [], goals: [], items: [], attachments: [], settings: null, status: { state: 'idle' }, listeners: new Set() };
  const notify = () => S.listeners.forEach((f) => f());
  const sub = (f) => { S.listeners.add(f); return () => S.listeners.delete(f); };

  async function reload() {
    S.projects = (await store.getAll('projects')).filter((p) => !p.deleted_at).sort(sortByKey);
    S.groups = (await store.getAll('project_groups')).filter((g) => !g.deleted_at).sort(sortByKey);
    S.goals = (await store.getAll('project_goals')).filter((g) => !g.deleted_at).sort(sortByKey);
    S.items = (await store.getAll('items')).filter((i) => !i.deleted_at);
    S.attachments = (await store.getAll('attachments')).filter((a) => !a.deleted_at);
    notify();
  }

  // Nächste Fälligkeit für wiederholende Todos: wöchentlich +7 Tage, monatlich +1 Monat
  // (auf den letzten Tag des Zielmonats begrenzt, z. B. 31. Jan. -> 28./29. Feb.).
  function nextDue(iso, recur) {
    const d = new Date(iso);
    if (recur === 'weekly') { d.setUTCDate(d.getUTCDate() + 7); return d.toISOString(); }
    if (recur === 'monthly') {
      const day = d.getUTCDate();
      d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1);
      const daysInMonth = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      d.setUTCDate(Math.min(day, daysInMonth));
      return d.toISOString();
    }
    return iso;
  }

  const projectById = (id) => S.projects.find((p) => p.id === id);
  // Einträge für Übersicht und Planung: ohne die Todos/Notizen geheimer und archivierter Projekte (die erscheinen nur im Projekt selbst)
  const hiddenIds = () => new Set(S.projects.filter((p) => p.is_secret || p.status === 'archived').map((p) => p.id));
  const visibleItems = () => { const hidden = hiddenIds(); return S.items.filter((i) => !i.project_id || !hidden.has(i.project_id)); };
  const itemsOf = (projectId, kind) => S.items.filter((i) => i.project_id === projectId && (!kind || i.kind === kind)).sort(sortByKey);
  const groupsOf = (projectId) => S.groups.filter((g) => g.project_id === projectId).sort(sortByKey);
  const groupById = (id) => S.groups.find((g) => g.id === id);
  const goalsOf = (projectId) => S.goals.filter((g) => g.project_id === projectId).sort(sortByKey);
  const goalById = (id) => S.goals.find((g) => g.id === id);
  const attachmentsOf = (itemId) => S.attachments.filter((a) => a.item_id === itemId);
  const projectAttachments = (pid) => S.attachments.filter((a) => a.project_id === pid && !a.item_id);

  // Neuen Schlüssel ans Ende einer Liste (bzw. an gewünschte Position, wenn Nachbarn bekannt)
  function lastKey(list) { return list.length ? keyBetween(list[list.length - 1].sort_key, null) : keyBetween(null, null); }
  function keyBetweenIds(list, beforeId, afterId) {
    const a = beforeId ? list.find((x) => x.id === beforeId)?.sort_key : null;
    const b = afterId ? list.find((x) => x.id === afterId)?.sort_key : null;
    return keyBetween(a ?? null, b ?? null);
  }

  const actions = {
    async createProject(fields) {
      const id = uuid();
      return sync.mutate('projects', { id, name: 'Neues Projekt', description: '', icon: 'folder', color: S.projects.length % 12, status: 'active', links: [], llm_optout: false, show_links: true, show_progress: true, show_timeline: false, timeline_subgoals: true, show_snippets: false, snippets: [], snippet_categories: [], is_favorite: false, is_secret: false, github_repo: null, pc_folder: null, ...fields, sort_key: lastKey(S.projects) });
    },
    updateProject: (id, patch) => sync.mutate('projects', { id, ...patch }),
    async deleteProject(id) {
      const now = new Date().toISOString();
      for (const it of S.items.filter((i) => i.project_id === id)) await sync.mutate('items', { id: it.id, deleted_at: now });
      for (const g of S.groups.filter((g) => g.project_id === id)) await sync.mutate('project_groups', { id: g.id, deleted_at: now });
      for (const g of S.goals.filter((g) => g.project_id === id)) await sync.mutate('project_goals', { id: g.id, deleted_at: now });
      await sync.mutate('projects', { id, deleted_at: now });
      await reload();
    },
    async createGroup(projectId, fields) {
      const id = uuid();
      const list = groupsOf(projectId);
      const row = await sync.mutate('project_groups', { id, project_id: projectId, name: 'Neue Gruppe', color: list.length % 12, ...fields, sort_key: lastKey(list) });
      await reload();
      return row;
    },
    updateGroup: (id, patch) => sync.mutate('project_groups', { id, ...patch }),
    async deleteGroup(id) {
      const now = new Date().toISOString();
      // Einträge der Gruppe werden "allgemein" (group_id = null), nicht gelöscht.
      for (const it of S.items.filter((i) => i.group_id === id)) await sync.mutate('items', { id: it.id, group_id: null });
      await sync.mutate('project_groups', { id, deleted_at: now });
      await reload();
    },
    // Ziele der Timeline (ein Hauptziel kann Subziele haben, eine Ebene). Todos verweisen per goal_id auf ein Ziel.
    async createGoal(projectId, fields) {
      const id = uuid();
      const row = await sync.mutate('project_goals', { id, project_id: projectId, parent_id: null, title: 'Neues Ziel', target_date: null, done: false, ...fields, sort_key: lastKey(goalsOf(projectId)) });
      await reload();
      return row;
    },
    async updateGoal(id, patch) { await sync.mutate('project_goals', { id, ...patch }); await reload(); },
    async deleteGoal(id) {
      const now = new Date().toISOString();
      // Subziele werden mitgelöscht; zugeordnete Todos bleiben bestehen und verlieren nur das Ziel.
      const ids = new Set([id, ...S.goals.filter((g) => g.parent_id === id).map((g) => g.id)]);
      for (const it of S.items.filter((i) => ids.has(i.goal_id))) await sync.mutate('items', { id: it.id, goal_id: null });
      for (const gid of [...ids].reverse()) await sync.mutate('project_goals', { id: gid, deleted_at: now });
      await reload();
    },
    async createItem(fields) {
      const kind = fields.kind || 'todo';
      const list = S.items.filter((i) => i.project_id === (fields.project_id ?? null) && i.kind === kind);
      const row = { id: uuid(), kind, title: '', body: '', done: false, priority: 0, tags: [], project_id: null, group_id: null, due_at: null, due_has_time: false, plan_day: null, goal_id: null, links: [], est_minutes: null, ...fields, sort_key: lastKey(list.sort(sortByKey)) };
      if (kind === 'note') { row.done = false; row.due_at = null; row.due_has_time = false; }
      const saved = await sync.mutate('items', row);
      await reload();
      return saved;
    },
    async updateItem(id, patch) {
      const cur = S.items.find((i) => i.id === id);
      const p = { ...patch };
      if ((patch.kind || cur?.kind) === 'note') { p.done = false; p.due_at = null; p.due_has_time = false; }
      // Projektwechsel: eine Gruppe gehört zu einem bestimmten Projekt, bei Wechsel sonst ungültig.
      if (patch.project_id !== undefined && patch.project_id !== cur?.project_id && patch.group_id === undefined) p.group_id = null;
      if (patch.project_id !== undefined && patch.project_id !== cur?.project_id && patch.goal_id === undefined) p.goal_id = null;
      if ((patch.kind || cur?.kind) === 'note') p.goal_id = null; // Ziele nur für Todos
      // Wiederholendes Todo: statt dauerhaft abzuhaken, Fälligkeit vorrücken und offen lassen.
      // Gilt unabhängig davon, ob über den Haken in der Liste oder über den Layover erledigt gesetzt wird.
      const recur = patch.recur !== undefined ? patch.recur : cur?.recur;
      const dueAt = patch.due_at !== undefined ? patch.due_at : cur?.due_at;
      if (p.done === true && (patch.kind || cur?.kind) === 'todo' && recur && recur !== 'none' && dueAt) {
        p.done = false;
        p.due_at = nextDue(dueAt, recur);
        if (p.done_note) {
          const stamp = new Date().toLocaleDateString('de-CH');
          p.body = `${patch.body !== undefined ? patch.body : cur.body || ''}\n\n✓ ${stamp}: ${p.done_note}`.trim();
          delete p.done_note;
        }
      }
      const r = await sync.mutate('items', { id, ...p });
      await reload();
      return r;
    },
    toggleDone: (id, done) => actions.updateItem(id, { done }),
    async restoreItem(id) { await sync.mutate('items', { id, deleted_at: null }); await reload(); },
    async deleteItem(id) { await sync.mutate('items', { id, deleted_at: new Date().toISOString() }); await reload(); },
    async moveItem(id, { before, after, list, ...patch }) {
      const sort_key = keyBetweenIds(list || [], before, after);
      return actions.updateItem(id, { ...patch, sort_key });
    },
    // day: Schnellbutton Heute/Morgen/Übermorgen (0/1/2) oder null
    async addQuick(text, defaultProjectId = null, defaultGroupId = null, day = null) {
      const p = withQuickDay(parseQuickAdd(text), day);
      if (!p.title) return { error: 'Titel fehlt' };
      let project_id = defaultProjectId;
      let group_id = defaultGroupId;
      let note;
      if (p.project) {
        const q = p.project.toLowerCase();
        const m = S.projects.find((x) => x.name.toLowerCase() === q) || S.projects.find((x) => x.name.toLowerCase().startsWith(q));
        if (m) { project_id = m.id; if (project_id !== defaultProjectId) group_id = null; } else { note = `Projekt «${p.project}» nicht gefunden, als privat erfasst`; group_id = null; }
      }
      // Gruppe muss zum tatsächlich gewählten Projekt gehören (z. B. wenn @projekt im Text das Projekt überschreibt).
      if (group_id && !S.groups.some((g) => g.id === group_id && g.project_id === project_id)) group_id = null;
      const item = await actions.createItem({
        kind: p.kind, title: p.title, project_id, group_id, tags: p.tags, priority: p.priority,
        due_at: p.due ? p.due.toISOString() : null, due_has_time: p.hasTime, est_minutes: p.estMinutes,
      });
      return { item, note };
    },
    async saveSettings(patch) {
      S.settings = { ...(S.settings || {}), ...patch };
      await api.upsertSingle('user_settings', { ...S.settings, user_id: api.user.id, updated_at: new Date().toISOString() }, 'user_id');
      notify();
    },
    async loadSettings() {
      try {
        const rows = await api.select('user_settings?select=*&limit=1');
        S.settings = rows[0] || { llm_tier: 'balanced', llm_effort: 'medium', monthly_budget_usd: 10 };
      } catch { S.settings = S.settings || { llm_tier: 'balanced', llm_effort: 'medium', monthly_budget_usd: 10 }; }
      notify();
    },
  };

  return { S, sub, notify, reload, actions, projectById, itemsOf, visibleItems, groupsOf, groupById, goalsOf, goalById, attachmentsOf, projectAttachments };
}
