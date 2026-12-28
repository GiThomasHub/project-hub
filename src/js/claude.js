// Reine Logik (testbar): Claude-Links erkennen und Aufgaben mit vorbelegtem Prompt in einem Claude-Chat oder in Claude Code öffnen.
import { isRepoName } from './validate.js';

const KINDS = [[/^\/chat\//, 'Claude-Chat'], [/^\/share\//, 'Geteilter Claude-Chat'], [/^\/project\//, 'Claude-Projekt'], [/^\/code\/./, 'Claude-Code-Session'], [/^\/(public\/)?artifacts?\//, 'Claude-Artefakt']];

// Bezeichnung eines Links auf claude.ai, sonst null (genaue Domain, damit Nachahmer nicht als Claude erscheinen)
export function claudeKind(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' || u.hostname !== 'claude.ai') return null;
  return KINDS.find(([re]) => re.test(u.pathname))?.[1] || 'Claude';
}

export const linkLabel = (l) => l.title || claudeKind(l.url) || String(l.url).replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

const MAX_URL = 7500; // längere Adressen schneiden manche Browser und Server ab

export function claudePrompt(project, item, body = item.body || '') {
  return [`Projekt: ${project.name}`, `Aufgabe: ${String(item.title || '').trim()}`, body.trim() && `\nDetails:\n${body.trim()}`,
    '\nArbeite auf einem eigenen Branch und erstelle einen Draft-PR. Nie direkt auf main pushen.'].filter(Boolean).join('\n');
}

// Adressen mit vorbelegtem Text; abgeschickt wird von Hand. null = kein Repo verknüpft.
// Geheime und für KI gesperrte Projekte: nur das Repo, kein Inhalt in der Adresse.
const linked = (project) => !!project && isRepoName(project.github_repo);
const contentAllowed = (project, item) => !!item && !project.is_secret && !project.llm_optout;

// Langen Text der Aufgabe kürzen, bis die Adresse passt
function fitUrl(body, urlFor) {
  for (;;) {
    const url = urlFor(body);
    if (url.length <= MAX_URL || !body) return url;
    body = [...body].slice(0, Math.floor([...body].length * 0.8)).join('').replace(/\s*…?$/, '');
    body = body.length > 40 ? `${body} …` : '';
  }
}

// Neuer Chat auf claude.ai. Ein Repo lässt sich dort nicht per Adresse auswählen, darum steht sein Link im Text.
export function claudeUrl(project, item = null) {
  if (!linked(project)) return null;
  const repo = `Repository: https://github.com/${project.github_repo}`;
  const chat = (text) => `https://claude.ai/new?q=${encodeURIComponent(text)}`;
  if (!contentAllowed(project, item)) return chat(`${repo}\n\n`);
  return fitUrl(item.body || '', (body) => chat(`${repo}\n${claudePrompt(project, item, body)}`));
}

// Claude Code (claude.ai/code) mit gewähltem Repo
export function claudeCodeUrl(project, item = null) {
  if (!linked(project)) return null;
  const base = `https://claude.ai/code?repositories=${encodeURIComponent(project.github_repo)}`;
  if (!contentAllowed(project, item)) return base;
  return fitUrl(item.body || '', (body) => `${base}&prompt=${encodeURIComponent(claudePrompt(project, item, body))}`);
}
