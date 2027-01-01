import { h, mount, modal, field, toast, confirmDialog, colorClass, COLOR_COUNT, projectIcon, iconPicker, sortControl, tabList } from '../ui.js';
import { itemRow, mdBox, attachmentsBlock, tagBar, byTag, copyTodosDialog, favoriteButton, prSwitch, prsShown } from '../components.js';
import { withoutPrs } from '../hub.js';
import { iconEl } from '../icons.js';
import { llmPanel } from './llm.js';
import { timelineCard } from './timeline.js';
import { snippetsCard } from './snippets.js';
import { rememberProject } from '../hub.js';
import { projectMailText, sendByEmail } from '../mail.js';
import { evalGrid } from '../repogrid.js';
import { safeUrl, nowIso, formatDate, getPref, setPref } from '../util.js';
import { projectItemSortOptions, sortItems, SORT_ALIASES } from '../sorting.js';
import { enableDnd } from '../dnd.js';
import { linkIcon, openClaude, openClaudeCode } from '../components.js';
import { linkLabel, claudeUrl } from '../claude.js';
import { isRepoName } from '../validate.js';
import { repoCache, ensureRepos } from '../repos.js';
import { repoFlags, repoMeta, gridContent } from './github.js';

// Untere Tab-Reihe, die unter «Inhalte» liegt
const CONTENT_TABS = ['todos', 'notes', 'files', 'ai'];

export function renderProject(root, ctx, id) {
  const { app, api } = ctx;
  const p = app.projectById(id);
  if (!p) { mount(root, h('p', { class: 'empty' }, 'Projekt nicht gefunden.'), h('a', { href: '#/projects' }, '← Projekte')); return; }
  rememberProject(id); // für «Zuletzt geöffnet» im Hub
  const f = ctx.filters.project ||= {};
  const tab = f[id] || 'todos';
  const main = CONTENT_TABS.includes(tab) ? 'content' : tab;
  if (main === 'content') f[`sub:${id}`] = tab; // «Inhalte» öffnet wieder den zuletzt benutzten Untertab
  const tf = (f[`tag:${id}`] ||= { tag: null });
  const gf = (f[`group:${id}`] ||= { group: 'all' });
  const sf = (f[`sort:${id}`] ||= { on: false });
  const groups = app.groupsOf(id);
  if (gf.group !== 'all' && gf.group !== 'none' && !groups.some((g) => g.id === gf.group)) gf.group = 'all';
  const inGroup = (i) => gf.group === 'all' || (gf.group === 'none' ? !i.group_id : i.group_id === gf.group);
  const allTodos = app.itemsOf(id, 'todo').filter(inGroup);
  const allNotes = app.itemsOf(id, 'note').filter(inGroup);
  const todos = byTag(withoutPrs(allTodos, prsShown()), tf.tag);
  // Sortierung je Art (Checkliste / Notizen), gilt für alle Projekte. Standard: Älteste zuerst.
  const sortOf = (kind) => {
    const keys = projectItemSortOptions(kind).map(([k]) => k);
    return (f[`mode:${kind}`] ||= getPref(`sort:project:${kind}`, keys, 'created_asc', SORT_ALIASES));
  };
  const sortSelect = (kind, label) => sortControl({ label: `Sortieren nach (${label})`, options: projectItemSortOptions(kind), value: sortOf(kind), onChange: (v) => {
    f[`mode:${kind}`] = v; setPref(`sort:project:${kind}`, v);
    if (v !== 'manual') sf.on = false;
    ctx.rerender();
  } });
  const pencil = (kind) => sortOf(kind) === 'manual' && h('button', { class: `icon-btn${sf.on ? ' active' : ''}`, title: sf.on ? 'Sortieren beenden' : 'Reihenfolge ändern', 'aria-label': sf.on ? 'Sortieren beenden' : 'Reihenfolge ändern', onclick: () => { sf.on = !sf.on; ctx.rerender(); } }, iconEl('pencil'));
  const open = sortItems(todos.filter((t) => !t.done), sortOf('todo'));
  const done = todos.filter((t) => t.done);
  const notes = sortItems(byTag(allNotes, tf.tag), sortOf('note'));
  const dragOn = (kind) => sf.on && sortOf(kind) === 'manual';

  const tabItems = [['todos', `Checkliste (${open.length})`], ['notes', `Notizen (${notes.length})`], ['files', 'Dateien'], ['ai', 'KI']];
  const head = h('div', { class: 'row between' },
    h('div', { class: 'row' }, projectIcon(p, { size: 24 }), h('h1', null, p.name), favoriteButton(ctx, p), p.status === 'archived' && h('span', { class: 'badge' }, 'archiviert')),
    h('button', { class: 'icon-btn', title: 'Projekt-Einstellungen', 'aria-label': 'Projekt-Einstellungen', onclick: () => projectSettings(ctx, p) }, iconEl('gear')));

  // Rechts oberhalb der Liste: links Kopieren / E-Mail / todo.md, ganz rechts (Stift nur bei "Manuell") die Sortierung.
  const orderedTodos = [...open, ...done];
  const todoActions = h('div', { class: 'row end pr-row' },
    allTodos.some((t) => t.github_pr) && prSwitch(ctx), // nur wo es PR-Todos gibt
    h('button', { class: 'icon-btn', title: 'Todos kopieren', 'aria-label': 'Todos kopieren', onclick: () => copyTodosDialog(orderedTodos, p.name) }, iconEl('clipboard')),
    h('button', { class: 'icon-btn', title: 'Per E-Mail senden', 'aria-label': 'Per E-Mail senden', onclick: () => sendByEmail(p.name, projectMailText(p, orderedTodos), { toast }) }, iconEl('mail')),
    p.github_repo && h('button', { title: 'todo.md als Draft-PR auf GitHub schreiben', onclick: async (e) => {
      e.target.disabled = true;
      try { const r = await api.fn('github-push-todo', { project_id: id }); toast(r.changed ? 'todo.md auf Branch project-hub/todo geschrieben (Draft-PR)' : 'todo.md bereits aktuell', 'ok'); if (/^https:\/\/github\.com\//.test(r.pr_url || '')) window.open(r.pr_url, '_blank', 'noopener'); }
      catch (err) { toast(err.message, 'error'); } finally { e.target.disabled = false; }
    } }, iconEl('upload'), ' todo.md'),
    pencil('todo'), sortSelect('todo', 'Checkliste'));

  let content;
  if (tab === 'todos') {
    content = [todoActions,
      h('div', { class: 'card dropzone', dataset: { zone: 'open' } }, open.length ? h('ul', { class: 'list' }, open.map((t) => itemRow(ctx, t, { handle: dragOn('todo'), showGoal: true }))) : h('p', { class: 'empty' }, 'Checkliste leer. Mit dem + unten erfassen.')),
      done.length ? h('details', null, h('summary', { class: 'muted' }, `Erledigt (${done.length})`), h('div', { class: 'card' }, h('ul', { class: 'list' }, done.slice(0, 50).map((t) => itemRow(ctx, t, { showGoal: true }))))) : null];
  } else if (tab === 'notes') {
    content = [h('div', { class: 'row end' }, pencil('note'), sortSelect('note', 'Notizen')),
      h('div', { class: 'card dropzone', dataset: { zone: 'open' } }, notes.length ? h('ul', { class: 'list' }, notes.map((n) => itemRow(ctx, n, { handle: dragOn('note') }))) : h('p', { class: 'empty' }, 'Keine Notizen. Mit dem + unten erfassen (Text /notiz).'))];
  } else if (tab === 'files') {
    content = [attachmentsBlock(ctx, { project_id: id })];
  } else if (tab === 'ai') {
    content = [llmPanel(ctx, p)];
  } else if (tab === 'links') {
    content = [linksCard(ctx, p)];
  } else if (tab === 'progress') {
    content = [progressCard(ctx, p, f)];
  } else if (tab === 'timeline') {
    content = [timelineCard(ctx, p)];
  } else {
    content = [snippetsCard(ctx, p)];
  }

  const mainTabs = [['content', 'Inhalte'], ['links', 'Links'], ['progress', 'Stand'], ['timeline', 'Timeline'], ['code', 'Code']];
  mount(root, h('p', null, h('a', { href: '#/projects' }, '← Projekte')), head,
    p.description && h('div', { class: 'card' }, mdBox(p.description)),
    tabList({ label: 'Projektbereiche', items: mainTabs, active: main, onSelect: (k) => { f[id] = k === 'content' ? f[`sub:${id}`] || 'todos' : k; ctx.rerender(); } }),
    main === 'content' && tabList({ label: 'Inhalte', items: tabItems, active: tab, sub: true, onSelect: (k) => { f[id] = k; ctx.rerender(); } }),
    (tab === 'todos' || tab === 'notes') && groupsBar(ctx, p, groups, gf),
    (tab === 'todos' || tab === 'notes') && tagBar(ctx, tab === 'todos' ? allTodos : allNotes, tf), ...content);

  if ((tab === 'todos' || tab === 'notes') && dragOn(tab === 'todos' ? 'todo' : 'note')) {
    enableDnd(root, { zoneSelector: '[data-zone="open"]', onDrop: ({ id: iid, before, after }) => app.actions.moveItem(iid, { list: tab === 'todos' ? open : notes, before, after }) });
  }
}

// Persönliche Notiz "Aktueller Stand": gespeichert = gesperrt mit Datum, "Bearbeiten" öffnet das Feld wieder.
// Entwurf und Modus liegen in ctx.filters, damit ein Neuzeichnen (z. B. durch Sync) nichts verwirft.
function progressCard(ctx, p, f) {
  const { app } = ctx;
  const st = (f[`note:${p.id}`] ||= { editing: false, draft: '', focus: false });
  const saved = (p.progress_note || '').trim();
  if (!st.editing) {
    return h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('h3', null, 'Aktueller Stand'),
        h('button', { class: 'icon-btn', title: 'Bearbeiten', 'aria-label': 'Bearbeiten', onclick: () => { st.editing = true; st.draft = p.progress_note || ''; st.focus = true; ctx.rerender(); } }, iconEl('pencil', { size: 16 }))),
      saved
        ? [mdBox(saved), h('div', { class: 'row between' },
          h('span', { class: 'muted small' }, p.progress_note_at ? `Gespeichert am ${formatDate(p.progress_note_at)}` : ''),
          h('button', { type: 'button', onclick: async () => {
            if (!(await confirmDialog('Aktuellen Stand leeren? Der Text wird gelöscht.', 'Leeren'))) return;
            st.draft = '';
            await app.actions.updateProject(p.id, { progress_note: '', progress_note_at: null });
            await app.reload(); ctx.rerender();
          } }, 'Leeren'))]
        : h('p', { class: 'muted small' }, 'Noch kein Stand hinterlegt: Wo steht das Projekt, was kommt als Nächstes?'));
  }
  const text = h('textarea', { rows: 6, maxlength: 5000, 'aria-label': 'Aktueller Stand', placeholder: 'Wo steht das Projekt? Was kommt als Nächstes?',
    oninput: (e) => { st.draft = e.target.value; } });
  text.value = st.draft;
  if (st.focus) { st.focus = false; setTimeout(() => { if (text.isConnected) text.focus(); }, 0); }
  return h('div', { class: 'card' },
    h('h3', null, 'Aktueller Stand'), text,
    h('div', { class: 'row end' },
      h('button', { onclick: () => { st.editing = false; ctx.rerender(); } }, 'Abbrechen'),
      h('button', { class: 'primary', onclick: async (e) => {
        e.currentTarget.disabled = true;
        const value = st.draft.trim();
        st.editing = false;
        await app.actions.updateProject(p.id, { progress_note: value, progress_note_at: value ? nowIso() : null });
        await app.reload(); ctx.rerender();
      } }, 'Speichern')));
}

// Angaben aus der GitHub-Ansicht, aufklappbar unter dem Repo-Link (standardmässig zu)
function repoInfo(ctx, p) {
  const f = repoCache(ctx);
  if (!f.loaded) return null;
  const r = f.repos.find((x) => x.full_name === p.github_repo);
  const g = r && evalGrid(r);
  return h('details', { class: 'repo-grid repo-info', open: f.openProjects.has(p.id) || null, ontoggle: (e) => { if (e.target.open) f.openProjects.add(p.id); else f.openProjects.delete(p.id); } },
    h('summary', { class: 'muted small' }, 'GitHub-Angaben'),
    r ? h('div', { class: 'repo-info-body' }, h('div', { class: 'row' }, repoFlags(r), repoMeta(r)),
        g && h('div', { class: 'muted small' }, g.title), g && gridContent(ctx, r, p, g))
      : h('p', { class: 'muted small' }, 'Noch keine Angaben zu diesem Repo. Unter «GitHub» auf «Aktualisieren» drücken.'));
}

function linksCard(ctx, p) {
  const { app } = ctx;
  const links = Array.isArray(p.links) ? p.links : [];
  const rows = [];
  const unlink = (field, what) => h('button', { class: 'icon-btn', title: `${what} entfernen`, 'aria-label': `${what} entfernen`, onclick: async () => { await app.actions.updateProject(p.id, { [field]: null }); await app.reload(); toast(`${what} entfernt`, 'ok'); } }, '✕');
  if (p.github_repo) rows.push(h('div', { class: 'row' }, iconEl('code'), h('a', { class: 'grow', href: `https://github.com/${p.github_repo}`, target: '_blank', rel: 'noopener noreferrer' }, p.github_repo), unlink('github_repo', 'GitHub-Verknüpfung')));
  if (p.github_repo) {
    ensureRepos(ctx);
    rows.push(repoInfo(ctx, p));
  }
  if (p.pc_folder) rows.push(h('div', { class: 'row' }, iconEl('folder'), h('span', { class: 'kbd grow' }, p.pc_folder),
    h('button', { class: 'icon-btn', title: 'Pfad kopieren', 'aria-label': 'Pfad kopieren', onclick: async () => { try { await navigator.clipboard.writeText(p.pc_folder); toast('Pfad kopiert', 'ok'); } catch { toast('Kopieren nicht möglich', 'error'); } } }, iconEl('clipboard')), unlink('pc_folder', 'Ordner')));
  for (const [i, l] of links.entries()) {
    const u = safeUrl(l.url);
    if (!u) continue;
    rows.push(h('div', { class: 'row' }, linkIcon(u), h('a', { class: 'grow', href: u, target: '_blank', rel: 'noopener noreferrer' }, linkLabel(l)),
      h('button', { class: 'icon-btn', 'aria-label': 'Link entfernen', onclick: async () => { await app.actions.updateProject(p.id, { links: links.filter((_, j) => j !== i) }); await app.reload(); } }, '✕')));
  }
  return h('div', { class: 'card' }, ...rows, rows.length ? null : h('p', { class: 'muted small' }, 'Noch keine Links, Repo oder Ordner (Einstellungen).'), ...linkAdd(ctx, p, links));
}

// Link hinzufügen: Die Eingabefelder erscheinen erst auf Knopfdruck. Der Entwurf bleibt beim Neuzeichnen erhalten.
function linkAdd(ctx, p, links) {
  const { app } = ctx;
  const st = (ctx.filters[`link:${p.id}`] ||= { open: false, url: '', title: '', focus: false });
  const claude = claudeUrl(p) && [['Repo in Claude öffnen', openClaude], ['Repo in Claude Code öffnen', openClaudeCode]].map(([label, open]) =>
    h('button', { type: 'button', onclick: () => open(p, null) }, iconEl('chat', { size: 16 }), ` ${label}`));
  if (!st.open) {
    return [h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => { st.open = true; st.focus = true; ctx.rerender(); } }, '+ Link'), claude)];
  }
  const close = () => { Object.assign(st, { open: false, url: '', title: '' }); ctx.rerender(); };
  const submit = async () => {
    const u = safeUrl(url.value);
    if (!u) return toast('Nur http(s)-Links erlaubt', 'error');
    if (links.length >= 50) return toast('Maximal 50 Links', 'error');
    const added = { url: u, title: title.value.trim().slice(0, 100) };
    Object.assign(st, { open: false, url: '', title: '' }); // vor dem Speichern, sonst zeichnet das Speichern das Formular neu
    await app.actions.updateProject(p.id, { links: [...links, added] }); await app.reload(); ctx.rerender();
  };
  const onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } else if (e.key === 'Escape') close(); };
  const url = h('input', { placeholder: 'https://…', type: 'url', 'aria-label': 'Link-Adresse', maxlength: 2000, oninput: () => { st.url = url.value; }, onkeydown });
  const title = h('input', { placeholder: 'Titel (optional)', maxlength: 100, 'aria-label': 'Link-Titel', oninput: () => { st.title = title.value; }, onkeydown });
  url.value = st.url; title.value = st.title;
  if (st.focus) { st.focus = false; setTimeout(() => { if (url.isConnected) url.focus(); }, 0); }
  return [h('div', { class: 'row' }, h('div', { class: 'grow' }, url), h('div', { class: 'grow' }, title)),
    // mousedown abfangen: der Fokus bleibt im Feld, sonst könnte ein Neuzeichnen den Klick verschlucken
    h('div', { class: 'row end', onmousedown: (e) => e.preventDefault() }, h('button', { type: 'button', onclick: close }, 'Abbrechen'), h('button', { type: 'button', class: 'primary', onclick: submit }, 'Hinzufügen')),
    claude && h('div', { class: 'row' }, claude)];
}

// Gruppen-Filterleiste für Checkliste/Notizen: Alle/Allgemein/je Gruppe, "+ Gruppe" zum Anlegen,
// Umbenennen/Löschen nur am gerade aktiven Chip (vermeidet Lauter-Icons bei vielen Gruppen).
function groupsBar(ctx, p, groups, gf) {
  const { app } = ctx;
  const setGroup = (v) => { gf.group = v; ctx.rerender(); };
  const addBtn = h('button', { class: 'chip add', title: 'Neue Gruppe anlegen', onclick: () => newGroupDialog(ctx, p.id) }, '+ Gruppe');
  if (!groups.length) return h('div', { class: 'chips', role: 'group', 'aria-label': 'Gruppen' }, addBtn);
  const simple = (label, val) => h('button', { class: `chip${gf.group === val ? ' active' : ''}`, onclick: () => setGroup(val) }, label);
  const groupChip = (g) => {
    const active = gf.group === g.id;
    return h('span', { class: `chip group-chip${active ? ' active' : ''}`, role: 'button', tabindex: 0,
        onclick: () => setGroup(g.id), onkeydown: (e) => { if (e.key === 'Enter') setGroup(g.id); } },
      g.name,
      active && h('button', { type: 'button', class: 'x', title: 'Gruppe umbenennen', 'aria-label': `Gruppe ${g.name} umbenennen`,
        onclick: (e) => { e.stopPropagation(); renameGroupDialog(ctx, g); } }, iconEl('pencil', { size: 12 })),
      active && h('button', { type: 'button', class: 'x', title: 'Gruppe löschen', 'aria-label': `Gruppe ${g.name} löschen`,
        onclick: async (e) => {
          e.stopPropagation();
          if (!(await confirmDialog(`Gruppe «${g.name}» löschen? Einträge werden allgemein, nicht gelöscht.`))) return;
          await app.actions.deleteGroup(g.id); setGroup('all');
        } }, '✕'));
  };
  return h('div', { class: 'chips', role: 'group', 'aria-label': 'Nach Gruppe filtern' },
    simple('Alle', 'all'), simple('Allgemein', 'none'), groups.map(groupChip), addBtn);
}

function newGroupDialog(ctx, projectId) {
  modal('Neue Gruppe', (body, close) => {
    const name = h('input', { maxlength: 100, placeholder: 'z. B. Frontend' });
    body.append(field('Name', name), h('div', { class: 'row end' }, h('button', { onclick: close }, 'Abbrechen'),
      h('button', { class: 'primary', onclick: async () => {
        if (!name.value.trim()) return toast('Name fehlt', 'error');
        await ctx.app.actions.createGroup(projectId, { name: name.value.trim() });
        close(); ctx.rerender();
      } }, 'Anlegen')));
  }, { small: true });
}

function renameGroupDialog(ctx, g) {
  modal('Gruppe umbenennen', (body, close) => {
    const name = h('input', { value: g.name, maxlength: 100 });
    body.append(field('Name', name), h('div', { class: 'row end' }, h('button', { onclick: close }, 'Abbrechen'),
      h('button', { class: 'primary', onclick: async () => {
        if (!name.value.trim()) return toast('Name fehlt', 'error');
        await ctx.app.actions.updateGroup(g.id, { name: name.value.trim() });
        close(); ctx.rerender();
      } }, 'Speichern')));
  }, { small: true });
}

function projectSettings(ctx, p) {
  modal('Projekt-Einstellungen', (body, close) => {
    const { app } = ctx;
    const name = h('input', { value: p.name, maxlength: 200 });
    const desc = h('textarea', { rows: 4, maxlength: 10000 }, p.description || ''); desc.value = p.description || '';
    const repo = h('input', { value: p.github_repo || '', placeholder: 'owner/repo' });
    const folder = h('input', { value: p.pc_folder || '', placeholder: 'C:\\Projekte\\name oder /home/user/projects/name', maxlength: 500 });
    const status = h('select', null, ['active:Aktiv', 'paused:Pausiert', 'done:Abgeschlossen', 'archived:Archiviert'].map((s) => h('option', { value: s.split(':')[0] }, s.split(':')[1]))); status.value = p.status;
    const color = h('select', null, [...Array(COLOR_COUNT)].map((_, i) => h('option', { value: i }, `Farbe ${i + 1}`))); color.value = String(p.color);
    const symbol = iconPicker(p.icon);
    const optout = h('input', { type: 'checkbox', checked: p.llm_optout || null });
    const secret = h('input', { type: 'checkbox', checked: p.is_secret || null });
    body.append(field('Name', name), field('Beschreibung', desc), field('GitHub-Repo', repo), field('PC-Ordner (nur Text)', folder),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, field('Status', status)), h('div', { class: 'grow' }, field('Farbe', color))),
      symbol.el,
      h('label', { class: 'row' }, optout, 'KI für dieses Projekt sperren (nichts wird an Anthropic gesendet)'),
      h('label', { class: 'row' }, secret, 'Geheimes Projekt: Todos und Notizen nur hier im Projekt zeigen, nicht in Übersicht und Planung'),
      h('div', { class: 'row between' }, h('div', { class: 'row' },
        // Archivieren behält alles (Projekt verschwindet nur aus Liste, Übersicht und Planung); Löschen ist endgültig
        p.status === 'archived'
          ? h('button', { onclick: async () => { await app.actions.updateProject(p.id, { status: 'active' }); await app.reload(); close(); toast('Projekt wiederhergestellt', 'ok'); } }, 'Wiederherstellen')
          : h('button', { onclick: async () => { if (await confirmDialog('Projekt archivieren? Es verschwindet aus Projekten, Übersicht und Planung. Alle Einträge bleiben erhalten; unter «Projekte» → «Archiviert» lässt es sich jederzeit wiederherstellen.', 'Archivieren', false)) { await app.actions.updateProject(p.id, { status: 'archived' }); await app.reload(); close(); location.hash = '#/projects'; toast('Projekt archiviert', 'ok'); } } }, 'Projekt archivieren'),
        h('button', { class: 'danger', onclick: async () => { if (await confirmDialog('Projekt samt allen Einträgen endgültig löschen? Das lässt sich nicht rückgängig machen. Zum Behalten stattdessen archivieren.')) { await app.actions.deleteProject(p.id); close(); location.hash = '#/projects'; } } }, 'Projekt löschen')),
        h('div', { class: 'row' }, h('button', { onclick: close }, 'Abbrechen'), h('button', { class: 'primary', onclick: async () => {
          if (!name.value.trim()) return toast('Name fehlt', 'error');
          if (repo.value.trim() && !isRepoName(repo.value.trim())) return toast('Repo-Format: owner/name', 'error');
          await app.actions.updateProject(p.id, { name: name.value.trim(), description: desc.value, github_repo: repo.value.trim() || null, pc_folder: folder.value.trim() || null, status: status.value, color: +color.value, icon: symbol.get(), llm_optout: optout.checked, is_secret: secret.checked });
          await app.reload(); close();
        } }, 'Speichern'))));
  });
}
