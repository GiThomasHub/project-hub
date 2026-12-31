import test from 'node:test';
import assert from 'node:assert/strict';
import { sortItems, sortProjects, byDue, itemSortOptions, projectItemSortOptions, SORT_ALIASES, ITEM_SORT_KEYS, PROJECT_SORT_KEYS, sortRepos, moveRepo, REPO_SORT_KEYS } from '../src/js/sorting.js';
import { formatDate, getPref, dueHasTime, formatDue } from '../src/js/util.js';

const projects = [
  { id: 'p1', name: 'Zebra', icon: 'cart', sort_key: 'a1' },
  { id: 'p2', name: 'Äpfel', icon: 'folder', sort_key: 'a2' },
  { id: 'p3', name: 'Mitte', icon: 'briefcase', sort_key: 'a0' },
];
const byId = (id) => projects.find((p) => p.id === id);
const item = (id, title, project_id, created_at, sort_key = id) => ({ id, title, project_id, created_at, sort_key });
const ids = (l) => l.map((x) => x.id);

test('Standard ist Projekt bzw. Anzahl offen', () => {
  assert.equal(ITEM_SORT_KEYS[0], 'project');
  assert.equal(PROJECT_SORT_KEYS[0], 'open');
});

test('Einträge nach Projekt: Projekt alphabetisch, darin neueste zuoberst, privat zuletzt', () => {
  const list = [
    item('a', 'x', 'p1', '2026-12-01T10:00:00Z'), item('b', 'x', null, '2026-12-14T10:00:00Z'),
    item('c', 'x', 'p2', '2026-12-02T10:00:00Z'), item('d', 'x', 'p1', '2026-12-05T10:00:00Z'), item('e', 'x', 'p2', '2026-12-09T10:00:00Z'),
  ];
  assert.deepEqual(ids(sortItems(list, 'project', byId)), ['e', 'c', 'd', 'a', 'b']);
});

test('Einträge alphabetisch: Umlaute und Gross-/Kleinschreibung, leerer Titel zuletzt', () => {
  const list = [item('a', 'zebra', null, '1'), item('b', 'Ärger', null, '1'), item('c', '', null, '1'), item('d', 'Apfel', null, '1'), item('e', 'banane', null, '1')];
  assert.deepEqual(ids(sortItems(list, 'alpha', byId)), ['d', 'b', 'e', 'a', 'c']);
});

test('Einträge nach Erstellung: neueste zuoberst, ohne created_at gilt updated_at', () => {
  const list = [item('a', 't', null, '2026-12-01T00:00:00Z'), { id: 'b', title: 't', sort_key: 'b', updated_at: '2026-12-10T00:00:00Z' }, item('c', 't', null, '2026-12-05T00:00:00Z')];
  assert.deepEqual(ids(sortItems(list, 'created_desc', byId)), ['b', 'c', 'a']);
  assert.deepEqual(ids(sortItems(list, 'created', byId)), ['b', 'c', 'a']); // alter Wert = neueste zuoberst
});

test('Einträge nach Erstellung: älteste zuoberst; Gleichstand nach Reihenfolge', () => {
  const list = [item('a', 't', null, '2026-12-01T00:00:00Z'), { id: 'b', title: 't', sort_key: 'b', updated_at: '2026-12-10T00:00:00Z' }, item('c', 't', null, '2026-12-05T00:00:00Z'), item('d', 't', null, '2026-12-05T00:00:00Z', 'a')];
  assert.deepEqual(ids(sortItems(list, 'created_asc', byId)), ['a', 'd', 'c', 'b']);
});

test('Erstellung hat zwei Optionen mit den vorgegebenen Bezeichnungen', () => {
  const labels = Object.fromEntries(itemSortOptions('today'));
  assert.equal(labels.created_desc, 'Neuste zuerst');
  assert.equal(labels.created_asc, 'Älteste zuerst');
  assert.ok(!('created' in labels) && ITEM_SORT_KEYS.includes('created_asc') && ITEM_SORT_KEYS.includes('created_desc'));
});

test('Gespeicherte Auswahl "created" gilt weiter als "Neuste zuerst"', () => {
  const store = new Map([['ph:sort:x', 'created'], ['ph:sort:y', 'unsinn']]);
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  try {
    const keys = itemSortOptions('today').map(([k]) => k);
    assert.equal(getPref('sort:x', keys, 'project', SORT_ALIASES), 'created_desc');
    assert.equal(getPref('sort:y', keys, 'project', SORT_ALIASES), 'project');
  } finally { delete globalThis.localStorage; }
});

test('Sortieroptionen im Projekt: Todos mit "Fälligkeit", Notizen mit "Zuletzt geändert"; Manuell zuletzt', () => {
  const keys = (k) => projectItemSortOptions(k).map(([x]) => x);
  assert.deepEqual(keys('todo'), ['alpha', 'created_desc', 'created_asc', 'due', 'manual']);
  assert.deepEqual(keys('note'), ['alpha', 'created_desc', 'created_asc', 'updated', 'manual']);
});

test('Manuell folgt sort_key; Eingabe wird nicht verändert', () => {
  const list = [item('a', 't', null, '1', 'a3'), item('b', 't', null, '1', 'a1'), item('c', 't', null, '1', 'a2')];
  assert.deepEqual(ids(sortItems(list, 'manual', byId)), ['b', 'c', 'a']);
  assert.deepEqual(ids(list), ['a', 'b', 'c']);
});

test('byDue: früher zuerst, bei Gleichstand nach sort_key', () => {
  const l = [{ id: 'a', due_at: '2026-12-03', sort_key: 'b' }, { id: 'b', due_at: '2026-12-03', sort_key: 'a' }, { id: 'c', due_at: '2026-12-01', sort_key: 'z' }];
  assert.deepEqual(ids([...l].sort(byDue)), ['c', 'b', 'a']);
});

test('Projekte nach Anzahl offen: meiste zuoberst, bei Gleichstand alphabetisch', () => {
  const open = { p1: 3, p2: 3, p3: 7 };
  assert.deepEqual(ids(sortProjects(projects, 'open', (p) => open[p.id])), ['p3', 'p2', 'p1']);
});

test('Projekte alphabetisch, nach Symbol und manuell', () => {
  assert.deepEqual(ids(sortProjects(projects, 'alpha', () => 0)), ['p2', 'p3', 'p1']);
  // Reihenfolge der Symbole: folder, briefcase, ..., cart
  assert.deepEqual(ids(sortProjects(projects, 'icon', () => 0)), ['p2', 'p3', 'p1']);
  assert.deepEqual(ids(sortProjects(projects, 'manual', () => 0)), ['p3', 'p1', 'p2']);
});

test('Unbekanntes Symbol zählt als Ordner', () => {
  const l = [{ id: 'x', name: 'B', icon: 'unbekannt', sort_key: 'a' }, { id: 'y', name: 'A', icon: 'briefcase', sort_key: 'b' }];
  assert.deepEqual(ids(sortProjects(l, 'icon', () => 0)), ['x', 'y']);
});

test('formatDate: TT.MM.JJJJ, ungültig = leer', () => {
  assert.equal(formatDate(new Date(2026, 11, 5, 12).toISOString()), '05.12.2026');
  assert.equal(formatDate('kaputt'), '');
});

test('Sortieroptionen je Tabelle: gleiche Basis, vierte Option je nach Tabelle', () => {
  const keys = (t) => itemSortOptions(t).map(([k]) => k);
  assert.deepEqual(keys('today'), ['project', 'alpha', 'created_desc', 'created_asc', 'due']);
  assert.deepEqual(keys('none'), ['project', 'alpha', 'created_desc', 'created_asc', 'manual']);
  assert.deepEqual(keys('notes'), ['project', 'alpha', 'created_desc', 'created_asc', 'updated']);
});

test('Sortierung nach Fälligkeit und zuletzt geändert', () => {
  const l = [{ id: 'a', due_at: '2026-12-03', updated_at: '2026-12-01', sort_key: 'a' }, { id: 'b', due_at: '2026-12-01', updated_at: '2026-12-09', sort_key: 'b' }];
  assert.deepEqual(ids(sortItems(l, 'due', byId)), ['b', 'a']);
  assert.deepEqual(ids(sortItems(l, 'updated', byId)), ['b', 'a']);
});

test('Fälligkeit: Tag vor Uhrzeit; am selben Tag mit Uhrzeit zuerst; ohne Termin zuletzt', () => {
  const at = (d, h = 0, m = 0) => new Date(2026, 11, d, h, m).toISOString();
  const mk = (id, due_at, due_has_time = false) => ({ id, title: id, sort_key: id, due_at, due_has_time });
  const list = [mk('keiner', null), mk('morgen', at(22)), mk('heute-datum', at(21)), mk('heute-10', at(21, 10), true), mk('heute-08', at(21, 8), true), mk('mi', at(23, 9), true)];
  assert.deepEqual(ids(sortItems(list, 'due', () => null)), ['heute-08', 'heute-10', 'heute-datum', 'morgen', 'mi', 'keiner']);
});

test('Uhrzeit 00:00 gilt als keine Uhrzeit', () => {
  const mid = new Date(2026, 11, 21).toISOString();
  assert.equal(dueHasTime({ due_at: mid, due_has_time: true }), false);
  assert.equal(dueHasTime({ due_at: new Date(2026, 11, 21, 9, 30).toISOString(), due_has_time: true }), true);
  assert.ok(!formatDue(mid, true, new Date(2026, 11, 21)).includes('00:00'));
});

test('GitHub-Repos: offene PRs (Standard), Name, letzter Push, manuell', () => {
  const r = (name, open_prs, day, sort_key = null) => ({ full_name: `o/${name}`, open_prs, pushed_at: `2026-12-${day}T00:00:00Z`, sort_key });
  const list = [r('b', 0, '20'), r('c', 2, '01'), r('a', 0, '10')];
  const names = (l) => l.map((x) => x.full_name.slice(2)).join('');
  assert.deepEqual(REPO_SORT_KEYS, ['prs', 'alpha', 'pushed', 'manual']);
  assert.equal(names(sortRepos(list, 'prs')), 'cba'); // ohne PRs: zuletzt gepusht zuerst
  assert.equal(names(sortRepos(list, 'alpha')), 'abc');
  assert.equal(names(sortRepos(list, 'pushed')), 'bac');
  assert.equal(names(sortRepos([r('x', 0, '30'), r('y', 0, '01', 'm')], 'manual')), 'yx'); // neue Repos am Ende
});

test('GitHub-Repos ziehen: erst alle nummerieren, danach nur das gezogene speichern', () => {
  const repos = Array.from({ length: 300 }, (_, i) => ({ full_name: `o/r${i}`, pushed_at: '', sort_key: null }));
  const apply = (changes) => { for (const c of changes) repos.find((x) => x.full_name === c.full_name).sort_key = c.sort_key; };
  const order = () => sortRepos(repos, 'manual').map((x) => x.full_name);
  const before = order();
  const first = moveRepo(sortRepos(repos, 'manual'), before[5], null, before[0]);
  assert.equal(first.length, 300); apply(first);
  assert.ok(first.every((c) => c.sort_key.length <= 8), 'Schlüssel bleiben kurz');
  assert.deepEqual(order().slice(0, 2), [before[5], before[0]]);
  const second = moveRepo(sortRepos(repos, 'manual'), before[0], before[299], null);
  assert.equal(second.length, 1); apply(second);
  assert.equal(order().at(-1), before[0]);
  assert.deepEqual(moveRepo(sortRepos(repos, 'manual'), 'o/r1', null, null), []);
});
