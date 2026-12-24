// Reine Logik (testbar): offene Pull Requests als Todos mit Fälligkeit heute.
// - neuer offener PR: Todo anlegen (höchstens eines pro PR; selbst abgehakte oder gelöschte kommen nicht wieder)
// - PR noch offen, Todo von gestern: auf heute nachziehen, damit es nicht überfällig wird (selbst verschobene bleiben)
// - PR gemerged oder geschlossen: Todo abhaken, aber nur wenn das Repo sicher und vollständig abgefragt wurde
import { HUB_BRANCH } from './github.js';

export const MAX_NEW = 50;
export const prKey = (repo, number) => `${repo}#${number}`;

export function prTitle(repo, pr) {
  return `PR ${repo.split('/')[1]}#${pr.number} prüfen: ${String(pr.title || '').replace(/\s+/g, ' ').trim()}`.slice(0, 500);
}

// Start des heutigen Tages, wie ihn das Gerät sieht. Unplausible Werte werden durch Mitternacht UTC ersetzt.
export function todayFrom(value, now = new Date()) {
  const t = Date.parse(value);
  if (typeof value === 'string' && t <= now.getTime() && now.getTime() - t < 26 * 3600e3) return new Date(t).toISOString();
  return `${now.toISOString().slice(0, 10)}T00:00:00.000Z`;
}

// repos: [{ full_name, hidden, archived, prs: null | [{ number, title, head }], complete }]
export function planPrTodos({ repos, items, projects, today }) {
  const known = new Map(items.map((i) => [i.github_pr, i]));
  const create = []; const roll = []; const close = [];
  const openKeys = new Set(); const checked = new Set();
  for (const r of repos) {
    if (!r.prs) continue;
    if (r.complete) checked.add(r.full_name);
    const project = projects.find((p) => String(p.github_repo).toLowerCase() === r.full_name.toLowerCase() && p.status !== 'archived');
    for (const pr of r.prs) {
      const key = prKey(r.full_name, pr.number);
      openKeys.add(key);
      if (known.has(key) || r.hidden || r.archived || pr.head === HUB_BRANCH) continue; // der eigene todo.md-PR ist keine Aufgabe
      if (create.length < MAX_NEW) create.push({ github_pr: key, title: prTitle(r.full_name, pr), project_id: project?.id ?? null, due_at: today });
    }
  }
  for (const i of items) {
    if (i.done || i.deleted_at) continue;
    if (openKeys.has(i.github_pr)) { if (i.due_at && !i.due_has_time && Date.parse(i.due_at) < Date.parse(today)) roll.push(i.id); }
    else if (checked.has(i.github_pr.split('#')[0])) close.push(i.id);
  }
  return { create, roll, close };
}
