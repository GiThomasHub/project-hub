import test from 'node:test';
import assert from 'node:assert/strict';
import { makeGh, HUB_BRANCH, b64encode, b64decode } from '../supabase/functions/_shared/github.js';

function fakeFetch(routes, log) {
  return async (url, init) => {
    const path = url.replace('https://api.github.com', '');
    log.push(`${init.method} ${path}`);
    for (const [k, v] of Object.entries(routes)) {
      if (`${init.method} ${path}`.startsWith(k)) {
        const body = typeof v === 'function' ? v(init) : v;
        return new Response(body === null ? 'null' : JSON.stringify(body), { status: body === 404 ? 404 : 200 });
      }
    }
    return new Response('{}', { status: 404 });
  };
}

test('base64 UTF-8 Rundreise', () => {
  const s = 'Grüsse – ✓ Ä';
  assert.equal(b64decode(b64encode(s)), s);
});

test('Branch wird aus Standardbranch erzeugt, nie dorthin geschrieben; PR ist Draft', async () => {
  const log = [];
  const puts = [];
  const gh = makeGh('t', fakeFetch({
    [`GET /repos/o/r/git/ref/heads/${encodeURIComponent(HUB_BRANCH)}`]: 404,
    'GET /repos/o/r/git/ref/heads/main': { object: { sha: 'abc' } },
    'POST /repos/o/r/git/refs': {},
    'PUT /repos/o/r/contents/todo.md': (i) => { puts.push(JSON.parse(i.body)); return {}; },
    'GET /repos/o/r/pulls': [],
    'POST /repos/o/r/pulls': { html_url: 'https://github.com/o/r/pull/1' },
  }, log));
  assert.equal(await gh.ensureBranch('o/r', 'main'), true);
  await gh.putFile('o/r', 'todo.md', 'x', 'm', undefined);
  const pr = await gh.ensureDraftPr('o/r', 'main', 't', 'b');
  assert.equal(pr.created, true);
  assert.equal(puts[0].branch, HUB_BRANCH);
  assert.ok(log.some((l) => l.startsWith('POST /repos/o/r/pulls')));
  assert.ok(!log.some((l) => /merge|heads\/main.*(PUT|PATCH|DELETE)/.test(l)));
});

test('Standardbranch gleich Hub-Branch und ungültige Repo-Namen werden abgelehnt', async () => {
  const gh = makeGh('t', async () => new Response('{}'));
  await assert.rejects(gh.ensureBranch('o/r', HUB_BRANCH));
  await assert.rejects(gh.getRepo('../../etc'));
  await assert.rejects(gh.getFile('o/r;x', 'todo.md'));
});
