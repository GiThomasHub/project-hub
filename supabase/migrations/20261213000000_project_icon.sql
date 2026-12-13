-- Wählbares Symbol je Projekt. Bewusst ohne feste Werteliste, damit neue Symbole keine Migration brauchen
-- (die App zeigt für unbekannte Werte den Ordner).
alter table public.projects add column if not exists icon text not null default 'folder' check (icon ~ '^[a-z]{1,20}$');
notify pgrst, 'reload schema';
