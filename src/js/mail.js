// "Per E-Mail senden": Text in die Zwischenablage und das Standard-Mailprogramm öffnen (mailto:). Kein Versand durch den Server.
import { formatDue } from './util.js';

export function itemMailText(item, project) {
  const lines = [item.title];
  if (project) lines.push(`Projekt: ${project.name}`);
  if (item.due_at) lines.push(`Fällig: ${formatDue(item.due_at, item.due_has_time)}`);
  if (item.tags?.length) lines.push(`Tags: ${item.tags.map((t) => `#${t}`).join(' ')}`);
  if (item.body) lines.push('', item.body);
  return lines.join('\n');
}

export function projectMailText(project, todos) {
  const open = todos.filter((t) => !t.done);
  return [`${project.name} – offene Todos (${open.length})`, '',
    ...open.map((t) => `- [ ] ${t.title}${t.due_at ? ` (bis ${formatDue(t.due_at, t.due_has_time)})` : ''}`)].join('\n');
}

// mailto-URLs sind begrenzt: kurzer Text in die URL, vollständiger Text in die Zwischenablage
export function mailtoUrl(subject, text, maxBody = 1400) {
  const body = text.length > maxBody ? `${text.slice(0, maxBody)}\n…\n(Vollständiger Text liegt in der Zwischenablage: Strg+V)` : text;
  return `mailto:?subject=${encodeURIComponent(subject.slice(0, 200))}&body=${encodeURIComponent(body)}`;
}

export async function sendByEmail(subject, text, { toast }) {
  let copied = false;
  try { await navigator.clipboard.writeText(text); copied = true; } catch { /* Berechtigung fehlt */ }
  toast(copied ? 'Text kopiert, Mailprogramm wird geöffnet' : 'Mailprogramm wird geöffnet (Kopieren nicht möglich)', copied ? 'ok' : 'info');
  location.href = mailtoUrl(subject, text);
}
