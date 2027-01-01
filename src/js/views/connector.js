// Einstellungen: persönliche Zugänge für den Hub-Connector (Claude liest Projekte/Todos und legt neue an).
import { h, modal, field, toast, confirmDialog } from '../ui.js';
import { CONFIG } from '../../config.js';
import { formatDate } from '../util.js';

export const connectorUrl = () => `${CONFIG.SUPABASE_URL}/functions/v1/mcp`;

// 256 Bit Zufall, nur im Browser erzeugt; an den Server geht nur der Hash
export function newToken(random = crypto.getRandomValues(new Uint8Array(32))) {
  return `phub_${btoa(String.fromCharCode(...random)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}
export async function hashToken(token) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const copyRow = (label, value) => {
  const input = h('input', { readonly: true, class: 'mono', 'aria-label': label, onfocus: (e) => e.target.select() }); input.value = value;
  return h('div', { class: 'row' }, h('div', { class: 'grow' }, field(label, input)), h('button', { type: 'button', onclick: async () => {
    try { await navigator.clipboard.writeText(value); toast('Kopiert', 'ok'); } catch { input.select(); toast('Bitte mit Strg+C kopieren', 'info'); }
  } }, 'Kopieren'));
};

function showToken(token) {
  modal('Zugang für Claude', (body, close) => body.append(
    h('p', null, 'Der Schlüssel wird nur jetzt angezeigt. Trage beides in Claude ein:'),
    copyRow('Adresse', connectorUrl()), copyRow('Schlüssel', token),
    h('ol', null,
      h('li', null, 'In Claude: ', h('a', { href: 'https://claude.ai/customize/connectors', target: '_blank', rel: 'noopener noreferrer' }, 'Connectors öffnen'), ', «Add», «Add custom connector»'),
      h('li', null, 'Adresse einfügen, weiter'),
      h('li', null, 'Als Anmeldung «API key» wählen, «Authorization: Bearer», Schlüssel einfügen')),
    h('div', { class: 'row end' }, h('button', { class: 'primary', onclick: close }, 'Fertig'))));
}

export async function connectorCard(ctx, rerender) {
  const { api } = ctx;
  let tokens;
  try { tokens = await api.select('mcp_tokens?select=id,name,created_at,last_used_at&order=created_at.asc'); } catch { return null; } // offline oder Migration fehlt
  const name = h('input', { maxlength: 60, value: 'Claude' });
  const create = async (e) => {
    if (!name.value.trim()) return toast('Name fehlt', 'error');
    const btn = e.currentTarget; btn.disabled = true;
    try {
      const token = newToken();
      await api.insert('mcp_tokens', { name: name.value.trim(), token_hash: await hashToken(token) });
      showToken(token); rerender();
    } catch (err) { toast(err.message, 'error'); } finally { btn.disabled = false; }
  };
  return h('div', { class: 'card connector' }, h('h3', null, 'Hub-Connector für Claude'),
    h('p', { class: 'muted small' }, 'Claude kann in jedem Chat Projekte und Todos lesen und neue Todos, Notizen, Projekt-Links und Code-Snippets anlegen, aber nichts löschen oder abhaken. Geheime, für KI gesperrte und archivierte Projekte bleiben unsichtbar. Private Einträge ohne Projekt sind sichtbar. Gelesene Inhalte gehen an Anthropic (USA).'),
    tokens.length ? h('ul', { class: 'list' }, tokens.map((t) => h('li', { class: 'item' },
      h('div', { class: 'grow' }, t.name, h('div', { class: 'muted small' }, `Erstellt ${formatDate(t.created_at)} · ${t.last_used_at ? `zuletzt benutzt ${formatDate(t.last_used_at)}` : 'noch nie benutzt'}`)),
      h('button', { onclick: async () => {
        if (!(await confirmDialog(`Zugang «${t.name}» entziehen? Claude kann danach nicht mehr auf den Hub zugreifen.`, 'Entziehen'))) return;
        try { await api.remove(`mcp_tokens?id=eq.${t.id}`); toast('Zugang entzogen', 'ok'); rerender(); } catch (err) { toast(err.message, 'error'); }
      } }, 'Entziehen')))) : h('p', { class: 'muted' }, 'Noch kein Zugang eingerichtet.'),
    tokens.length < 5 && h('div', { class: 'row' }, h('div', { class: 'grow' }, field('Name', name)), h('button', { class: 'primary', onclick: create }, 'Zugang erstellen')));
}
