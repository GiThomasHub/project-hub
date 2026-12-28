// Datum und Uhrzeit in Schweizer Zeit (Edge Functions laufen in UTC).
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export function zurichParts(d) {
  const p = Object.fromEntries(fmt.formatToParts(new Date(d)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

// "2026-12-24", "17:30" -> UTC-Zeitpunkt; null bei ungültigem Datum (z. B. 31.02.)
export function zurichToIso(date, time = '00:00') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const naive = Date.parse(`${date}T${time}:00Z`);
  if (Number.isNaN(naive) || new Date(naive).toISOString().slice(0, 10) !== date) return null;
  // Verschiebung bestimmen; zweiter Durchgang für Zeitpunkte nahe der Zeitumstellung
  let t = naive;
  for (let i = 0; i < 2; i++) { const p = zurichParts(t); t = naive - (Date.parse(`${p.date}T${p.time}:00Z`) - t); }
  return new Date(t).toISOString();
}

export const addDaysTo = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
