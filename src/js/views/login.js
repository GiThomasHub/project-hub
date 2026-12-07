import { h, mount, field } from '../ui.js';
import { isConfigured } from '../../config.js';

export function renderLogin(root, { api, message }) {
  if (!isConfigured()) {
    mount(root, h('div', { class: 'login' }, h('h1', null, 'Project Hub'),
      h('div', { class: 'card' }, h('p', null, 'Supabase ist noch nicht eingerichtet.'),
        h('p', { class: 'muted' }, 'Trage URL und Publishable Key in ', h('span', { class: 'kbd' }, 'src/config.js'), ' ein. Anleitung: ', h('span', { class: 'kbd' }, 'docs/setup.md'), '.'))));
    return;
  }
  const email = h('input', { type: 'email', autocomplete: 'email', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', inputmode: 'email', required: true, placeholder: 'name@beispiel.ch' });
  const status = h('p', { class: 'muted', role: 'status' }, message || '');
  const btn = h('button', { class: 'primary', type: 'submit' }, 'Anmelde-Link senden');
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault(); btn.disabled = true; status.textContent = 'Sende …';
    const res = await api.signInWithOtp(email.value.trim().toLowerCase(), location.origin + location.pathname);
    status.textContent = res.ok ? 'Link gesendet. Bitte E-Mail öffnen und auf den Link tippen (gleicher Browser).' : `Fehler (${res.status}): ${res.message}${res.status === 422 || res.status === 400 ? ' – Adresse prüfen: Sie muss exakt der eingeladenen entsprechen.' : ''}`;
    btn.disabled = false;
  } }, field('E-Mail', email), btn, status);
  mount(root, h('div', { class: 'login' }, h('h1', null, 'Project Hub'), h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Anmeldung per E-Mail-Link. Zugang nur auf Einladung.'), form)));
}
