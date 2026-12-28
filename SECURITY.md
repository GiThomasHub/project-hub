# Sicherheit

## Lücke melden
Bitte nicht öffentlich als Issue, sondern über «Report a vulnerability» im Security-Tab des Repos oder per Mail an den Besitzer.

## Grundsätze
- Zugriff nur über Supabase Row Level Security (`user_id = auth.uid()`).
- Registrierung nur auf Einladung.
- Claude-API-Key und GitHub-Token liegen verschlüsselt serverseitig (Vault), nie im Browser-Speicher oder Repo.
- Fremde Inhalte (z. B. Notizen) gehen als untrusted Content an das Modell; Vorschläge werden validiert und erst nach Bestätigung gespeichert.
- Hub-Connector (`supabase/functions/mcp`): persönlicher Zufallsschlüssel, gespeichert nur als SHA-256-Hash, jederzeit entziehbar. Die Funktion arbeitet mit der Service-Rolle und filtert jede Abfrage fest auf den Benutzer (`_shared/mcp_db.js`). Nur lesen und anlegen; geheime, für KI gesperrte und archivierte Projekte sind nicht erreichbar. Rate-Limits pro Benutzer.
- Hinweis: Eine GitHub-Pages-Seite ist öffentlich erreichbar, auch wenn das Repo privat ist. Keine Daten in den Code legen.
