// Code-Snippets eines Projekts, nach eigenen Kategorien geordnet: zugeklappt nur die Beschreibung,
// aufgeklappt der Code im Kasten zum Kopieren und die Erklärung hinter ⓘ.
import { h, toast, field, confirmDialog } from '../ui.js';
import { iconEl } from '../icons.js';
import { uuid } from '../util.js';
import { snippetsOf, cleanCode, putSnippet, removeSnippet, snippetLang, categoriesOf, cleanCategories, moveCategory, groupSnippets,
  MAX_SNIPPETS, MAX_CODE, MAX_INFO, MAX_CATEGORIES, MAX_CATEGORY_NAME } from '../snippets.js';

const NEW = '+new';
// Knöpfe neben einem Eingabefeld: der Fokus bleibt im Feld, sonst könnte ein Neuzeichnen den Klick verschlucken
const keepFocus = (e) => { if (e.target.closest('button')) e.preventDefault(); };

export function snippetsCard(ctx, p) {
  const { app } = ctx;
  const list = snippetsOf(p);
  const categories = categoriesOf(p);
  // Entwurf und Aufklappzustand in ctx.filters, damit ein Neuzeichnen nichts verwirft. editing: null, 'new' oder id
  const st = (ctx.filters[`snippet:${p.id}`] ||= { editing: null, draft: {}, focus: false, manage: null, cats: new Set(), open: new Set(), notes: new Set() });
  const edit = (id, s = {}) => {
    Object.assign(st, { editing: id, focus: true, draft: { title: s.title || '', code: s.code || '', info: s.info || '', category: s.category || '', newName: '' } });
    ctx.rerender();
  };
  // Beim Ändern immer den aktuellen Stand nehmen: während das Formular offen ist, wird nicht neu gezeichnet
  const current = () => app.projectById(p.id);
  const save = async (fields) => { await app.actions.updateProject(p.id, fields); await app.reload(); ctx.rerender(); };

  const copy = async (code) => {
    try { await navigator.clipboard.writeText(code); toast('Kopiert', 'ok'); } catch { toast('Kopieren nicht möglich', 'error'); }
  };
  const remove = async (s) => {
    if (!(await confirmDialog(`Snippet${s.title ? ` «${s.title}»` : ''} löschen?`))) return;
    await save({ snippets: removeSnippet(snippetsOf(current()), s.id) });
  };

  const input = (key, attrs, tag = 'input') => {
    const el = h(tag, { ...attrs, oninput: () => { st.draft[key] = el.value; } });
    el.value = st.draft[key];
    return el;
  };

  const form = () => {
    const d = st.draft;
    const title = input('title', { class: 'snippet-name', maxlength: 200, placeholder: 'z. B. Edge Function deployen' });
    const code = input('code', { class: 'mono', rows: 6, maxlength: MAX_CODE, wrap: 'off', spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off', autocomplete: 'off', placeholder: 'git switch main && git pull' }, 'textarea');
    const info = input('info', { class: 'snippet-note', rows: 3, maxlength: MAX_INFO, placeholder: 'Wann brauche ich das, worauf achten?' }, 'textarea');
    const newName = field('Name der neuen Kategorie', input('newName', { class: 'snippet-newcat', maxlength: MAX_CATEGORY_NAME, placeholder: 'z. B. Initialisierung' }));
    const select = h('select', { onchange: () => { d.category = select.value; newName.hidden = d.category !== NEW; } },
      h('option', { value: '' }, 'Ohne Kategorie'), categories.map((c) => h('option', { value: c.id }, c.name)), h('option', { value: NEW }, '+ Neue Kategorie …'));
    select.value = d.category === NEW || categories.some((c) => c.id === d.category) ? d.category : '';
    newName.hidden = select.value !== NEW;
    if (st.focus) { st.focus = false; setTimeout(() => { if (title.isConnected) title.focus(); }, 0); }

    const submit = async () => {
      if (!cleanCode(d.code)) return toast('Code fehlt', 'error');
      let cats = categoriesOf(current());
      let category = select.value;
      if (category === NEW) {
        const name = d.newName.trim();
        if (!name) return toast('Name der Kategorie fehlt', 'error');
        const same = cats.find((c) => c.name.toLowerCase() === name.toLowerCase());
        category = same?.id || uuid();
        if (!same) cats = [...cats, ...cleanCategories([{ id: category, name }])];
        if (cats.length > MAX_CATEGORIES) return toast(`Maximal ${MAX_CATEGORIES} Kategorien`, 'error');
      }
      const id = st.editing === 'new' ? uuid() : st.editing;
      const snippets = putSnippet(snippetsOf(current()), { ...d, id, category });
      if (snippets.length > MAX_SNIPPETS) return toast(`Maximal ${MAX_SNIPPETS} Snippets`, 'error');
      st.editing = null; // vor dem Speichern, sonst zeichnet das Speichern das Formular neu
      st.open.add(id); st.cats.add(category); // das Gespeicherte bleibt sichtbar
      await save({ snippets, snippet_categories: cats });
    };
    return h('div', { class: 'snippet-form' }, field('Kategorie', select), newName, field('Beschreibung', title), field('Code', code),
      field('Weitere Erklärung (optional, hinter ⓘ)', info),
      h('p', { class: 'muted small' }, 'Keine Passwörter oder Keys ablegen.'),
      h('div', { class: 'row end', onmousedown: keepFocus },
        h('button', { type: 'button', onclick: () => { st.editing = null; ctx.rerender(); } }, 'Abbrechen'),
        h('button', { type: 'button', class: 'primary', onclick: submit }, 'Speichern')));
  };

  // Kategorien anlegen, umbenennen, sortieren, löschen. Gespeichert wird erst mit «Speichern».
  const manager = () => {
    const m = st.manage;
    const box = h('div', { class: 'cat-manager', onmousedown: keepFocus });
    const paint = (focus) => {
      const button = (label, text, disabled, onclick) => h('button', { type: 'button', class: 'icon-btn', title: label, 'aria-label': label, disabled, onclick }, text);
      const rows = m.items.map((c, i) => {
        const name = h('input', { maxlength: MAX_CATEGORY_NAME, 'aria-label': `Name der Kategorie ${i + 1}`, oninput: () => { c.name = name.value; } });
        name.value = c.name;
        const move = (step) => { m.items = moveCategory(m.items, i, step); paint(`${step < 0 ? 'Nach oben' : 'Nach unten'}: ${c.name}`); };
        return h('li', null, name,
          button(`Nach oben: ${c.name}`, '↑', i === 0, () => move(-1)),
          button(`Nach unten: ${c.name}`, '↓', i === m.items.length - 1, () => move(1)),
          button(`Kategorie löschen: ${c.name}`, '✕', false, () => { m.items = m.items.filter((x) => x !== c); paint(); }));
      });
      const add = () => {
        if (!m.name.trim()) return;
        if (m.items.length >= MAX_CATEGORIES) return toast(`Maximal ${MAX_CATEGORIES} Kategorien`, 'error');
        m.items = [...m.items, { id: uuid(), name: m.name.trim() }]; m.name = ''; paint('new');
      };
      const fresh = h('input', { class: 'cat-new', maxlength: MAX_CATEGORY_NAME, placeholder: 'Neue Kategorie', 'aria-label': 'Neue Kategorie',
        oninput: () => { m.name = fresh.value; }, onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } } });
      fresh.value = m.name;
      const submit = async () => {
        // Auch ein getippter, noch nicht hinzugefügter Name zählt; anderswo neu angelegte Kategorien bleiben erhalten
        const added = m.name.trim() ? [{ id: uuid(), name: m.name }] : [];
        const elsewhere = categoriesOf(current()).filter((c) => !m.known.has(c.id));
        const next = cleanCategories([...m.items, ...added, ...elsewhere]).slice(0, MAX_CATEGORIES);
        st.manage = null;
        await save({ snippet_categories: next });
      };
      box.replaceChildren(h('h4', null, 'Kategorien'), h('ul', null, rows),
        h('div', { class: 'row' }, h('div', { class: 'grow' }, fresh), h('button', { type: 'button', onclick: add }, 'Hinzufügen')),
        h('p', { class: 'muted small' }, 'Beim Löschen einer Kategorie bleiben ihre Snippets unter «Ohne Kategorie» erhalten.'),
        h('div', { class: 'row end' },
          h('button', { type: 'button', onclick: () => { st.manage = null; ctx.rerender(); } }, 'Abbrechen'),
          h('button', { type: 'button', class: 'primary', onclick: submit }, 'Speichern')));
      if (focus) (focus === 'new' ? fresh : box.querySelector(`button[aria-label="${CSS.escape(focus)}"]:not(:disabled)`) || fresh).focus();
    };
    paint();
    return box;
  };

  // «Alle einblenden»: jeder Aufklapper meldet sich hier an
  const togglers = [];
  const allOpen = () => togglers.length > 0 && togglers.every((t) => t.isOpen());
  const master = h('input', { type: 'checkbox', role: 'switch', class: 'switch snippet-all',
    onchange: () => { togglers.forEach((t) => t.set(master.checked)); },
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); master.click(); } } });

  // Knopf mit Pfeil und der Bereich dazu; ids merkt sich, was offen ist
  const collapsible = (ids, id, cls, label, body, onToggle = () => {}) => {
    const bodyId = `snip-${cls}-${p.id}-${id || 'none'}`;
    body.id = bodyId;
    const button = h('button', { type: 'button', class: `toggle ${cls}`, 'aria-controls': bodyId,
      onclick: () => { set(!ids.has(id)); master.checked = allOpen(); } }, iconEl('chevron'), label);
    const paint = () => { const open = ids.has(id); body.hidden = !open; button.setAttribute('aria-expanded', String(open)); onToggle(open); };
    const set = (open) => { ids[open ? 'add' : 'delete'](id); paint(); };
    togglers.push({ set, isOpen: () => ids.has(id) });
    paint();
    return button;
  };

  const action = (label, content, s, onclick) => h('button', { type: 'button', class: 'icon-btn', title: label, 'aria-label': `${label}: ${s.title || 'Snippet'}`, onclick }, content);
  const block = (s) => {
    const note = s.info ? h('p', { class: 'snippet-info' }, s.info) : null;
    let about = null;
    if (note) {
      // ⓘ klappt die Erklärung ohne Neuzeichnen auf, so bleibt der Tastaturfokus auf dem Knopf
      const paint = () => { note.hidden = !st.notes.has(s.id); about.setAttribute('aria-expanded', String(!note.hidden)); };
      about = action('Erklärung', iconEl('info', { size: 16 }), s, () => { st.notes[st.notes.has(s.id) ? 'delete' : 'add'](s.id); paint(); });
      paint();
    }
    const actions = h('span', { class: 'snippet-actions' }, about,
      action('Bearbeiten', iconEl('pencil', { size: 16 }), s, () => edit(s.id, s)),
      action('Löschen', '✕', s, () => remove(s)));
    const body = h('div', { class: 'snippet-body' }, note,
      h('div', { class: 'snippet-box' },
        h('div', { class: 'snippet-bar' }, h('span', { class: 'snippet-lang' }, snippetLang(s.code)), action('Kopieren', iconEl('copy', { size: 16 }), s, () => copy(s.code))),
        h('pre', { tabindex: '0' }, h('code', null, s.code))));
    // Ohne Beschreibung steht zugeklappt die erste Codezeile da
    const label = h('span', { class: s.title ? 'snippet-title' : 'snippet-title untitled' }, s.title || s.code.split('\n')[0]);
    const toggle = collapsible(st.open, s.id, 'snippet-toggle', label, body, (open) => { actions.hidden = !open; });
    return h('div', { class: 'snippet' }, h('div', { class: 'snippet-desc' }, toggle, actions), body);
  };
  const entry = (s) => (st.editing === s.id ? form() : block(s));

  // Ohne eigene Kategorien bleibt es eine einfache Liste
  const section = (g) => {
    if (g.items.some((s) => s.id === st.editing)) st.cats.add(g.id);
    const body = h('div', { class: 'snippet-cat-body' }, g.items.length ? g.items.map(entry) : h('p', { class: 'muted small' }, 'Noch keine Snippets in dieser Kategorie.'));
    const label = h('span', null, g.name, h('span', { class: 'muted' }, ` (${g.items.length})`));
    return h('div', { class: 'snippet-cat' }, collapsible(st.cats, g.id, 'cat-toggle', label, body), body);
  };
  const content = categories.length ? groupSnippets(list, categories).map(section) : list.map(entry);
  master.checked = allOpen();

  // Wurde das bearbeitete Snippet inzwischen anderswo gelöscht, bleibt der Entwurf als neuer Eintrag stehen
  const orphan = st.editing && st.editing !== 'new' && !list.some((s) => s.id === st.editing);
  const adding = st.editing === 'new' || orphan;
  return h('div', { class: 'card snippets' },
    h('div', { class: 'card-head' }, h('h3', null, 'Code-Snippets'),
      list.length > 0 && h('label', { class: 'switch-label' }, h('span', null, 'Alle einblenden'), master)),
    !list.length && !st.editing && h('p', { class: 'muted small' }, 'Noch keine Snippets: Befehle und Codeteile zum Kopieren festhalten.'),
    content,
    adding && form(),
    st.manage ? manager() : h('div', { class: 'row' },
      !adding && h('button', { type: 'button', onclick: () => edit('new') }, '+ Snippet'),
      h('button', { type: 'button', onclick: () => { st.manage = { items: categoriesOf(current()).map((c) => ({ ...c })), known: new Set(categories.map((c) => c.id)), name: '' }; ctx.rerender(); } }, 'Kategorien')));
}
