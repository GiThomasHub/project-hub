// Code-Snippets eines Projekts: Beschreibung, darunter der Code im Kasten zum Kopieren, Erklärung hinter ⓘ.
import { h, toast, field, confirmDialog } from '../ui.js';
import { iconEl } from '../icons.js';
import { uuid } from '../util.js';
import { snippetsOf, cleanCode, putSnippet, removeSnippet, snippetLang, MAX_SNIPPETS, MAX_CODE, MAX_INFO } from '../snippets.js';

export function snippetsCard(ctx, p) {
  const { app } = ctx;
  const list = snippetsOf(p);
  // Entwurf in ctx.filters, damit ein Neuzeichnen nichts verwirft. editing: null, 'new' oder id
  const st = (ctx.filters[`snippet:${p.id}`] ||= { editing: null, title: '', code: '', info: '', focus: false, open: new Set() });
  const edit = (id, s = {}) => { Object.assign(st, { editing: id, title: s.title || '', code: s.code || '', info: s.info || '', focus: true }); ctx.rerender(); };
  // Beim Ändern immer den aktuellen Stand nehmen: während das Formular offen ist, wird nicht neu gezeichnet
  const current = () => snippetsOf(app.projectById(p.id));
  const save = async (snippets) => { await app.actions.updateProject(p.id, { snippets }); await app.reload(); ctx.rerender(); };

  const copy = async (code) => {
    try { await navigator.clipboard.writeText(code); toast('Kopiert', 'ok'); } catch { toast('Kopieren nicht möglich', 'error'); }
  };
  const remove = async (s) => {
    if (!(await confirmDialog(`Snippet${s.title ? ` «${s.title}»` : ''} löschen?`))) return;
    await save(removeSnippet(current(), s.id));
  };

  const form = () => {
    const title = h('input', { maxlength: 200, placeholder: 'z. B. Edge Function deployen', oninput: () => { st.title = title.value; } });
    const code = h('textarea', { class: 'mono', rows: 6, maxlength: MAX_CODE, wrap: 'off', spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off', autocomplete: 'off', placeholder: 'git switch main && git pull', oninput: () => { st.code = code.value; } });
    const info = h('textarea', { class: 'snippet-note', rows: 3, maxlength: MAX_INFO, placeholder: 'Wann brauche ich das, worauf achten?', oninput: () => { st.info = info.value; } });
    title.value = st.title; code.value = st.code; info.value = st.info;
    if (st.focus) { st.focus = false; setTimeout(() => { if (title.isConnected) title.focus(); }, 0); }
    const submit = async () => {
      if (!cleanCode(st.code)) return toast('Code fehlt', 'error');
      const snippets = putSnippet(current(), { id: st.editing === 'new' ? uuid() : st.editing, title: st.title, code: st.code, info: st.info });
      if (snippets.length > MAX_SNIPPETS) return toast(`Maximal ${MAX_SNIPPETS} Snippets`, 'error');
      st.editing = null; // vor dem Speichern, sonst zeichnet das Speichern das Formular neu
      await save(snippets);
    };
    return h('div', { class: 'snippet-form' }, field('Beschreibung', title), field('Code', code), field('Weitere Erklärung (optional, hinter ⓘ)', info),
      h('p', { class: 'muted small' }, 'Keine Passwörter oder Keys ablegen.'),
      // mousedown abfangen: der Fokus bleibt im Feld, sonst könnte ein Neuzeichnen den Klick verschlucken
      h('div', { class: 'row end', onmousedown: (e) => e.preventDefault() },
        h('button', { type: 'button', onclick: () => { st.editing = null; ctx.rerender(); } }, 'Abbrechen'),
        h('button', { type: 'button', class: 'primary', onclick: submit }, 'Speichern')));
  };

  const button = (label, icon, s, onclick) => h('button', { type: 'button', class: 'icon-btn', title: label, 'aria-label': `${label}: ${s.title || 'Snippet'}`, onclick }, iconEl(icon, { size: 16 }));
  // ⓘ klappt die Erklärung ohne Neuzeichnen auf, so bleibt der Tastaturfokus auf dem Knopf
  const about = (s) => {
    const text = h('p', { class: 'snippet-info' }, s.info);
    text.hidden = !st.open.has(s.id);
    const toggle = button('Erklärung', 'info', s, () => {
      text.hidden = !text.hidden;
      st.open[text.hidden ? 'delete' : 'add'](s.id);
      toggle.setAttribute('aria-expanded', String(!text.hidden));
    });
    toggle.setAttribute('aria-expanded', String(!text.hidden));
    return { toggle, text };
  };

  const block = (s) => {
    const more = s.info ? about(s) : null;
    return h('div', { class: 'snippet' },
      h('div', { class: 'snippet-desc' }, h('span', { class: 'snippet-title' }, s.title),
        more?.toggle,
        button('Bearbeiten', 'pencil', s, () => edit(s.id, s)),
        h('button', { type: 'button', class: 'icon-btn', title: 'Löschen', 'aria-label': `Löschen: ${s.title || 'Snippet'}`, onclick: () => remove(s) }, '✕')),
      more?.text,
      h('div', { class: 'snippet-box' },
        h('div', { class: 'snippet-bar' }, h('span', { class: 'snippet-lang' }, snippetLang(s.code)), button('Kopieren', 'copy', s, () => copy(s.code))),
        h('pre', { tabindex: '0' }, h('code', null, s.code))));
  };

  // Wurde das bearbeitete Snippet inzwischen anderswo gelöscht, bleibt der Entwurf als neuer Eintrag stehen
  const orphan = st.editing && st.editing !== 'new' && !list.some((s) => s.id === st.editing);
  return h('div', { class: 'card snippets' },
    h('h3', null, 'Code-Snippets'),
    !list.length && !st.editing && h('p', { class: 'muted small' }, 'Noch keine Snippets: Befehle und Codeteile zum Kopieren festhalten.'),
    list.map((s) => (st.editing === s.id ? form() : block(s))),
    st.editing === 'new' || orphan ? form() : h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => edit('new') }, '+ Snippet')));
}
