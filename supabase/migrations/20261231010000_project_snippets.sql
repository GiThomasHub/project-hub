-- Code-Snippets je Projekt: Liste aus {id, title, code}; Element ein-/ausblenden (Standard: ausgeblendet).
-- Abwärtskompatibel: nur neue Spalten mit Standardwerten.
alter table public.projects add column if not exists snippets jsonb not null default '[]'::jsonb
  check (jsonb_typeof(snippets) = 'array' and jsonb_array_length(snippets) <= 50 and char_length(snippets::text) <= 1100000);
alter table public.projects add column if not exists show_snippets boolean not null default false;

notify pgrst, 'reload schema';
