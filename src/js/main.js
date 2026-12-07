import { CONFIG, isConfigured } from '../config.js';
import { createApi } from './api.js';
import { idbStore } from './store.js';
import { createSync } from './sync.js';
import { createState } from './state.js';
import { h, mount, toast } from './ui.js';
import { renderLogin } from './views/login.js';
import { renderOverview } from './views/overview.js';
import { renderProjects, newProjectDialog } from './views/projects.js';
import { renderProject } from './views/project.js';
import { renderPlanner } from './views/planner.js';
import { renderGithub } from './views/github.js';
import { renderSettings } from './views/settings.js';

const root = document.getElementById('app');
const api = createApi({ url: CONFIG.SUPABASE_URL, key: CONFIG.SUPABASE_PUBLISHABLE_KEY });

async function boot() {
  const redirect = api.handleRedirect(location.hash);
  if (redirect.handled) history.replaceState(null, '', location.pathname + location.search + '#/overview'); // Token nicht in der URL lassen
  if (!isConfigured() || !api.signedIn) { renderLogin(root, { api, message: redirect.error }); return; }
  startApp();
}

function startApp() {
  const store = idbStore();
  let appRef;
  const sync = createSync({
    store, api,
    onChange: () => appRef?.reload(),
    onStatus: (s) => { if (appRef) { appRef.S.status = s; setSyncLabel(s); if (s.state === 'auth') renderLogin(root, { api, message: 'Sitzung abgelaufen, bitte neu anmelden.' }); } },
  });
  const app = createState({ sync, store, api });
  appRef = app;
  const ctx = { app, api, sync, store, filters: {}, rerender: () => route() };

  const syncLabel = h('span', { class: 'sync', role: 'status' }, '');
  function setSyncLabel(s) {
    const map = { syncing: 'Synchronisiere …', ok: 'Synchronisiert', offline: 'Offline, Änderungen werden nachgesendet', error: 'Sync-Fehler', auth: 'Neu anmelden' };
    syncLabel.className = `sync ${s.state}`; syncLabel.textContent = map[s.state] || '';
  }

  const quick = h('input', { type: 'text', 'aria-label': 'Schnell erfassen', maxlength: 600, placeholder: 'Schnell erfassen …', title: 'Beispiel: Steuern abgeben @privat #finanzen !! Freitag 17:00 ~30m  (Notiz: Text /notiz)', enterkeyhint: 'done',
    onkeydown: async (e) => {
      if (e.key !== 'Enter' || !quick.value.trim()) return;
      const m = /^#\/project\/([0-9a-f-]{36})/.exec(location.hash);
      const r = await app.actions.addQuick(quick.value, m ? m[1] : null);
      if (r.error) return toast(r.error, 'error');
      quick.value = ''; toast(r.note || 'Erfasst', r.note ? 'info' : 'ok');
    } });

  const navItems = [['#/overview', '📋', 'Übersicht'], ['#/planner', '🗓', 'Planung'], ['#/projects', '📁', 'Projekte'], ['#/github', '🐙', 'GitHub'], ['#/settings', '⚙', 'Einstellungen']];
  const nav = h('nav', { class: 'nav', 'aria-label': 'Hauptmenü' }, h('div', { class: 'brand' }, CONFIG.APP_NAME),
    navItems.map(([href, icon, label]) => h('a', { href, dataset: { href } }, h('span', null, icon), h('span', null, label))),
    h('div', { class: 'sep navproj' }, 'Projekte'), h('div', { class: 'navproj', id: 'navproj' }));
  const main = h('main', { class: 'main', id: 'main' });
  mount(root, h('div', { class: 'shell' }, nav, h('div', null, h('div', { class: 'main' }, h('div', { class: 'topbar' }, quick, syncLabel, h('button', { class: 'primary', title: 'Neues Projekt', 'aria-label': 'Neues Projekt', onclick: () => newProjectDialog(ctx) }, '+')), main))));

  function paintNav() {
    const cur = location.hash || '#/overview';
    nav.querySelectorAll('a[data-href]').forEach((a) => a.classList.toggle('active', cur.startsWith(a.dataset.href)));
    const np = nav.querySelector('#navproj');
    np.replaceChildren(...app.S.projects.filter((p) => p.status === 'active').slice(0, 30).map((p) => h('a', { href: `#/project/${p.id}`, class: cur === `#/project/${p.id}` ? 'active' : '' }, p.name)));
  }

  let token = 0;
  async function route() {
    const my = ++token;
    const hash = location.hash || '#/overview';
    paintNav();
    const el = document.createElement('div'); // bleibt im DOM, damit Drag-and-drop-Listener am sichtbaren Element hängen
    const [, name, arg] = /^#\/([a-z]+)(?:\/([\w-]+))?/.exec(hash) || [];
    const isAsync = name === 'github' || name === 'settings';
    if (isAsync) main.replaceChildren(el);
    try {
      if (name === 'planner') renderPlanner(el, ctx);
      else if (name === 'projects') renderProjects(el, ctx);
      else if (name === 'project') renderProject(el, ctx, arg);
      else if (name === 'github') await renderGithub(el, ctx);
      else if (name === 'settings') await renderSettings(el, ctx);
      else renderOverview(el, ctx);
    } catch (e) { console.error(e); mount(el, h('p', { class: 'badge overdue' }, 'Anzeige fehlgeschlagen. Seite neu laden.')); }
    if (!isAsync && my === token) main.replaceChildren(el);
  }

  let dirty = false;
  const requestRender = () => {
    const a = document.activeElement;
    if (a && main.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) { dirty = true; return; }
    route();
  };
  main.addEventListener('focusout', () => { if (dirty) { dirty = false; setTimeout(route, 0); } });
  app.sub(() => { requestRender(); });
  window.addEventListener('hashchange', route);

  const doSync = () => sync.sync().catch(() => {});
  window.addEventListener('online', doSync);
  window.addEventListener('focus', doSync);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) doSync(); });
  setInterval(() => { if (!document.hidden && navigator.onLine) doSync(); }, 60000);

  app.reload().then(() => { route(); app.actions.loadSettings(); doSync(); });

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

boot().catch((e) => { console.error(e); mount(root, h('p', { class: 'center' }, 'Start fehlgeschlagen. Seite neu laden.')); });
