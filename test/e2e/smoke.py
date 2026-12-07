"""Smoke-Test im echten Browser (Playwright/Chromium) gegen eine gemockte Supabase-API.
Aufruf: python3 test/e2e/smoke.py   (startet selbst einen statischen Server auf Port 8765)
Prüft: Login-Seite, Erfassen per Quick-Add, Projekt, Notiz, Drag-and-drop, Planer, XSS-Maskierung, CSP-Verstösse."""
import json, subprocess, sys, time, base64, re, os
from playwright.sync_api import sync_playwright

ROOT = os.path.join(os.path.dirname(__file__), '..', '..', 'src')
SB = 'https://test.supabase.co'
TEST_CONFIG = f"export const CONFIG={{SUPABASE_URL:'{SB}',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test',APP_NAME:'Project Hub'}};export const isConfigured=()=>true;"

def jwt():
    p = base64.urlsafe_b64encode(json.dumps({'sub': '00000000-0000-4000-8000-0000000000a1', 'email': 't@example.ch'}).encode()).decode().rstrip('=')
    return f'h.{p}.s'

tables = {'projects': {}, 'items': {}, 'attachments': {}, 'user_settings': {}, 'user_secrets': {}, 'github_repos': {}, 'llm_runs': {}}
clock = [0]
def ts():
    clock[0] += 1
    return f'2026-12-07T10:00:00.{clock[0]:06d}+00:00'

def handle(route, request):
    url = request.url
    m = re.search(r'/rest/v1/([a-z_]+)', url)
    if m:
        t = m.group(1)
        if request.method == 'GET':
            rows = sorted(tables.get(t, {}).values(), key=lambda r: r.get('server_ts', ''))
            return route.fulfill(status=200, content_type='application/json', body=json.dumps(rows))
        if request.method in ('POST', 'PATCH'):
            body = json.loads(request.post_data or '[]')
            for r in (body if isinstance(body, list) else [body]):
                key = r.get('id') or r.get('user_id')
                old = tables.setdefault(t, {}).get(key, {})
                tables[t][key] = {**old, **r, 'server_ts': ts()}
            return route.fulfill(status=201, body='')
    if '/functions/v1/llm' in url:
        return route.fulfill(status=200, content_type='application/json', body=json.dumps({'proposal_id': None, 'model': 'claude-sonnet-5-5', 'cost_usd': 0.01, 'proposal': {'summary': 'Test', 'findings': [{'type': 'risk', 'text': 'Risiko <b>fett</b>'}], 'new_items': [{'kind': 'todo', 'title': 'KI-Todo'}], 'edits': [], 'dropped': 0}}))
    if '/auth/v1/' in url:
        return route.fulfill(status=200, content_type='application/json', body='{}')
    return route.fulfill(status=404, body='')

def main():
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8765', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    errors, csp = [], []
    try:
        with sync_playwright() as pw:
            b = pw.chromium.launch()
            ctx = b.new_context(viewport={'width': 1200, 'height': 900})
            page = ctx.new_page()
            page.on('console', lambda m: (csp.append(m.text) if 'Content Security Policy' in m.text else None, errors.append(m.text) if m.type == 'error' and 'Content Security' not in m.text and '404' not in m.text else None))
            page.on('pageerror', lambda e: errors.append(str(e)))
            ctx.route(f'{SB}/**', handle)
            ctx.route('**/config.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=TEST_CONFIG))
            page.add_init_script(f"localStorage.setItem('ph.session', JSON.stringify({{access_token:'{jwt()}',refresh_token:'r',expires_at:Date.now()+3600000,user:{{id:'00000000-0000-4000-8000-0000000000a1',email:'t@example.ch'}}}}))")
            page.goto('http://localhost:8765/index.html#/overview')
            page.wait_for_selector('.topbar input')

            # Projekt anlegen
            page.click('button[title="Neues Projekt"]'); page.fill('.modal input', 'Alpha'); page.click('.modal button.primary')
            page.wait_for_selector('h1:has-text("Alpha")')
            # Quick-Add im Projekt
            q = page.locator('.topbar input')
            for t in ['Erstes Todo !!', 'Zweites Todo morgen 17:00 #x', 'Drittes Todo', 'Idee <img src=x onerror=window.__xss=1> /notiz']:
                q.fill(t); q.press('Enter'); page.wait_for_timeout(150)
            page.wait_for_selector('.item:has-text("Drittes Todo")')
            assert page.locator('.dropzone .item').count() == 3, page.locator('.dropzone .item').count()
            # Drag-and-drop: drittes Todo an den Anfang
            h3 = page.locator('.item:has-text("Drittes Todo") .handle'); first = page.locator('.item:has-text("Erstes Todo")')
            hb, fb = h3.bounding_box(), first.bounding_box()
            page.mouse.move(hb['x'] + 5, hb['y'] + 5); page.mouse.down(); page.mouse.move(fb['x'] + 40, fb['y'] + 2, steps=8); page.mouse.up()
            page.wait_for_timeout(300)
            order = page.locator('.dropzone .item .title').all_inner_texts()
            assert order[0] == 'Drittes Todo', order
            # Notiz-Tab: XSS wird als Text gezeigt, nicht ausgeführt
            page.click('button:has-text("Notizen")'); page.wait_for_selector('.item:has-text("Idee")')
            assert page.evaluate('window.__xss') is None
            assert page.locator('.item img').count() == 0
            # Editor öffnen, Markdown-Vorschau mit Skript
            page.locator('.item:has-text("Idee") .title').click(); page.wait_for_selector('.modal')
            page.fill('.modal textarea', '- punkt\n<script>window.__xss=2</script>\n[x](javascript:window.__xss=3)'); page.click('.modal button:has-text("Vorschau")')
            assert page.evaluate('window.__xss') is None
            assert page.locator('.modal .md a[href^="javascript"]').count() == 0
            page.click('.modal button:has-text("Abbrechen")')
            # Planer
            page.click('.nav a[data-href="#/planner"]'); page.wait_for_selector('.planner')
            assert page.locator('.daycol').count() == 7
            src = page.locator('.dropzone[data-zone="backlog"] .item:has-text("Erstes Todo") .handle'); dst = page.locator('.daycol.today')
            sb, db = src.bounding_box(), dst.bounding_box()
            page.mouse.move(sb['x'] + 5, sb['y'] + 5); page.mouse.down(); page.mouse.move(db['x'] + 30, db['y'] + 60, steps=8); page.mouse.up(); page.wait_for_timeout(300)
            assert page.locator('.daycol.today .item:has-text("Erstes Todo")').count() == 1
            # Übersicht
            page.click('.nav a[data-href="#/overview"]'); page.wait_for_selector('h2:has-text("Ohne Datum")')
            assert page.locator('h2:has-text("Diese Woche")').count() == 1
            # Persistenz an den (Mock-)Server
            page.wait_for_timeout(500)
            assert len(tables['items']) == 4 and len(tables['projects']) == 1, {k: len(v) for k, v in tables.items()}
            todo = [r for r in tables['items'].values() if r['title'] == 'Erstes Todo'][0]
            assert todo['plan_day'] and todo['priority'] == 2
            # Mobil-Layout
            page.set_viewport_size({'width': 390, 'height': 800}); page.wait_for_timeout(200)
            assert page.locator('nav.nav').bounding_box()['y'] > 600
            page.screenshot(path='/tmp/ph-mobile.png')
            page.set_viewport_size({'width': 1200, 'height': 900}); page.click('.nav a[data-href="#/overview"]'); page.screenshot(path='/tmp/ph-desktop.png')
            # KI
            page.click('.nav a[data-href="#/projects"]'); page.click('a:has-text("Alpha")'); page.click('button:has-text("KI")')
            page.click('button:has-text("Challenge me")'); page.wait_for_selector('.finding')
            assert page.locator('.finding b').count() == 0
            page.click('button:has-text("Ausgewählte übernehmen")'); page.wait_for_timeout(300)
            b.close()
    finally:
        srv.terminate()
    assert not csp, f'CSP-Verstösse: {csp}'
    assert not errors, f'Konsolenfehler: {errors}'
    print('SMOKE OK')

main()
