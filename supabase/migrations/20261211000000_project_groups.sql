-- Gruppen innerhalb eines Projekts (z. B. Frontend/Backend/Probleme/Strategie), um Checklisten
-- und Notizen eines Projekts zu ordnen. Eine Ebene tief, keine Rekursion: eine Gruppe gehört
-- immer zu genau einem Projekt. Einträge (items) können weiterhin allgemein (group_id = null)
-- oder einer Gruppe des jeweiligen Projekts zugeordnet sein.
create table public.project_groups (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  color smallint not null default 0 check (color between 0 and 11),
  sort_key text not null default 'a0' check (char_length(sort_key) <= 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  server_ts timestamptz not null default clock_timestamp(),
  deleted_at timestamptz
);

create index project_groups_pull_idx on public.project_groups (user_id, server_ts);
create index project_groups_project_idx on public.project_groups (user_id, project_id) where deleted_at is null;

alter table public.items add column if not exists group_id uuid references public.project_groups(id) on delete set null;
create index items_group_idx on public.items (user_id, group_id) where deleted_at is null;

-- Gleicher Sync-Trigger (user_id fix, LWW, server_ts) wie bei projects/items/attachments/user_settings.
create trigger project_groups_sync before insert or update on public.project_groups
  for each row execute function app.sync_row();

-- RLS: gleiches Muster wie bei den übrigen "vollen CRUD"-Tabellen.
alter table public.project_groups enable row level security;
alter table public.project_groups force row level security;
revoke all on public.project_groups from anon, public;
grant select, insert, update, delete on public.project_groups to authenticated;
create policy project_groups_sel on public.project_groups for select to authenticated using (user_id = auth.uid());
create policy project_groups_ins on public.project_groups for insert to authenticated with check (user_id = auth.uid());
create policy project_groups_upd on public.project_groups for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy project_groups_del on public.project_groups for delete to authenticated using (user_id = auth.uid());

-- project_id muss dem Benutzer gehören -- app.check_own_refs() prüft genau das (gleiche Funktion
-- wie bei items/attachments, da project_groups ebenfalls eine project_id-Spalte hat).
create trigger project_groups_refs before insert or update on public.project_groups
  for each row execute function app.check_own_refs();

-- Eine group_id an einem Eintrag muss zum selben Projekt gehören wie der Eintrag selbst
-- (kein Vermischen von Gruppen verschiedener Projekte, keine Gruppe ohne Projekt am Eintrag).
create or replace function app.check_item_group() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.group_id is not null then
    if new.project_id is null then
      raise exception 'group_id setzt ein Projekt voraus' using errcode = '23514';
    end if;
    if not exists (
      select 1 from public.project_groups g
      where g.id = new.group_id and g.user_id = new.user_id and g.project_id = new.project_id
    ) then
      raise exception 'group_id gehört nicht zum Projekt des Eintrags' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function app.check_item_group() from public, anon, authenticated;
create trigger items_group_ref before insert or update on public.items
  for each row execute function app.check_item_group();
