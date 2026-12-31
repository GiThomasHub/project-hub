// Reine Sortierlogik für Übersicht und Projekte (testbar, ohne DOM).
import { sortByKey, dueHasTime, dayKey } from './util.js';
import { PROJECT_ICONS, projectIconKey } from './icons.js';
import { keyBetween } from './fracindex.js';

const collator = new Intl.Collator('de-CH', { sensitivity: 'base', numeric: true });
export const byText = (a, b) => collator.compare(a || '', b || '');

// "Manuell" = die per Ziehen festgelegte Reihenfolge (sort_key).
const CREATED_SORTS = [['created_desc', 'Neuste zuerst'], ['created_asc', 'Älteste zuerst']];
const ITEM_SORT_BASE = [['project', 'Projekt'], ['alpha', 'Alphabetisch'], ...CREATED_SORTS];
export const ITEM_SORTS = [...ITEM_SORT_BASE, ['manual', 'Manuell']];
// Früher gab es nur "Erstellungsdatum" (= neueste zuoberst): gespeicherte Auswahl bleibt gültig.
export const SORT_ALIASES = { created: 'created_desc' };
// Jede Tabelle der Übersicht hat ihre eigene Sortierung. Vierte Option je nach Tabelle:
// "Ohne Datum" = Manuell (Ziehreihenfolge), Notizen = Zuletzt geändert, alle anderen = Fälligkeit.
export function itemSortOptions(table) {
  return [...ITEM_SORT_BASE, table === 'none' ? ['manual', 'Manuell'] : table === 'notes' ? ['updated', 'Zuletzt geändert'] : ['due', 'Fälligkeit']];
}
// Sortierung innerhalb eines Projekts (Checkliste bzw. Notizen): kein "Projekt"; Todos zusätzlich "Fälligkeit", Notizen "Zuletzt geändert".
export function projectItemSortOptions(kind) {
  return [['alpha', 'Alphabetisch'], ...CREATED_SORTS, ...(kind === 'note' ? [['updated', 'Zuletzt geändert']] : [['due', 'Fälligkeit']]), ['manual', 'Manuell']];
}
export const PROJECT_SORTS = [['open', 'Anzahl offen'], ['alpha', 'Alphabetisch'], ['icon', 'Projekt-Art (Symbol)'], ['manual', 'Manuell']];
export const ITEM_SORT_KEYS = ITEM_SORTS.map(([k]) => k);
export const PROJECT_SORT_KEYS = PROJECT_SORTS.map(([k]) => k);

// Noch nicht synchronisierte Einträge haben kein created_at: dann gilt updated_at.
const createdOf = (i) => i.created_at || i.updated_at || '';
export const newestFirst = (a, b) => (createdOf(a) < createdOf(b) ? 1 : createdOf(a) > createdOf(b) ? -1 : 0);
export const oldestFirst = (a, b) => newestFirst(b, a);

// Fälligkeit aufsteigend nach Tag; am selben Tag zuerst mit Uhrzeit (nach Zeit), dann ohne; ohne Termin zuletzt; sonst nach Reihenfolge.
// (Nur ISO-Zeitpunkte vergleichen reicht nicht: Termine ohne Uhrzeit liegen als lokale Mitternacht vor und würden vor Terminen mit Zeit am selben Tag stehen.)
export function byDue(a, b) {
  if (!a.due_at !== !b.due_at) return a.due_at ? -1 : 1;
  if (!a.due_at) return sortByKey(a, b);
  const da = dayKey(new Date(a.due_at)); const db = dayKey(new Date(b.due_at));
  if (da !== db) return da < db ? -1 : 1;
  const ta = dueHasTime(a); const tb = dueHasTime(b);
  if (ta !== tb) return ta ? -1 : 1;
  return (ta && a.due_at !== b.due_at ? (a.due_at < b.due_at ? -1 : 1) : 0) || sortByKey(a, b);
}

// Einträge: 'project' = nach Projektname (privat zuletzt), darin neueste zuoberst;
// 'alpha' = nach Titel; 'created_desc' = neueste zuoberst; 'created_asc' = älteste zuoberst; 'due' = nach Fälligkeit; 'updated' = zuletzt geändert; 'manual' = sort_key.
export function sortItems(list, mode, projectById) {
  const out = [...list];
  const nameOf = (i) => (i.project_id ? projectById(i.project_id)?.name ?? null : null);
  if (mode === 'alpha') {
    const t = (i) => (i.title || '').trim();
    return out.sort((a, b) => (!t(a) !== !t(b) ? (t(a) ? -1 : 1) : byText(t(a), t(b)) || newestFirst(a, b) || sortByKey(a, b)));
  }
  if (mode === 'created_desc' || mode === 'created') return out.sort((a, b) => newestFirst(a, b) || sortByKey(a, b));
  if (mode === 'created_asc') return out.sort((a, b) => oldestFirst(a, b) || sortByKey(a, b));
  if (mode === 'due') return out.sort(byDue);
  if (mode === 'updated') return out.sort((a, b) => ((a.updated_at || '') < (b.updated_at || '') ? 1 : (a.updated_at || '') > (b.updated_at || '') ? -1 : sortByKey(a, b)));
  if (mode === 'project') {
    return out.sort((a, b) => {
      const na = nameOf(a); const nb = nameOf(b);
      if ((na === null) !== (nb === null)) return na === null ? 1 : -1; // privat ans Ende
      return byText(na, nb) || (a.project_id === b.project_id ? 0 : a.project_id < b.project_id ? -1 : 1) || newestFirst(a, b) || sortByKey(a, b);
    });
  }
  return out.sort(sortByKey);
}

// Projekte: 'open' = meiste offene Todos zuoberst; 'alpha' = nach Name;
// 'icon' = nach Projekt-Art (Reihenfolge der Symbole in der Auswahl), dann Name; 'manual' = sort_key.
export function sortProjects(list, mode, openCount) {
  const out = [...list];
  const byName = (a, b) => byText(a.name, b.name) || sortByKey(a, b);
  if (mode === 'alpha') return out.sort(byName);
  if (mode === 'icon') {
    const idx = (p) => PROJECT_ICONS.findIndex(([k]) => k === projectIconKey(p.icon));
    return out.sort((a, b) => idx(a) - idx(b) || byName(a, b));
  }
  if (mode === 'open') return out.sort((a, b) => openCount(b) - openCount(a) || byName(a, b));
  return out.sort(sortByKey);
}

// Favoriten (Stern) von den übrigen Projekten trennen; die Reihenfolge innerhalb der Teile bleibt erhalten.
export const splitFavorites = (list) => [list.filter((p) => p.is_favorite), list.filter((p) => !p.is_favorite)];
export const favoritesFirst = (list) => splitFavorites(list).flat();

// GitHub-Repos: 'prs' = meiste offene PRs zuoberst (Standard), 'alpha' = nach Repo-Name, 'pushed' = zuletzt gepusht,
// 'manual' = sort_key (Repos ohne Schlüssel, also neue, stehen am Ende).
export const REPO_SORTS = [['prs', 'Offene PRs'], ['alpha', 'Alphabetisch'], ['pushed', 'Letzter Push'], ['manual', 'Manuell']];
export const REPO_SORT_KEYS = REPO_SORTS.map(([k]) => k);
const repoName = (r) => r.full_name.slice(r.full_name.indexOf('/') + 1);
const byRepoName = (a, b) => byText(repoName(a), repoName(b)) || byText(a.full_name, b.full_name);
const byPush = (a, b) => ((a.pushed_at || '') < (b.pushed_at || '') ? 1 : (a.pushed_at || '') > (b.pushed_at || '') ? -1 : byRepoName(a, b));

export function sortRepos(list, mode) {
  const out = [...list];
  if (mode === 'alpha') return out.sort(byRepoName);
  if (mode === 'pushed') return out.sort(byPush);
  if (mode === 'manual') return out.sort((a, b) => (a.sort_key && b.sort_key ? (a.sort_key < b.sort_key ? -1 : a.sort_key > b.sort_key ? 1 : byPush(a, b)) : a.sort_key ? -1 : b.sort_key ? 1 : byPush(a, b)));
  return out.sort((a, b) => (b.open_prs || 0) - (a.open_prs || 0) || byPush(a, b));
}

// n aufsteigende, kurze Schlüssel zwischen lo und hi (halbieren statt hintereinander anhängen)
function spread(lo, hi, n) {
  if (!n) return [];
  const half = n >> 1; const mid = keyBetween(lo, hi);
  return [...spread(lo, mid, half), mid, ...spread(mid, hi, n - half - 1)];
}

// Repo «id» zwischen die Nachbarn ziehen. ordered = alle Repos in manueller Reihenfolge. Gibt die zu speichernden Schlüssel zurück:
// nur den gezogenen, wenn alle anderen schon sauber nummeriert sind, sonst alle neu.
export function moveRepo(ordered, id, before, after) {
  const item = ordered.find((r) => r.full_name === id);
  const rest = ordered.filter((r) => r !== item);
  const anchor = rest.findIndex((r) => r.full_name === (after ?? before));
  if (!item || anchor < 0) return [];
  const at = after ? anchor : anchor + 1;
  if (rest.every((r, i) => r.sort_key && (!i || rest[i - 1].sort_key < r.sort_key))) {
    return [{ full_name: id, sort_key: keyBetween(rest[at - 1]?.sort_key ?? null, rest[at]?.sort_key ?? null) }];
  }
  const next = [...rest.slice(0, at), item, ...rest.slice(at)];
  const keys = spread(null, null, next.length);
  return next.map((r, i) => ({ full_name: r.full_name, sort_key: keys[i] }));
}
