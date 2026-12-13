// Prüft, ob alle Tabellen und Spalten aus supabase/migrations in der produktiven Datenbank existieren.
// Braucht nur den öffentlichen Publishable Key. Nicht geprüft: Constraints, Policies, Trigger, Funktionen.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { CONFIG } from '../src/config.js';

// Liest "create table public.x (…)" und "alter table public.x add column …" aus den SQL-Texten.
export function expectedSchema(sqlTexts) {
  const tables = {};
  for (const raw of sqlTexts) {
    // Kommentare und Zeichenketten entfernen, damit Kommas und Klammern darin nicht zählen
    const sql = raw.replace(/'(?:[^']|'')*'|--[^\n]*/g, (m) => (m.startsWith('-') ? '' : "''"));
    for (const m of sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?public\.(\w+)\s*\(/gi)) {
      let depth = 1; let part = ''; const parts = [];
      for (let i = m.index + m[0].length; i < sql.length && depth; i++) {
        const c = sql[i];
        if (c === '(') depth++;
        if (c === ')') depth--;
        if ((c === ',' && depth === 1) || !depth) { parts.push(part.trim()); part = ''; } else part += c;
      }
      tables[m[1]] = parts.map((p) => p.split(/[\s(]/)[0]).filter((w) => w && !/^(check|primary|unique|foreign|constraint|exclude)$/i.test(w));
    }
    for (const m of sql.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?public\.(\w+)\s+add\s+column\s+(?:if\s+not\s+exists\s+)?(\w+)/gi)) {
      (tables[m[1]] ||= []).push(m[2]);
    }
  }
  return tables;
}

export function readMigrations(dir = new URL('../supabase/migrations/', import.meta.url)) {
  return fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => fs.readFileSync(new URL(f, dir), 'utf8'));
}

// anon hat keine Rechte: "42501 permission denied" heisst, alle abgefragten Spalten existieren.
export async function checkSchema(schema, { url, key, fetchFn = fetch }) {
  const probe = async (table, cols) => {
    const r = await fetchFn(`${url}/rest/v1/${table}?select=${cols}&limit=0`, { headers: { apikey: key } });
    const body = r.ok ? {} : await r.json().catch(() => ({}));
    return { exists: r.ok || body.code === '42501', detail: `${r.status} ${body.code || ''} ${body.message || ''}`.trim() };
  };
  // Gegenprobe: eine erfundene Spalte muss als fehlend gemeldet werden, sonst wäre die Prüfung wertlos.
  const first = Object.keys(schema)[0];
  const canary = await probe(first, 'column_that_does_not_exist');
  if (canary.exists) return [`Prüfung nicht aussagekräftig: erfundene Spalte wurde nicht erkannt (${canary.detail})`];
  const problems = [];
  for (const [table, cols] of Object.entries(schema)) {
    const res = await probe(table, cols.join(','));
    if (!res.exists) problems.push(`${table}: ${res.detail}`);
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const schema = expectedSchema(readMigrations());
  const problems = await checkSchema(schema, { url: CONFIG.SUPABASE_URL, key: CONFIG.SUPABASE_PUBLISHABLE_KEY });
  if (problems.length) {
    console.error(`Datenbank passt nicht zum Code:\n- ${problems.join('\n- ')}\nNeue Dateien aus supabase/migrations/ im Supabase SQL Editor ausführen, dann den Lauf wiederholen.`);
    process.exit(1);
  }
  console.log(`Schema ok: ${Object.keys(schema).length} Tabellen geprüft`);
}
