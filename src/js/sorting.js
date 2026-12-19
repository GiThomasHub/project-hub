// Reine Sortierlogik für Übersicht und Projekte (testbar, ohne DOM).
import { sortByKey } from './util.js';
import { PROJECT_ICONS, projectIconKey } from './icons.js';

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

// Fälligkeit aufsteigend, bei Gleichstand nach Reihenfolge
export const byDue = (a, b) => (a.due_at < b.due_at ? -1 : a.due_at > b.due_at ? 1 : sortByKey(a, b));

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
