-- Kategorien der Code-Snippets je Projekt: Liste aus {id, name} in der gewünschten Reihenfolge.
-- Die Zuordnung steht am Snippet (projects.snippets[].category). Abwärtskompatibel.
alter table public.projects add column if not exists snippet_categories jsonb not null default '[]'::jsonb
  check (jsonb_typeof(snippet_categories) = 'array' and jsonb_array_length(snippet_categories) <= 30 and char_length(snippet_categories::text) <= 10000);

notify pgrst, 'reload schema';
