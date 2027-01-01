"""Smoke-Test im echten Browser (Playwright/Chromium) gegen eine gemockte Supabase-API.
Aufruf: python3 test/e2e/smoke.py   (startet selbst einen statischen Server auf Port 8765)
Prüft: Login-Seite, Erfassen per Quick-Add, Projekt, Notiz, Drag-and-drop, Planer, XSS-Maskierung, CSP-Verstösse."""
import urllib.parse
import json, subprocess, sys, time, base64, re, os, datetime
from playwright.sync_api import sync_playwright

ROOT = os.path.join(os.path.dirname(__file__), '..', '..', 'src')
SB = 'https://test.supabase.co'
TEST_CONFIG = f"export const CONFIG={{SUPABASE_URL:'{SB}',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test',APP_NAME:'Project Hub'}};export const isConfigured=()=>true;"

def jwt():
    p = base64.urlsafe_b64encode(json.dumps({'sub': '00000000-0000-4000-8000-0000000000a1', 'email': 't@example.ch'}).encode()).decode().rstrip('=')
    return f'h.{p}.s'

tables = {'projects': {}, 'items': {}, 'attachments': {}, 'user_settings': {}, 'user_secrets': {}, 'github_repos': {}, 'llm_runs': {}, 'project_goals': {}}
clock = [0]
gh_calls = []
def ts():
    clock[0] += 1
    return f'2026-12-07T10:00:00.{clock[0]:06d}+00:00'

def handle(route, request):
    url = request.url
    m = re.search(r'/rest/v1/([a-z_]+)', url)
    if m:
        t = m.group(1)
        if t == 'mcp_tokens' and request.method == 'POST':
            tables.setdefault(t, {})['k1'] = {**json.loads(request.post_data), 'id': 'k1', 'created_at': '2026-12-24T10:00:00Z', 'last_used_at': None}
            return route.fulfill(status=201, body='')
        if request.method == 'DELETE':
            tables[t].pop(re.search(r'id=eq\.([\w-]+)', url).group(1), None)
            return route.fulfill(status=204, body='')
        if request.method == 'GET':
            rows = sorted(tables.get(t, {}).values(), key=lambda r: r.get('server_ts', ''))
            return route.fulfill(status=200, content_type='application/json', body=json.dumps(rows))
        if request.method in ('POST', 'PATCH'):
            body = json.loads(request.post_data or '[]')
            repo = re.search(r'github_repos\?full_name=eq\.([^&]+)', url)
            if repo and request.method == 'PATCH':
                for row in tables[t].values():
                    if row['full_name'] == urllib.parse.unquote(repo.group(1)): row.update(body)
                return route.fulfill(status=204, body='')
            for r in (body if isinstance(body, list) else [body]):
                key = r.get('id') or r.get('user_id')
                old = tables.setdefault(t, {}).get(key, {})
                tables[t][key] = {**old, **r, 'server_ts': ts()}
            return route.fulfill(status=201, body='')
    if '/functions/v1/llm' in url:
        return route.fulfill(status=200, content_type='application/json', body=json.dumps({'proposal_id': None, 'model': 'claude-sonnet-5-5', 'cost_usd': 0.01, 'proposal': {'summary': 'Test', 'findings': [{'type': 'risk', 'text': 'Risiko <b>fett</b>'}], 'new_items': [{'kind': 'todo', 'title': 'KI-Todo'}], 'edits': [], 'dropped': 0}}))
    if '/functions/v1/github-sync' in url:
        gh_calls.append(json.loads(request.post_data or '{}'))
        return route.fulfill(status=200, content_type='application/json', body=json.dumps({'repos': 2, 'private': 1, 'ticked': 0, 'skipped': 0, 'pr_new': 1, 'pr_closed': 0, 'ci_denied': False}))
    if '/auth/v1/' in url:
        return route.fulfill(status=200, content_type='application/json', body='{}')
    return route.fulfill(status=404, body='')

def ptab(page, name):  # obere Tab-Reihe der Projektseite
    page.click(f'.tabs[aria-label="Projektbereiche"] [role=tab]:has-text("{name}")')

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
            page.wait_for_selector('.fab')

            # Layout: Titel, Footer, FAB unten rechts statt fixer Schnellerfassungs-Leiste oben
            assert page.locator('.brand').inner_text().strip().endswith('Project-Hub')
            assert page.locator('button[title="Neues Projekt"]').count() == 0
            assert 'Version' in page.locator('.footer').inner_text()
            assert page.locator('.quick').count() == 0
            # FAB (web): zentriert, leicht rechteckig mit runden Ecken, direkt über der Trennlinie des Footers
            fb0 = page.locator('.fab').bounding_box(); ft = page.locator('.footer').bounding_box()
            assert abs((fb0['x'] + fb0['width'] / 2) - 600) <= 2, fb0
            assert fb0['width'] > fb0['height'] and page.locator('.fab').evaluate('el => parseFloat(getComputedStyle(el).borderRadius)') < fb0['height'] / 2, fb0
            assert fb0['y'] + fb0['height'] <= ft['y'] and ft['y'] - (fb0['y'] + fb0['height']) < 60, ('FAB nicht direkt über dem Footer', fb0, ft)
            # Schnell erfassen: FAB öffnet ein kleines Fenster (Modal), Standard Privat ausserhalb eines Projekts
            page.click('.fab'); page.wait_for_selector('.modal.sm textarea')
            assert page.locator('.modal.sm select[aria-label="Zuordnung"]').input_value() == ''
            # Feld wächst mit dem Text mit (max. ca. 4 Zeilen, siehe .quick-input)
            qc = page.locator('.modal.sm textarea')
            h0 = qc.evaluate('el => el.scrollHeight')
            qc.fill('Zeile 1\nZeile 2\nZeile 3\nZeile 4\nZeile 5\nZeile 6')
            h1 = qc.evaluate('el => el.clientHeight')
            assert h1 > h0, (h0, h1)
            max_h = qc.evaluate("el => parseFloat(getComputedStyle(el).maxHeight)")
            assert h1 <= max_h + 1, (h1, max_h)  # deckelt bei ~4 Zeilen statt unbegrenzt zu wachsen
            qc.fill('')
            page.keyboard.press('Escape'); page.wait_for_timeout(100)

            # Projekt anlegen (Projekte-Ansicht)
            page.click('.nav a[data-href="#/projects"]'); page.click('button:has-text("+ Projekt")'); page.fill('.modal input', 'Alpha')
            assert page.locator('.icon-picker button').count() == 10
            page.click('.icon-picker button:has-text("Arbeit")'); page.click('.modal button.primary')
            page.wait_for_selector('h1:has-text("Alpha")')
            assert page.locator('.picon[data-icon="briefcase"]').count() == 1
            page.click('.fab'); page.wait_for_selector('.modal.sm textarea')
            assert page.locator('.modal.sm select[aria-label="Zuordnung"] option:checked').inner_text() == 'Alpha'  # im Projekt: Projekt vorgewählt
            assert 'notizen' in page.locator('.modal.sm small').inner_text()
            q = page.locator('.modal.sm textarea')
            for t in ['Erstes Todo !!', 'Zweites Todo morgen 17:00 #x', 'Drittes Todo', 'Idee <img src=x onerror=window.__xss=1> /notizen']:
                q.fill(t); q.press('Enter'); page.wait_for_timeout(150)
            page.keyboard.press('Escape'); page.wait_for_timeout(100)
            page.wait_for_selector('.item:has-text("Drittes Todo")')
            assert page.locator('.dropzone .item').count() == 3, page.locator('.dropzone .item').count()
            # Tag-Filter
            page.click('.chip:has-text("#x")'); page.wait_for_timeout(100)
            assert page.locator('.dropzone .item').count() == 1
            page.click('.chip:has-text("Alle")'); page.wait_for_timeout(100)
            # Kopieren als Markdown (icon-only Button)
            page.click('button[title="Todos kopieren"]'); page.wait_for_selector('.modal textarea')
            page.select_option('.modal select', 'numbered')
            txt = page.locator('.modal textarea').input_value()
            assert '\n1. Erstes Todo' in txt and '\n3. Drittes Todo' in txt, txt
            # «Kopieren» schliesst den Dialog, auch wenn die Zwischenablage-Schnittstelle verweigert
            page.click('.modal button:has-text("Kopieren")'); page.wait_for_selector('.modal', state='detached')
            page.evaluate("window.__w = navigator.clipboard.writeText.bind(navigator.clipboard); navigator.clipboard.writeText = () => Promise.reject(new Error('nein')); 0")
            page.click('button[title="Todos kopieren"]'); page.click('.modal button:has-text("Kopieren")'); page.wait_for_selector('.modal', state='detached')
            page.evaluate("navigator.clipboard.writeText = window.__w; 0")
            # Projekt-Checkliste: Sortierung rechts oberhalb der Liste, Kopieren/E-Mail links davon; Stift nur bei «Manuell»
            psel = page.locator('select[aria-label="Sortieren nach (Checkliste)"]')
            assert psel.input_value() == 'created_asc' and psel.locator('option').all_inner_texts() == ['Alphabetisch', 'Neuste zuerst', 'Älteste zuerst', 'Fälligkeit', 'Manuell']  # Standard: Älteste zuerst
            assert page.locator('button[title="Reihenfolge ändern"]').count() == 0  # Stift nur bei «Manuell»
            psel.select_option('manual'); page.wait_for_timeout(100)
            psb = page.locator('.sortctl').bounding_box(); cpb = page.locator('button[aria-label="Todos kopieren"]').bounding_box(); mlb = page.locator('button[aria-label="Per E-Mail senden"]').bounding_box()
            lstb = page.locator('.dropzone[data-zone="open"]').bounding_box(); pnb = page.locator('button[title="Reihenfolge ändern"]').bounding_box()
            assert cpb['x'] < mlb['x'] < pnb['x'] < psb['x'], 'Kopieren, E-Mail, Stift, Sortierung von links nach rechts'
            assert psb['y'] + psb['height'] <= lstb['y'] + 1 and abs((psb['x'] + psb['width']) - (lstb['x'] + lstb['width'])) < 2, 'rechts oberhalb der Liste'
            first_title = lambda: page.locator('.dropzone .item .title').first.inner_text()
            # Tabs (Material 3): Tablist, ausgewählter Tab mit Indikator, Pfeiltasten wechseln den Tab
            tl = page.locator('.tabs.m3[aria-label="Inhalte"]'); assert tl.locator('[role=tab]').count() == 4 and tl.locator('[role=tab][aria-selected=true]').inner_text().startswith('Checkliste')
            tabs_bb = [t.bounding_box() for t in tl.locator('[role=tab]').all()]; assert max(b['width'] for b in tabs_bb) - min(b['width'] for b in tabs_bb) < 40 or len(tabs_bb) == 4, tabs_bb
            assert page.locator('.tabs.m3[aria-label="Inhalte"] [role=tab].active .tab-label').evaluate("el => getComputedStyle(el, '::after').content") == 'none'  # untere Reihe: Knöpfe ohne Indikator
            seg = [(t.bounding_box(), t.evaluate('e => [getComputedStyle(e).borderTopLeftRadius, getComputedStyle(e).backgroundColor]')) for t in tl.locator('[role=tab]').all()]
            assert all(b['height'] == 40 for b, _ in seg) and seg[0][1][0] == '20px' and seg[1][1][0] == '8px' and seg[0][1][1] != seg[1][1][1], seg
            top_ind = page.locator('.tabs[aria-label="Projektbereiche"] [role=tab].active .tab-label').evaluate("el => { const s = getComputedStyle(el, '::after'); return [s.height, s.borderTopLeftRadius]; }"); assert top_ind == ['3px', '3px'], top_ind
            assert tl.locator('[role=tab]:not(.active) .tab-label').first.evaluate("el => getComputedStyle(el, '::after').content") in ('none', 'normal')
            tl.locator('[role=tab][aria-selected=true]').focus(); page.keyboard.press('ArrowRight'); page.wait_for_timeout(100)
            assert tl.locator('[role=tab][aria-selected=true]').inner_text().startswith('Notizen'), tl.locator('[role=tab][aria-selected=true]').inner_text()
            assert page.evaluate("document.activeElement.getAttribute('role')") == 'tab', page.evaluate('document.activeElement.outerHTML.slice(0,120)')
            page.keyboard.press('ArrowLeft'); page.wait_for_timeout(100); assert tl.locator('[role=tab][aria-selected=true]').inner_text().startswith('Checkliste')
            page.evaluate('document.activeElement.blur()'); page.emulate_media(color_scheme='dark'); page.screenshot(path='/tmp/ph-tabs.png'); page.emulate_media(color_scheme='light')
            # Fälligkeit als Sortierung: Todos mit Termin zuerst (früheste zuerst), ohne Termin am Ende
            psel.select_option('due'); page.wait_for_timeout(100)
            assert page.evaluate("localStorage.getItem('ph:sort:project:todo')") == 'due' and page.locator('button[title="Reihenfolge ändern"]').count() == 0
            assert page.locator('.dropzone .item .title').all_inner_texts()[-1] == 'Drittes Todo', page.locator('.dropzone .item .title').all_inner_texts()
            psel.select_option('alpha'); page.wait_for_timeout(100)
            assert page.locator('button[title="Reihenfolge ändern"]').count() == 0 and page.locator('.handle').count() == 0
            assert page.evaluate("localStorage.getItem('ph:sort:project:todo')") == 'alpha'
            titles = page.locator('.dropzone .item .title').all_inner_texts(); assert titles == sorted(titles, key=str.lower), titles
            psel.select_option('created_asc'); page.wait_for_timeout(100); asc = page.locator('.dropzone .item .title').all_inner_texts()
            psel.select_option('created_desc'); page.wait_for_timeout(100); desc = page.locator('.dropzone .item .title').all_inner_texts()
            assert asc == desc[::-1] and len(asc) == 3, (asc, desc)
            psel.select_option('manual'); page.wait_for_timeout(100)
            page.emulate_media(color_scheme='dark'); page.screenshot(path='/tmp/ph-project-sort.png'); page.emulate_media(color_scheme='light')
            assert page.locator('.handle').count() == 0
            page.click('button[title="Reihenfolge ändern"]'); page.wait_for_timeout(100)
            assert page.locator('.handle').count() == 3
            # Drag-and-drop: drittes Todo an den Anfang
            h3 = page.locator('.item:has-text("Drittes Todo") .handle'); first = page.locator('.item:has-text("Erstes Todo")')
            hb, fb = h3.bounding_box(), first.bounding_box()
            page.mouse.move(hb['x'] + 5, hb['y'] + 5); page.mouse.down(); page.mouse.move(fb['x'] + 40, fb['y'] + 2, steps=8); page.mouse.up()
            page.wait_for_timeout(300)
            order = page.locator('.dropzone .item .title').all_inner_texts()
            assert order[0] == 'Drittes Todo', order
            # Löschen mit Rückgängig
            page.locator('.item:has-text("Drittes Todo") .del').click(); page.wait_for_timeout(200)
            assert page.locator('.item:has-text("Drittes Todo")').count() == 0
            page.click('.toast .undo'); page.wait_for_selector('.item:has-text("Drittes Todo")')
            # Notiz-Tab: XSS wird als Text gezeigt, nicht ausgeführt
            page.click('.tabs [role=tab]:has-text("Notizen")'); page.wait_for_selector('.item:has-text("Idee")')
            assert page.evaluate('window.__xss') is None
            nsel = page.locator('select[aria-label="Sortieren nach (Notizen)"]')
            assert nsel.input_value() == 'created_asc' and nsel.locator('option').all_inner_texts()[-2:] == ['Zuletzt geändert', 'Manuell'], nsel.input_value()
            assert page.locator('button[aria-label="Todos kopieren"]').count() == 0
            nsel.select_option('alpha'); page.wait_for_timeout(100); nsel.select_option('updated'); page.wait_for_timeout(100)
            assert page.locator('.item img').count() == 0
            page.locator('.item:has-text("Idee") .title').click(); page.wait_for_selector('.modal')
            page.fill('.modal textarea[aria-label="Text"]', '- punkt\n<script>window.__xss=2</script>\n[x](javascript:window.__xss=3)'); page.click('.modal button:has-text("Vorschau")')
            page.wait_for_selector('.overlay >> nth=1')
            assert page.locator('.overlay').count() == 2  # Vorschau öffnet ein eigenes Fenster
            assert page.evaluate('window.__xss') is None
            assert page.locator('.overlay >> nth=1 >> .md a[href^="javascript"]').count() == 0
            page.keyboard.press('Escape'); page.wait_for_timeout(100)
            assert page.locator('.overlay').count() == 1  # nur das oberste Fenster schliesst
            tx = page.locator('.modal textarea[aria-label="Text"]')
            assert tx.get_attribute('rows') == '3' and tx.evaluate("el => getComputedStyle(el).resize") == 'vertical'
            # Detailkarte: Wiederholung, Priorität und Tags sind eingeklappt, Fotos und Dokumente bleiben sichtbar
            assert not page.locator('.modal input[aria-label="Neuer Tag"]').is_visible()
            assert not page.locator('.modal select[aria-label="Wiederholung"]').is_visible()
            assert not page.locator('.modal h3:has-text("Fotos und Dokumente")').is_visible()
            assert page.locator('.modal .toggle').get_attribute('aria-expanded') == 'false'
            page.click('.modal .toggle')
            assert page.locator('.modal h3:has-text("Fotos und Dokumente")').is_visible()
            assert page.locator('.modal .toggle').get_attribute('aria-expanded') == 'true'
            assert page.locator('.modal input[aria-label="Neuer Tag"]').is_visible()
            # Tags im Editor: hinzufügen mit Haken, entfernen mit X
            page.fill('.modal input[aria-label="Neuer Tag"]', '#Frontend'); page.click('.modal .ok-btn')
            assert page.locator('.modal .chip.tag:has-text("#frontend")').count() == 1
            page.fill('.modal input[aria-label="Neuer Tag"]', 'backend'); page.press('.modal input[aria-label="Neuer Tag"]', 'Enter')
            page.click('.modal .chip.tag:has-text("#frontend") .x')
            assert page.locator('.modal .chip.tag').count() == 1
            page.click('.modal button:has-text("Speichern")'); page.wait_for_timeout(300)
            assert [r for r in tables['items'].values() if r['title'].startswith('Idee')][0]['tags'] == ['backend']
            # Erledigt-Button zuunterst: Notizfeld erscheint erst beim Auf-Erledigt-Setzen im Layover,
            # Persistenz (inkl. Notiz) erst über "Speichern" (nicht sofort beim Klick auf den Button)
            # Uhrzeit: ohne Zeit bleibt ohne Zeit (kein 00:00 beim Speichern); gesetzte Zeit lässt sich entfernen
            page.click('.tabs [role=tab]:has-text("Checkliste")')
            page.locator('.item:has-text("Erstes Todo") .title').click(); page.wait_for_selector('.modal'); page.click('.modal .toggle')
            assert page.locator('.modal input[type=time]').input_value() == '' and not page.locator('button[aria-label="Uhrzeit entfernen"]').is_visible()
            page.click('.modal button:has-text("Speichern")'); page.wait_for_timeout(300)
            assert [r for r in tables['items'].values() if r['title'] == 'Erstes Todo'][0]['due_has_time'] is False
            assert '00:00' not in page.locator('.item:has-text("Erstes Todo")').inner_text()
            page.locator('.item:has-text("Zweites Todo") .title').click(); page.wait_for_selector('.modal'); page.click('.modal .toggle')
            assert page.locator('.modal input[type=time]').input_value() == '17:00' and page.locator('button[aria-label="Uhrzeit entfernen"]').is_visible()
            page.click('button[aria-label="Uhrzeit entfernen"]'); assert page.locator('.modal input[type=time]').input_value() == '' and not page.locator('button[aria-label="Uhrzeit entfernen"]').is_visible()
            page.click('.modal button:has-text("Speichern")'); page.wait_for_timeout(300)
            assert [r for r in tables['items'].values() if r['title'] == 'Zweites Todo'][0]['due_has_time'] is False
            assert 'Morgen' in page.locator('.item:has-text("Zweites Todo")').inner_text() and '17:00' not in page.locator('.item:has-text("Zweites Todo")').inner_text()
            page.locator('.item:has-text("Zweites Todo") .title').click(); page.wait_for_selector('.modal')
            assert page.locator('.modal input[type=checkbox]').count() == 0
            assert not page.locator('.modal textarea[placeholder*="Was wurde gemacht"]').is_visible()
            btn = page.locator('.modal .btn-done'); assert 'on' not in (btn.get_attribute('class') or '').split()
            btn.click()
            assert 'on' in btn.get_attribute('class').split()
            assert page.locator('.modal textarea[placeholder*="Was wurde gemacht"]').is_visible()
            assert [r for r in tables['items'].values() if r['title'] == 'Zweites Todo'][0]['done'] is not True, 'darf erst bei Speichern persistieren'
            page.fill('.modal textarea[placeholder*="Was wurde gemacht"]', 'erledigt am Montag')
            page.click('.modal button:has-text("Speichern")'); page.wait_for_timeout(300)
            row = [r for r in tables['items'].values() if r['title'] == 'Zweites Todo'][0]
            assert row['done'] is True and row['done_note'] == 'erledigt am Montag', row
            # Wiederholung: wöchentliches Todo mit Fälligkeit bleibt beim Erledigen offen, Fälligkeit rückt 7 Tage vor
            page.locator('.item:has-text("Drittes Todo") .title').click(); page.wait_for_selector('.modal')
            assert not page.locator('.modal input[type=date]').is_visible()  # Fällig am liegt im eingeklappten Bereich
            page.click('.modal .toggle')
            page.fill('.modal input[type=date]', '2026-12-10')
            page.select_option('.modal select[aria-label="Wiederholung"]', 'weekly')
            page.click('.modal .btn-done'); page.click('.modal button:has-text("Speichern")'); page.wait_for_timeout(300)
            rec = [r for r in tables['items'].values() if r['title'] == 'Drittes Todo'][0]
            assert rec['done'] is False and rec['recur'] == 'weekly' and rec['due_at'].startswith('2026-12-17'), rec
            # Enter im Titel speichert und schliesst
            page.locator('.item:has-text("Drittes Todo") .title').click(); page.wait_for_selector('.modal textarea.title-input')
            page.fill('.modal textarea.title-input', 'Drittes Todo B'); page.press('.modal textarea.title-input', 'Enter'); page.wait_for_timeout(300)
            assert page.locator('.overlay').count() == 0, 'Enter im Titel muss das Fenster schliessen'
            assert [r for r in tables['items'].values() if r['title'] == 'Drittes Todo B'], 'Enter im Titel muss speichern'
            page.locator('.item:has-text("Drittes Todo B") .title').click(); page.wait_for_selector('.modal textarea.title-input')
            page.fill('.modal textarea.title-input', 'Drittes Todo'); page.press('.modal textarea.title-input', 'Enter'); page.wait_for_timeout(300)
            assert page.locator('.overlay').count() == 0 and [r for r in tables['items'].values() if r['title'] == 'Drittes Todo']
            # Gruppen innerhalb des Projekts: anlegen, Eintrag zuordnen, filtern, umbenennen, löschen (Eintrag wird wieder allgemein)
            assert page.locator('.chip:has-text("Allgemein")').count() == 0  # noch keine Gruppe -> nur "+ Gruppe"
            page.click('button[title="Neue Gruppe anlegen"]'); page.wait_for_selector('.modal')
            page.fill('.modal input', 'Frontend'); page.click('.modal button:has-text("Anlegen")'); page.wait_for_timeout(200)
            assert page.locator('.chip:has-text("Allgemein")').count() == 1
            page.locator('.item:has-text("Erstes Todo") .title').click(); page.wait_for_selector('.modal')
            assert 'Dringend' in page.locator('.modal .toggle').inner_text(), 'Kurzfassung der eingeklappten Einstellungen'
            page.select_option('.modal select[aria-label="Gruppe"]', label='Frontend')
            page.click('.modal button:has-text("Speichern")'); page.wait_for_timeout(300)
            assert [r for r in tables['items'].values() if r['title'] == 'Erstes Todo'][0]['group_id'], 'group_id nicht gespeichert'
            assert page.locator('.item:has-text("Erstes Todo") .badge:has-text("Frontend")').count() == 1
            # Schnell erfassen: Gruppe ist direkt wählbar, nicht erst über den Editor nachträglich
            page.click('.fab'); page.wait_for_selector('.modal.sm textarea')
            assert page.locator('.modal.sm select[aria-label="Zuordnung"] option:checked').inner_text() == 'Alpha'  # im Projekt vorgewählt
            page.wait_for_selector('.modal.sm select[aria-label="Gruppe"]')
            page.select_option('.modal.sm select[aria-label="Gruppe"]', label='Frontend')
            page.fill('.modal.sm textarea', 'Viertes Todo'); page.keyboard.press('Enter'); page.wait_for_timeout(300)
            page.keyboard.press('Escape'); page.wait_for_timeout(100)
            frontend_id = [r for r in tables['items'].values() if r['title'] == 'Erstes Todo'][0]['group_id']
            viertes = [r for r in tables['items'].values() if r['title'] == 'Viertes Todo'][0]
            assert viertes['group_id'] == frontend_id, viertes
            assert page.locator('.item:has-text("Viertes Todo") .badge:has-text("Frontend")').count() == 1
            page.click('.group-chip:has-text("Frontend")'); page.wait_for_timeout(100)
            assert page.locator('.dropzone .item').count() == 2 and page.locator('.item:has-text("Erstes Todo")').count() == 1 and page.locator('.item:has-text("Viertes Todo")').count() == 1
            page.click('.chip:has-text("Allgemein")'); page.wait_for_timeout(100)
            assert page.locator('.item:has-text("Drittes Todo")').count() == 1 and page.locator('.item:has-text("Erstes Todo")').count() == 0
            page.click('.group-chip:has-text("Frontend")'); page.wait_for_timeout(100)
            page.click('.group-chip.active button[title="Gruppe umbenennen"]'); page.wait_for_selector('.modal')
            page.fill('.modal input', 'UI'); page.click('.modal button:has-text("Speichern")'); page.wait_for_timeout(200)
            assert page.locator('.group-chip:has-text("UI")').count() == 1
            page.click('.group-chip.active button[title="Gruppe löschen"]'); page.wait_for_selector('.modal:has-text("Bestätigen")')
            page.click('.modal button:has-text("Löschen")'); page.wait_for_timeout(300)
            assert page.locator('.chip:has-text("Allgemein")').count() == 0  # letzte Gruppe weg -> nur noch "+ Gruppe"
            assert [r for r in tables['items'].values() if r['title'] == 'Erstes Todo'][0]['group_id'] is None, 'Eintrag muss nach Gruppen-Löschung wieder allgemein sein'
            assert [r for r in tables['items'].values() if r['title'] == 'Viertes Todo'][0]['group_id'] is None, 'Eintrag muss nach Gruppen-Löschung wieder allgemein sein'
            # GitHub-Verknüpfung entfernen
            page.click('button[title="Projekt-Einstellungen"]'); page.wait_for_selector('.modal')
            page.fill('.modal input[placeholder="owner/repo"]', 'GiThomasHub/demo'); page.click('.modal button:has-text("Speichern")'); ptab(page, 'Links'); page.wait_for_selector('a:has-text("GiThomasHub/demo")')
            page.click('button[aria-label="GitHub-Verknüpfung entfernen"]'); page.wait_for_timeout(300)
            assert page.locator('a:has-text("GiThomasHub/demo")').count() == 0
            ptab(page, 'Inhalte')
            # Projekte: nicht verschiebbar by default, erst im Sortiermodus (Stift-Icon-Button)
            page.click('.nav a[data-href="#/projects"]'); page.wait_for_selector('.item:has-text("Alpha")')
            assert page.locator('.handle').count() == 0
            sel = page.locator('select[aria-label="Sortieren nach"]')
            assert sel.input_value() == 'open'  # Standard: meiste offene zuoberst
            assert sel.locator('option').all_inner_texts()[:3] == ['Anzahl offen', 'Alphabetisch', 'Projekt-Art (Symbol)']
            # Layout: Titel + «+ Projekt» in einer Zeile, Sortierung darunter rechts über der Liste; Stift nur bei «Manuell»
            h1b = page.locator('h1:has-text("Projekte")').bounding_box(); addb = page.locator('button:has-text("+ Projekt")').bounding_box()
            sortb = page.locator('.sortctl').bounding_box(); listb = page.locator('.dropzone[data-zone="projects"]').bounding_box()
            assert abs((h1b['y'] + h1b['height'] / 2) - (addb['y'] + addb['height'] / 2)) < 20, '+ Projekt auf Höhe des Titels'
            assert sortb['y'] > h1b['y'] + h1b['height'] and sortb['y'] + sortb['height'] <= listb['y'] + 1, 'Sortierung unter dem Titel, über der Liste'
            assert abs((sortb['x'] + sortb['width']) - (listb['x'] + listb['width'])) < 2, 'rechtsbündig'
            assert page.locator('.sortctl select').evaluate("el => getComputedStyle(el).borderTopWidth") == '0px'  # sieht anders aus als ein Selektor
            assert page.locator('button[title="Reihenfolge ändern"]').count() == 0 and page.locator('button[title="Sortieren"]').count() == 0
            sel.select_option('icon'); page.wait_for_selector('.item:has-text("Alpha")')
            assert page.evaluate("localStorage.getItem('ph:sort:projects')") == 'icon'
            assert page.locator('button[title="Reihenfolge ändern"]').count() == 0
            sel.select_option('manual'); page.wait_for_timeout(100)
            pen = page.locator('button[title="Reihenfolge ändern"]'); assert pen.count() == 1
            assert pen.bounding_box()['x'] + pen.bounding_box()['width'] <= page.locator('.sortctl').bounding_box()['x'] + 1, 'Stift links der Auswahl'
            assert page.locator('.handle').count() == 0
            pen.click(); page.wait_for_timeout(100)
            assert page.locator('.handle').count() == 1
            page.click('button[title="Sortieren beenden"]'); page.wait_for_timeout(100)
            assert page.locator('.handle').count() == 0
            sel.select_option('open'); page.wait_for_timeout(100)
            assert page.locator('button[title="Reihenfolge ändern"]').count() == 0
            # Planung: Tage untereinander (scrollbar), keine Todo-Liste, kein Drag and Drop
            page.click('.nav a[data-href="#/planner"]'); page.wait_for_selector('.planner')
            assert page.locator('.daycol').count() == 7
            assert page.locator('.handle').count() == 0 and page.locator('[data-zone]').count() == 0
            assert page.locator('h3:has-text("Ohne Datum")').count() == 0
            cols = [c.bounding_box() for c in page.locator('.daycol').all()]
            assert all(abs(c['x'] - cols[0]['x']) < 1 and abs(c['width'] - cols[0]['width']) < 1 for c in cols), 'Tage müssen untereinander stehen'
            assert all(cols[i]['y'] < cols[i + 1]['y'] for i in range(len(cols) - 1))
            page.click('button:has-text("Mehr Tage anzeigen")'); assert page.locator('.daycol').count() == 14
            page.click('button:has-text("Weniger anzeigen")'); assert page.locator('.daycol').count() == 7
            # Zuteilung zu einem Tag nur über die Detailkarte (Fällig am)
            page.click('.nav a[data-href="#/overview"]'); page.wait_for_selector('h1:has-text("Übersicht")')
            page.locator('.item:has-text("Erstes Todo") .title').click(); page.wait_for_selector('.modal textarea.title-input')
            page.click('.modal .toggle'); page.fill('.modal input[type=date]', datetime.date.today().isoformat())
            page.click('.modal button:has-text("Speichern")'); page.wait_for_timeout(300)
            page.click('.nav a[data-href="#/planner"]'); page.wait_for_selector('.planner')
            assert page.locator('.daycol.today .item:has-text("Erstes Todo")').count() == 1
            # Projekt-Symbol ändern
            page.click('.nav a[data-href="#/projects"]'); page.click('a:has-text("Alpha")'); page.click('button[title="Projekt-Einstellungen"]')
            page.click('.icon-picker button:has-text("Zuhause")'); page.click('.modal button:has-text("Speichern")'); page.wait_for_selector('.picon[data-icon="home"]')
            assert [r for r in tables['projects'].values()][0]['icon'] == 'home'
            # Aktueller Stand: speichern sperrt das Feld und hält das Datum fest, Bearbeiten öffnet es wieder
            ptab(page, 'Stand')
            card = page.locator('.card:has(h3:has-text("Aktueller Stand"))')
            assert 'Noch kein Stand' in card.inner_text()
            # Kopfzeile: nur Stift-Symbol (kein Text), Titel und Symbol auf einer Höhe, kein überflüssiger Abstand oben
            page.wait_for_timeout(500)  # Neuzeichnen nach dem Sync abwarten
            hb3 = card.locator('h3').bounding_box(); bb3 = card.locator('button[aria-label="Bearbeiten"]').bounding_box(); cbx = card.bounding_box()
            assert card.locator('button[aria-label="Bearbeiten"]').inner_text().strip() == ''
            assert abs((hb3['y'] + hb3['height'] / 2) - (bb3['y'] + bb3['height'] / 2)) < 3 and hb3['y'] - cbx['y'] < 18 and bb3['y'] - cbx['y'] < 16, (hb3, bb3, cbx)
            page.emulate_media(color_scheme='dark'); card.screenshot(path='/tmp/ph-stand.png'); page.emulate_media(color_scheme='light')
            card.locator('button[aria-label="Bearbeiten"]').click()
            note = page.locator('textarea[aria-label="Aktueller Stand"]')
            note.fill('Backend fertig\nNächster Schritt: Tests'); page.wait_for_timeout(100)
            page.click('.card:has(textarea[aria-label="Aktueller Stand"]) button:has-text("Speichern")'); page.wait_for_timeout(300)
            assert page.locator('textarea[aria-label="Aktueller Stand"]').count() == 0
            today = datetime.date.today().strftime('%d.%m.%Y')
            assert 'Backend fertig' in card.inner_text() and f'Gespeichert am {today}' in card.inner_text(), card.inner_text()
            proj = [r for r in tables['projects'].values()][0]
            assert proj['progress_note'] == 'Backend fertig\nNächster Schritt: Tests' and proj['progress_note_at'], proj
            card.locator('button[aria-label="Bearbeiten"]').click()
            assert page.locator('textarea[aria-label="Aktueller Stand"]').input_value().startswith('Backend fertig')
            page.fill('textarea[aria-label="Aktueller Stand"]', 'verworfen'); page.click('.card button:has-text("Abbrechen")'); page.wait_for_timeout(100)
            assert 'Backend fertig' in card.inner_text() and 'verworfen' not in card.inner_text()
            page.click('.nav a[data-href="#/projects"]'); page.wait_for_selector('.note-line')
            assert today in page.locator('.note-line').inner_text() and 'Backend fertig' in page.locator('.note-line').inner_text()
            # Projektseite: Tabs statt Ein- und Ausblenden
            page.click('.item a:has-text("Alpha")'); page.wait_for_selector('h1:has-text("Alpha")')
            top = page.locator('.tabs[aria-label="Projektbereiche"] [role=tab]')
            assert top.all_inner_texts() == ['Inhalte', 'Links', 'Stand', 'Timeline', 'Code'] and page.locator('.show-row').count() == 0
            # «Inhalte» merkt sich den Untertab
            ptab(page, 'Inhalte'); page.click('.tabs [role=tab]:has-text("Notizen")'); ptab(page, 'Links')
            assert page.locator('.tabs[aria-label="Inhalte"]').count() == 0 and page.locator('button:text-is("+ Link")').count() == 1 and page.locator('input[type=url]').count() == 0
            ptab(page, 'Inhalte'); assert page.locator('.tabs[aria-label="Inhalte"] [role=tab][aria-selected=true]').inner_text().startswith('Notizen')
            page.click('.tabs [role=tab]:has-text("Checkliste")')
            ptab(page, 'Stand'); page.wait_for_selector('h3:has-text("Aktueller Stand")')
            card = page.locator('.card:has(h3:has-text("Aktueller Stand"))')
            cb, hb2 = card.bounding_box(), page.locator('h3:has-text("Aktueller Stand")').bounding_box()
            assert hb2['y'] - cb['y'] < 24, ('Abstand oben im Stand-Feld zu gross', cb, hb2)
            page.emulate_media(color_scheme='dark'); page.screenshot(path='/tmp/ph-tab-stand.png'); page.emulate_media(color_scheme='light')
            # «Leeren»: Abbrechen behält den Text, Bestätigen löscht ihn samt Datum
            old = [r for r in tables['projects'].values()][0]['progress_note']
            card.locator('button:text-is("Leeren")').click(); page.click('.modal button:has-text("Abbrechen")')
            assert 'Backend fertig' in card.inner_text()
            card.locator('button:text-is("Leeren")').click(); page.click('.modal button.danger'); page.wait_for_selector('text=Noch kein Stand')
            proj = [r for r in tables['projects'].values()][0]
            assert proj['progress_note'] == '' and proj['progress_note_at'] is None and card.locator('button:text-is("Leeren")').count() == 0, proj
            card.locator('button[aria-label="Bearbeiten"]').click(); assert page.locator('textarea[aria-label="Aktueller Stand"]').input_value() == ''
            page.fill('textarea[aria-label="Aktueller Stand"]', old); page.click('.card button:has-text("Speichern")'); page.wait_for_selector('button:text-is("Leeren")')
            # Timeline: Ziel + Subziel anlegen, Todo zuordnen
            ptab(page, 'Timeline'); page.wait_for_selector('.card.timeline')
            page.click('.timeline button:has-text("+ Ziel")')
            page.fill('.modal input[maxlength="200"]', 'Beta'); page.fill('.modal input[type=date]', '2027-01-15')
            page.click('.modal button.primary:has-text("Speichern")'); page.wait_for_selector('.tl-title:has-text("Beta")')
            page.click('.tl-title:has-text("Beta")'); page.click('.modal button:has-text("+ Subziel")')
            page.fill('.modal input[maxlength="200"]', 'Doku'); page.fill('.modal input[type=date]', '2027-01-10')
            page.click('.modal button.primary:has-text("Speichern")'); page.wait_for_selector('.tl-l1 .tl-title:has-text("Doku")')
            page.locator('.timeline label:has-text("Subziele") input').uncheck(); page.wait_for_timeout(300)
            assert page.locator('.tl-l1').count() == 0 and 'Subziel' in page.locator('.timeline').inner_text()
            page.locator('.timeline label:has-text("Subziele") input').check(); page.wait_for_selector('.tl-l1')
            ptab(page, 'Inhalte'); page.locator('.item:has-text("Erstes Todo") .title').click(); page.wait_for_selector('.modal')
            page.select_option('.modal select[aria-label="Ziel"]', label='– Doku'); page.click('.modal button.primary:has-text("Speichern")'); page.wait_for_timeout(400)
            doku = [g for g in tables['project_goals'].values() if g['title'] == 'Doku'][0]
            assert [r for r in tables['items'].values() if r['title'] == 'Erstes Todo'][0]['goal_id'] == doku['id']
            assert page.locator('.item:has-text("Erstes Todo") .badge:has-text("Doku")').count() == 1
            ptab(page, 'Timeline'); assert page.locator('.timeline progress').count() == 2 and '0/1 Todos' in page.locator('.timeline').inner_text()
            page.locator('.tl-item:has-text("Doku") .tl-dot').click(); page.wait_for_timeout(300)
            assert doku['done'] is True or tables['project_goals'][doku['id']]['done'] is True
            page.emulate_media(color_scheme='dark'); page.locator('.card.timeline').screenshot(path='/tmp/ph-timeline.png'); page.emulate_media(color_scheme='light')
            assert len(tables['project_goals']) == 2, tables['project_goals']
            # Code-Snippets: anlegen, kopieren, bearbeiten, löschen
            ptab(page, 'Code'); page.wait_for_selector('.card.snippets')
            ctx.grant_permissions(['clipboard-read', 'clipboard-write'])
            code = 'git switch main && git pull\n  supabase functions deploy github-sync'
            page.click('button:has-text("+ Snippet")'); page.fill('.snippet-form .snippet-name', 'Deploy'); page.fill('.snippet-form textarea.mono', code + '\n\n'); page.fill('.snippet-form textarea.snippet-note', 'Nach jedem Merge in supabase/functions/')
            page.click('.snippet-form button:has-text("Speichern")')
            page.wait_for_selector('.snippet pre')
            page.click('button[aria-label="Kopieren: Deploy"]'); page.wait_for_selector('.toast:has-text("Kopiert")')
            assert page.evaluate('navigator.clipboard.readText()') == code
            # Beschreibung steht über dem Kasten, im Kasten Beschriftung, Kopieren und Code; Erklärung hinter ⓘ
            assert page.locator('.snippet-box .snippet-title').count() == 0 and page.locator('.snippet-lang').first.inner_text() == 'bash'
            note = page.locator('.snippet-info'); info = page.locator('button[aria-label="Erklärung: Deploy"]')
            assert not note.is_visible(); info.click(); assert note.is_visible() and info.get_attribute('aria-expanded') == 'true'
            page.click('button:has-text("+ Snippet")'); page.fill('.snippet-form textarea.mono', '<img src=x onerror=alert(1)>')
            page.click('.snippet-form button:has-text("Speichern")')
            page.wait_for_selector('.snippet >> nth=1')
            assert page.locator('.snippets img').count() == 0, 'Code wird als Text gezeigt'
            page.click('button[aria-label="Bearbeiten: Deploy"]'); page.fill('.snippet-form .snippet-name', 'Deploy Sync')
            page.click('.snippet-form button:has-text("Speichern")'); page.wait_for_selector('.snippet-title:text-is("Deploy Sync")')
            page.wait_for_timeout(600); page.emulate_media(color_scheme='dark'); page.locator('.card.snippets').screenshot(path='/tmp/ph-snippets.png'); page.emulate_media(color_scheme='light')
            # Das zweite Snippet hat keine Beschreibung: zugeklappt steht die erste Codezeile da
            assert page.locator('.snippet-title.untitled').inner_text() == '<img src=x onerror=alert(1)>'
            page.click('button[aria-label="Löschen: Snippet"]'); page.click('.modal button.danger'); page.wait_for_selector('.snippet >> nth=1', state='detached')
            page.wait_for_timeout(400)
            # Kategorien: anlegen, sortieren, zuordnen, zuklappen, alle einblenden
            page.click('.snippets button:text-is("Kategorien")')
            for name in ['Allgemein', 'Initialisierung']:
                page.fill('.cat-new', name); page.press('.cat-new', 'Enter')
            page.click('button[aria-label="Nach oben: Initialisierung"]')
            page.click('.cat-manager button:has-text("Speichern")'); page.wait_for_selector('.cat-toggle >> nth=2')
            names = lambda: [t.split(' (')[0] for t in page.locator('.cat-toggle').all_inner_texts()]
            assert names() == ['Initialisierung', 'Allgemein', 'Ohne Kategorie'], names()
            rest = page.locator('.cat-toggle:has-text("Ohne Kategorie")')
            if rest.get_attribute('aria-expanded') == 'false': rest.click()
            if not page.locator('button[aria-label="Bearbeiten: Deploy Sync"]').is_visible(): page.click('.snippet-toggle:has-text("Deploy Sync")')
            page.click('button[aria-label="Bearbeiten: Deploy Sync"]'); page.select_option('.snippet-form select', label='Allgemein')
            page.click('.snippet-form button:has-text("Speichern")'); page.wait_for_selector('.cat-toggle:has-text("Allgemein (1)")')
            page.click('button:has-text("+ Snippet")'); page.select_option('.snippet-form select', '+new'); page.fill('.snippet-newcat', 'Datenbank')
            page.fill('.snippet-form textarea.mono', 'select 1;'); page.click('.snippet-form button:has-text("Speichern")')
            page.wait_for_selector('.cat-toggle:has-text("Datenbank (1)")')
            switch = page.locator('input.snippet-all')
            switch.check(); assert page.locator('.snippet pre:visible').count() == 2
            switch.uncheck(); assert page.locator('.snippet pre:visible').count() == 0 and page.locator('.snippet-toggle:visible').count() == 0
            page.click('.cat-toggle:has-text("Allgemein")')
            assert page.locator('.snippet-toggle:visible').count() == 1 and page.locator('.snippet pre:visible').count() == 0, 'Snippets sind zugeklappt'
            assert not page.locator('button[aria-label="Bearbeiten: Deploy Sync"]').is_visible()
            page.click('.snippet-toggle:has-text("Deploy Sync")'); assert page.locator('.snippet pre:visible').count() == 1
            page.wait_for_timeout(600); page.locator('.card.snippets').screenshot(path='/tmp/ph-snippets-cats.png')
            page.wait_for_timeout(400)
            project = [r for r in tables['projects'].values()][0]
            assert [c['name'] for c in project['snippet_categories']] == ['Initialisierung', 'Allgemein', 'Datenbank'], project['snippet_categories']
            saved = [s for s in project['snippets'] if s['title']]
            assert [(s['title'], s['code']) for s in saved] == [('Deploy Sync', code)], saved
            page.click('button[title="Projekt-Einstellungen"]')
            page.locator('.modal label:has-text("Geheimes Projekt") input').check()
            page.click('.modal button:has-text("Speichern")'); page.wait_for_timeout(300)
            ptab(page, 'Inhalte'); assert page.locator('.item:has-text("Erstes Todo")').count() == 1  # im Projekt sichtbar
            page.click('.nav a[data-href="#/overview"]'); page.wait_for_selector('h1:has-text("Übersicht")')
            assert page.locator('.dropzone .item').count() == 0, 'geheime Todos nicht in der Übersicht'
            assert 'Alpha' not in page.locator('select[aria-label="Bereich"]').inner_text()
            page.click('.nav a[data-href="#/planner"]'); page.wait_for_selector('.planner')
            assert page.locator('.planner .item').count() == 0 and 'Alpha' not in page.locator('select[aria-label="Projekt"]').inner_text()
            page.click('.nav a[data-href="#/projects"]'); page.wait_for_selector('.item:has-text("Alpha")')
            assert 'geheim' in page.locator('.item:has-text("Alpha")').inner_text() and page.locator('.note-line').count() == 0
            page.click('.item a:has-text("Alpha")'); page.wait_for_selector('button[title="Projekt-Einstellungen"]'); page.click('button[title="Projekt-Einstellungen"]')
            page.locator('.modal label:has-text("Geheimes Projekt") input').uncheck()
            page.click('.modal button:has-text("Speichern")'); page.wait_for_timeout(300)
            page.click('.nav a[data-href="#/overview"]'); page.wait_for_selector('h1:has-text("Übersicht")')
            assert page.locator('.dropzone .item').count() > 0 and 'Alpha' in page.locator('select[aria-label="Bereich"]').inner_text()
            # Projekt archivieren (statt löschen): verschwindet aus Liste, Übersicht und Planung; wiederherstellbar
            page.click('.nav a[data-href="#/projects"]'); page.click('.item a:has-text("Alpha")'); page.wait_for_selector('button[title="Projekt-Einstellungen"]'); page.click('button[title="Projekt-Einstellungen"]')
            assert page.locator('.modal button:has-text("Projekt löschen")').count() == 1
            page.click('.modal button:has-text("Projekt archivieren")'); page.click('button.primary:has-text("Archivieren")'); page.wait_for_selector('h1:has-text("Projekte")')
            assert page.locator('.dropzone .item:has-text("Alpha")').count() == 0 and page.locator('details.archive summary').inner_text() == 'Archiviert (1)'
            assert [r for r in tables['projects'].values()][0]['status'] == 'archived'
            page.click('.nav a[data-href="#/overview"]'); page.wait_for_selector('h1:has-text("Übersicht")')
            assert page.locator('.dropzone .item').count() == 0 and 'Alpha' not in page.locator('select[aria-label="Bereich"]').inner_text()
            page.click('.nav a[data-href="#/projects"]'); page.click('details.archive summary')
            page.click('details.archive a:has-text("Alpha")'); page.wait_for_selector('.badge:has-text("archiviert")')  # im Projekt weiter lesbar
            page.click('button[title="Projekt-Einstellungen"]'); page.click('.modal button:has-text("Wiederherstellen")'); page.wait_for_timeout(300)
            assert page.locator('.badge:has-text("archiviert")').count() == 0 and [r for r in tables['projects'].values()][0]['status'] == 'active'
            page.click('.nav a[data-href="#/overview"]'); page.wait_for_selector('h1:has-text("Übersicht")'); assert page.locator('.dropzone .item').count() > 0
            # Übersicht: «Todos»/«Notizen» als Tabs (wie im Projekt), Pfeiltasten wechseln und behalten den Fokus
            otl = page.locator('.tabs.m3[aria-label="Übersichtsbereiche"]'); assert otl.locator('[role=tab]').count() == 2 and otl.locator('[role=tab][aria-selected=true]').inner_text() == 'Todos'
            page.evaluate('document.activeElement.blur()'); page.emulate_media(color_scheme='dark'); page.screenshot(path='/tmp/ph-overview-tabs.png'); page.emulate_media(color_scheme='light')
            otl.locator('[role=tab][aria-selected=true]').focus(); page.keyboard.press('ArrowRight'); page.wait_for_timeout(100)
            assert otl.locator('[role=tab][aria-selected=true]').inner_text() == 'Notizen' and page.locator('h1').first.inner_text() == 'Notizen' and page.evaluate("document.activeElement.getAttribute('role')") == 'tab'
            page.keyboard.press('ArrowLeft'); page.wait_for_timeout(100); assert page.locator('h1').first.inner_text() == 'Übersicht'
            page.evaluate('document.activeElement.blur()')
            # Übersicht über Titel-Link
            page.click('.nav a[data-href="#/overview"]'); page.wait_for_selector('h1:has-text("Übersicht")')
            # Sortierung: je Tabelle rechtsbündig über der Tabelle auf Höhe der Überschrift (nicht mehr im Kopf)
            assert page.locator('h1 ~ .row select[aria-label^="Sortieren nach"]').count() == 0
            sel = page.locator('select[aria-label="Sortieren nach (Ohne Datum)"]')
            assert sel.input_value() == 'project'  # Standard
            assert sel.locator('option').all_inner_texts() == ['Projekt', 'Alphabetisch', 'Neuste zuerst', 'Älteste zuerst', 'Manuell']
            assert page.locator('select[aria-label="Sortieren nach (Heute)"] option').all_inner_texts()[-1] == 'Fälligkeit'
            head = page.locator('.section-head:has(h2:has-text("Ohne Datum"))'); hb = head.bounding_box(); h2b = head.locator('h2').bounding_box(); sb2 = sel.bounding_box()
            cardb = head.locator('xpath=following-sibling::div[1]').bounding_box()
            assert sb2['x'] > h2b['x'] + h2b['width'] and abs((sb2['x'] + sb2['width']) - (hb['x'] + hb['width'])) < 2, 'rechtsbündig'
            assert sb2['y'] + sb2['height'] <= cardb['y'] + 1 and abs((sb2['y'] + sb2['height'] / 2) - (h2b['y'] + h2b['height'] / 2)) < 20, 'oberhalb der Tabelle, auf Höhe der Überschrift'
            n_before = page.locator('.dropzone .item').count()
            for mode in ['alpha', 'created_desc', 'created_asc', 'project']:
                sel.select_option(mode); page.wait_for_timeout(100)
                assert page.locator('.dropzone .item').count() == n_before, mode
            sel.select_option('alpha'); page.wait_for_timeout(100)
            assert page.evaluate("localStorage.getItem('ph:sort:overview:none')") == 'alpha'
            assert page.locator('select[aria-label="Sortieren nach (Heute)"]').input_value() == 'project'  # je Tabelle eigene Wahl
            page.locator('select[aria-label="Sortieren nach (Ohne Datum)"]').select_option('project')
            assert page.locator('button[title="Reihenfolge ändern"]').count() == 0 and page.locator('button[title="Sortieren"]').count() == 0
            page.locator('select[aria-label="Sortieren nach (Ohne Datum)"]').select_option('manual'); page.wait_for_timeout(100)
            assert page.locator('.section-head:has(h2:has-text("Ohne Datum")) button[title="Reihenfolge ändern"]').count() == 1
            page.locator('select[aria-label="Sortieren nach (Ohne Datum)"]').select_option('project')
            # Kopieren je Tabelle, links neben der Sortierung (nicht mehr im Seitenkopf)
            sec = page.locator('.section-head:has(h2:has-text("Heute"))')
            cp = sec.locator('button[aria-label="Heute kopieren"]'); assert cp.count() == 1 and page.locator('button[title="Todos kopieren"]').count() == 0
            assert cp.bounding_box()['x'] + cp.bounding_box()['width'] <= sec.locator('.sortctl').bounding_box()['x'] + 1
            cp.click(); page.wait_for_selector('.modal textarea'); assert 'Erstes Todo' in page.locator('.modal textarea').input_value()
            page.keyboard.press('Escape'); page.wait_for_timeout(100)
            # Geöffnete Sortierliste hat dieselbe abgerundete Form wie die Pille (Chrome/Edge)
            page.emulate_media(color_scheme='dark'); sec.locator('.sortctl select').click(); page.wait_for_timeout(200)
            rad = sec.locator('.sortctl select').evaluate("el => parseFloat(getComputedStyle(el, '::picker(select)').borderTopLeftRadius)")
            assert rad >= 12, rad
            # Popup bündig mit der Pille (rechter Rand), nicht über den Seitenrand hinaus
            pill = sec.locator('.sortctl').bounding_box(); ob = sec.locator('.sortctl select').evaluate("el => { const r = [...el.options].at(-1).getBoundingClientRect(); return {x: r.x, width: r.width}; }")
            assert ob['x'] >= 0 and ob['width'] < 330 and ob['x'] + ob['width'] <= pill['x'] + pill['width'] + 1 and ob['x'] + ob['width'] >= pill['x'] + pill['width'] - 12, ('Popup rechtsbündig', ob, pill)
            page.screenshot(path='/tmp/ph-sortpopup.png'); page.keyboard.press('Escape'); page.emulate_media(color_scheme='light'); page.wait_for_timeout(100)
            assert page.locator('h2:has-text("Heute")').count() == 1
            # Abhaken: Zeile bleibt kurz stehen und verschwindet dann ohne weiteren Klick
            row = page.locator('.item:has-text("Viertes Todo")')
            row.locator('input.check').check(); page.wait_for_timeout(300)
            assert row.count() == 1, 'darf nicht sofort verschwinden'
            page.wait_for_timeout(1500)
            assert row.count() == 0, 'muss ohne weiteren Klick verschwinden'
            # Persistenz an den (Mock-)Server
            page.wait_for_timeout(500)
            assert len(tables['items']) == 5 and len(tables['projects']) == 1 and len(tables['project_groups']) == 1, {k: len(v) for k, v in tables.items()}
            todo = [r for r in tables['items'].values() if r['title'] == 'Erstes Todo'][0]
            assert todo['due_at'] and todo['priority'] == 2
            # Hub: Startseite; geheime Projekte bleiben draussen
            page.click('.nav a[data-href="#/projects"]'); page.click('.item:has-text("Alpha") a'); page.wait_for_selector('h1:has-text("Alpha")')
            page.click('button[title="Projekt-Einstellungen"]'); page.locator('.modal label:has-text("Geheimes Projekt") input').check()
            page.click('.modal button:has-text("Speichern")'); page.wait_for_timeout(300)
            page.goto('http://localhost:8765/index.html#/'); page.wait_for_selector('h1:has-text("Hub")')
            assert page.locator('.nav a.active').inner_text().strip() == 'Hub'
            assert 'Alpha' not in page.locator('.hub-grid').inner_text() and 'Erstes Todo' not in page.locator('.hub-grid').inner_text(), page.locator('.hub-grid').inner_text()
            assert page.locator('.hub-recent').count() == 0, 'geheimes Projekt nicht unter «Zuletzt»'
            # Projekt öffentlich machen: erscheint mit Karte, Ziel und in «Zuletzt»
            page.click('.nav a[data-href="#/projects"]'); page.click('.item:has-text("Alpha") a'); page.wait_for_selector('h1:has-text("Alpha")')
            page.click('button[title="Projekt-Einstellungen"]'); page.locator('.modal label:has-text("Geheimes Projekt") input').uncheck()
            page.click('.modal button:has-text("Speichern")'); page.wait_for_timeout(300)
            page.click('.brand'); page.wait_for_selector('h1:has-text("Hub")')
            assert page.locator('.hub-project:has-text("Alpha")').count() == 1 and 'Ziel:' in page.locator('.hub-project:has-text("Alpha")').inner_text()
            assert page.locator('.hub-recent .chip:has-text("Alpha")').count() == 1
            assert 'Beta' in page.locator('[data-tile="goals"]').inner_text() and 'Doku' not in page.locator('[data-tile="goals"]').inner_text()
            assert page.locator('.week-day').count() == 7 and page.locator('.week-day.today').count() == 1
            page.screenshot(path='/tmp/ph-hub.png')
            # Favoriten: Stern setzt das Projekt in eine eigene Tabelle (nur dort) und im Hub/in der Auswahl nach vorn
            page.click('.nav a[data-href="#/projects"]'); page.wait_for_selector('h1:has-text("Projekte")')
            assert page.locator('.fav-title').count() == 0
            page.click('button[aria-label="Als Favorit markieren: Alpha"]'); page.wait_for_selector('[data-zone="favorites"] .item:has-text("Alpha")')
            assert page.locator('.item:has-text("Alpha")').count() == 1
            assert [r for r in tables['projects'].values() if r['name'] == 'Alpha'][0]['is_favorite'] is True
            page.screenshot(path='/tmp/ph-fav.png')
            page.click('[data-zone="favorites"] a:has-text("Alpha")'); page.wait_for_selector('h1:has-text("Alpha")')
            assert page.locator('.fav-btn.on').count() == 1
            page.click('.brand'); page.wait_for_selector('h1:has-text("Hub")'); assert page.locator('.hub-project .fav-mark').count() == 1
            # Schnellbuttons: Vorrang vor dem Text, Uhrzeit bleibt; bei Notizen inaktiv; nach «weiter» zurückgesetzt
            page.click('.fab'); q = page.locator('.modal.sm textarea'); q.fill('Datumstest heute 17:30')
            assert page.locator('.quick-days .active').get_attribute('data-day') == '0'
            assert '★ Alpha' in page.locator('.modal.sm select[aria-label="Zuordnung"]').inner_text()
            page.click('.quick-days [data-day="2"]'); assert page.locator('.quick-days .active').get_attribute('data-day') == '2'
            page.screenshot(path='/tmp/ph-quickday.png')
            page.click('.modal.sm button:has-text("Erfassen + weiter")'); page.wait_for_timeout(300)
            assert page.locator('.quick-days .active').count() == 0
            q.fill('Idee /notiz'); assert page.locator('.quick-days .chip:disabled').count() == 3
            page.keyboard.press('Escape'); page.wait_for_timeout(200)
            dt = [r for r in tables['items'].values() if r['title'] == 'Datumstest'][0]
            exp = page.evaluate("(() => { const d = new Date(); d.setDate(d.getDate() + 2); d.setHours(17, 30, 0, 0); return d.toISOString(); })()")
            assert dt['due_at'][:16] == exp[:16] and dt['due_has_time'] is True, dt
            page.click('.brand'); page.wait_for_selector('h1:has-text("Hub")')
            # Kachel ausblenden, bleibt nach Neuladen
            page.click('.hub-config summary'); page.locator('.hub-config label:has-text("Diese Woche") input').uncheck(); page.wait_for_timeout(200)
            assert page.locator('.week-strip').count() == 0
            page.reload(); page.wait_for_selector('h1:has-text("Hub")'); assert page.locator('.week-strip').count() == 0
            page.click('.hub-config summary'); page.locator('.hub-config label:has-text("Diese Woche") input').check(); page.wait_for_selector('.week-strip')
            # Mehr-Menü
            assert page.locator('#more-menu').is_hidden()
            page.click('.more-btn'); assert page.locator('#more-menu a').count() == 2 and page.locator('#more-menu a:has-text("GitHub")').is_visible()
            page.keyboard.press('Escape'); assert page.locator('#more-menu').is_hidden()
            page.click('.more-btn'); page.click('#more-menu a:has-text("Einstellungen")'); page.wait_for_selector('h1:has-text("Einstellungen")')
            assert page.locator('#more-menu').is_hidden() and page.locator('.more-btn.active').count() == 1
            # GitHub: Facts, Filter, Grundraster als Todos, PR-Todo mit Link; Hintergrundabgleich höchstens alle 30 Minuten
            alpha = [r for r in tables['projects'].values() if r['name'] == 'Alpha'][0]
            tables['projects'][alpha['id']] = {**alpha, 'github_repo': 'o/app', 'show_links': True, 'server_ts': ts(), 'updated_at': '2099-01-01T00:00:00Z'}
            facts = {'readme': True, 'claude_md': False, 'gitignore': True, 'ci': True, 'dependabot': False, 'env_committed': False, 'python': True, 'pyproject': True, 'uv': False, 'requirements': True, 'setup_sh': False}
            repo0 = {'private': True, 'description': 'Test-App', 'hidden': False, 'archived': False, 'open_issues': 0, 'draft_prs': 0, 'ci_status': None, 'ci_url': None}
            tables['github_repos'] = {'1': {**repo0, 'full_name': 'o/app', 'pushed_at': ts(), 'language': 'Python', 'open_prs': 2, 'draft_prs': 1, 'open_issues': 3, 'ci_status': 'failure', 'ci_url': 'javascript:alert(1)', 'facts': facts},
                                      '2': {**repo0, 'full_name': 'o/alt', 'pushed_at': '2025-01-01T00:00:00Z', 'language': 'HTML', 'open_prs': 0, 'facts': None}}
            tables['user_secrets'] = {'x': {'id': 'x', 'name': 'github_token'}}
            tables['items']['pr1'] = {'id': '00000000-0000-4000-8000-00000000e001', 'kind': 'todo', 'title': 'PR app#7 prüfen: Neu', 'project_id': alpha['id'], 'github_pr': 'o/app#7', 'due_at': page.evaluate("(() => { const d = new Date(); d.setHours(0,0,0,0); return d.toISOString(); })()"), 'due_has_time': False, 'done': False, 'priority': 0, 'tags': [], 'sort_key': 'a1', 'deleted_at': None, 'updated_at': '2099-01-01T00:00:00Z', 'server_ts': ts()}
            page.evaluate("localStorage.removeItem('ph:github:last')"); page.reload(); page.wait_for_timeout(1200)
            assert len(gh_calls) == 1 and gh_calls[0]['today'].endswith('Z'), gh_calls
            page.reload(); page.wait_for_timeout(800); assert len(gh_calls) == 1, 'Hintergrundabgleich zu häufig'
            page.click('.more-btn'); page.click('#more-menu a:has-text("GitHub")'); page.wait_for_selector('.item:has-text("o/app")')
            app_row = page.locator('main .item:has-text("o/app")')
            assert '2 offene PRs (1 Draft)' in app_row.inner_text() and '3 Issues' in app_row.inner_text()
            assert app_row.locator('a:has-text("CI rot")').get_attribute('href') == 'https://github.com/o/app/actions'  # nur GitHub-Adressen
            page.click('.chip:has-text("Braucht Aufmerksamkeit (1)")'); assert page.locator('main .list > .item').count() == 1
            page.click('.chip:has-text("Lange inaktiv (1)")'); assert 'o/alt' in page.locator('main .list').inner_text()
            page.click('.chip:has-text("Alle (2)")'); page.click('.repo-grid summary')
            assert page.locator('.repo-grid .grid-head').all_inner_texts() == ['Allgemein', 'Code', 'Python']
            # Sortieren: Standard offene PRs, alphabetisch, von Hand (gespeichert in github_repos.sort_key)
            names = lambda: [x.inner_text() for x in page.locator('.repo-item > .grow > a').all()]
            sort = page.locator('main .sortctl select')
            assert sort.input_value() == 'prs' and names() == ['o/app', 'o/alt'], names()
            sort.select_option('alpha'); assert names() == ['o/alt', 'o/app'], names()
            sort.select_option('manual'); page.click('button[aria-label="Reihenfolge ändern"]')
            h_, target = page.locator('.repo-item').nth(1).locator('.handle').bounding_box(), page.locator('.repo-item').nth(0).bounding_box()
            page.mouse.move(h_['x'] + 4, h_['y'] + 4); page.mouse.down(); page.mouse.move(target['x'] + 40, target['y'] + 5, steps=6); page.mouse.up(); page.wait_for_timeout(500)
            assert names() == ['o/alt', 'o/app'] and all(r.get('sort_key') for r in tables['github_repos'].values()), (names(), tables['github_repos'])
            page.click('button[aria-label="Sortieren beenden"]'); sort.select_option('prs')
            assert 'pip/venv' in page.locator('.repo-grid').inner_text() and page.locator('.grid-miss').count() == 6, page.locator('.repo-grid').inner_text()
            page.screenshot(path='/tmp/ph-github.png')
            page.click('.repo-grid button'); page.wait_for_timeout(600)
            assert len([r for r in tables['items'].values() if str(r['title']).startswith('app: ')]) == 6
            page.wait_for_selector('.repo-grid button'); page.click('.repo-grid button'); page.wait_for_timeout(400)
            assert len([r for r in tables['items'].values() if str(r['title']).startswith('app: ')]) == 6, 'Todos doppelt'
            page.click('a:has-text("→ Alpha")'); page.wait_for_selector('h1:has-text("Alpha")')
            ptab(page, 'Links'); info = page.locator('.repo-info')  # GitHub-Angaben: zu, erst nach Aufklappen sichtbar
            assert info.get_attribute('open') is None and not info.locator('a:has-text("2 offene PRs")').is_visible()
            info.locator('summary').click(); page.wait_for_timeout(200)
            t = info.inner_text(); assert all(x in t for x in ('.env.example', '· Python', 'privat', '2 offene PRs (1 Draft)', 'CI rot', 'Python', 'Letzter Push', 'Grundraster', 'pip/venv')) and info.locator('.grid-miss').count() == 6, t
            page.screenshot(path='/tmp/ph-repoinfo.png')
            page.click('button:text-is("+ Link")'); page.wait_for_timeout(200); page.click('button:text-is("Abbrechen")'); page.wait_for_timeout(200)
            assert page.locator('.repo-info').get_attribute('open') is not None, 'bleibt beim Neuzeichnen offen'
            ptab(page, 'Inhalte'); assert page.locator('.item:has-text("PR app#7") a:has-text("PR öffnen")').get_attribute('href') == 'https://github.com/o/app/pull/7'
            page.screenshot(path='/tmp/ph-prtodo.png')
            for k in [k for k, r in tables['items'].items() if str(r['title']).startswith('app: ')]: tables['items'][k] = {**tables['items'][k], 'deleted_at': '2099-01-01T00:00:00Z', 'updated_at': '2099-01-01T00:00:00Z', 'server_ts': ts()}
            # Hub: PR-Schalter blendet PR-Todos aus und merkt sich das
            page.click('.brand'); page.wait_for_selector('[data-tile="today"] .switch')  # nicht der Schalter der Projektansicht
            today = page.locator('[data-tile="today"]')
            assert today.locator('.item:has-text("PR app#7")').count() == 1 and page.locator('.switch').is_checked()
            page.locator('.switch').click(); assert today.locator('.item:has-text("PR app#7")').count() == 0
            page.reload(); page.wait_for_selector('.switch'); assert not page.locator('.switch').is_checked() and today.locator('.item:has-text("PR app#7")').count() == 0
            page.wait_for_timeout(800)  # erst den Abgleich nach dem Laden abwarten, sonst verliert der Schalter den Fokus
            page.locator('.switch').press('Enter'); assert today.locator('.item:has-text("PR app#7")').count() == 1
            # Schnelle Notiz: Entwurf übersteht Neuzeichnen, Strg+Enter speichert als private Notiz
            page.fill('.hub-note', 'Kurz notiert\nzweite Zeile'); page.locator('.hub-note').blur()
            page.locator('.switch').click(); page.locator('.switch').click()
            assert page.locator('.hub-note').input_value() == 'Kurz notiert\nzweite Zeile'
            page.locator('.hub-note').press('Control+Enter'); page.wait_for_selector('[data-tile="note"] .item:has-text("Kurz notiert")')
            assert page.locator('.hub-note').input_value() == ''
            n = [r for r in tables['items'].values() if r['title'] == 'Kurz notiert'][0]
            assert n['kind'] == 'note' and n['body'] == 'zweite Zeile' and n['project_id'] is None, n
            page.fill('.hub-note', 'Per Taste'); page.click('[data-tile="note"] button:has-text("Notiz speichern")'); page.wait_for_selector('[data-tile="note"] .item:has-text("Per Taste")')
            page.screenshot(path='/tmp/ph-hub-neu.png', full_page=True)
            # Sync-Hinweis: blitzt beim Löschen nicht auf, erscheint aber bei Serverfehlern
            page.evaluate("window.__seen = false; new MutationObserver(() => { const b = document.querySelector('.hub-sync'); if (b && !b.hidden) window.__seen = true; }).observe(document.body, {subtree: true, childList: true, attributes: true}); 0")
            page.locator('[data-tile="note"] .item:has-text("Per Taste") .del').click(); page.wait_for_timeout(800)
            assert page.evaluate('window.__seen') is False, 'Sync-Hinweis blitzt auf'
            fail = lambda route, request: route.fulfill(status=503, body='') if request.method == 'POST' else route.fallback()
            ctx.route(f'{SB}/rest/v1/items**', fail)
            page.locator('[data-tile="note"] .item:has-text("Kurz notiert") .del').click(); page.wait_for_selector('.hub-sync:not([hidden]):has-text("noch nicht übertragen")')
            ctx.unroute(f'{SB}/rest/v1/items**', fail)
            page.click('.hub-sync button'); page.wait_for_selector('.hub-sync', state='hidden')
            errors[:] = [e for e in errors if '503 (Service Unavailable)' not in e]  # oben absichtlich ausgelöst
            page.click('.nav a[data-href="#/overview"]')
            # PR-Schalter in Übersicht, Planung und Projekt: eine gemeinsame Einstellung
            pr = lambda: page.locator('main .item:has-text("PR app#7")').count()
            alpha = [k for k, v in tables['projects'].items() if v['name'] == 'Alpha'][0]
            page.evaluate("location.hash = '#/overview'"); page.click('main [role=tab]:has-text("Todos")'); page.wait_for_timeout(600)
            assert pr() == 1; page.locator('main .pr-switch').click(); assert pr() == 0 and page.locator('main .pr-switch').evaluate('e => e === document.activeElement')
            for route in ('#/planner', f'#/project/{alpha}', '#/hub'):
                page.evaluate(f"location.hash = '{route}'"); page.wait_for_selector('main .pr-switch'); page.wait_for_timeout(300)
                assert pr() == 0 and not page.locator('main .pr-switch').is_checked(), route
            page.evaluate("location.hash = '#/planner'"); page.wait_for_selector('.daycol.today'); page.locator('main .pr-switch').click(); assert pr() == 1
            assert page.locator('.daycol.today').evaluate("e => getComputedStyle(e).boxShadow") == 'none'
            # Mobil-Layout
            page.set_viewport_size({'width': 390, 'height': 800}); page.wait_for_timeout(200)
            nav_box = page.locator('nav.nav').bounding_box()
            assert nav_box['y'] > 600
            fab_box = page.locator('.fab').bounding_box()
            assert fab_box['y'] + fab_box['height'] <= nav_box['y'] + 1, 'FAB überlappt die mobile Navigation'
            assert fab_box['width'] > fab_box['height'], 'FAB mobil ebenfalls rechteckig'
            assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'), 'Horizontales Scrollen auf Mobil'
            page.screenshot(path='/tmp/ph-mobile.png')
            page.set_viewport_size({'width': 1200, 'height': 900}); page.click('.nav a[data-href="#/overview"]'); page.screenshot(path='/tmp/ph-desktop.png')
            # Claude: Link pro Todo mit Symbol, Todo mit vorbelegtem Prompt in Claude öffnen, ohne Inhalt bei geheimen Projekten
            al = [r for r in tables['projects'].values() if r['name'] == 'Alpha'][0]; secret0 = al.get('is_secret', False)
            def set_alpha(**kw):
                cur = tables['projects'][al['id']]; tables['projects'][al['id']] = {**cur, **kw, 'updated_at': f"2099-01-01T00:00:{clock[0] % 60:02d}Z", 'server_ts': ts()}
                page.reload(); page.wait_for_timeout(700)
            page.evaluate(f"location.hash = '#/project/{al['id']}'"); set_alpha(github_repo='o/app', is_secret=False)
            page.evaluate("window.__o = []; window.open = (u) => { window.__o.push(u); return null; }; 0")
            page.locator('.item:has-text("Erstes Todo") .title').first.click(); page.wait_for_selector('.modal')
            page.click('.modal button:has-text("In Claude öffnen")')
            u = page.evaluate('window.__o[0]'); assert u.startswith('https://claude.ai/new?q=Repository%3A%20https%3A%2F%2Fgithub.com%2Fo%2Fapp') and 'Erstes%20Todo' in u, u
            page.click('.modal button:has-text("In Claude Code öffnen")')
            u = page.evaluate('window.__o[1]'); assert u.startswith('https://claude.ai/code?repositories=o%2Fapp&prompt=') and 'Erstes%20Todo' in u, u
            page.click('.modal .toggle'); page.fill('.link-edit input[type=url]', 'javascript:alert(1)'); page.click('.modal button.primary:has-text("Speichern")'); page.wait_for_timeout(200)
            assert page.locator('.modal').count() == 1, 'ungültiger Link darf nicht gespeichert werden'
            page.fill('.link-edit input[type=url]', 'https://claude.ai/chat/abc'); page.locator('.link-edit').scroll_into_view_if_needed(); page.screenshot(path='/tmp/ph-claude.png')
            page.click('.modal button.primary:has-text("Speichern")'); page.wait_for_selector('.link-badge:has-text("Claude-Chat")')
            assert [r for r in tables['items'].values() if r['title'] == 'Erstes Todo'][0]['links'] == [{'url': 'https://claude.ai/chat/abc', 'title': ''}]
            page.screenshot(path='/tmp/ph-claude2.png')
            # Links-Karte: Eingabe erst auf Knopfdruck, Entwurf übersteht das Neuzeichnen, danach wieder zu
            ptab(page, 'Links'); add = page.locator('main button:text-is("+ Link")'); assert page.locator('main input[type=url]').count() == 0
            add.click(); page.wait_for_timeout(200); assert page.locator('main input[type=url]').evaluate('e => e === document.activeElement')
            page.fill('main input[type=url]', 'https://example.ch/doku'); page.fill('main input[aria-label="Link-Titel"]', 'Doku')
            page.click('main button:text-is("Hinzufügen")'); page.wait_for_selector('main a:text-is("Doku")')
            assert page.locator('main input[type=url]').count() == 0 and add.count() == 1
            add.click(); page.click('main button:text-is("Abbrechen")'); assert page.locator('main input[type=url]').count() == 0
            ptab(page, 'Inhalte')
            # Todo-Bearbeitung: «Erledigt» ist ein normaler Button mittig in der Knopfzeile, schmal darüber
            page.locator('.item:has-text("Erstes Todo") .title').first.click(); page.wait_for_selector('.modal .btn-done')
            box = lambda sel: page.locator(sel).bounding_box()
            d, x, sv, md = box('.modal .btn-done'), box('.modal button.danger'), box('.modal button.primary:text-is("Speichern")'), box('.modal')
            assert d['width'] < 160 and abs(d['y'] - sv['y']) < 2 and abs(d['y'] - x['y']) < 2 and abs(d['x'] + d['width'] / 2 - md['x'] - md['width'] / 2) < 8, (d, x, sv, md)
            page.screenshot(path='/tmp/ph-editor-wide.png')
            for w in (390, 320):
                page.set_viewport_size({'width': w, 'height': 800}); page.wait_for_timeout(200)
                d, sv, md = box('.modal .btn-done'), box('.modal button.primary:text-is("Speichern")'), box('.modal')
                c, x = box('.modal button:text-is("Abbrechen")'), box('.modal button.danger')
                assert d['width'] < 160 and d['y'] < sv['y'] and abs(c['y'] - sv['y']) < 2 and (abs(x['y'] - sv['y']) < 2 if w == 390 else x['y'] > sv['y']) and sv['x'] + sv['width'] <= md['x'] + md['width'], (w, d, x, c, sv, md)
                page.screenshot(path=f'/tmp/ph-editor-{w}.png')
            page.set_viewport_size({'width': 1200, 'height': 900}); page.keyboard.press('Escape')
            set_alpha(is_secret=True); page.evaluate("window.__o = []; window.open = (u) => { window.__o.push(u); return null; }; 0")
            page.locator('.item:has-text("Erstes Todo") .title').first.click(); page.click('.modal button:has-text("In Claude öffnen")')
            assert page.evaluate('window.__o[0]') == 'https://claude.ai/new?q=Repository%3A%20https%3A%2F%2Fgithub.com%2Fo%2Fapp%0A%0A'
            page.click('.modal button:has-text("In Claude Code öffnen")')
            assert page.evaluate('window.__o[1]') == 'https://claude.ai/code?repositories=o%2Fapp'
            page.keyboard.press('Escape'); ptab(page, 'Links'); assert page.locator('main button:has-text("Repo in Claude öffnen")').count() == 1 and page.locator('main button:has-text("Repo in Claude Code öffnen")').count() == 1
            set_alpha(is_secret=secret0, github_repo=al.get('github_repo'))
            # Handy: drei Erfassen-Buttons, Detailkarte vollständig sichtbar und ohne seitliches Scrollen
            mob = b.new_context(viewport={'width': 320, 'height': 568}, is_mobile=True, has_touch=True, service_workers='block')
            mob.route(f'{SB}/**', handle)
            mob.route('**/config.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=TEST_CONFIG))
            m = mob.new_page(); m.on('pageerror', lambda e: errors.append(str(e)))
            m.add_init_script(f"localStorage.setItem('ph.session', JSON.stringify({{access_token:'{jwt()}',refresh_token:'r',expires_at:Date.now()+3600000,user:{{id:'00000000-0000-4000-8000-0000000000a1',email:'t@example.ch'}}}}))")
            m.goto('http://localhost:8765/index.html#/overview'); m.wait_for_selector('.fab')
            # Handy: Hub und Mehr-Menü nach oben aufklappend, vollständig im Bild
            # lange Namen/Notizen dürfen die Seite nicht verbreitern (sonst zoomt das Handy heraus)
            import copy
            base = list(tables['projects'].values())[0]; pid = '00000000-0000-4000-8000-00000000f001'
            tables['projects'][pid] = {**copy.deepcopy(base), 'id': pid, 'name': 'Ein sehr langes Projekt mit Wort' + 'x' * 60, 'progress_note': 'Notiz ohne Umbruch ' + 'y' * 120 + ' und noch mehr Text danach', 'sort_key': 'zz',
                                     'show_snippets': True, 'snippet_categories': [{'id': 'c1', 'name': 'Deployment'}], 'snippets': [{'id': 's1', 'category': 'c1', 'title': 'Edge Function nach dem Merge deployen', 'code': 'git switch main && git pull\nsupabase functions deploy github-sync', 'info': 'Nur nötig, wenn sich etwas unter supabase/functions/ geändert hat.'},
                                                                    {'id': 's2', 'title': 'Lang ' + 't' * 80, 'code': 'echo ' + 'q' * 200}]}
            td = copy.deepcopy([r for r in tables['items'].values() if r['title'] == 'Erstes Todo'][0])
            tables['items']['00000000-0000-4000-8000-00000000f002'] = {**td, 'id': '00000000-0000-4000-8000-00000000f002', 'project_id': pid, 'title': 'Lang ' + 'z' * 90, 'done': False}
            # Laufende Angaben: Workflows, Alerts, Schutz von main, Branches
            gh_key = [k for k, r in tables['github_repos'].items() if r['full_name'] == 'o/app'][0]
            app_repo = tables['github_repos'][gh_key]
            live = {'protection': 'protected', 'branches': {'n': 3, 'more': False}, 'oldest_pr': '2026-01-01T00:00:00Z', 'alerts': {'state': 'ok', 'total': 2, 'critical': 0, 'high': 1, 'more': False},
                    'workflows': [{'name': 'CI', 'status': 'success', 'deploy': False, 'url': 'https://github.com/o/app/actions/runs/1'}, {'name': 'Deploy (GitHub Pages)', 'status': 'failure', 'deploy': True, 'url': 'javascript:alert(1)'}]}
            tables['github_repos'][gh_key] = {**app_repo, 'default_branch': 'main', 'facts': {**app_repo['facts'], 'live': live}}
            m.goto('http://localhost:8765/index.html#/hub'); m.wait_for_selector('h1:has-text("Hub")')
            m.locator('.more-btn').tap(); m.wait_for_selector('#more-menu a:has-text("GitHub")')
            mb = m.locator('#more-menu').bounding_box(); vp = m.viewport_size
            assert mb['x'] >= 0 and mb['x'] + mb['width'] <= vp['width'] and mb['y'] >= 0, mb
            assert m.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'), ('Hub scrollt seitlich', m.evaluate('document.documentElement.scrollWidth'), m.evaluate('[...document.querySelectorAll("main *")].filter(e=>e.getBoundingClientRect().right>window.innerWidth+1).slice(0,6).map(e=>e.className||e.tagName)'))
            # innerWidth wächst beim Herauszoomen mit: darum gegen die Gerätebreite und den Zoomfaktor prüfen
            zoom = m.evaluate('[window.innerWidth, window.visualViewport.scale]'); assert zoom[0] == vp['width'] and abs(zoom[1] - 1) < 0.01, ('Hub ist herausgezoomt', zoom)
            m.screenshot(path='/tmp/ph-hub-mobile.png')
            assert m.evaluate("document.querySelector('.switch-label').getBoundingClientRect().height") >= 48 and m.locator('.hub-note').is_visible()
            m.locator('#more-menu a:has-text("GitHub")').tap(); m.wait_for_selector('h1:has-text("GitHub")'); assert m.locator('#more-menu').is_hidden()
            # GitHub am Handy: eine Spalte, Aktionen unter den Angaben, Projektlink als Button
            m.wait_for_selector('.repo-item'); assert m.locator('.repo-item a.btn-project').count() >= 1
            for it in m.locator('.repo-item').all():
                g = it.locator(':scope > .grow').bounding_box(); a = it.locator('.repo-actions').bounding_box()
                assert a['y'] >= g['y'] + g['height'] - 1 and abs(a['x'] - g['x']) < 2, (g, a)
                e = it.locator('.repo-actions .icon-btn').bounding_box(); assert e['x'] + e['width'] <= vp['width'], ('Ausblenden nicht sichtbar', e)
            assert m.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
            m.screenshot(path='/tmp/ph-gh-mobile.png')
            row = m.locator('.repo-item:has-text("o/app")')
            txt = row.inner_text(); assert all(x in txt for x in ('Deploy rot', '2 Alerts (1 hoch)', 'main geschützt', '3 weitere Branches', 'Ältester PR seit', 'Pflichtpunkte offen')), txt
            assert row.locator('a:has-text("Deploy rot")').get_attribute('href') == 'https://github.com/o/app/actions'  # nur GitHub-Adressen
            row.locator('summary').tap(); grid = row.locator('.repo-grid').inner_text()
            assert all(x in grid for x in ('Workflows', 'Deploy (GitHub Pages)', 'main geschützt (Ruleset mit PR-Pflicht)', 'Keine hohen Dependabot-Alerts')), grid
            assert m.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
            row.screenshot(path='/tmp/ph-gh-live.png'); row.locator('summary').tap()
            m.goto(f'http://localhost:8765/index.html#/project/{pid}'); m.wait_for_selector('.tabs[aria-label="Projektbereiche"]')
            bar = m.locator('.tabs[aria-label="Projektbereiche"]')
            assert bar.evaluate('e => e.scrollWidth <= e.clientWidth'), 'alle fünf Tabs passen auf 320 px'
            assert m.locator('.tabs[aria-label="Inhalte"]').evaluate('e => e.scrollWidth <= e.clientWidth'), 'untere Reihe passt auf 320 px'
            m.screenshot(path='/tmp/ph-project-mobile.png'); bar.locator('[role=tab]:has-text("Code")').tap(); m.wait_for_selector('.cat-toggle >> nth=1')
            assert m.locator('.snippet-toggle:visible').count() == 0, 'Kategorien anfangs zugeklappt'
            assert m.locator('.snippet pre:visible').count() == 0, 'am Handy anfangs zugeklappt'
            m.locator('input.snippet-all').tap(); m.wait_for_selector('.snippet pre >> nth=0')
            m.wait_for_timeout(1500); assert m.evaluate('window.innerWidth') == 320, ('Projektseite ist breiter als das Handy', m.evaluate('window.innerWidth'))
            bb = m.locator('button[aria-label^="Kopieren:"]').first.bounding_box(); assert bb['x'] + bb['width'] <= 320, ('Kopieren nicht sichtbar', bb)
            m.wait_for_timeout(2000); m.locator('button[aria-label^="Erklärung:"]').tap(); m.locator('.card.snippets').scroll_into_view_if_needed(); m.locator('.card.snippets').screenshot(path='/tmp/ph-snippets-mobile.png')
            m.locator('.snippets button:text-is("Kategorien")').tap(); m.locator('.cat-new').fill('Eine sehr lange Kategorie ' + 'k' * 30); m.locator('.cat-manager button:text-is("Hinzufügen")').tap(); m.wait_for_timeout(300)
            assert m.evaluate('window.innerWidth') == 320, 'Kategorien passen aufs Handy'
            m.locator('.card.snippets').screenshot(path='/tmp/ph-snippets-manage.png'); m.locator('.cat-manager button:has-text("Abbrechen")').tap()
            m.locator('button:has-text("+ Snippet")').tap(); m.wait_for_selector('.snippet-form textarea.mono'); m.wait_for_timeout(300)
            assert m.evaluate('window.innerWidth') == 320, 'Formular passt aufs Handy'
            m.locator('.card.snippets').screenshot(path='/tmp/ph-snippets-form.png'); m.locator('.snippet-form button:has-text("Abbrechen")').tap()
            m.goto('http://localhost:8765/index.html#/overview'); m.wait_for_selector('.fab')
            m.locator('.fab').tap(); q = m.locator('.modal.sm textarea'); q.tap()
            q.fill('Handy eins'); m.locator('button:has-text("Erfassen + weiter")').tap(); m.wait_for_timeout(300)
            assert q.input_value() == '' and m.evaluate("document.activeElement.classList.contains('quick-input')"), 'Maske und Fokus müssen bleiben'
            q.fill('Handy zwei'); m.locator('.quick-actions button:text-is("Erfassen")').tap(); m.wait_for_timeout(300)
            assert m.locator('.overlay').count() == 0
            long_title = 'Handy drei mit einem sehr langen Titel, der über mehrere Zeilen umbrechen muss ' + 'x' * 80
            m.locator('.fab').tap(); m.locator('.modal.sm textarea').fill(long_title); m.locator('button:has-text("Erfassen + öffnen")').tap()
            m.wait_for_selector('.modal textarea.title-input'); m.wait_for_timeout(300)
            assert m.locator('.overlay').count() == 1
            t = m.locator('textarea.title-input')
            assert t.input_value() == long_title and t.bounding_box()['height'] > 70, t.bounding_box()
            size = m.evaluate("(() => { const d = document.querySelector('.modal'); return [d.scrollWidth, d.clientWidth, d.getBoundingClientRect().top]; })()")
            assert size[0] <= size[1] and size[2] >= 0, size
            m.screenshot(path='/tmp/ph-editor.png')
            m.evaluate("document.querySelector('.modal').scrollTop = 9999")
            assert m.locator('.modal-head button').bounding_box()['y'] >= 0, 'Schliessen bleibt erreichbar'
            m.locator('.modal-head button').tap()
            m.locator('.fab').tap(); m.screenshot(path='/tmp/ph-quick.png'); m.keyboard.press('Escape')
            m.locator('.nav a[data-href="#/projects"]').tap(); m.locator('button:has-text("+ Projekt")').tap(); m.screenshot(path='/tmp/ph-picker.png'); m.keyboard.press('Escape')
            m.screenshot(path='/tmp/ph-projects.png')
            # Lange Option («Neuste zuerst») sprengt auf dem Handy die Zeile nicht
            m.locator('a:has-text("Alpha")').first.tap(); m.wait_for_selector('.tabs.m3'); m.emulate_media(color_scheme='dark'); m.evaluate("document.querySelector('.tabs.m3').scrollIntoView({block: 'center'})"); m.wait_for_timeout(100); m.screenshot(path='/tmp/ph-tabs-mobile.png'); m.emulate_media(color_scheme='light')
            m.locator('.nav a[data-href="#/overview"]').tap(); m.wait_for_selector('select[aria-label="Sortieren nach (Ohne Datum)"]')
            for sel_el in m.locator('.sortctl select').all():
                sel_el.select_option('created_desc')
            m.wait_for_timeout(150)
            assert m.evaluate("[...document.querySelectorAll('body *:not(.nav):not(.nav *):not(.toast)')].filter(e => e.getBoundingClientRect().right > 321).length") == 0, ('Inhalt ragt über den Bildschirmrand', m.evaluate("[...document.querySelectorAll('body *:not(.nav):not(.nav *):not(.toast)')].filter(e => e.getBoundingClientRect().right > 321).slice(0, 5).map(e => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().left) + '-' + Math.round(e.getBoundingClientRect().right))"))
            for pb in m.locator('.sortctl').all():
                bb = pb.bounding_box(); assert bb['x'] >= 0 and bb['x'] + bb['width'] <= 320, bb
                assert pb.locator('select').evaluate("el => el.getBoundingClientRect().right <= el.parentElement.getBoundingClientRect().right + 1"), 'Text bleibt in der Pille'
            m.emulate_media(color_scheme='dark'); m.screenshot(path='/tmp/ph-mobile-sort.png', full_page=True); m.emulate_media(color_scheme='light')
            m.set_viewport_size({'width': 360, 'height': 300}); m.locator('.fab').tap()
            box = m.locator('button:has-text("Erfassen + weiter")').bounding_box()
            assert box['y'] >= 0 and box['y'] + box['height'] <= 300, ('Buttons müssen bei offener Tastatur sichtbar sein', box)
            m.screenshot(path='/tmp/ph-keyboard.png')
            mob.close()
            # KI
            # Hub-Connector: Schlüssel nur einmal sichtbar, an den Server geht nur der Hash; Zugang entziehbar
            page.click('.more-btn'); page.click('#more-menu a:has-text("Einstellungen")'); page.wait_for_selector('.connector')
            page.click('.connector button:has-text("Zugang erstellen")'); page.wait_for_selector('.modal input[aria-label="Schlüssel"]')
            key = page.locator('.modal input[aria-label="Schlüssel"]').input_value(); assert re.fullmatch(r'phub_[A-Za-z0-9_-]{43}', key), key
            assert page.locator('.modal input[aria-label="Adresse"]').input_value() == f'{SB}/functions/v1/mcp'
            import hashlib
            assert tables['mcp_tokens']['k1']['token_hash'] == hashlib.sha256(key.encode()).hexdigest() and key not in json.dumps(tables['mcp_tokens'])
            page.screenshot(path='/tmp/ph-connector.png')
            page.click('.modal button:has-text("Fertig")'); page.wait_for_selector('.connector .item:has-text("Claude")'); assert key not in page.content()
            page.locator('.connector').screenshot(path='/tmp/ph-connector2.png')
            page.click('.connector button:has-text("Entziehen")'); page.click('.modal button:has-text("Entziehen")'); page.wait_for_selector('.connector :text("Noch kein Zugang")')
            assert tables['mcp_tokens'] == {}
            page.click('.nav a[data-href="#/overview"]')
            page.click('.nav a[data-href="#/projects"]'); page.click('a:has-text("Alpha")'); page.click('.tabs [role=tab]:has-text("KI")')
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
