import { CONFIG, isConfigured } from '../config.js';
import { createApi } from './api.js';
import { idbStore } from './store.js';
import { createSync } from './sync.js';
import { createState } from './state.js';
import { openItemEditor } from './components.js';
import { h, mount, modal, field, toast, autoGrow } from './ui.js';
import { icon, iconEl } from './icons.js';
import { parseQuickAdd, quickDayOf, QUICK_DAYS } from './parse.js';
import { favoritesFirst } from './sorting.js';
import { addDays } from './util.js';
import { renderLogin } from './views/login.js';
import { renderHub, paintSyncHint } from './views/hub.js';
import { renderOverview } from './views/overview.js';
import { renderProjects } from './views/projects.js';
import { renderProject } from './views/project.js';
import { renderPlanner } from './views/planner.js';
import { renderGithub } from './views/github.js';
import { renderSettings } from './views/settings.js';
import { backgroundGithubSync } from './repos.js';

const root = document.getElementById('app');
const api = createApi({ url: CONFIG.SUPABASE_URL, key: CONFIG.SUPABASE_PUBLISHABLE_KEY });

async function boot() {
  const redirect = api.handleRedirect(location.hash);
  if (redirect.handled) history.replaceState(null, '', location.pathname + location.search + '#/hub'); // Token nicht in der URL lassen
  if (!isConfigured() || !api.signedIn) { renderLogin(root, { api, message: redirect.error }); return; }
  startApp();
}

function startApp() {
  const store = idbStore();
  let appRef;
  const sync = createSync({
    store, api,
    onChange: () => appRef?.reload(),
    onStatus: (s) => { if (appRef) { appRef.S.status = s; if (s.state !== 'syncing') { appRef.S.syncResult = s; paintSyncHint(root, ctx); } setSyncLabel(s); if (s.state === 'auth') renderLogin(root, { api, message: 'Sitzung abgelaufen, bitte neu anmelden.' }); } },
  });
  const app = createState({ sync, store, api });
  appRef = app;
  // Nach dem Abhaken bleibt die Zeile kurz sichtbar, bevor neu gezeichnet wird.
  let holdUntil = 0; let holdTimer;
  const ctx = { app, api, sync, store, filters: {}, rerender: () => route(), holdRender: (ms) => { holdUntil = Date.now() + ms; } };

  const syncLabel = h('span', { class: 'sync', role: 'status' }, '');
  function setSyncLabel(s) {
    const map = {
      syncing: 'Synchronisiere …', ok: 'Synchronisiert', auth: 'Neu anmelden',
      offline: 'Offline, Änderungen werden nachgesendet',
      server: `Serverfehler (${s.status}), neuer Versuch folgt`,
      rejected: `${s.count} nicht übertragen, siehe Einstellungen`,
      error: s.table ? `Sync-Fehler: ${s.table} (${s.status}), siehe Einstellungen` : 'Sync-Fehler',
    };
    syncLabel.className = `sync ${s.state}`; syncLabel.textContent = map[s.state] || '';
  }

  // Schnellerfassung: öffnet ein kleines Fenster (Modal) statt einer fixen Leiste auf jeder Seite.
  // Standardzuordnung: im Projekt das Projekt, sonst Privat.
  function openQuickCapture() {
    const sel = h('select', { 'aria-label': 'Zuordnung' }, h('option', { value: '' }, 'Privat'),
      favoritesFirst(app.S.projects.filter((p) => p.status !== 'archived')).map((p) => h('option', { value: p.id }, p.is_favorite ? `★ ${p.name}` : p.name)));
    const m = /^#\/project\/([0-9a-f-]{36})/.exec(location.hash);
    if (m && [...sel.options].some((o) => o.value === m[1])) sel.value = m[1];
    // Gruppe: nur relevant, wenn das gewählte Projekt bereits Gruppen hat (sonst bleibt das Feld versteckt).
    const group = h('select', { 'aria-label': 'Gruppe' });
    const groupField = field('Gruppe', group);
    const refreshGroups = () => {
      const pid = sel.value || null;
      const groups = pid ? app.groupsOf(pid) : [];
      groupField.style.display = pid && groups.length ? '' : 'none';
      group.replaceChildren(h('option', { value: '' }, 'Allgemein'), ...groups.map((g) => h('option', { value: g.id }, g.name)));
    };
    sel.addEventListener('change', refreshGroups);
    refreshGroups();
    let submit = () => {};
    // Textarea statt Input: wächst beim Tippen mit (bis max. ca. 4 Zeilen, siehe .quick-input in app.css),
    // damit längerer Text auf Mobile nicht im einzeiligen Feld wegscrollt. Enter = erfassen und weiter,
    // Umschalt+Enter fügt wie bei einer normalen Textarea einen Zeilenumbruch ein.
    const input = h('textarea', { class: 'quick-input', rows: 1, maxlength: 600, autocomplete: 'off',
      placeholder: 'z. B. Steuern abgeben @privat #finanzen !! Freitag 17:00 ~30m',
      onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit('stay'); } } });
    const fit = autoGrow(input);
    // Fälligkeit per Tipp: angetippter Tag hat Vorrang; ohne Tipp zeigt die Markierung das im Text erkannte Datum.
    let day = null;
    const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
    const dayBtns = QUICK_DAYS.map(([n, label]) => h('button', { type: 'button', class: 'chip', dataset: { day: n }, onclick: () => { day = day === n ? null : n; paintDays(); } },
      `${label} (${WD[addDays(new Date(), n).getDay()]})`));
    function paintDays() {
      const parsed = parseQuickAdd(input.value);
      const isNote = parsed.kind === 'note';
      const on = isNote ? null : day ?? quickDayOf(parsed);
      dayBtns.forEach((b, n) => { b.disabled = isNote; b.classList.toggle('active', on === n); b.setAttribute('aria-pressed', String(on === n)); });
    }
    input.addEventListener('input', paintDays);
    paintDays();
    modal('Schnell erfassen', (body, close) => {
      let busy = false; // Doppeltipp darf nicht zweimal erfassen
      submit = async (mode) => {
        if (busy || !input.value.trim()) return;
        busy = true;
        try {
          const r = await app.actions.addQuick(input.value, sel.value || null, group.value || null, day);
          if (r.error) return toast(r.error, 'error');
          toast(r.note || 'Erfasst', r.note ? 'info' : 'ok');
          if (mode === 'stay') { input.value = ''; day = null; paintDays(); fit(); input.focus(); return; }
          close();
          if (mode === 'open') openItemEditor(ctx, r.item.id);
        } finally { busy = false; }
      };
      const button = (mode, label, cls) => h('button', { type: 'button', class: cls, onclick: () => submit(mode) }, label);
      body.append(
        field('Titel', input, 'Notiz statt Todo: /notizen anhängen'),
        h('div', { class: 'chips quick-days', role: 'group', 'aria-label': 'Fällig am', onmousedown: (e) => e.preventDefault() }, dayBtns),
        field('Zuordnung', sel),
        groupField,
        // mousedown abfangen: Fokus bleibt im Textfeld, die Tastatur bleibt offen und die Buttons verrutschen nicht
        h('div', { class: 'quick-actions', onmousedown: (e) => e.preventDefault() },
          button('open', 'Erfassen + öffnen'), button('close', 'Erfassen'), button('stay', 'Erfassen + weiter', 'primary')));
    }, { small: true });
  }
  const fab = h('button', {
    class: 'fab primary', title: 'Schnell erfassen', 'aria-label': 'Schnell erfassen', onclick: openQuickCapture,
    html: icon('plus', { size: 26 }),
  });

  // Hauptleiste: Arbeitsbereiche. Seltener Gebrauchtes (GitHub, Einstellungen) steckt im «Mehr»-Menü.
  const navItems = [['#/hub', 'home', 'Hub'], ['#/overview', 'clipboard', 'Übersicht'], ['#/planner', 'calendar', 'Planung'], ['#/projects', 'folder', 'Projekte']];
  const moreItems = [['#/github', 'code', 'GitHub'], ['#/settings', 'gear', 'Einstellungen']];
  const moreMenu = h('ul', { class: 'more-menu', id: 'more-menu', hidden: true },
    moreItems.map(([href, ic, label]) => h('li', null, h('a', { href, dataset: { href }, onclick: () => closeMore() }, iconEl(ic), h('span', null, label)))));
  const moreBtn = h('button', { type: 'button', class: 'more-btn', 'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-controls': 'more-menu', onclick: () => (moreMenu.hidden ? openMore() : closeMore()) },
    iconEl('more'), h('span', null, 'Mehr'));
  function openMore() { moreMenu.hidden = false; moreBtn.setAttribute('aria-expanded', 'true'); }
  function closeMore() { moreMenu.hidden = true; moreBtn.setAttribute('aria-expanded', 'false'); }
  document.addEventListener('click', (e) => { if (!moreMenu.hidden && !moreBtn.contains(e.target) && !moreMenu.contains(e.target)) closeMore(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !moreMenu.hidden) { closeMore(); moreBtn.focus(); } });
  const nav = h('nav', { class: 'nav', 'aria-label': 'Hauptmenü' },
    navItems.map(([href, ic, label]) => h('a', { href, dataset: { href } }, iconEl(ic), h('span', null, label))),
    h('div', { class: 'nav-more' }, moreBtn, moreMenu));
  const main = h('main', { class: 'main', id: 'main' });
  const versionEl = h('span', null, '');
  mount(root, h('div', { class: 'wrap' },
    h('header', { class: 'header' }, h('a', { class: 'brand', href: '#/hub', title: 'Zur Startseite' }, iconEl('checkCircle'), h('span', null, 'Project-Hub')), nav),
    main,
    // Leiste direkt über der Trennlinie des Footers; bleibt bei langen Seiten (sticky) am unteren Rand sichtbar.
    h('div', { class: 'fab-bar' }, fab),
    h('footer', { class: 'footer' }, syncLabel, versionEl, h('a', { href: 'https://github.com/GiThomasHub/project-hub', target: '_blank', rel: 'noopener noreferrer' }, 'GitHub'))));

  // Version und letztes Update (version.json wird beim Deployment geschrieben)
  fetch('version.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((v) => {
    if (!v) { versionEl.textContent = 'Version: Entwicklung'; return; }
    const d = new Date(v.built_at);
    const p2 = (n) => String(n).padStart(2, '0');
    const when = Number.isNaN(d.getTime()) ? '' : ` · Stand ${p2(d.getDate())}.${p2(d.getMonth() + 1)}.${d.getFullYear()} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
    versionEl.textContent = `Version ${String(v.version).slice(0, 12)}${v.sha ? ` (${String(v.sha).slice(0, 7)})` : ''}${when}`;
  }).catch(() => { versionEl.textContent = 'Version: unbekannt'; });

  function paintNav() {
    const cur = /^#\/[a-z]/.test(location.hash) ? location.hash : '#/hub'; // leer oder unbekannt = Hub
    nav.querySelectorAll('a[data-href]').forEach((a) => a.classList.toggle('active', cur.startsWith(a.dataset.href) || (a.dataset.href === '#/projects' && cur.startsWith('#/project/'))));
    moreBtn.classList.toggle('active', moreItems.some(([href]) => cur.startsWith(href)));
  }

  let token = 0;
  async function route() {
    const my = ++token;
    const hash = location.hash || '#/hub';
    paintNav();
    const el = document.createElement('div'); // bleibt im DOM, damit Drag-and-drop-Listener am sichtbaren Element hängen
    el.className = 'view';
    const [, name, arg] = /^#\/([a-z]+)(?:\/([\w-]+))?/.exec(hash) || [];
    const isAsync = name === 'github' || name === 'settings';
    if (isAsync) main.replaceChildren(el);
    try {
      if (name === 'planner') renderPlanner(el, ctx);
      else if (name === 'projects') renderProjects(el, ctx);
      else if (name === 'project') renderProject(el, ctx, arg);
      else if (name === 'github') await renderGithub(el, ctx);
      else if (name === 'settings') await renderSettings(el, ctx);
      else if (name === 'overview') renderOverview(el, ctx);
      else renderHub(el, ctx);
    } catch (e) { console.error(e); mount(el, h('p', { class: 'badge overdue' }, 'Anzeige fehlgeschlagen. Seite neu laden.')); }
    if (!isAsync && my === token) main.replaceChildren(el);
  }

  let dirty = false;
  const requestRender = () => {
    const wait = holdUntil - Date.now();
    if (wait > 0) { clearTimeout(holdTimer); holdTimer = setTimeout(requestRender, wait); return; }
    const a = document.activeElement;
    // Checkboxen ausgenommen: dort gibt es keine Eingabe, die beim Neuzeichnen verloren ginge.
    if (a && a.type !== 'checkbox' && main.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) { dirty = true; return; }
    route();
  };
  main.addEventListener('focusout', () => { if (dirty) { dirty = false; setTimeout(route, 0); } });
  app.sub(() => requestRender());
  window.addEventListener('hashchange', route);

  const doSync = () => sync.sync().then(() => backgroundGithubSync(ctx)).catch(() => {});
  window.addEventListener('online', doSync);
  window.addEventListener('focus', doSync);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) doSync(); });
  setInterval(() => { if (!document.hidden && navigator.onLine) doSync(); }, 60000);

  app.reload().then(() => { route(); app.actions.loadSettings(); doSync(); });

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

boot().catch((e) => { console.error(e); mount(root, h('p', { class: 'center' }, 'Start fehlgeschlagen. Seite neu laden.')); });
