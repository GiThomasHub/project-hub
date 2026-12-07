-- Project Hub: Schema, RLS, Storage, Vault-Helfer, Rate-Limit
-- Alle Tabellen: RLS an, anon ohne Rechte, Zugriff nur auf eigene Zeilen.

create schema if not exists app;
revoke all on schema app from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Gemeinsamer Trigger: user_id fix, LWW (updated_at), server_ts
-- ---------------------------------------------------------------------------
create or replace function app.sync_row() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    new.user_id := coalesce(new.user_id, auth.uid());
    new.created_at := coalesce(new.created_at, now());
    new.updated_at := coalesce(new.updated_at, now());
  else
    new.user_id := old.user_id;            -- Besitzer nie änderbar
    new.created_at := old.created_at;
    -- Veraltete Änderung eines anderen Geräts verwerfen (Last-Writer-Wins pro Zeile)
    if new.updated_at is null or new.updated_at < old.updated_at then
      return null;
    end if;
  end if;
  new.server_ts := clock_timestamp();
  return new;
end $$;

-- Todos: "erledigt gewinnt", ausser jemand hakt bewusst später wieder ab
create or replace function app.items_done_wins() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE' and old.done and not new.done
     and new.updated_at <= coalesce(old.done_at, old.updated_at) then
    new.done := true;
    new.done_at := old.done_at;
  end if;
  if new.done and new.done_at is null then new.done_at := now(); end if;
  if not new.done then new.done_at := null; end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Tabellen
-- ---------------------------------------------------------------------------
create table public.projects (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  description text not null default '' check (char_length(description) <= 10000),
  color smallint not null default 0 check (color between 0 and 11),
  status text not null default 'active' check (status in ('active','paused','done','archived')),
  sort_key text not null default 'a0' check (char_length(sort_key) <= 64),
  github_repo text check (github_repo is null or github_repo ~ '^[A-Za-z0-9._-]{1,100}/[A-Za-z0-9._-]{1,100}$'),
  pc_folder text check (pc_folder is null or char_length(pc_folder) <= 500),
  links jsonb not null default '[]'::jsonb check (jsonb_typeof(links) = 'array' and jsonb_array_length(links) <= 50),
  llm_optout boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  server_ts timestamptz not null default clock_timestamp(),
  deleted_at timestamptz
);

create table public.items (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  kind text not null default 'todo' check (kind in ('todo','note')),
  title text not null default '' check (char_length(title) <= 500),
  body text not null default '' check (char_length(body) <= 100000),
  done boolean not null default false,
  done_at timestamptz,
  due_at timestamptz,
  due_has_time boolean not null default false,
  priority smallint not null default 0 check (priority between 0 and 2),
  tags text[] not null default '{}' check (cardinality(tags) <= 20),
  est_minutes integer check (est_minutes is null or est_minutes between 1 and 10080),
  plan_day date,
  sort_key text not null default 'a0' check (char_length(sort_key) <= 64),
  gh_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  server_ts timestamptz not null default clock_timestamp(),
  deleted_at timestamptz,
  check (kind = 'todo' or (done = false and due_at is null))
);

create table public.attachments (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  item_id uuid references public.items(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  path text not null check (char_length(path) <= 300),
  name text not null check (char_length(name) between 1 and 200),
  mime text not null check (char_length(mime) <= 100),
  size_bytes integer not null check (size_bytes between 1 and 10485760),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  server_ts timestamptz not null default clock_timestamp(),
  deleted_at timestamptz,
  check (item_id is not null or project_id is not null),
  check (path like user_id::text || '/%')
);

create table public.user_settings (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  llm_tier text not null default 'balanced' check (llm_tier in ('fast','balanced','deep','frontier')),
  llm_effort text not null default 'medium' check (llm_effort in ('low','medium','high','xhigh','max')),
  monthly_budget_usd numeric(8,2) not null default 10 check (monthly_budget_usd between 0 and 1000),
  github_login text check (github_login is null or char_length(github_login) <= 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  server_ts timestamptz not null default clock_timestamp()
);

-- Welche Geheimnisse hinterlegt sind (Werte liegen im Vault, nie lesbar fürs Frontend)
create table public.user_secrets (
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (name in ('claude_api_key','github_token')),
  vault_id uuid not null,
  hint text not null default '',
  updated_at timestamptz not null default now(),
  primary key (user_id, name)
);

create table public.llm_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  action text not null,
  model text not null,
  effort text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cache_read_tokens integer not null default 0,
  cost_usd numeric(10,5) not null default 0,
  stop_reason text,
  status text not null default 'ok' check (status in ('ok','error','truncated','rejected')),
  created_at timestamptz not null default now()
);

create table public.llm_proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  run_id uuid references public.llm_runs(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  action text not null,
  payload jsonb not null,
  status text not null default 'open' check (status in ('open','accepted','rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.github_repos (
  user_id uuid not null references auth.users(id) on delete cascade,
  full_name text not null,
  description text,
  private boolean not null default true,
  pushed_at timestamptz,
  open_prs integer not null default 0,
  default_branch text,
  synced_at timestamptz not null default now(),
  primary key (user_id, full_name)
);

create table public.rate_limits (
  user_id uuid not null,
  bucket text not null,
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (user_id, bucket, window_start)
);

-- ---------------------------------------------------------------------------
-- Indizes
-- ---------------------------------------------------------------------------
create index projects_pull_idx on public.projects (user_id, server_ts);
create index items_pull_idx on public.items (user_id, server_ts);
create index items_project_idx on public.items (user_id, project_id) where deleted_at is null;
create index items_due_idx on public.items (user_id, due_at) where deleted_at is null and done = false;
create index attachments_pull_idx on public.attachments (user_id, server_ts);
create index llm_runs_month_idx on public.llm_runs (user_id, created_at);
create index llm_proposals_idx on public.llm_proposals (user_id, project_id, status);

-- ---------------------------------------------------------------------------
-- Trigger
-- ---------------------------------------------------------------------------
create trigger projects_sync before insert or update on public.projects
  for each row execute function app.sync_row();
create trigger items_sync before insert or update on public.items
  for each row execute function app.sync_row();
create trigger items_done before insert or update on public.items
  for each row execute function app.items_done_wins();
create trigger attachments_sync before insert or update on public.attachments
  for each row execute function app.sync_row();
create trigger settings_sync before insert or update on public.user_settings
  for each row execute function app.sync_row();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['projects','items','attachments','user_settings','user_secrets',
                           'llm_runs','llm_proposals','github_repos','rate_limits'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, public', t);
  end loop;
end $$;

-- Volle CRUD-Tabellen (Soft Delete im Client, trotzdem delete erlaubt)
do $$
declare t text;
begin
  foreach t in array array['projects','items','attachments','user_settings'] loop
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (user_id = auth.uid())', t||'_sel', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (user_id = auth.uid())', t||'_ins', t);
    execute format('create policy %I on public.%I for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t||'_upd', t);
    execute format('create policy %I on public.%I for delete to authenticated using (user_id = auth.uid())', t||'_del', t);
  end loop;
end $$;

-- Fremdschlüssel dürfen nur auf eigene Zeilen zeigen
create or replace function app.check_own_refs() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.project_id is not null and not exists
     (select 1 from public.projects p where p.id = new.project_id and p.user_id = new.user_id) then
    raise exception 'project_id gehört nicht dem Benutzer' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function app.check_own_refs() from public, anon, authenticated;

create or replace function app.check_attachment_item() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.item_id is not null and not exists
     (select 1 from public.items i where i.id = new.item_id and i.user_id = new.user_id) then
    raise exception 'item_id gehört nicht dem Benutzer' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function app.check_attachment_item() from public, anon, authenticated;
create trigger attachments_item_ref before insert or update on public.attachments
  for each row execute function app.check_attachment_item();

create trigger items_refs before insert or update on public.items
  for each row execute function app.check_own_refs();
create trigger attachments_refs before insert or update on public.attachments
  for each row execute function app.check_own_refs();

-- Nur lesen für den Client; Schreiben macht die Edge Function mit Service-Rolle
grant select on public.user_secrets, public.llm_runs, public.github_repos to authenticated;
create policy user_secrets_sel on public.user_secrets for select to authenticated using (user_id = auth.uid());
create policy llm_runs_sel on public.llm_runs for select to authenticated using (user_id = auth.uid());
create policy github_repos_sel on public.github_repos for select to authenticated using (user_id = auth.uid());

-- Vorschläge: lesen und Status ändern (annehmen/ablehnen), nicht anlegen
grant select, update (status, updated_at) on public.llm_proposals to authenticated;
create policy llm_proposals_sel on public.llm_proposals for select to authenticated using (user_id = auth.uid());
create policy llm_proposals_upd on public.llm_proposals for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- rate_limits: keine Policy, kein Grant → nur Service-Rolle

-- ---------------------------------------------------------------------------
-- Vault-Helfer (nur Service-Rolle)
-- ---------------------------------------------------------------------------
create or replace function public.svc_store_secret(p_user uuid, p_name text, p_value text, p_hint text)
returns void language plpgsql security definer set search_path = public, vault, pg_temp as $$
declare v_id uuid;
begin
  if p_name not in ('claude_api_key','github_token') then raise exception 'unbekannter Name'; end if;
  select vault_id into v_id from public.user_secrets where user_id = p_user and name = p_name;
  if v_id is null then
    v_id := vault.create_secret(p_value, p_user::text || ':' || p_name);
    insert into public.user_secrets (user_id, name, vault_id, hint) values (p_user, p_name, v_id, p_hint);
  else
    perform vault.update_secret(v_id, p_value);
    update public.user_secrets set hint = p_hint, updated_at = now() where user_id = p_user and name = p_name;
  end if;
end $$;

create or replace function public.svc_read_secret(p_user uuid, p_name text)
returns text language sql security definer set search_path = public, vault, pg_temp as $$
  select ds.decrypted_secret from public.user_secrets us
  join vault.decrypted_secrets ds on ds.id = us.vault_id
  where us.user_id = p_user and us.name = p_name;
$$;

create or replace function public.svc_delete_secret(p_user uuid, p_name text)
returns void language plpgsql security definer set search_path = public, vault, pg_temp as $$
declare v_id uuid;
begin
  select vault_id into v_id from public.user_secrets where user_id = p_user and name = p_name;
  if v_id is not null then
    delete from public.user_secrets where user_id = p_user and name = p_name;
    delete from vault.secrets where id = v_id;
  end if;
end $$;

-- Rate-Limit: true = erlaubt
create or replace function public.svc_rate_limit(p_user uuid, p_bucket text, p_max integer, p_window_seconds integer)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_start timestamptz; v_hits integer;
begin
  v_start := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  insert into public.rate_limits (user_id, bucket, window_start, hits) values (p_user, p_bucket, v_start, 1)
  on conflict (user_id, bucket, window_start) do update set hits = public.rate_limits.hits + 1
  returning hits into v_hits;
  delete from public.rate_limits where window_start < now() - interval '1 day';
  return v_hits <= p_max;
end $$;

-- Verbrauch im laufenden Monat
create or replace function public.svc_month_spend(p_user uuid) returns numeric
language sql security definer set search_path = public, pg_temp as $$
  select coalesce(sum(cost_usd), 0) from public.llm_runs
  where user_id = p_user and created_at >= date_trunc('month', now());
$$;

revoke all on function public.svc_store_secret(uuid,text,text,text), public.svc_read_secret(uuid,text),
  public.svc_delete_secret(uuid,text), public.svc_rate_limit(uuid,text,integer,integer), public.svc_month_spend(uuid)
  from public, anon, authenticated;
grant usage on schema app to service_role;
grant execute on function public.svc_store_secret(uuid,text,text,text), public.svc_read_secret(uuid,text),
  public.svc_delete_secret(uuid,text), public.svc_rate_limit(uuid,text,integer,integer), public.svc_month_spend(uuid)
  to service_role;
grant all on public.user_secrets, public.llm_runs, public.llm_proposals, public.github_repos,
  public.rate_limits, public.items, public.projects to service_role;

-- ---------------------------------------------------------------------------
-- Storage: privater Bucket, Ordner = user_id
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('attachments', 'attachments', false, 10485760,
  array['image/jpeg','image/png','image/webp','image/heic','application/pdf','text/plain','text/markdown',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy attachments_obj_sel on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and (storage.foldername(name))[1] = auth.uid()::text);
create policy attachments_obj_ins on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments' and (storage.foldername(name))[1] = auth.uid()::text
    and (select coalesce(sum(size_bytes), 0) from public.attachments a
         where a.user_id = auth.uid() and a.deleted_at is null) < 524288000);
create policy attachments_obj_del on storage.objects for delete to authenticated
  using (bucket_id = 'attachments' and (storage.foldername(name))[1] = auth.uid()::text);
