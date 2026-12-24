// Quick-Add-Parser (Deutsch): "Steuern abgeben @privat #finanzen !! bis Freitag 17:00 ~30m"
import { addDays, startOfDay } from './util.js';

const WEEKDAYS = { sonntag: 0, montag: 1, dienstag: 2, mittwoch: 3, donnerstag: 4, freitag: 5, samstag: 6,
  so: 0, mo: 1, di: 2, mi: 3, do: 4, fr: 5, sa: 6 };

function extract(text, re, fn) {
  const m = re.exec(text);
  if (!m) return { text, hit: null };
  return { text: (text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length)), hit: fn(m) };
}

export function parseQuickAdd(input, now = new Date()) {
  let t = ` ${String(input ?? '').replace(/\s+/g, ' ')} `;
  const r = { kind: 'todo', title: '', project: null, tags: [], priority: 0, due: null, hasTime: false, estMinutes: null };

  let x = extract(t, /\s\/(notizen|notiz|note)(?=\s)/i, () => true);
  if (x.hit) { r.kind = 'note'; t = x.text; }
  x = extract(t, /^\s*notiz:\s*/i, () => true);
  if (x.hit) { r.kind = 'note'; t = ' ' + x.text; }

  x = extract(t, /\s@(?:"([^"]+)"|([^\s#!~]+))/, (m) => (m[1] || m[2]).trim());
  if (x.hit) { r.project = x.hit; t = x.text; }

  for (;;) {
    x = extract(t, /\s#([\p{L}\p{N}_-]+)/u, (m) => m[1].toLowerCase());
    if (!x.hit) break;
    if (!r.tags.includes(x.hit)) r.tags.push(x.hit);
    t = x.text;
  }
  x = extract(t, /\s(!!|!)(?=\s)/, (m) => (m[1] === '!!' ? 2 : 1));
  if (x.hit) { r.priority = x.hit; t = x.text; }

  x = extract(t, /\s~(?:(\d+)\s*h)?\s*(?:(\d+)\s*m(?:in)?)?(?=\s)/i, (m) => (m[1] || m[2] ? (+m[1] || 0) * 60 + (+m[2] || 0) : null));
  if (x.hit) { r.estMinutes = x.hit; t = x.text; }

  // Uhrzeit: "17:00", "17.30 Uhr", "um 17 Uhr"
  let time = null;
  x = extract(t, /\s(?:um\s+)?(\d{1,2})[:.](\d{2})(?:\s*uhr)?(?=\s)/i, (m) => [+m[1], +m[2]]);
  if (x.hit && x.hit[0] < 24 && x.hit[1] < 60) { time = x.hit; t = x.text; }
  else {
    x = extract(t, /\sum\s+(\d{1,2})\s*uhr(?=\s)/i, (m) => [+m[1], 0]);
    if (x.hit && x.hit[0] < 24) { time = x.hit; t = x.text; }
  }

  // Datum
  const today = startOfDay(now);
  let date = null;
  const lead = '(?:\\s(?:bis|am|ab|zum|für)(?=\\s))?';
  const tryDate = (re, fn) => {
    if (date) return;
    const y = extract(t, re, fn);
    if (y.hit) { date = y.hit; t = y.text; }
  };
  tryDate(new RegExp(`${lead}\\s(heute)(?=\\s)`, 'i'), () => today);
  tryDate(new RegExp(`${lead}\\s(übermorgen|uebermorgen)(?=\\s)`, 'i'), () => addDays(today, 2));
  tryDate(new RegExp(`${lead}\\s(morgen)(?=\\s)`, 'i'), () => addDays(today, 1));
  tryDate(new RegExp(`${lead}\\s(?:nächsten\\s+|naechsten\\s+)?(sonntag|montag|dienstag|mittwoch|donnerstag|freitag|samstag)(?=\\s)`, 'i'), (m) => {
    const wd = WEEKDAYS[m[1].toLowerCase()];
    let n = (wd - today.getDay() + 7) % 7;
    if (n === 0) n = 7;
    return addDays(today, n);
  });
  tryDate(new RegExp(`${lead}\\s(\\d{1,2})\\.(\\d{1,2})\\.(\\d{2,4})?(?=\\s)`), (m) => {
    const day = +m[1]; const mon = +m[2] - 1;
    let yr = m[3] ? +m[3] : today.getFullYear();
    if (yr < 100) yr += 2000;
    let d = new Date(yr, mon, day);
    if (d.getMonth() !== mon || d.getDate() !== day) return null; // z. B. 31.02.
    if (!m[3] && d < today) d = new Date(yr + 1, mon, day);
    return d;
  });
  tryDate(/\sin\s+(\d{1,3})\s+(tag|tage|tagen|woche|wochen)(?=\s)/i, (m) => addDays(today, +m[1] * (m[2].toLowerCase().startsWith('woche') ? 7 : 1)));

  if (date) {
    r.due = new Date(date);
    if (time) { r.due.setHours(time[0], time[1], 0, 0); r.hasTime = true; }
  } else if (time) { // nur Uhrzeit → heute (oder morgen, falls schon vorbei)
    const d = new Date(today); d.setHours(time[0], time[1], 0, 0);
    r.due = d < now ? addDays(d, 1) : d;
    r.hasTime = true;
  }
  if (r.kind === 'note') { r.due = null; r.hasTime = false; }
  r.title = t.replace(/\s+/g, ' ').trim();
  return r;
}

// Schnellbuttons Heute/Morgen/Übermorgen: 0, 1, 2 = Tage ab heute.
export const QUICK_DAYS = [[0, 'Heute'], [1, 'Morgen'], [2, 'Übermorgen']];

// Ein angetippter Tag hat Vorrang vor einem Datum im Text; die Uhrzeit aus dem Text bleibt. Notizen haben kein Datum.
export function withQuickDay(parsed, offset, now = new Date()) {
  if (offset === null || offset === undefined || parsed.kind === 'note') return parsed;
  const due = addDays(startOfDay(now), offset);
  if (parsed.hasTime && parsed.due) due.setHours(parsed.due.getHours(), parsed.due.getMinutes(), 0, 0);
  return { ...parsed, due };
}

// Welcher Schnellbutton passt zum erkannten Datum? (null = keiner)
export function quickDayOf(parsed, now = new Date()) {
  if (!parsed.due) return null;
  const n = Math.round((startOfDay(parsed.due) - startOfDay(now)) / 86400000);
  return QUICK_DAYS.some(([k]) => k === n) ? n : null;
}
