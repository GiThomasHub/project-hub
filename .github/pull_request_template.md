## Was ändert sich?

## Wie getestet?
- [ ] `node --test test/*.test.mjs`
- [ ] `node --check` auf geänderten JS-Dateien
- [ ] RLS-Tests (falls Schema betroffen)

## Sicherheit
- [ ] Keine Secrets im Diff
- [ ] Neue Tabellen haben RLS und `revoke all … from anon`
