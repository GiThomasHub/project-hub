import test from 'node:test';
import assert from 'node:assert/strict';
import { createApi } from '../src/js/api.js';

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
const jwt = (p) => `h.${Buffer.from(JSON.stringify(p)).toString('base64url')}.s`;

test('OTP-Anfrage verbietet Neuanmeldung (nur auf Einladung)', async () => {
  let sent;
  const api = createApi({ url: 'https://x.supabase.co', key: 'k', storage: mem(), fetchFn: async (u, i) => { sent = { u, body: JSON.parse(i.body) }; return new Response('{}'); } });
  assert.deepEqual(await api.signInWithOtp('a@b.ch', 'https://u.github.io/project-hub/'), { ok: true });
  assert.equal(sent.body.create_user, false);
  assert.match(sent.u, /redirect_to=https%3A%2F%2Fu\.github\.io/);
});

test('Redirect-Hash: Token wird übernommen, Fehler gemeldet, normaler Hash ignoriert', () => {
  const api = createApi({ url: 'u', key: 'k', storage: mem(), fetchFn: async () => new Response('{}'), now: () => 0 });
  assert.deepEqual(api.handleRedirect('#/today'), { handled: false });
  assert.match(api.handleRedirect('#error=access_denied&error_description=Link+abgelaufen').error, /Link abgelaufen/);
  const t = jwt({ sub: 'u1', email: 'a@b.ch' });
  assert.deepEqual(api.handleRedirect(`#access_token=${t}&refresh_token=r&expires_in=3600`), { handled: true });
  assert.equal(api.signedIn, true);
  assert.deepEqual(api.user, { id: 'u1', email: 'a@b.ch' });
});

test('Abgelaufenes Token wird vor der Anfrage erneuert (Single-Flight)', async () => {
  let refreshes = 0; let t = 0;
  const st = mem();
  st.setItem('ph.session', JSON.stringify({ access_token: 'alt', refresh_token: 'r1', expires_at: 1000, user: null }));
  const api = createApi({ url: 'u', key: 'k', storage: st, now: () => (t += 0) + 5000, fetchFn: async (url, i) => {
    if (url.includes('grant_type=refresh_token')) { refreshes++; return new Response(JSON.stringify({ access_token: 'neu', refresh_token: 'r2', expires_in: 3600 })); }
    assert.equal(i.headers.authorization, 'Bearer neu');
    return new Response('[]');
  } });
  await Promise.all([api.select('items'), api.select('projects')]);
  assert.equal(refreshes, 1);
});

test('Ohne Session: 401 statt Anfrage', async () => {
  const api = createApi({ url: 'u', key: 'k', storage: mem(), fetchFn: async () => { throw new Error('darf nicht aufgerufen werden'); } });
  assert.deepEqual(await api.pull('items', null, 10), { ok: false, status: 401 });
});

test('Fehler beim Speichern enthalten die Servermeldung', async () => {
  const st = mem();
  st.setItem('ph.session', JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_at: Date.now() + 3600000, user: null }));
  const api = createApi({ url: 'u', key: 'k', storage: st, fetchFn: async () => new Response(JSON.stringify({ message: "Could not find the 'hidden' column" }), { status: 400 }) });
  await assert.rejects(api.patch('github_repos?x=1', { hidden: true }), /\(400\): Could not find the 'hidden' column/);
});
