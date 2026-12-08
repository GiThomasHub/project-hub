-- Wiederholende Todos (wöchentlich/monatlich) und optionale Erledigt-Notiz.
-- items ist bereits Teil der "vollen CRUD"-Tabellen (grant select, insert, update, delete
-- an authenticated, RLS-Policies auf user_id) aus der Basis-Migration -- keine weiteren
-- Grants/Policies nötig, die neuen Spalten sind damit automatisch eigenständig änderbar.
alter table public.items add column if not exists recur text not null default 'none' check (recur in ('none', 'weekly', 'monthly'));
alter table public.items add column if not exists done_note text check (char_length(done_note) <= 2000);
alter table public.items add constraint items_recur_todo_only check (recur = 'none' or kind = 'todo');
alter table public.items add constraint items_done_note_todo_only check (done_note is null or kind = 'todo');
