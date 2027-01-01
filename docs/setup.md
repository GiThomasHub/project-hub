# Einrichtung

Einmalig, ca. 20 Minuten. Befehle für Windows PowerShell oder WSL (gleich).

## 1. Supabase-Projekt
1. Auf supabase.com ein **eigenes** Projekt anlegen (Region Zürich/Frankfurt, starkes DB-Passwort im Passwortmanager).
2. **Authentication → Providers → Email**: «Enable Sign Ups» **ausschalten** (Registrierung nur auf Einladung). «Confirm email» an.
3. **Authentication → URL Configuration**: Site URL und Redirect URL = `https://<dein-user>.github.io/project-hub/` (und optional `http://localhost:8765/` für lokale Tests).
4. **Authentication → Users → Invite user**: eigene Adresse und weitere Nutzer einladen. Nur eingeladene Adressen erhalten einen Anmelde-Link.
5. Vault ist standardmässig aktiv (Database → Extensions → `supabase_vault`, falls nicht).

## 2. Datenbank
Mit der Supabase-CLI (`npm i -g supabase` oder `scoop install supabase`):
```
supabase login
supabase link --project-ref <ref>
supabase db push
```
Oder die Dateien in `supabase/migrations/` der Reihe nach (nach Dateiname sortiert) im SQL-Editor ausführen. Bei Updates nur die neuen Dateien ausführen.

Prüfen (SQL-Editor): Alle Tabellen in `public` haben «RLS enabled». Die Tests unter `supabase/tests/rls.sql` laufen in CI.

## 3. Edge Functions
```
supabase secrets set ALLOWED_ORIGIN=https://<dein-user>.github.io
supabase functions deploy keys llm github-sync github-push-todo
```
`SUPABASE_URL`, `SUPABASE_ANON_KEY` und `SUPABASE_SERVICE_ROLE_KEY` setzt Supabase automatisch. Der Service-Key bleibt serverseitig und darf nie ins Repo oder Frontend.

## 4. Frontend konfigurieren
In `src/config.js` eintragen: Project-URL und **Publishable Key** (Dashboard → Settings → API Keys, beginnt mit `sb_publishable_`). Dieser Key ist öffentlich vorgesehen; den Schutz übernimmt RLS. Per Pull Request committen.

## 5. GitHub Pages
Repo → Settings → Pages → Source: **GitHub Actions**. Nach dem Merge auf `main` veröffentlicht der Workflow «Deploy» den Ordner `src/`.

Hinweis: Pages aus einem **privaten** Repo braucht mindestens GitHub Pro. Die veröffentlichte Seite ist auch dann öffentlich erreichbar. Deshalb steht kein Geheimnis im Code, und Daten liegen nur in Supabase hinter Login.

## 6. In der App (Einstellungen)
- **Claude-API-Key** (console.anthropic.com) speichern. Er wird im Vault verschlüsselt und nie zurückgegeben. Monatsbudget setzen.
- **GitHub-Token** (fine-grained): Resource owner = dein Konto, Repository access = «All repositories» oder die gewünschten Repos auswählen (nur dann erscheinen **private** Repos). Berechtigungen: Contents R/W, Pull requests R/W, Actions R (für CI- und Deploy-Status), Dependabot alerts R, Metadata R; für öffentliche Repos zusätzlich Secret scanning alerts R und Code scanning alerts R. Bei Fehlern zeigt die App die Antwort von GitHub an. `todo.md` landet auf dem Branch `project-hub/todo` mit Draft-PR und nie auf `main`.

## 7. Hub-Connector für Claude (optional)
Damit Claude in jedem Chat Projekte und Todos lesen und neue Todos, Notizen, Links und Code-Snippets anlegen kann:
1. `supabase functions deploy mcp --no-verify-jwt` (die Funktion prüft den persönlichen Schlüssel selbst).
2. In der App: Einstellungen → «Hub-Connector für Claude» → «Zugang erstellen». Adresse und Schlüssel kopieren; der Schlüssel wird nur einmal angezeigt.
3. In Claude unter [Connectors](https://claude.ai/customize/connectors) einen eigenen Connector hinzufügen: Adresse eintragen, Anmeldung «API key» mit «Authorization: Bearer», Schlüssel einfügen.
4. Zugriff beenden: in den Einstellungen «Entziehen».

Claude sieht keine geheimen, für KI gesperrten oder archivierten Projekte und kann nichts löschen oder abhaken. Private Einträge ohne Projekt sind sichtbar.

**Code-Snippets aus einem Repo erfassen:** im Chat oder in Claude Code sagen: «Trag die Snippets für dieses Repo im Hub ein.» Das Vorgehen liefert der Skill `hub-snippets` aus dem Plugin ai-pro-toolkit; Claude zeigt die Liste und trägt erst nach deinem OK ein.

Kommt ein neues Werkzeug dazu: Edge Function neu deployen und den Connector in Claude neu laden (notfalls trennen und neu verbinden).

## Updates mit neuer Migration
1. Neue Datei aus `supabase/migrations/` im Supabase SQL Editor ausführen (**vor** dem Merge).
2. Im PR den Check `supabase-schema` erneut laufen lassen. Er muss grün sein.
3. Mergen. Der Deploy prüft nochmals und bricht ab, falls Tabellen oder Spalten fehlen.

Geprüft werden nur Tabellen und Spalten, nicht Constraints, Policies, Trigger, Funktionen oder Edge Functions.

Ändert ein PR auch Edge Functions (Ordner `supabase/functions/`), diese nach der Migration neu deployen: `supabase functions deploy <name>`.

## Betrieb
- **GitHub**: Abgleich beim Öffnen und danach höchstens alle 30 Minuten, oder sofort über «Aktualisieren». Offene Pull Requests werden Todos mit Fälligkeit heute und haken sich ab, sobald der PR gemerged oder geschlossen ist. Ausgeblendete und archivierte Repos sowie der eigene `todo.md`-PR erzeugen keine Todos.
- **Offline**: Änderungen werden lokal gespeichert und später gesendet. Anhänge brauchen eine Verbindung.
- **Version**: Der Footer zeigt Version und Stand des letzten Deployments (`version.json`, wird vom Deploy-Workflow geschrieben).
- **Sync**: beim Öffnen, bei Fokus, bei Netzwechsel und alle 60 Sekunden.
- **Datenschutz (revDSG)**: KI-Aktionen senden Titel und Texte des Projekts an die Claude-API (Anthropic, USA). Pro Projekt abschaltbar. Keine Personendaten Dritter oder Berufsgeheimnisse in Projekte mit aktivierter KI legen.
- **Kosten**: Die angezeigten KI-Kosten sind Schätzungen. Preise stehen in `supabase/functions/_shared/llm_core.js` und müssen bei Preisänderungen angepasst werden.
- **Lokaler Test**: `node --test test/*.test.mjs`; Browser-Smoke-Test: `python3 test/e2e/smoke.py` (Playwright).
