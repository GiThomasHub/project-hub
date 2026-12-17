-- Anzeige-Optionen je Projekt: Links/Repo/Ordner und "Aktueller Stand" ein-/ausblenden (Standard: angezeigt)
-- sowie "geheime" Projekte, deren Todos und Notizen nur im Projekt selbst erscheinen (reine Anzeige, kein Zugriffsschutz).
-- Abwärtskompatibel: bestehende Zeilen erhalten die Standardwerte.
alter table public.projects add column if not exists show_links boolean not null default true;
alter table public.projects add column if not exists show_progress boolean not null default true;
alter table public.projects add column if not exists is_secret boolean not null default false;
notify pgrst, 'reload schema';
