-- Timeline je Projekt: Ziele mit Zieldatum, je Ziel Subziele (eine Ebene), Todos können einem Ziel zugeordnet werden.
-- Anzeige-Optionen: Timeline ein-/ausblenden (Standard: ausgeblendet) und Subziele in der Timeline zeigen (Standard: ja).
-- Abwärtskompatibel: nur neue Tabelle und neue Spalten mit Standardwerten.
alter table public.projects add column if not exists show_timeline boolean not null default false;
alter table public.projects add column if not exists timeline_subgoals boolean not null default true;

create table public.project_goals (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  parent_id uuid references public.project_goals(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  target_date date,
  done boolean not null default false,
  sort_key text not null default 'a0' check (char_length(sort_key) <= 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  server_ts timestamptz not null default clock_timestamp(),
  deleted_at timestamptz
);

create index project_goals_pull_idx on public.project_goals (user_id, server_ts);
create index project_goals_project_idx on public.project_goals (user_id, project_id) where deleted_at is null;

alter table public.items add column if not exists goal_id uuid references public.project_goals(id) on delete set null;
create index items_goal_idx on public.items (user_id, goal_id) where deleted_at is null;

-- Gleicher Sync-Trigger (user_id fix, LWW, server_ts) wie bei den übrigen Tabellen.
create trigger project_goals_sync before insert or update on public.project_goals
  for each row execute function app.sync_row();

alter table public.project_goals enable row level security;
alter table public.project_goals force row level security;
revoke all on public.project_goals from anon, public;
grant select, insert, update, delete on public.project_goals to authenticated;
create policy project_goals_sel on public.project_goals for select to authenticated using (user_id = auth.uid());
create policy project_goals_ins on public.project_goals for insert to authenticated with check (user_id = auth.uid());
create policy project_goals_upd on public.project_goals for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy project_goals_del on public.project_goals for delete to authenticated using (user_id = auth.uid());

create trigger project_goals_refs before insert or update on public.project_goals
  for each row execute function app.check_own_refs();

-- Ein Subziel gehört zum selben Projekt wie sein Oberziel und hängt nur an einem Hauptziel (eine Ebene, keine Verschachtelung).
create or replace function app.check_goal_parent() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.parent_id is not null then
    if new.parent_id = new.id then
      raise exception 'Ziel kann nicht sein eigenes Oberziel sein' using errcode = '23514';
    end if;
    if not exists (
      select 1 from public.project_goals g
      where g.id = new.parent_id and g.user_id = new.user_id and g.project_id = new.project_id and g.parent_id is null
    ) then
      raise exception 'parent_id muss ein Hauptziel desselben Projekts sein' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function app.check_goal_parent() from public, anon, authenticated;
create trigger project_goals_parent before insert or update on public.project_goals
  for each row execute function app.check_goal_parent();

-- Ein goal_id an einem Eintrag muss zum selben Projekt gehören wie der Eintrag selbst.
create or replace function app.check_item_goal() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.goal_id is not null then
    if new.project_id is null then
      raise exception 'goal_id setzt ein Projekt voraus' using errcode = '23514';
    end if;
    if not exists (
      select 1 from public.project_goals g
      where g.id = new.goal_id and g.user_id = new.user_id and g.project_id = new.project_id
    ) then
      raise exception 'goal_id gehört nicht zum Projekt des Eintrags' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function app.check_item_goal() from public, anon, authenticated;
create trigger items_goal_ref before insert or update on public.items
  for each row execute function app.check_item_goal();

notify pgrst, 'reload schema';
