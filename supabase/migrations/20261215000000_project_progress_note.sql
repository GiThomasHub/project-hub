-- Persönliche Notiz je Projekt: aktueller Stand (wo steht man, was kommt als Nächstes).
-- progress_note_at hält fest, wann zuletzt gespeichert wurde. Abwärtskompatibel: bestehende Zeilen erhalten '' bzw. null.
alter table public.projects add column if not exists progress_note text not null default '' check (char_length(progress_note) <= 5000);
alter table public.projects add column if not exists progress_note_at timestamptz;
notify pgrst, 'reload schema';
