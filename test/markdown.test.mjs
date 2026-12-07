import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown } from '../src/js/markdown.js';

test('Grundformate', () => {
  const h = renderMarkdown('# Titel\n\n- a\n- b\n\n1. x\n2. y\n\n**fett** und *kursiv* und `code`');
  assert.match(h, /<h3>Titel<\/h3>/);
  assert.match(h, /<ul>\n<li>a<\/li>\n<li>b<\/li>\n<\/ul>/);
  assert.match(h, /<ol>/);
  assert.match(h, /<strong>fett<\/strong>/);
  assert.match(h, /<code>code<\/code>/);
});

test('XSS: HTML, Skript-Links, Attribut-Ausbruch werden neutralisiert', () => {
  const vectors = [
    '<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '[x](javascript:alert(1))',
    '[x](data:text/html;base64,AAAA)', '[x](https://a.ch/" onmouseover="alert(1))', '"><svg onload=alert(1)>',
    '`<b>`', '**<i>x</i>**',
  ];
  for (const v of vectors) {
    const h = renderMarkdown(v);
    assert.ok(!/<script|<img|<svg|<i>|<b>/.test(h), `Rohes HTML in: ${v} → ${h}`);
    assert.ok(!/href="javascript:|href="data:/i.test(h), `Gefährlicher Link in: ${v}`);
    assert.ok(!/\sonerror=|\sonload=|\sonmouseover=/.test(h.replace(/&quot;/g, '')) || !/<[^>]+\sonmouseover=/.test(h), `Handler in: ${v}`);
  }
});

test('http(s)-Links werden Links mit noopener', () => {
  const h = renderMarkdown('[Doku](https://example.com/a?b=1&c=2) und https://example.org');
  assert.match(h, /<a href="https:\/\/example.com\/a\?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">Doku<\/a>/);
  assert.match(h, /href="https:\/\/example.org"/);
});

test('Checkboxen und Leereingaben', () => {
  assert.match(renderMarkdown('- [x] fertig\n- [ ] offen'), /☑[\s\S]*☐/);
  assert.equal(renderMarkdown(''), '');
  assert.equal(renderMarkdown(null), '');
});
