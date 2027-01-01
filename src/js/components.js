import { h, modal, field, toast, confirmDialog, projectIcon, autoGrow } from './ui.js';
import { iconEl } from './icons.js';
import { byTarget } from './timeline.js';
import { prUrl } from './repogrid.js';
import { isMidnight, formatDue, dueBucket, formatBytes, uuid, esc, parseTagInput, getPref, setPref } from './util.js';
import { renderMarkdown } from './markdown.js';
import { safeUrl } from './util.js';
import { claudeKind, claudeUrl, claudeCodeUrl, linkLabel } from './claude.js';
import { itemMailText, sendByEmail } from './mail.js';
import { todosToMarkdown } from './export.js';

export const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf', 'text/plain', 'text/markdown',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'];
export const MAX_UPLOAD = 10 * 1024 * 1024;

export const safeFileName = (n) => String(n).normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '').slice(-80) || 'datei';

const PRIO = ['', '!', '!!'];

// Stern wie bei GitHub: markiert ein Projekt als Favorit (auf allen Geräten gleich)
export function favoriteButton(ctx, p) {
  const label = p.is_favorite ? 'Favorit entfernen' : 'Als Favorit markieren';
  return h('button', { type: 'button', class: `icon-btn fav-btn${p.is_favorite ? ' on' : ''}`, title: label, 'aria-label': `${label}: ${p.name}`, 'aria-pressed': String(!!p.is_favorite),
    onclick: async () => { await ctx.app.actions.updateProject(p.id, { is_favorite: !p.is_favorite }); await ctx.app.reload(); } }, iconEl('star'));
}

export function mdBox(text) { return h('div', { class: 'md', html: renderMarkdown(text) }); }

export function itemRow(ctx, it, { showProject = false, handle = false, showGoal = false } = {}) {
  const { app } = ctx;
  const p = it.project_id ? app.projectById(it.project_id) : null;
  const bucket = it.kind === 'todo' && !it.done ? dueBucket(it.due_at) : 'none';
  return h('li', { class: `item${it.done ? ' done' : ''}`, dataset: { id: it.id } },
    handle && h('span', { class: 'handle', title: 'Ziehen zum Sortieren', 'aria-label': 'Ziehen zum Sortieren' }, '⠿'),
    it.kind === 'todo'
      ? h('input', { type: 'checkbox', class: 'check', checked: it.done || null, 'aria-label': 'Erledigt', onchange: (e) => {
          const row = e.target.closest('li');
          ctx.holdRender(1200);
          row.classList.toggle('done', e.target.checked);
          row.classList.add('leaving');
          app.actions.toggleDone(it.id, e.target.checked);
        } })
      : h('span', { class: 'muted', title: 'Notiz' }, iconEl('note', { size: 16 })),
    h('div', { class: 'grow' },
      h('div', { class: 'title', tabindex: 0, role: 'button', onclick: () => openItemEditor(ctx, it.id), onkeydown: (e) => { if (e.key === 'Enter') openItemEditor(ctx, it.id); } }, it.title || '(ohne Titel)'),
      h('div', { class: 'meta' },
        it.due_at && h('span', { class: `badge ${bucket}` }, iconEl('clock', { size: 14 }), ` ${formatDue(it.due_at, it.due_has_time)}`),
        showGoal && it.goal_id && app.goalById(it.goal_id) && h('span', { class: 'badge', title: 'Ziel' }, iconEl('flag', { size: 14 }), ` ${app.goalById(it.goal_id).title}`),
        prUrl(it.github_pr) && h('a', { class: 'badge', href: prUrl(it.github_pr), target: '_blank', rel: 'noopener noreferrer', title: `${it.github_pr} auf GitHub öffnen` }, iconEl('branch', { size: 14 }), ' PR öffnen'),
        it.priority > 0 && h('span', { class: `badge prio${it.priority}` }, PRIO[it.priority]),
        it.recur && it.recur !== 'none' && h('span', { title: it.recur === 'weekly' ? 'Wiederholt sich wöchentlich' : 'Wiederholt sich monatlich' }, iconEl('repeat', { size: 14 }), it.recur === 'weekly' ? ' wöchentlich' : ' monatlich'),
        showProject && h('span', null, p ? [projectIcon(p, { size: 14 }), ' ', p.name] : [iconEl('lock', { size: 14 }), ' privat']),
        it.group_id && app.groupById(it.group_id) && h('span', { class: 'badge' }, app.groupById(it.group_id).name),
        it.est_minutes && h('span', null, `~${it.est_minutes} Min.`),
        (it.tags || []).map((t) => h('span', { class: 'badge' }, `#${t}`)),
        it.created_by === 'claude' && h('span', { class: 'badge', title: 'Über den Hub-Connector angelegt' }, 'von Claude'),
        it.body && h('span', null, '≡'),
        itemLinks(it).slice(0, 3).map((l) => h('a', { class: 'badge link-badge', href: l.url, target: '_blank', rel: 'noopener noreferrer', title: l.url }, linkIcon(l.url, 14), ` ${linkLabel(l)}`)),
        app.attachmentsOf(it.id).length > 0 && h('span', null, iconEl('paperclip', { size: 14 }), app.attachmentsOf(it.id).length)),
      it.done && it.done_note && h('div', { class: 'muted small' }, `✓ ${it.done_note}`)),
    h('button', { class: 'icon-btn del', title: 'Löschen', 'aria-label': 'Löschen', onclick: async () => {
      await app.actions.deleteItem(it.id);
      toast('Gelöscht', 'info', { label: 'Rückgängig', onclick: () => app.actions.restoreItem(it.id) });
    } }, '✕'));
}

// Tag-Leiste: alle Tags der Liste als Filter-Chips (Auswahl in filterObj.tag)
export function tagBar(ctx, items, filterObj) {
  const counts = new Map();
  for (const i of items) for (const t of i.tags || []) counts.set(t, (counts.get(t) || 0) + 1);
  if (!counts.size) return null;
  if (filterObj.tag && !counts.has(filterObj.tag)) filterObj.tag = null;
  const chip = (label, tag) => h('button', { class: `chip${(filterObj.tag || null) === tag ? ' active' : ''}`, onclick: () => { filterObj.tag = tag; ctx.rerender(); } }, label);
  return h('div', { class: 'chips', role: 'group', 'aria-label': 'Nach Tag filtern' }, chip('Alle', null),
    [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([t, n]) => chip(`#${t} ${n}`, t)));
}
export const byTag = (list, tag) => (tag ? list.filter((i) => (i.tags || []).includes(tag)) : list);

function toLocalInputs(iso, hasTime) {
  if (!iso) return { d: '', t: '' };
  const x = new Date(iso); const p2 = (n) => String(n).padStart(2, '0');
  // Uhrzeit nur füllen, wenn wirklich eine gesetzt ist (sonst würde Speichern aus "ohne Uhrzeit" eine 00:00 machen)
  return { d: `${x.getFullYear()}-${p2(x.getMonth() + 1)}-${p2(x.getDate())}`, t: hasTime && !isMidnight(iso) ? `${p2(x.getHours())}:${p2(x.getMinutes())}` : '' };
}
export function fromLocalInputs(d, t) {
  if (!d) return { due_at: null, due_has_time: false };
  const [y, m, day] = d.split('-').map(Number);
  const [hh, mm] = t ? t.split(':').map(Number) : [0, 0];
  const dt = new Date(y, m - 1, day, hh, mm, 0, 0);
  return Number.isNaN(dt.getTime()) ? { due_at: null, due_has_time: false } : { due_at: dt.toISOString(), due_has_time: !!t && (hh !== 0 || mm !== 0) };
}

// Nur gültige http(s)-Links anzeigen, auch wenn über einen anderen Weg etwas anderes gespeichert wurde
export const itemLinks = (it) => (Array.isArray(it.links) ? it.links : []).filter((l) => safeUrl(l?.url));
export const linkIcon = (url, size = 18) => iconEl(claudeKind(url) ? 'chat' : 'link', { size });
export const openClaude = (project, item) => window.open(claudeUrl(project, item), '_blank', 'noopener');
export const openClaudeCode = (project, item) => window.open(claudeCodeUrl(project, item), '_blank', 'noopener');

// Links im Editor. get() übernimmt auch einen noch nicht hinzugefügten Link; null = Eingabe ist kein gültiger Link.
export function linkEditor(initial, max = 20) {
  let links = [...initial];
  const list = h('div', null);
  const url = h('input', { type: 'url', placeholder: 'https://claude.ai/chat/…', maxlength: 2000, 'aria-label': 'Link-Adresse', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } } });
  const title = h('input', { placeholder: 'Titel (optional)', maxlength: 100, 'aria-label': 'Link-Titel', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } } });
  function add() {
    if (!url.value.trim()) return true;
    const u = safeUrl(url.value);
    if (!u) { toast('Nur http(s)-Links erlaubt', 'error'); return false; }
    if (links.length >= max) { toast(`Maximal ${max} Links`, 'error'); return false; }
    links = [...links, { url: u, title: title.value.trim().slice(0, 100) }];
    url.value = ''; title.value = ''; render();
    return true;
  }
  function render() {
    list.replaceChildren(...links.map((l) => h('div', { class: 'row link-row' }, linkIcon(l.url),
      h('a', { class: 'grow', href: l.url, target: '_blank', rel: 'noopener noreferrer' }, linkLabel(l)),
      h('button', { type: 'button', class: 'icon-btn', title: 'Link entfernen', 'aria-label': `Link entfernen: ${linkLabel(l)}`, onclick: () => { links = links.filter((x) => x !== l); render(); } }, '✕'))));
  }
  render();
  return { el: h('div', { class: 'link-edit' }, list, h('div', { class: 'row' }, h('div', { class: 'grow' }, url), h('div', { class: 'grow' }, title), h('button', { type: 'button', onclick: add }, '+ Link'))),
    get: () => (add() ? links : null), count: () => links.length };
}

// Tags im Editor: Chips mit X zum Entfernen, Eingabefeld mit Haken (oder Enter) zum Anlegen, Vorschläge aus bestehenden Tags
export function tagEditor(initial, known) {
  let tags = [...initial];
  const chips = h('div', { class: 'chips' });
  const hints = h('div', { class: 'chips' });
  const input = h('input', { placeholder: '#neuer-tag', maxlength: 30, 'aria-label': 'Neuer Tag', autocapitalize: 'none', autocomplete: 'off',
    onkeydown: (e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); commit(); } } });
  const ok = h('button', { type: 'button', class: 'ok-btn', title: 'Tag hinzufügen', 'aria-label': 'Tag hinzufügen', onclick: () => commit() }, '✓');
  function commit() {
    const add = parseTagInput(input.value);
    if (add.length) tags = [...new Set([...tags, ...add])].slice(0, 20);
    input.value = ''; render();
  }
  function render() {
    chips.replaceChildren(...tags.map((t) => h('span', { class: 'chip tag' }, `#${t}`,
      h('button', { type: 'button', class: 'x', 'aria-label': `Tag ${t} entfernen`, title: 'Entfernen', onclick: () => { tags = tags.filter((x) => x !== t); render(); } }, '✕'))));
    const rest = known.filter((t) => !tags.includes(t));
    hints.replaceChildren(...rest.map((t) => h('button', { type: 'button', class: 'chip', title: 'Hinzufügen', onclick: () => { tags = [...tags, t].slice(0, 20); render(); } }, `+ #${t}`)));
  }
  render();
  return { el: h('div', null, chips, h('div', { class: 'inputrow' }, input, ok), hints), get() { commit(); return tags; }, count: () => tags.length };
}

export function openItemEditor(ctx, id) {
  const { app } = ctx;
  const it = app.S.items.find((x) => x.id === id);
  if (!it) return;
  modal(it.kind === 'note' ? 'Notiz' : 'Todo', (body, close) => {
    const dt = toLocalInputs(it.due_at, it.due_has_time);
    // Mehrzeilig wachsend (lange Titel); Zeilenumbrüche gehören nicht in den Titel: Enter speichert und schliesst.
    const title = h('textarea', { class: 'title-input', rows: 1, maxlength: 500, 'aria-label': 'Titel', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); if (!e.isComposing) save(); } } });
    title.value = it.title;
    const fitTitle = autoGrow(title);
    const text = h('textarea', { rows: 3, 'aria-label': 'Text', maxlength: 100000, placeholder: 'Freitext oder Stichpunkte (Markdown: - Punkt, **fett**, [Link](https://…))' }, it.body);
    text.value = it.body;
    const showPreview = () => modal('Vorschau', (b) => b.append(text.value.trim() ? mdBox(text.value) : h('p', { class: 'muted' }, 'Kein Text.')));
    const kind = h('select', null, h('option', { value: 'todo' }, 'Todo'), h('option', { value: 'note' }, 'Notiz'));
    kind.value = it.kind;
    const proj = h('select', null, h('option', { value: '' }, 'Privat (kein Projekt)'), app.S.projects.filter((p) => p.status !== 'archived' || p.id === it.project_id).map((p) => h('option', { value: p.id }, p.name)));
    proj.value = it.project_id || '';
    // Gruppe: nur relevant innerhalb eines Projekts, Liste hängt vom gewählten Projekt ab.
    const group = h('select', { 'aria-label': 'Gruppe' });
    const groupField = field('Gruppe', group);
    const refreshGroups = () => {
      const pid = proj.value || null;
      const groups = pid ? app.groupsOf(pid) : [];
      groupField.style.display = pid && groups.length ? '' : 'none';
      group.replaceChildren(h('option', { value: '' }, 'Allgemein'), ...groups.map((g) => h('option', { value: g.id }, g.name)));
      group.value = pid === it.project_id && it.group_id && groups.some((g) => g.id === it.group_id) ? it.group_id : '';
    };
    // Ziel (Timeline): nur für Todos eines Projekts mit Zielen; Subziele eingerückt unter ihrem Hauptziel.
    const goal = h('select', { 'aria-label': 'Ziel' });
    const goalField = field('Ziel (Timeline)', goal);
    const refreshGoals = () => {
      const pid = proj.value || null;
      const all = pid ? app.goalsOf(pid) : [];
      const mains = all.filter((g) => !g.parent_id).sort(byTarget);
      goalField.style.display = pid && all.length && kind.value === 'todo' ? '' : 'none';
      goal.replaceChildren(h('option', { value: '' }, 'Kein Ziel'), ...mains.flatMap((m) => [h('option', { value: m.id }, m.title),
        ...all.filter((s) => s.parent_id === m.id).sort(byTarget).map((s) => h('option', { value: s.id }, `– ${s.title}`))]));
      goal.value = pid === it.project_id && it.goal_id && all.some((g) => g.id === it.goal_id) ? it.goal_id : '';
    };
    proj.addEventListener('change', refreshGoals); kind.addEventListener('change', refreshGoals);
    proj.addEventListener('change', refreshGroups);
    refreshGroups(); refreshGoals();
    const date = h('input', { type: 'date', value: dt.d }); const time = h('input', { type: 'time', value: dt.t });
    // Gesetzte Uhrzeit wieder entfernen (der native Zeitwähler bietet das nicht überall an)
    const clearTime = h('button', { type: 'button', class: 'icon-btn', title: 'Uhrzeit entfernen', 'aria-label': 'Uhrzeit entfernen', hidden: !dt.t, onclick: () => { time.value = ''; clearTime.hidden = true; } }, '×');
    time.addEventListener('input', () => { clearTime.hidden = !time.value; });
    const timeField = h('div', { class: 'row time-row' }, time, clearTime);
    const prio = h('select', null, h('option', { value: '0' }, 'Normal'), h('option', { value: '1' }, 'Wichtig'), h('option', { value: '2' }, 'Dringend'));
    prio.value = String(it.priority || 0);
    const known = [...new Set(app.S.items.filter((x) => x.project_id === it.project_id).flatMap((x) => x.tags || []))].sort().slice(0, 20);
    const te = tagEditor(it.tags || [], known);
    const le = linkEditor(itemLinks(it));
    const est = h('input', { type: 'number', min: 1, max: 10080, value: it.est_minutes ?? '', placeholder: 'Minuten' });
    const recur = h('select', { 'aria-label': 'Wiederholung' }, h('option', { value: 'none' }, 'Keine'), h('option', { value: 'weekly' }, 'Wöchentlich'), h('option', { value: 'monthly' }, 'Monatlich'));
    recur.value = it.recur || 'none';
    const doneNote = h('textarea', { rows: 2, maxlength: 2000, placeholder: 'Was wurde gemacht? (optional)' }, it.done_note || '');
    doneNote.value = it.done_note || '';
    const doneNoteField = field('Notiz zu «Erledigt» (optional)', doneNote);
    // .field setzt display:block, darum reicht das hidden-Attribut hier nicht (siehe app.css) -- explizit per Inline-Style.
    const showDoneNote = (show) => { doneNoteField.style.display = show ? '' : 'none'; };
    let isDone = !!it.done;
    const doneBtn = h('button', { type: 'button', class: `btn-done${isDone ? ' on' : ''}`, 'aria-pressed': String(isDone), onclick: () => {
      isDone = !isDone; doneBtn.classList.toggle('on', isDone); doneBtn.setAttribute('aria-pressed', String(isDone));
      doneBtn.textContent = isDone ? '✓ Erledigt' : 'Erledigt';
      showDoneNote(isDone);
    } }, isDone ? '✓ Erledigt' : 'Erledigt');
    showDoneNote(isDone);
    const todoOnly = h('div', null,
      h('div', { class: 'row' }, h('div', { class: 'grow' }, field('Fällig am', date)), h('div', { class: 'grow' }, field('Uhrzeit (optional)', timeField)),
        h('div', { class: 'grow' }, field('Geschätzt', est))));
    // Einklappbar (standardmässig zu): Fällig am/Uhrzeit/Geschätzt, Wiederholung, Priorität, Tags, Fotos und Dokumente.
    // Die Kurzfassung neben dem Pfeil zeigt, was darin gesetzt ist.
    const recurField = field('Wiederholung', recur);
    const moreBox = h('div', { class: 'more-fields', id: 'item-more', hidden: true },
      todoOnly, recurField, field('Priorität', prio), h('div', { class: 'field' }, h('span', null, 'Tags'), te.el),
      h('div', { class: 'field' }, h('span', null, 'Links (z. B. Claude-Chat)'), le.el),
      attachmentsBlock(ctx, { item_id: it.id }));
    const moreSummary = h('span', { class: 'muted small' });
    const moreBtn = h('button', { type: 'button', class: 'toggle', 'aria-expanded': 'false', 'aria-controls': 'item-more', onclick: () => setMore(moreBox.hidden) },
      iconEl('chevron'), h('span', null, 'Weitere Einstellungen'), moreSummary);
    const summarize = () => {
      const parts = [];
      const { due_at, due_has_time } = fromLocalInputs(date.value, time.value);
      if (kind.value === 'todo' && due_at) parts.push(formatDue(due_at, due_has_time));
      if (kind.value === 'todo' && est.value) parts.push(`~${est.value} Min.`);
      if (+prio.value) parts.push(prio.options[prio.selectedIndex].textContent);
      if (kind.value === 'todo' && recur.value !== 'none') parts.push(recur.options[recur.selectedIndex].textContent);
      if (te.count()) parts.push(`${te.count()} ${te.count() === 1 ? 'Tag' : 'Tags'}`);
      if (le.count()) parts.push(`${le.count()} ${le.count() === 1 ? 'Link' : 'Links'}`);
      const files = app.attachmentsOf(it.id).length;
      if (files) parts.push(`${files} ${files === 1 ? 'Anhang' : 'Anhänge'}`);
      return parts.length ? ` ${parts.join(' · ')}` : '';
    };
    function setMore(open) {
      moreBox.hidden = !open; moreBtn.setAttribute('aria-expanded', String(open));
      moreSummary.textContent = open ? '' : summarize();
    }
    const sync = () => {
      todoOnly.hidden = kind.value === 'note'; recurField.hidden = kind.value === 'note'; doneBtn.hidden = kind.value === 'note';
      showDoneNote(kind.value === 'todo' && isDone);
      if (moreBox.hidden) moreSummary.textContent = summarize();
    };
    kind.addEventListener('change', sync); sync();

    // Aufgabe in Claude (Chat) oder Claude Code öffnen: nur bei Todos in Projekten mit Repo. Der Prompt ist vorbelegt, abgeschickt wird dort von Hand.
    const claudeButtons = [['In Claude öffnen', openClaude], ['In Claude Code öffnen', openClaudeCode]].map(([label, open]) =>
      h('button', { type: 'button', onclick: () => open(app.projectById(proj.value), { title: title.value, body: text.value }) }, iconEl('chat', { size: 16 }), ` ${label}`));
    const refreshClaude = () => {
      const p = app.projectById(proj.value);
      for (const b of claudeButtons) {
        b.hidden = kind.value !== 'todo' || !claudeUrl(p);
        b.title = p?.is_secret || p?.llm_optout ? 'Übergibt nur das Repo: Bei geheimen oder für KI gesperrten Projekten wird kein Inhalt übergeben' : 'Titel und Text werden als Prompt vorbelegt';
      }
    };
    proj.addEventListener('change', refreshClaude); kind.addEventListener('change', refreshClaude); refreshClaude();

    let saving = false; // Enter im Titel und Klick auf «Speichern» dürfen nicht doppelt speichern
    const save = async () => {
      if (saving) return;
      const dd = fromLocalInputs(date.value, time.value);
      const patch = {
        kind: kind.value, title: title.value.replace(/\s*[\r\n]+\s*/g, ' ').trim(), body: text.value, project_id: proj.value || null, group_id: group.value || null, goal_id: kind.value === 'todo' && proj.value ? (goal.value || null) : null, priority: +prio.value,
        tags: te.get(), recur: kind.value === 'todo' ? recur.value : 'none',
        est_minutes: est.value ? Math.max(1, Math.min(10080, Math.round(+est.value))) : null,
        done: kind.value === 'todo' && isDone, done_note: kind.value === 'todo' && isDone ? (doneNote.value.trim() || null) : null, ...dd,
      };
      if (!patch.title && !patch.body) { toast('Titel oder Text fehlt', 'error'); return; }
      patch.links = le.get();
      if (!patch.links) return; // ungültiger Link: Meldung steht, Dialog bleibt offen
      saving = true;
      try { await app.actions.updateItem(it.id, patch); close(); } finally { saving = false; }
    };
    const del = async () => { if (await confirmDialog('Eintrag löschen?')) { await app.actions.deleteItem(it.id); close(); } };
    const mail = () => sendByEmail(it.title || 'Notiz', itemMailText({ ...it, title: title.value, body: text.value }, it.project_id ? app.projectById(it.project_id) : null), { toast });

    body.append(
      field('Titel', title), h('div', { class: 'row' }, h('div', { class: 'grow' }, field('Art', kind)), h('div', { class: 'grow' }, field('Projekt', proj))),
      groupField, goalField,
      field('Text', text), h('div', { class: 'row' }, h('button', { type: 'button', onclick: showPreview }, 'Vorschau'), claudeButtons),
      moreBtn, moreBox,
      doneNoteField,
      h('div', { class: 'editor-actions' },
        h('div', { class: 'row' }, h('button', { class: 'danger', onclick: del }, 'Löschen'), h('button', { class: 'icon-btn', title: 'Per E-Mail senden', 'aria-label': 'Per E-Mail senden', onclick: mail }, iconEl('mail'))),
        doneBtn,
        h('div', { class: 'row' }, h('button', { onclick: close }, 'Abbrechen'), h('button', { class: 'primary', onclick: save }, 'Speichern'))));
    fitTitle();
  });
}

// Anhänge (Fotos, Dokumente) – benötigen Verbindung, da Dateien direkt in den Storage gehen
export function attachmentsBlock(ctx, scope) {
  const { app, api } = ctx;
  const box = h('div', { class: 'card' });
  const list = () => scope.item_id ? app.attachmentsOf(scope.item_id) : app.projectAttachments(scope.project_id);
  const render = () => {
    box.replaceChildren(h('h3', null, 'Fotos und Dokumente'));
    for (const a of list()) {
      box.append(h('div', { class: 'attach' },
        h('span', { class: 'grow' }, iconEl(a.mime.startsWith('image/') ? 'image' : 'file', { size: 16 }), ` ${a.name} `, h('span', { class: 'muted small' }, formatBytes(a.size_bytes))),
        h('button', { class: 'icon-btn', title: 'Öffnen', 'aria-label': 'Öffnen', onclick: async () => { try { window.open(await api.signedUrl(a.path, 300), '_blank', 'noopener'); } catch { toast('Datei nicht verfügbar (offline?)', 'error'); } } }, '↗'),
        h('button', { class: 'icon-btn', title: 'Löschen', 'aria-label': 'Löschen', onclick: async () => {
          if (!(await confirmDialog(`«${a.name}» löschen?`))) return;
          await ctx.sync.mutate('attachments', { id: a.id, deleted_at: new Date().toISOString() });
          api.removeFile(a.path).catch(() => {});
          await app.reload(); render();
        } }, '✕')));
    }
    if (!list().length) box.append(h('p', { class: 'muted small' }, 'Noch keine Anhänge.'));
    const input = h('input', { type: 'file', multiple: true, accept: 'image/*,application/pdf,.txt,.md,.docx,.xlsx', onchange: async () => {
      for (const f of input.files) {
        if (!ALLOWED_MIME.includes(f.type)) { toast(`«${f.name}»: Dateityp nicht erlaubt`, 'error'); continue; }
        if (f.size > MAX_UPLOAD) { toast(`«${f.name}»: grösser als 10 MB`, 'error'); continue; }
        const id = uuid();
        const path = `${api.user.id}/${id}-${safeFileName(f.name)}`;
        try {
          await api.upload(path, f, f.type);
          await ctx.sync.mutate('attachments', { id, ...scope, path, name: f.name.slice(0, 200), mime: f.type, size_bytes: f.size });
          toast(`«${f.name}» hochgeladen`, 'ok');
        } catch (e) { toast(`Upload fehlgeschlagen: ${e.message}`, 'error'); }
      }
      input.value = ''; await app.reload(); render();
    } });
    box.append(h('div', { class: 'row' }, input, h('span', { class: 'muted small' }, 'Foto direkt aufnehmen: Kamera-Auswahl im Dateidialog (Handy).')));
  };
  render();
  return box;
}

export { esc };


// Schalter «PRs anzeigen»: eine Einstellung für Hub, Übersicht, Planung und Projekt (gilt für dieses Gerät).
// Ohne paint wird die Seite neu gezeichnet und der Fokus zurück auf den Schalter gesetzt.
export const prsShown = () => getPref('hub:prs', ['on', 'off'], 'on') === 'on';
export function prSwitch(ctx, paint = null) {
  const toggle = h('input', { type: 'checkbox', role: 'switch', class: 'switch pr-switch', checked: prsShown() || null,
    onchange: () => {
      setPref('hub:prs', toggle.checked ? 'on' : 'off');
      if (paint) paint(toggle.checked); else { ctx.rerender(); document.querySelector('input.pr-switch')?.focus(); }
    },
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); toggle.click(); } } });
  return h('label', { class: 'switch-label' }, h('span', null, 'PRs anzeigen'), toggle);
}

// Todos als Text/Markdown kopieren: Aufzählung, nummeriert oder Checkliste
export function copyTodosDialog(todos, projectName = null) {
  modal('Todos kopieren', (body, close) => {
    const style = h('select', null, h('option', { value: 'bullet' }, 'Aufzählung (- Punkt)'), h('option', { value: 'numbered' }, 'Nummeriert (1. Punkt)'), h('option', { value: 'check' }, 'Checkliste (- [ ] Punkt)'));
    const mk = (label, on) => { const c = h('input', { type: 'checkbox', checked: on || null }); return [c, h('label', { class: 'row' }, c, label)]; };
    const [due, dueL] = mk('Fälligkeit anzeigen', true);
    const [tags, tagsL] = mk('Tags anzeigen', false);
    const [onlyOpen, openL] = mk('Nur offene Todos', true);
    const [withTitle, titleL] = mk('Projektname als Überschrift', !!projectName);
    const out = h('textarea', { class: 'mono', rows: 10, readonly: true, 'aria-label': 'Vorschau' });
    const update = () => { out.value = todosToMarkdown(todos, { style: style.value, withDue: due.checked, withTags: tags.checked, onlyOpen: onlyOpen.checked, projectName: withTitle.checked ? projectName : null }); };
    [style, due, tags, onlyOpen, withTitle].forEach((e) => e.addEventListener('change', update));
    update();
    // Verweigert der Browser die Zwischenablage, klappt es oft noch über die markierte Vorschau
    const copy = async () => {
      try { await navigator.clipboard.writeText(out.value); return true; }
      catch { out.focus(); out.select(); try { return document.execCommand('copy'); } catch { return false; } }
    };
    body.append(field('Format', style), h('div', { class: 'row' }, dueL, tagsL, openL, projectName ? titleL : null), field('Vorschau', out),
      h('div', { class: 'row end' }, h('button', { onclick: close }, 'Schliessen'), h('button', { class: 'primary', title: 'Kopieren', 'aria-label': 'Kopieren', onclick: async () => {
        if (await copy()) { close(); toast('In die Zwischenablage kopiert', 'ok'); }
        else { out.select(); toast('Automatisches Kopieren nicht möglich: Text ist markiert, bitte Strg+C drücken', 'error'); }
      } }, iconEl('clipboard'), ' Kopieren')));
  });
}
