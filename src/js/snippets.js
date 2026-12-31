// Reine Logik der Code-Snippets (testbar). Gespeichert als Liste am Projekt: [{ id, title, code }].
export const MAX_SNIPPETS = 50;
export const MAX_CODE = 10000;

export const snippetsOf = (p) => (Array.isArray(p?.snippets) ? p.snippets : []).filter((s) => s && typeof s.code === 'string');

// Nur Leerzeilen am Anfang und Leerraum am Ende entfernen: Einrückungen gehören zum Code.
export const cleanCode = (code) => String(code ?? '').replace(/\r\n?/g, '\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd();

// Bestehendes Snippet (gleiche id) ersetzen, sonst hinten anfügen.
export function putSnippet(list, { id, title, code }) {
  const row = { id, title: String(title || '').trim().slice(0, 200), code: cleanCode(code).slice(0, MAX_CODE) };
  return list.some((s) => s.id === id) ? list.map((s) => (s.id === id ? row : s)) : [...list, row];
}

export const removeSnippet = (list, id) => list.filter((s) => s.id !== id);
