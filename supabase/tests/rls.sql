-- RLS-Negativtests. Ausführen gegen eine frische Supabase-DB (supabase start):
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls.sql
-- Läuft in einer Transaktion und rollt am Ende zurück.
begin;

insert into auth.users (id, instance_id, aud, role, email)
values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a@test.invalid'),
       ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b@test.invalid');

create or replace function pg_temp.as_user(u uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

create or replace function pg_temp.expect_fail(sql text, what text) returns void language plpgsql as $$
begin
  begin
    execute sql;
  exception when others then
    return;  -- erwartet
  end;
  raise exception 'ERWARTETER FEHLER BLIEB AUS: %', what;
end $$;

grant execute on function pg_temp.as_user(uuid), pg_temp.expect_fail(text, text) to public;

-- Benutzer A legt Daten an
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
insert into public.projects (id, name) values ('10000000-0000-0000-0000-000000000001', 'A-Projekt');
insert into public.items (id, project_id, title, kind) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'A-Todo', 'todo');

-- Benutzer B sieht nichts von A
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
do $$ begin
  if (select count(*) from public.projects) <> 0 then raise exception 'B sieht Projekte von A'; end if;
  if (select count(*) from public.items) <> 0 then raise exception 'B sieht Items von A'; end if;
end $$;

-- B darf nicht in A-Projekt schreiben (FK-Check) und nicht als A einfügen
select pg_temp.expect_fail($q$insert into public.items (id, project_id, title) values ('20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','Einschleusen')$q$, 'fremdes project_id');
select pg_temp.expect_fail($q$insert into public.items (id, user_id, title) values ('20000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-0000000000a1','Als A')$q$, 'user_id fälschen');

-- Upsert mit fremder ID darf die A-Zeile nicht übernehmen
select pg_temp.expect_fail($q$insert into public.items (id, title, updated_at) values ('20000000-0000-0000-0000-000000000001','übernommen', now() + interval '1 day') on conflict (id) do update set title = excluded.title$q$, 'Upsert-Kollision mit fremder ID');

-- B kann A-Zeile weder ändern noch löschen (0 Zeilen betroffen)
do $$ declare n int; begin
  update public.items set title = 'gehackt' where id = '20000000-0000-0000-0000-000000000001';
  get diagnostics n = row_count; if n <> 0 then raise exception 'B änderte A-Item'; end if;
  delete from public.items where id = '20000000-0000-0000-0000-000000000001';
  get diagnostics n = row_count; if n <> 0 then raise exception 'B löschte A-Item'; end if;
end $$;

-- Geheimnisse, Rate-Limits: Client hat keinen Schreib-/Lesezugriff
select pg_temp.expect_fail($q$insert into public.user_secrets (user_id, name, vault_id, hint) values (auth.uid(), 'claude_api_key', gen_random_uuid(), '')$q$, 'secrets schreiben');
select pg_temp.expect_fail($q$select * from public.rate_limits$q$, 'rate_limits lesen');
select pg_temp.expect_fail($q$select public.svc_read_secret(auth.uid(), 'claude_api_key')$q$, 'read_secret als Client');
select pg_temp.expect_fail($q$insert into public.llm_proposals (user_id, action, payload) values (auth.uid(), 'x', '{}')$q$, 'Vorschlag selbst anlegen');

-- Soft Delete + LWW: veraltetes Update wird verworfen, user_id unveränderlich
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
do $$ declare t text; begin
  update public.items set title = 'neu', updated_at = now() + interval '1 hour'
    where id = '20000000-0000-0000-0000-000000000001';
  update public.items set title = 'alt', updated_at = now() - interval '1 hour'
    where id = '20000000-0000-0000-0000-000000000001';
  select title into t from public.items where id = '20000000-0000-0000-0000-000000000001';
  if t <> 'neu' then raise exception 'LWW verletzt: %', t; end if;
end $$;

-- Erledigt gewinnt gegen gleichzeitiges Wieder-Öffnen
do $$ declare d boolean; begin
  update public.items set done = true, updated_at = now() + interval '2 hour', done_at = now() + interval '2 hour'
    where id = '20000000-0000-0000-0000-000000000001';
  update public.items set done = false, updated_at = now() + interval '2 hour'
    where id = '20000000-0000-0000-0000-000000000001';
  select done into d from public.items where id = '20000000-0000-0000-0000-000000000001';
  if not d then raise exception '"done gewinnt" verletzt'; end if;
end $$;

-- Check-Constraints
select pg_temp.expect_fail($q$insert into public.projects (id, name, snippets) values (gen_random_uuid(), 'x', '{"code":"x"}')$q$, 'projects.snippets muss eine Liste sein');
select pg_temp.expect_fail($q$insert into public.projects (id, name, snippets) values (gen_random_uuid(), 'x', (select jsonb_agg(n) from generate_series(1, 51) n))$q$, 'höchstens 50 Snippets');
select pg_temp.expect_fail($q$insert into public.projects (id, name, snippet_categories) values (gen_random_uuid(), 'x', '{}')$q$, 'projects.snippet_categories muss eine Liste sein');
select pg_temp.expect_fail($q$insert into public.projects (id, name, snippet_categories) values (gen_random_uuid(), 'x', (select jsonb_agg(n) from generate_series(1, 31) n))$q$, 'höchstens 30 Kategorien');
select pg_temp.expect_fail($q$insert into public.items (id, title, links) values (gen_random_uuid(), 'x', '{"url":"x"}')$q$, 'items.links muss eine Liste sein');
select pg_temp.expect_fail($q$insert into public.items (id, title, kind, done) values (gen_random_uuid(), 'x', 'note', true)$q$, 'Notiz darf nicht erledigt sein');
select pg_temp.expect_fail($q$insert into public.projects (id, name, github_repo) values (gen_random_uuid(), 'x', 'https://evil')$q$, 'github_repo Format');
select pg_temp.expect_fail($q$insert into public.items (id, title, kind, recur) values (gen_random_uuid(), 'x', 'note', 'weekly')$q$, 'Wiederholung nur bei Todos');
select pg_temp.expect_fail($q$insert into public.items (id, title, kind, recur) values (gen_random_uuid(), 'x', 'todo', 'daily')$q$, 'Wiederholung nur wöchentlich/monatlich');
select pg_temp.expect_fail($q$insert into public.items (id, title, kind, done_note) values (gen_random_uuid(), 'x', 'note', 'erledigt')$q$, 'Erledigt-Notiz nur bei Todos');
insert into public.items (id, title, kind, recur, due_at) values
  ('20000000-0000-0000-0000-000000000004', 'Wiederkehrend', 'todo', 'weekly', now());
update public.items set done = true, done_note = 'erledigt am Wochenende' where id = '20000000-0000-0000-0000-000000000004';
do $$ declare n text; begin
  select done_note into n from public.items where id = '20000000-0000-0000-0000-000000000004';
  if n <> 'erledigt am Wochenende' then raise exception 'done_note nicht gespeichert'; end if;
end $$;

-- Gruppen: eine Ebene tief, ein Projekt pro Gruppe, Einträge nur in Gruppen des eigenen Projekts
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
insert into public.project_groups (id, project_id, name) values
  ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Frontend');
insert into public.projects (id, name) values ('10000000-0000-0000-0000-000000000002', 'Anderes A-Projekt');
insert into public.project_groups (id, project_id, name) values
  ('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'Backend');
-- Gruppe des eigenen Projekts am Eintrag setzen funktioniert
update public.items set group_id = '30000000-0000-0000-0000-000000000001' where id = '20000000-0000-0000-0000-000000000001';
do $$ declare g uuid; begin
  select group_id into g from public.items where id = '20000000-0000-0000-0000-000000000001';
  if g is null then raise exception 'group_id wurde nicht gesetzt'; end if;
end $$;
-- Gruppe eines anderen (eigenen) Projekts darf nicht an den Eintrag gehängt werden -- gehört zu A-Projekt, nicht zu Anderes A-Projekt
select pg_temp.expect_fail($q$update public.items set group_id = '30000000-0000-0000-0000-000000000002' where id = '20000000-0000-0000-0000-000000000001'$q$, 'Gruppe aus fremdem Projekt am Eintrag');
-- group_id ohne project_id ist unzulässig
select pg_temp.expect_fail($q$insert into public.items (id, title, group_id) values (gen_random_uuid(), 'x', '30000000-0000-0000-0000-000000000001')$q$, 'group_id ohne project_id');
-- Benutzer B sieht keine Gruppen von A, kann keine Gruppe in A-Projekt anlegen und A-Gruppe nicht ändern
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
do $$ begin if (select count(*) from public.project_groups) <> 0 then raise exception 'B sieht Gruppen von A'; end if; end $$;
select pg_temp.expect_fail($q$insert into public.project_groups (id, project_id, name) values (gen_random_uuid(), '10000000-0000-0000-0000-000000000001', 'Einschleusen')$q$, 'Gruppe in fremdem Projekt anlegen');
do $$ declare n int; begin
  update public.project_groups set name = 'gehackt' where id = '30000000-0000-0000-0000-000000000001';
  get diagnostics n = row_count; if n <> 0 then raise exception 'B änderte A-Gruppe'; end if;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');

-- Hub-Connector: Hash nie lesbar, nur eigene Zugänge, nichts änderbar, höchstens 5
insert into public.mcp_tokens (name, token_hash) values ('Claude', repeat('a', 64));
select pg_temp.expect_fail($q$select token_hash from public.mcp_tokens$q$, 'token_hash lesen');
select pg_temp.expect_fail($q$update public.mcp_tokens set last_used_at = now()$q$, 'Zugang ändern');
select pg_temp.expect_fail($q$insert into public.mcp_tokens (name, token_hash) values ('Klartext', 'phub_klartext')$q$, 'Schlüssel im Klartext speichern');
select pg_temp.expect_fail($q$insert into public.mcp_tokens (user_id, name, token_hash) values ('00000000-0000-0000-0000-0000000000b2', 'Fremd', repeat('b', 64))$q$, 'Zugang für andere anlegen');
insert into public.mcp_tokens (name, token_hash) select 'Z' || i, repeat(i::text, 64) from generate_series(1, 4) i;
select pg_temp.expect_fail($q$insert into public.mcp_tokens (name, token_hash) values ('Sechster', repeat('c', 64))$q$, 'mehr als 5 Zugänge');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
do $$ declare n int; begin
  if (select count(id) from public.mcp_tokens) <> 0 then raise exception 'B sieht Zugänge von A'; end if;
  delete from public.mcp_tokens where name = 'Claude';
  get diagnostics n = row_count; if n <> 0 then raise exception 'B entzog A-Zugang'; end if;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
delete from public.mcp_tokens where name = 'Claude';
-- Service-Rolle: Eintrag für A in fremdes Projekt bleibt durch den Trigger gesperrt
reset role;
set local role service_role;
select pg_temp.expect_fail($q$insert into public.items (id, user_id, project_id, title, created_by) values (gen_random_uuid(), '00000000-0000-0000-0000-0000000000b2', '10000000-0000-0000-0000-000000000001', 'x', 'claude')$q$, 'Connector: fremdes Projekt');
insert into public.items (id, user_id, project_id, title, created_by) values ('20000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000a1', '10000000-0000-0000-0000-000000000001', 'x', 'claude');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');

-- Repos ausblenden: nur "hidden" der eigenen Zeile änderbar
reset role;
insert into public.github_repos (user_id, full_name, description) values ('00000000-0000-0000-0000-0000000000a1', 'a/repo', 'x');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
update public.github_repos set hidden = true where full_name = 'a/repo';
do $$ begin if not (select hidden from public.github_repos where full_name = 'a/repo') then raise exception 'hidden nicht gesetzt'; end if; end $$;
update public.github_repos set sort_key = 'a1' where full_name = 'a/repo';
do $$ begin if (select sort_key from public.github_repos where full_name = 'a/repo') is distinct from 'a1' then raise exception 'sort_key nicht gesetzt'; end if; end $$;
select pg_temp.expect_fail($q$update public.github_repos set sort_key = repeat('a', 65) where full_name = 'a/repo'$q$, 'sort_key zu lang');
select pg_temp.expect_fail($q$update public.github_repos set description = 'gefälscht' where full_name = 'a/repo'$q$, 'andere Spalte ändern');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
do $$ declare n int; begin
  update public.github_repos set hidden = false where full_name = 'a/repo';
  get diagnostics n = row_count; if n <> 0 then raise exception 'B änderte A-Repo'; end if;
end $$;

-- Offene PRs als Todos: höchstens eines pro PR und Benutzer, Format geprüft, Facts nicht durch den Client änderbar
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
insert into public.items (id, title, github_pr) values ('20000000-0000-0000-0000-0000000000f1', 'PR', 'a/repo#1');
insert into public.items (id, title, github_pr) values ('20000000-0000-0000-0000-0000000000f2', 'PR doppelt', 'a/repo#1') on conflict (user_id, github_pr) do nothing;
do $$ begin if (select count(*) from public.items where github_pr = 'a/repo#1') <> 1 then raise exception 'PR-Todo doppelt'; end if; end $$;
select pg_temp.expect_fail($q$insert into public.items (id, title, github_pr) values (gen_random_uuid(), 'x', 'https://evil')$q$, 'github_pr Format');
select pg_temp.expect_fail($q$update public.github_repos set ci_status = 'success' where full_name = 'a/repo'$q$, 'ci_status als Client');
select pg_temp.expect_fail($q$update public.github_repos set facts = '{}' where full_name = 'a/repo'$q$, 'facts als Client');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
insert into public.items (id, title, github_pr) values ('20000000-0000-0000-0000-0000000000f3', 'PR von B', 'a/repo#1');

rollback;
select 'rls.sql OK' as result;
