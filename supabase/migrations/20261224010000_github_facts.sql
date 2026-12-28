-- GitHub-Facts pro Repo (offene PRs/Issues, CI, Sprache, Dateien fürs Grundraster) und offene PRs als Todos.
-- Abwärtskompatibel: nur neue Spalten mit Standardwerten. Schreiben darf github_repos weiterhin nur die Edge Function.
alter table public.github_repos add column if not exists draft_prs integer not null default 0;
alter table public.github_repos add column if not exists open_issues integer not null default 0;
alter table public.github_repos add column if not exists language text;
alter table public.github_repos add column if not exists archived boolean not null default false;
alter table public.github_repos add column if not exists ci_status text check (ci_status is null or ci_status in ('success','failure','running'));
alter table public.github_repos add column if not exists ci_url text;
alter table public.github_repos add column if not exists facts jsonb;
alter table public.github_repos add column if not exists facts_pushed_at timestamptz;

-- Todo zu einem offenen Pull Request: "owner/repo#12". Pro PR höchstens ein Todo (auch gelöschte zählen, sie kommen nicht wieder).
alter table public.items add column if not exists github_pr text
  check (github_pr is null or github_pr ~ '^[A-Za-z0-9._-]{1,100}/[A-Za-z0-9._-]{1,100}#[0-9]{1,9}$');
create unique index if not exists items_github_pr_uniq on public.items (user_id, github_pr);

notify pgrst, 'reload schema';
