import test from 'node:test';
import assert from 'node:assert/strict';
import { claudeKind, linkLabel, claudeUrl, claudeCodeUrl } from '../src/js/claude.js';

test('Claude-Links werden nur auf der echten Domain erkannt', () => {
  assert.equal(claudeKind('https://claude.ai/chat/abc'), 'Claude-Chat');
  assert.equal(claudeKind('https://claude.ai/code/session_1'), 'Claude-Code-Session');
  assert.equal(claudeKind('https://claude.ai/project/x'), 'Claude-Projekt');
  assert.equal(claudeKind('https://claude.ai/'), 'Claude');
  for (const u of ['https://claude.ai.evil.ch/chat/a', 'http://claude.ai/chat/a', 'https://x.ch/?u=claude.ai/chat/', 'kein link']) assert.equal(claudeKind(u), null, u);
});

test('Bezeichnung: Titel, sonst Art, sonst Adresse', () => {
  assert.equal(linkLabel({ url: 'https://claude.ai/chat/a', title: 'Idee' }), 'Idee');
  assert.equal(linkLabel({ url: 'https://claude.ai/chat/a', title: '' }), 'Claude-Chat');
  assert.equal(linkLabel({ url: 'https://www.sbb.ch/' }), 'sbb.ch');
});

const p = { name: 'Hub', github_repo: 'o/r' };
test('Claude-Chat: neuer Chat mit Repo-Link, Prompt vorbelegt und korrekt kodiert', () => {
  const u = new URL(claudeUrl(p, { title: 'Größe & Preis #1', body: 'a=b&c' }));
  assert.equal(u.origin + u.pathname, 'https://claude.ai/new');
  assert.match(u.searchParams.get('q'), /^Repository: https:\/\/github\.com\/o\/r\nProjekt: Hub\nAufgabe: Größe & Preis #1\n\nDetails:\na=b&c\n\n.*Draft-PR/s);
  assert.equal([...u.searchParams.keys()].length, 1);
});

test('Geheim oder KI gesperrt: nur der Repo-Link in der Adresse; ohne Repo kein Link', () => {
  const only = `https://claude.ai/new?q=${encodeURIComponent('Repository: https://github.com/o/r\n\n')}`;
  for (const x of [{ is_secret: true }, { llm_optout: true }]) assert.equal(claudeUrl({ ...p, ...x }, { title: 'Geheimnis', body: 'x' }), only);
  assert.equal(claudeUrl(p), only);
  assert.equal(claudeUrl({ name: 'x' }, { title: 'a' }), null);
  assert.equal(claudeUrl(undefined), null);
});

test('Claude Code: Repo gewählt, Prompt vorbelegt; geheim oder KI gesperrt ohne Inhalt', () => {
  const u = new URL(claudeCodeUrl(p, { title: 'Größe & Preis #1', body: 'a=b&c' }));
  assert.equal(u.origin + u.pathname, 'https://claude.ai/code');
  assert.equal(u.searchParams.get('repositories'), 'o/r');
  assert.match(u.searchParams.get('prompt'), /Aufgabe: Größe & Preis #1\n\nDetails:\na=b&c\n\n.*Draft-PR/s);
  for (const x of [{ is_secret: true }, { llm_optout: true }]) assert.equal(claudeCodeUrl({ ...p, ...x }, { title: 'Geheimnis', body: 'x' }), 'https://claude.ai/code?repositories=o%2Fr');
  assert.equal(claudeCodeUrl({ name: 'x' }, { title: 'a' }), null);
  assert.ok(claudeCodeUrl(p, { title: 'T', body: '😀ä'.repeat(5000) }).length <= 7500);
});

test('Lange Texte werden gekürzt, die Regeln am Ende bleiben, Emoji werden nicht zerschnitten', () => {
  const u = claudeUrl(p, { title: 'T', body: '😀ä'.repeat(5000) });
  assert.ok(u.length <= 7500, String(u.length));
  assert.match(new URL(u).searchParams.get('q'), /…\n\n.*Nie direkt auf main pushen\.$/s);
});
