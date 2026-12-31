-- GitHub-Repos von Hand sortieren: Reihenfolge pro Repo, geräteübergreifend.
-- Abwärtskompatibel: nur eine neue Spalte ohne Pflichtwert. Der Nutzer darf neben "hidden" auch sie ändern.
alter table public.github_repos add column if not exists sort_key text check (sort_key is null or char_length(sort_key) <= 64);
grant update (sort_key) on public.github_repos to authenticated;

notify pgrst, 'reload schema';
