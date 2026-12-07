-- GitHub-Repos ausblenden: Der Nutzer darf nur die Spalte "hidden" der eigenen Zeilen ändern.
alter table public.github_repos add column if not exists hidden boolean not null default false;

grant update (hidden) on public.github_repos to authenticated;
create policy github_repos_upd on public.github_repos for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
