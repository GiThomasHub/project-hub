# Project Hub

Persönlicher Hub für Notizen, Todos (mit/ohne Datum) und Projekte.
Statische Web-App (Vanilla JS, PWA) auf GitHub Pages, Synchronisation und Login über Supabase (E-Mail-Link, nur auf Einladung).

## Was es kann

- Schnell erfassen (Quick-Add mit `@projekt`, `#tag`, `!!`, Datum) mit Schnellbuttons Heute/Morgen/Übermorgen
- Projekt-Favoriten (Stern): eigene Tabelle über der Projektliste, zuoberst im Hub und in der Auswahl beim Erfassen
- Todos, Notizen, Projekte mit Links (GitHub-Repo, PC-Ordner als Pfadtext, URLs)
- Sortierung in Übersicht, Projektliste und innerhalb der Projekte (Checkliste inkl. Fälligkeit, Notizen); Projekte lassen sich archivieren (und wiederherstellen); je Projekt eine persönliche Notiz «Aktueller Stand» mit Speicherdatum
- Timeline je Projekt: Ziele mit Zieldatum und Subzielen, Todos lassen sich Zielen zuordnen (Fortschritt pro Ziel); Links, Aktueller Stand, Timeline und Code-Snippets werden direkt unter dem Projekttitel per Tickbox ein-/ausgeblendet (je Projekt gespeichert)
- Code-Snippets je Projekt: Beschreibung, Code im Kasten mit Kopieren-Knopf, weitere Erklärung hinter ⓘ; eigene, sortierbare Kategorien, aufklappbar, mit Schalter «Alle einblenden»
- Hub als Startseite: heute fällige und überfällige Todos (abhakbar, PR-Todos per Schalter ausblendbar, auch in Übersicht, Planung und Projekt), schnelle Freitext-Notiz, Projektkarten, anstehende Ziele, Wochenstreifen, Stand-Notizen und zuletzt geöffnete Projekte; geheime und archivierte Projekte erscheinen nicht, Kacheln lassen sich pro Gerät ausblenden. GitHub und Einstellungen liegen im «Mehr»-Menü
- Fotos und Dokumente als Anhänge
- Hub-Connector: Claude liest in jedem Chat Projekte und Todos und legt neue Todos, Notizen, Links und Code-Snippets an (ohne Löschen; geheime und für KI gesperrte Projekte bleiben unsichtbar)
- Übersichten über alle Projekte, private Einträge ohne Projekt
- Planung: Tage untereinander; Todos werden in der Detailkarte («Fällig am») einem Tag zugeteilt
- «Per E-Mail senden»: Text kopieren und Mailprogramm öffnen (kein E-Mail-Eingang)
- GitHub: Repo-Übersicht mit offenen PRs, Issues, CI- und Deploy-Status, Dependabot-Alerts, Branch-Schutz, Filtern, Sortierung (auch von Hand) und Grundraster je nach Stack (für alle: README, CLAUDE.md, CI …; für Code: `setup.sh`, `.env.example`; dazu Python oder Node), im Projekt aufklappbar unter dem Repo-Link; offene PRs erscheinen als Todos mit Fälligkeit heute; `todo.md` per Draft-PR ins Projekt-Repo (nie direkt auf main)
- LLM-Buttons (Challenge me, Zusätzliche Inputs, Strukturieren) mit eigenem Claude-API-Key
- Claude einbinden: Chats, Projekte und Code-Sessions pro Projekt oder Todo verlinken, Todos mit vorbelegtem Prompt wahlweise in einem neuen Claude-Chat oder in Claude Code öffnen (bei geheimen und für KI gesperrten Projekten ohne Inhalt)
- Offline-fähig, Sync über mehrere Geräte

## Start

Einrichtung Schritt für Schritt: [docs/setup.md](docs/setup.md).

## Aufbau

- `src/` – statische App (Vanilla JS, keine Abhängigkeiten, kein Build)
- `supabase/` – Migration (RLS), Edge Functions (`keys`, `llm`, `github-sync`, `github-push-todo`, `mcp`), SQL-Tests
- `test/` – `node --test test/*.test.mjs`, Browser-Smoke-Test in `test/e2e/`

## Arbeitsweise

`main` wird nur per Merge durch den Besitzer verändert; Änderungen kommen als Draft-PR.

## Sicherheit

Siehe [SECURITY.md](SECURITY.md). Keine Secrets im Repo.
