import test from 'node:test';
import assert from 'node:assert/strict';
import { keyBetween, keyForIndex } from '../src/js/fracindex.js';

test('Basisfälle', () => {
  assert.equal(typeof keyBetween(null, null), 'string');
  assert.ok(keyBetween('U', null) > 'U');
  assert.ok(keyBetween(null, 'U') < 'U');
  const k = keyBetween('a', 'b');
  assert.ok(k > 'a' && k < 'b');
  assert.throws(() => keyBetween('b', 'a'));
  assert.throws(() => keyBetween('a', 'a'));
});

test('Eigenschaft: tausende zufällige Einfügungen behalten die Ordnung', () => {
  let seed = 42;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const keys = [];
  for (let n = 0; n < 3000; n++) {
    const idx = Math.floor(rnd() * (keys.length + 1));
    const k = keyForIndex(keys, idx);
    const lo = idx > 0 ? keys[idx - 1] : null;
    const hi = idx < keys.length ? keys[idx] : null;
    assert.ok((lo === null || lo < k) && (hi === null || k < hi), `${lo} < ${k} < ${hi}`);
    keys.splice(idx, 0, k);
  }
  assert.deepEqual([...keys].sort(), keys);
  assert.equal(new Set(keys).size, keys.length);
});

test('wiederholtes Einfügen am Anfang und am Ende bleibt kurz genug', () => {
  let keys = ['U'];
  for (let i = 0; i < 200; i++) keys.unshift(keyForIndex(keys, 0));
  for (let i = 0; i < 200; i++) keys.push(keyForIndex(keys, keys.length));
  assert.deepEqual([...keys].sort(), keys);
  assert.ok(Math.max(...keys.map((k) => k.length)) < 64, 'sort_key darf die DB-Grenze von 64 nicht sprengen');
});

test('Duplikat-Schlüssel führen nicht zum Fehler', () => {
  const k = keyForIndex(['M', 'M'], 1);
  assert.ok(k > 'M');
});
