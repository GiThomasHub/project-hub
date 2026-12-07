# Project Hub

Persönlicher Hub für Notizen, Todos (mit/ohne Datum) und Projekte.
Statische Web-App (Vanilla JS, PWA) auf GitHub Pages, Synchronisation und Login über Supabase (E-Mail-Link, nur auf Einladung).

## Was es kann

- Schnell erfassen (Quick-Add mit `@projekt`, `#tag`, `!!`, Datum)
- Todos, Notizen, Projekte mit Links (GitHub-Repo, PC-Ordner als Pfadtext, URLs)
- Fotos und Dokumente als Anhänge
- Übersichten über alle Projekte, private Einträge ohne Projekt
- Planung per Drag and Drop
- «Per E-Mail senden»: Text kopieren und Mailprogramm öffnen (kein E-Mail-Eingang)
- GitHub: Repo-Übersicht, `todo.md` per Draft-PR ins Projekt-Repo (nie direkt auf main)
- LLM-Buttons (Challenge me, Zusätzliche Inputs, Strukturieren) mit eigenem Claude-API-Key
- Offline-fähig, Sync über mehrere Geräte

## Stand

Aufbau läuft. Umsetzung erfolgt über Branches und Draft-PRs, `main` wird nur per Merge durch den Besitzer verändert.

## Sicherheit

Siehe [SECURITY.md](SECURITY.md). Keine Secrets im Repo.
