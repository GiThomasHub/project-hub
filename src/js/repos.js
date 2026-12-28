// GitHub-Daten im Frontend: einmal laden und zwischenspeichern, im Hintergrund höchstens alle 30 Minuten abgleichen.
import { startOfDay } from './util.js';

const EVERY = 30 * 60 * 1000;
export const repoCache = (ctx) => (ctx.filters.github ||= { showHidden: false, filter: 'all', open: new Set(), openProjects: new Set(), repos: [], hasToken: false, loaded: false });

export async function loadRepos(ctx) {
  const f = repoCache(ctx);
  f.repos = await ctx.api.select('github_repos?select=*&order=pushed_at.desc.nullslast&limit=300');
  f.hasToken = (await ctx.api.select('user_secrets?select=name&name=eq.github_token')).length > 0;
  f.loaded = true;
}

// Für Ansichten, die Repo-Angaben nur ergänzen: still nachladen und danach neu zeichnen (ein Versuch)
export function ensureRepos(ctx) {
  const f = repoCache(ctx);
  if (f.loaded || f.tried) return;
  f.tried = true;
  loadRepos(ctx).then(() => ctx.rerender()).catch(() => {});
}

// Der Server braucht den lokalen Tagesbeginn, damit «heute» zur Zeitzone des Geräts passt.
export const runGithubSync = (ctx) => ctx.api.fn('github-sync', { today: startOfDay(new Date()).toISOString() });

let running = false;
export async function backgroundGithubSync(ctx, now = Date.now()) {
  let last = 0;
  try { last = +localStorage.getItem('ph:github:last') || 0; } catch { /* privater Modus */ }
  const newDay = startOfDay(new Date(last)).getTime() !== startOfDay(new Date(now)).getTime();
  if (running || (!newDay && now - last < EVERY)) return;
  running = true;
  try {
    localStorage.setItem('ph:github:last', String(now)); // vor dem Aufruf: Fehler sollen nicht zu Dauerversuchen führen
    if (!(await ctx.api.select('user_secrets?select=name&name=eq.github_token')).length) return;
    await runGithubSync(ctx);
    await loadRepos(ctx);
    await ctx.sync.sync(); // neue und erledigte PR-Todos holen
  } catch { /* offline oder GitHub nicht erreichbar: nächster Versuch später, Fehler zeigt «Aktualisieren» */ } finally { running = false; }
}
