// Reine Logik der Code-Snippets (testbar). Gespeichert als Liste am Projekt: [{ id, title, code, info }].
export const MAX_SNIPPETS = 50;
export const MAX_CODE = 10000;
export const MAX_INFO = 2000;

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
export function putSnippet(list, { id, title, code, info }) {
  const row = { id, title: String(title || '').trim().slice(0, 200), code: cleanCode(code).slice(0, MAX_CODE), info: String(info || '').trim().slice(0, MAX_INFO) };
  return list.some((s) => s.id === id) ? list.map((s) => (s.id === id ? row : s)) : [...list, row];
}

export const removeSnippet = (list, id) => list.filter((s) => s.id !== id);
