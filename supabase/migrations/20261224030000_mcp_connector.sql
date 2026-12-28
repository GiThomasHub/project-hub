-- Hub-Connector für Claude (MCP): persönliche Zugangsschlüssel und Markierung «von Claude».
-- Abwärtskompatibel: neue Tabelle und neue Spalte mit Standardwert.
-- Gespeichert wird nur der SHA-256-Hash des zufälligen Schlüssels (256 Bit); der Schlüssel selbst ist nur beim Anlegen sichtbar.
create table public.mcp_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index mcp_tokens_user_idx on public.mcp_tokens (user_id);

alter table public.mcp_tokens enable row level security;
alter table public.mcp_tokens force row level security;
revoke all on public.mcp_tokens from anon, public, authenticated;
-- Der Client liest den Hash nicht zurück und kann nichts ändern: nur anlegen, auflisten, entziehen.
grant select (id, user_id, name, created_at, last_used_at), insert (name, token_hash), delete on public.mcp_tokens to authenticated;
create policy mcp_tokens_sel on public.mcp_tokens for select to authenticated using (user_id = auth.uid());
create policy mcp_tokens_ins on public.mcp_tokens for insert to authenticated with check (user_id = auth.uid());
create policy mcp_tokens_del on public.mcp_tokens for delete to authenticated using (user_id = auth.uid());
grant select, update on public.mcp_tokens to service_role;

-- Höchstens 5 Schlüssel pro Benutzer
create or replace function app.limit_mcp_tokens() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if (select count(*) from public.mcp_tokens t where t.user_id = new.user_id) >= 5 then
    raise exception 'Höchstens 5 Zugänge' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function app.limit_mcp_tokens() from public, anon, authenticated;
create trigger mcp_tokens_limit before insert on public.mcp_tokens
  for each row execute function app.limit_mcp_tokens();

alter table public.items add column if not exists created_by text not null default 'user' check (created_by in ('user', 'claude'));

notify pgrst, 'reload schema';
