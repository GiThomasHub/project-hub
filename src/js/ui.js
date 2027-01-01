// DOM-Helfer ohne innerHTML für Nutzerdaten (Ausnahme: renderMarkdown, das selbst maskiert).
import { iconEl, PROJECT_ICONS, projectIconKey } from './icons.js';

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'html') el.innerHTML = v; // nur für bereits maskierten Inhalt
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  append(el, kids);
  return el;
}
function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}
export function mount(el, ...kids) { el.replaceChildren(); append(el, kids); return el; }

let toastTimer;
export function toast(msg, kind = 'info', action = null) {
  let t = document.getElementById('toast');
  if (!t) { t = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(t); }
  t.className = `toast show ${kind}`;
  t.replaceChildren(document.createTextNode(msg));
  if (action) t.append(h('button', { class: 'undo', onclick: () => { t.classList.remove('show'); action.onclick(); } }, action.label));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), action ? 7000 : kind === 'error' ? 6000 : 2800);
}

export function modal(title, build, { small = false } = {}) {
  const prevFocus = document.activeElement;
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); prevFocus?.focus?.(); };
  const onKey = (e) => { if (e.key === 'Escape' && [...document.querySelectorAll('.overlay')].pop() === overlay) close(); };
  const body = h('div', { class: 'modal-body' });
  const overlay = h('div', { class: 'overlay', onclick: (e) => { if (e.target === overlay) close(); } },
    h('div', { class: `modal${small ? ' sm' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'modal-head' }, h('h2', null, title), h('button', { class: 'icon-btn', title: 'Schliessen', 'aria-label': 'Schliessen', onclick: close }, '✕')),
      body));
  document.body.append(overlay);
  document.addEventListener('keydown', onKey);
  build(body, close);
  // Auf Touch-Geräten nicht automatisch fokussieren: sonst fährt die Tastatur gleichzeitig
  // mit der Modal-Animation hoch, was ruckelig wirkt. Tastatur erscheint erst bei Antippen.
  if (!matchMedia('(pointer: coarse)').matches) overlay.querySelector('input,textarea,select,button.primary')?.focus();
  return close;
}

export function confirmDialog(text, okLabel = 'Löschen', danger = true) {
  return new Promise((resolve) => {
    let done = false;
    const close = modal('Bestätigen', (body, closeFn) => {
      body.append(h('p', null, text), h('div', { class: 'row end' },
        h('button', { onclick: () => { done = true; closeFn(); resolve(false); } }, 'Abbrechen'),
        h('button', { class: `primary${danger ? ' danger' : ''}`, onclick: () => { done = true; closeFn(); resolve(true); } }, okLabel)));
    });
    void close; void done;
  });
}

export const field = (label, input, hint) => h('label', { class: 'field' }, h('span', null, label), input, hint && h('small', null, hint));
export const COLOR_COUNT = 12;
export const colorClass = (i) => `c${((i % COLOR_COUNT) + COLOR_COUNT) % COLOR_COUNT}`;

// Projekt-Symbol in der Projektfarbe
// Sortier-Auswahl: kleine Pille mit Auf/Ab-Symbol, absichtlich anders als der Projekt-/Bereichs-Selektor.
export function sortControl({ label, options, value, onChange }) {
  const sel = h('select', { 'aria-label': label, title: 'Sortieren nach', onchange: (e) => onChange(e.target.value) },
    options.map(([v, l]) => h('option', { value: v }, l)));
  sel.value = value;
  return h('label', { class: 'sortctl' }, iconEl('sort', { size: 16 }), sel);
}

export function projectIcon(project, opts) {
  const key = projectIconKey(project.icon);
  const el = iconEl(key, opts);
  el.className = `ico picon ${colorClass(project.color)}`;
  el.dataset.icon = key;
  return el;
}

export function iconPicker(value) {
  let selected = projectIconKey(value);
  const buttons = PROJECT_ICONS.map(([key, label]) => h('button', { type: 'button', 'aria-pressed': String(key === selected), class: key === selected ? 'active' : '',
    onclick: () => {
      selected = key;
      for (const b of buttons) { const on = b.dataset.key === key; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); }
    }, dataset: { key } }, iconEl(key, { size: 20 }), h('span', null, label)));
  return { el: h('div', { class: 'field' }, h('span', null, 'Symbol'), h('div', { class: 'icon-picker', role: 'group', 'aria-label': 'Symbol' }, buttons)), get: () => selected };
}

// Textarea wächst mit dem Inhalt (Obergrenze per CSS max-height). Rückgabe: Höhe neu berechnen.
export function autoGrow(el) {
  const fit = () => { el.style.height = 'auto'; el.style.height = `${el.scrollHeight + 2}px`; };
  el.addEventListener('input', fit);
  return fit;
}

// Tabs nach Material 3 (Primary Tabs). items: [[key, Beschriftung], …]; onSelect(key) zeichnet die Ansicht neu.
// Pfeiltasten/Pos1/Ende wechseln den Tab und behalten den Fokus (die Ansicht wird neu gezeichnet, daher Fokus im Microtask setzen).
export function tabList({ label, items, active, onSelect, sub = false }) {
  const i = items.findIndex(([k]) => k === active);
  const onKey = (e) => {
    let n = null;
    if (e.key === 'ArrowRight') n = (i + 1) % items.length; else if (e.key === 'ArrowLeft') n = (i - 1 + items.length) % items.length;
    else if (e.key === 'Home') n = 0; else if (e.key === 'End') n = items.length - 1;
    if (n === null) return;
    e.preventDefault(); onSelect(items[n][0]);
    queueMicrotask(() => document.querySelector(`.tabs.m3[aria-label="${label}"] [role="tab"][aria-selected="true"]`)?.focus());
  };
  return h('div', { class: `tabs m3${sub ? ' sub' : ''}`, role: 'tablist', 'aria-label': label, onkeydown: onKey },
    items.map(([k, text]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(active === k), tabindex: active === k ? '0' : '-1', class: `tab${active === k ? ' active' : ''}`, onclick: () => onSelect(k) }, h('span', { class: 'tab-label' }, text))));
}
