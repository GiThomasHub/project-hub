// Todos als Text/Markdown für die Zwischenablage.
import { isMidnight } from './util.js';
const p2 = (n) => String(n).padStart(2, '0');

// Absolutes Datum (bleibt in der Zwischenablage korrekt, anders als "Morgen")
export function fmtDate(iso, hasTime) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const date = `${p2(d.getDate())}.${p2(d.getMonth() + 1)}.${d.getFullYear()}`;
  return hasTime && !isMidnight(iso) ? `${date} ${p2(d.getHours())}:${p2(d.getMinutes())}` : date;
}

// style: 'bullet' (- x) | 'numbered' (1. x) | 'check' (- [ ] x)
export function todosToMarkdown(todos, { style = 'bullet', withDue = true, withTags = false, onlyOpen = true, projectName = null } = {}) {
  const list = todos.filter((t) => t.kind !== 'note' && (!onlyOpen || !t.done));
  const lines = list.map((t, i) => {
    const mark = style === 'numbered' ? `${i + 1}.` : '-';
    const box = style === 'check' ? (t.done ? '[x] ' : '[ ] ') : '';
    const due = withDue && t.due_at ? ` (bis ${fmtDate(t.due_at, t.due_has_time)})` : '';
    const tags = withTags && t.tags?.length ? ` ${t.tags.map((x) => `#${x}`).join(' ')}` : '';
    return `${mark} ${box}${String(t.title || '').replace(/[\r\n]+/g, ' ').trim()}${due}${tags}`;
  });
  return (projectName ? [`## ${projectName}`, '', ...lines] : lines).join('\n');
}
