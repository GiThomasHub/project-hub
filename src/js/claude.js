// Reine Logik (testbar): Claude-Links erkennen und Aufgaben mit vorbelegtem Prompt in einem Claude-Chat öffnen.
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

// Adresse für einen neuen Chat auf claude.ai. Der Text ist nur vorbelegt, abgeschickt wird von Hand.
// Ein Repo lässt sich dort nicht per Adresse auswählen, darum steht sein Link im Text.
// Geheime und für KI gesperrte Projekte: nur das Repo, kein Inhalt in der Adresse. null = kein Repo verknüpft.
export function claudeUrl(project, item = null) {
  if (!project || !isRepoName(project.github_repo)) return null;
  const repo = `Repository: https://github.com/${project.github_repo}`;
  const chat = (text) => `https://claude.ai/new?q=${encodeURIComponent(text)}`;
  if (!item || project.is_secret || project.llm_optout) return chat(`${repo}\n\n`);
  let body = item.body || '';
  for (;;) {
    const url = chat(`${repo}\n${claudePrompt(project, item, body)}`);
    if (url.length <= MAX_URL || !body) return url;
    body = [...body].slice(0, Math.floor([...body].length * 0.8)).join('').replace(/\s*…?$/, '');
    body = body.length > 40 ? `${body} …` : '';
  }
}
