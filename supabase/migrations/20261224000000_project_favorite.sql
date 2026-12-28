-- Projekt-Favoriten: mit einem Stern markierte Projekte stehen in Liste, Hub und Auswahl zuoberst.
-- Abwärtskompatibel: nur eine neue Spalte mit Standardwert.
alter table public.projects add column if not exists is_favorite boolean not null default false;

notify pgrst, 'reload schema';
