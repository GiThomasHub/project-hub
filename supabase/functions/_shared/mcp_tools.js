// Werkzeuge des Hub-Connectors: lesen und anlegen, bewusst ohne Löschen, Abhaken oder Ändern bestehender Todos.
// db liefert nur Daten des angemeldeten Benutzers (siehe mcp_db.js). Geheime, für KI gesperrte und archivierte Projekte existieren hier nicht.
import { zurichParts, zurichToIso, addDaysTo } from './zurich.js';

export class ToolError extends Error {}

const str = (max, description, extra = {}) => ({ type: 'string', minLength: 1, maxLength: max, description, ...extra });
const PROJECT = str(200, 'Projektname (auch Anfang des Namens) oder Projekt-ID');
const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const ADD = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const tool = (name, title, description, properties, required, annotations) => ({ name, title, description, inputSchema: { type: 'object', properties, required, additionalProperties: false }, annotations: { title, ...annotations } });

export const TOOLS = [
  tool('list_projects', 'Projekte auflisten', 'Alle Projekte im Project Hub mit Anzahl offener Todos und aktuellem Stand.', {}, [], READ),
  tool('get_project', 'Projekt ansehen', 'Ein Projekt mit Beschreibung, aktuellem Stand, Links, offenen Todos und Notizen.', { project: PROJECT }, ['project'], READ),
  tool('list_todos', 'Todos auflisten', 'Todos nach Fälligkeit. «today» enthält heute fällige und überfällige.', {
    filter: { type: 'string', enum: ['today', 'overdue', 'week', 'open', 'done'], description: 'today = heute und überfällig, week = bis in 7 Tagen, open = alle offenen (Standard), done = zuletzt erledigte' },
    project: PROJECT }, [], READ),
  tool('create_todo', 'Todo erfassen', 'Legt ein neues Todo an. Es wird im Hub mit «von Claude» markiert.', {
    title: str(500, 'Kurzer Titel'), project: { ...PROJECT, description: `${PROJECT.description}; weglassen = privat` }, details: str(10000, 'Text (Markdown)'),
    due_date: str(10, 'Fällig am, YYYY-MM-DD', { pattern: '^\\d{4}-\\d{2}-\\d{2}$' }), due_time: str(5, 'Uhrzeit HH:MM (Schweizer Zeit), nur mit due_date', { pattern: '^\\d{2}:\\d{2}$' }),
    priority: { type: 'string', enum: ['normal', 'important', 'urgent'] }, chat_url: str(2000, 'Link zum passenden Chat oder zur Quelle, falls bekannt (https)') }, ['title'], ADD),
  tool('create_note', 'Notiz erfassen', 'Legt eine neue Notiz an. Sie wird im Hub mit «von Claude» markiert.', {
    title: str(500, 'Kurzer Titel'), text: str(50000, 'Inhalt (Markdown)'), project: { ...PROJECT, description: `${PROJECT.description}; weglassen = privat` } }, ['title', 'text'], ADD),
  tool('add_project_link', 'Link zum Projekt hinzufügen', 'Ergänzt einen Link beim Projekt, z. B. zu einem Claude-Chat. Bestehende Links bleiben unverändert.', {
    project: PROJECT, url: str(2000, 'Adresse (https)'), title: str(100, 'Bezeichnung') }, ['project', 'url'], ADD),
];

// Kleine Prüfung gegen das eigene Schema (Typ, Länge, Muster, Auswahl, unbekannte Felder)
export function checkArgs(schema, args) {
  if (args === undefined || args === null) args = {};
  if (typeof args !== 'object' || Array.isArray(args)) throw new ToolError('Argumente müssen ein Objekt sein');
  for (const k of Object.keys(args)) if (!Object.hasOwn(schema.properties, k)) throw new ToolError(`Unbekanntes Feld: ${k.slice(0, 40)}`);
  for (const k of schema.required) if (args[k] === undefined) throw new ToolError(`Feld fehlt: ${k}`);
  for (const [k, v] of Object.entries(args)) {
    const s = schema.properties[k];
    if (typeof v !== 'string') throw new ToolError(`${k}: Text erwartet`);
    if (s.enum && !s.enum.includes(v)) throw new ToolError(`${k}: erlaubt sind ${s.enum.join(', ')}`);
    if (s.minLength && !v.trim()) throw new ToolError(`${k}: darf nicht leer sein`);
    if (s.maxLength && v.length > s.maxLength) throw new ToolError(`${k}: höchstens ${s.maxLength} Zeichen`);
    if (s.pattern && !new RegExp(s.pattern).test(v)) throw new ToolError(`${k}: ungültiges Format`);
  }
  return args;
}

function httpsUrl(u) {
  try { const x = new URL(u.trim()); if (x.protocol === 'https:' && !x.username && !x.password) return x.href; } catch { /* unten */ }
  throw new ToolError('Nur https-Links erlaubt');
}

const visible = (p) => !p.deleted_at && !p.is_secret && !p.llm_optout && p.status !== 'archived';
const cut = (s, n) => (s && s.length > n ? `${s.slice(0, n)} …` : s || undefined);

function findProject(projects, q) {
  const t = q.trim().toLowerCase();
  const exact = projects.filter((p) => p.id === t || p.name.toLowerCase() === t);
  const hits = exact.length ? exact : projects.filter((p) => p.name.toLowerCase().startsWith(t));
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) throw new ToolError(`Mehrere Projekte passen: ${hits.slice(0, 5).map((p) => `${p.name} (${p.id})`).join(', ')}. Bitte die ID angeben.`);
  // Bewusst gleiche Meldung für «gibt es nicht» und «geheim/gesperrt»
  throw new ToolError(`Projekt «${q.slice(0, 80)}» nicht gefunden. Verfügbar: ${projects.slice(0, 30).map((p) => p.name).join(', ') || 'keine'}`);
}

const PRIO = ['normal', 'important', 'urgent'];
function todoOut(i, names) {
  const due = i.due_at ? zurichParts(i.due_at) : null;
  return { id: i.id, title: i.title, project: i.project_id ? names.get(i.project_id) : 'privat', due_date: due?.date, due_time: due && i.due_has_time && due.time !== '00:00' ? due.time : undefined,
    priority: i.priority ? PRIO[i.priority] : undefined, details: cut(i.body, 500), done: i.done || undefined };
}

export async function runTool(name, rawArgs, { db, now = new Date(), uuid = () => crypto.randomUUID() }) {
  const def = TOOLS.find((t) => t.name === name);
  if (!def) throw new ToolError(`Unbekanntes Werkzeug: ${String(name).slice(0, 60)}`);
  const args = checkArgs(def.inputSchema, rawArgs);
  const projects = (await db.projects()).filter(visible);
  const names = new Map(projects.map((p) => [p.id, p.name]));
  const project = args.project ? findProject(projects, args.project) : null;
  const allowed = (i) => !i.project_id || names.has(i.project_id);
  const today = zurichParts(now).date;

  if (name === 'list_projects') {
    const open = (await db.items('kind=eq.todo&done=eq.false')).filter(allowed);
    return { projects: projects.map((p) => ({ id: p.id, name: p.name, status: p.status, open_todos: open.filter((i) => i.project_id === p.id).length, current_state: cut(p.progress_note, 300), github_repo: p.github_repo || undefined })) };
  }
  if (name === 'get_project') {
    const items = await db.items(`project_id=eq.${project.id}&done=eq.false`);
    return { id: project.id, name: project.name, status: project.status, description: cut(project.description, 4000), current_state: project.progress_note || undefined, github_repo: project.github_repo || undefined,
      links: project.links || [], open_todos: items.filter((i) => i.kind === 'todo').slice(0, 100).map((i) => todoOut(i, names)), notes: items.filter((i) => i.kind === 'note').slice(0, 50).map((i) => ({ id: i.id, title: i.title, text: cut(i.body, 1000) })) };
  }
  if (name === 'list_todos') {
    const filter = args.filter || 'open';
    const scope = project ? `&project_id=eq.${project.id}` : '';
    let list = (await db.items(filter === 'done' ? `kind=eq.todo&done=eq.true${scope}&order=done_at.desc` : `kind=eq.todo&done=eq.false${scope}&order=due_at.asc.nullslast`)).filter(allowed);
    const day = (i) => (i.due_at ? zurichParts(i.due_at).date : null);
    if (filter === 'today') list = list.filter((i) => day(i) && day(i) <= today);
    if (filter === 'overdue') list = list.filter((i) => day(i) && day(i) < today);
    if (filter === 'week') list = list.filter((i) => day(i) && day(i) <= addDaysTo(today, 7));
    if (filter !== 'done') list.sort((a, b) => (day(a) || '9999').localeCompare(day(b) || '9999') || (b.priority || 0) - (a.priority || 0));
    return { today, total: list.length, todos: list.slice(0, 100).map((i) => todoOut(i, names)) };
  }
  if (name === 'create_todo' || name === 'create_note') {
    if (args.due_time && !args.due_date) throw new ToolError('due_time braucht auch due_date');
    const due = args.due_date ? zurichToIso(args.due_date, args.due_time) : null;
    if (args.due_date && !due) throw new ToolError('Ungültiges Datum oder ungültige Uhrzeit');
    const link = args.chat_url ? `[Chat](${httpsUrl(args.chat_url).replace(/[()]/g, encodeURIComponent)})` : '';
    const row = { id: uuid(), kind: name === 'create_note' ? 'note' : 'todo', title: args.title.replace(/\s+/g, ' ').trim(), body: [(args.details || args.text || '').trim(), link].filter(Boolean).join('\n\n'),
      project_id: project?.id ?? null, due_at: due, due_has_time: !!args.due_time && args.due_time !== '00:00', priority: Math.max(0, PRIO.indexOf(args.priority)), created_by: 'claude', updated_at: now.toISOString() };
    await db.insertItem(row);
    return { created: true, id: row.id, title: row.title, project: project?.name || 'privat', due_date: args.due_date, due_time: args.due_time };
  }
  // add_project_link
  const url = httpsUrl(args.url);
  const links = Array.isArray(project.links) ? project.links : [];
  if (links.some((l) => l.url === url)) return { added: false, reason: 'Link ist schon vorhanden', project: project.name };
  if (links.length >= 50) throw new ToolError('Das Projekt hat schon 50 Links');
  if (!(await db.patchProject(project, { links: [...links, { url, title: (args.title || '').trim() }], updated_at: now.toISOString() }))) throw new ToolError('Das Projekt wurde gerade geändert. Bitte nochmals versuchen.');
  return { added: true, project: project.name, url };
}
