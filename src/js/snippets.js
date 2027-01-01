// Reine Logik der Code-Snippets (testbar). Gespeichert als Liste am Projekt: [{ id, title, code, info, category }],
// die Kategorien daneben in snippet_categories: [{ id, name }] in Anzeigereihenfolge.
export const MAX_SNIPPETS = 50;
export const MAX_CODE = 10000;
export const MAX_INFO = 2000;
export const MAX_CATEGORIES = 30;
export const MAX_CATEGORY_NAME = 60;

export const categoriesOf = (p) => (Array.isArray(p?.snippet_categories) ? p.snippet_categories : []).filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string');

export const cleanCategories = (list) => list.map((c) => ({ id: c.id, name: c.name.trim().slice(0, MAX_CATEGORY_NAME) })).filter((c) => c.name);

// step: -1 nach oben, 1 nach unten; am Rand bleibt alles gleich
export function moveCategory(list, index, step) {
  const to = index + step;
  if (!list[index] || !list[to]) return list;
  const next = [...list];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

// Kategorien in ihrer Reihenfolge; ohne oder mit gelöschter Kategorie landet ein Snippet unter «Ohne Kategorie»
export function groupSnippets(snippets, categories) {
  const known = new Set(categories.map((c) => c.id));
  const groups = categories.map((c) => ({ id: c.id, name: c.name, items: snippets.filter((s) => s.category === c.id) }));
  const rest = snippets.filter((s) => !known.has(s.category));
  if (rest.length) groups.push({ id: '', name: 'Ohne Kategorie', items: rest });
  return groups;
}

// Beschriftung im Kopf des Kastens, aus der ersten Zeile ohne Kommentar erraten; im Zweifel «code»
export function snippetLang(code) {
  const first = String(code || '').split('\n').find((l) => l.trim() && !/^\s*(#|--|\/\/)/.test(l)) || '';
  if (/^\s*(select|insert|update|delete|alter|create|drop|grant|revoke|notify)\b/i.test(first)) return 'sql';
  if (/^\s*([A-Z_][A-Z0-9_]*=|export [A-Z_][A-Z0-9_]*=|\.\/|(sudo|git|gh|supabase|npm|npx|pnpm|node|python3?|uv|pip|cd|ls|mkdir|docker|curl|claude|code|source|apt|wsl)(\s|$))/.test(first)) return 'bash';
  return 'code';
}

export const snippetsOf = (p) => (Array.isArray(p?.snippets) ? p.snippets : []).filter((s) => s && typeof s.code === 'string');

// Nur Leerzeilen am Anfang und Leerraum am Ende entfernen: Einrückungen gehören zum Code.
export const cleanCode = (code) => String(code ?? '').replace(/\r\n?/g, '\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd();

// Bestehendes Snippet (gleiche id) ersetzen, sonst hinten anfügen.
export function putSnippet(list, { id, title, code, info, category }) {
  const row = { id, title: String(title || '').trim().slice(0, 200), code: cleanCode(code).slice(0, MAX_CODE), info: String(info || '').trim().slice(0, MAX_INFO), category: String(category || '') };
  return list.some((s) => s.id === id) ? list.map((s) => (s.id === id ? row : s)) : [...list, row];
}

export const removeSnippet = (list, id) => list.filter((s) => s.id !== id);
