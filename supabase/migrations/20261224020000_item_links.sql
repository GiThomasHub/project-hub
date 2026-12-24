-- Links pro Todo/Notiz (z. B. Claude-Chats), gleiche Form wie projects.links: [{ "url": …, "title": … }].
-- Abwärtskompatibel: nur eine neue Spalte mit Standardwert.
alter table public.items add column if not exists links jsonb not null default '[]'::jsonb
  check (jsonb_typeof(links) = 'array' and jsonb_array_length(links) <= 20);

notify pgrst, 'reload schema';
