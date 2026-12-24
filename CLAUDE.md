# CLAUDE.md – Project Hub

## Regeln
- Nie direkt auf `main` pushen. Nur Feature-Branch und Draft-PR; der Besitzer merged selbst. (Einzige Ausnahme: der initiale Basis-Commit, der `main` erst anlegt.)
- Standard-Land Schweiz (CHF, Schweizer Recht). Default-Plattform Windows (WSL), nicht Apple.
- Sprache der UI und Doku: Schweizer Hochdeutsch (ss, kein ß). Code und Dateinamen Englisch.
- Keine Secrets im Repo. Der Supabase Publishable Key in `src/config.js` ist öffentlich; Secret/Service-Keys nie ins Frontend.
- Frontend ohne Abhängigkeiten und ohne Build-Schritt (Vanilla JS, ES-Module). Keine Inline-Styles/-Skripte (CSP).

- Schema-Änderungen nur als neue Datei in `supabase/migrations/`, abwärtskompatibel. Im PR darauf hinweisen: vor dem Merge einspielen (Check `supabase-schema`).

## Architektur
- `src/`: statische SPA (Hash-Routing, PWA, IndexedDB-Cache mit Outbox).
- `supabase/`: Migrationen (RLS auf allen Tabellen), Edge Functions (`keys`, `llm`, `github-sync`, `github-push-todo`, `mcp`), SQL-Tests.
- `test/`: Tests mit `node --test`.

## Tests
- `node --test test/*.test.mjs` und `node --check` für alle JS-Dateien vor jedem PR.
