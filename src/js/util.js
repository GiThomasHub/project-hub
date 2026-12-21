// Kleine, abhängigkeitsfreie Helfer.
export const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : fallbackUuid());
function fallbackUuid() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export const nowIso = () => new Date().toISOString();

// Kleine Anzeige-Einstellungen (z. B. Sortierung) lokal merken; ohne Speicher gilt der Standard.
// aliases: frühere Werte, die auf einen heutigen Wert abgebildet werden (z. B. { created: 'created_desc' }).
export function getPref(key, allowed, fallback, aliases = {}) {
  try { const raw = globalThis.localStorage?.getItem(`ph:${key}`); const v = aliases[raw] ?? raw; return allowed.includes(v) ? v : fallback; } catch { return fallback; }
}
export function setPref(key, value) {
  try { globalThis.localStorage?.setItem(`ph:${key}`, value); } catch { /* privater Modus: nur für diese Sitzung */ }
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function debounce(fn, ms) {
  let t;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.flush = (...a) => { clearTimeout(t); fn(...a); };
  return d;
}

const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

// 15.12.2026
export function formatDate(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
}

// Uhrzeit 00:00 gilt als "keine Uhrzeit": Termine ohne Zeit liegen als lokale Mitternacht vor, und eine versehentlich
// als 00:00 gespeicherte Zeit (frühere Fassung) soll nicht angezeigt oder mitsortiert werden.
export function isMidnight(iso) { const d = new Date(iso); return d.getHours() === 0 && d.getMinutes() === 0; }
export const dueHasTime = (it) => !!it.due_has_time && !!it.due_at && !isMidnight(it.due_at);

const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
export function formatDue(iso, hasTime, now = new Date()) {
  if (!iso) return '';
  const d = new Date(iso);
  const diff = Math.round((startOfDay(d) - startOfDay(now)) / 86400000);
  let label;
  if (diff === 0) label = 'Heute';
  else if (diff === 1) label = 'Morgen';
  else if (diff === -1) label = 'Gestern';
  else if (diff > 1 && diff < 7) label = WD[d.getDay()];
  else label = `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear() === now.getFullYear() ? '' : d.getFullYear()}`;
  return hasTime && !isMidnight(iso) ? `${label} ${pad(d.getHours())}:${pad(d.getMinutes())}` : label;
}

// 'overdue' | 'today' | 'soon' (<7 Tage) | 'later' | 'none'
export function dueBucket(iso, now = new Date()) {
  if (!iso) return 'none';
  const diff = Math.round((startOfDay(new Date(iso)) - startOfDay(now)) / 86400000);
  if (diff < 0) return 'overdue';
  if (diff === 0) return 'today';
  return diff < 7 ? 'soon' : 'later';
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

// Nur http(s)-URLs zulassen
export function safeUrl(u) {
  try {
    const x = new URL(String(u).trim());
    return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : null;
  } catch { return null; }
}

export function sortByKey(a, b) {
  return a.sort_key < b.sort_key ? -1 : a.sort_key > b.sort_key ? 1 : a.id < b.id ? -1 : 1;
}

// Tag-Eingabe → bereinigte Liste: "#Front-End, backend" → ["front-end","backend"]
export function parseTagInput(text) {
  const out = [];
  for (const raw of String(text ?? '').split(/[\s,;]+/)) {
    const t = raw.replace(/^#+/, '').toLowerCase().replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 30);
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}
