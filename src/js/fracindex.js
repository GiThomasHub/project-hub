// Fractional Indexing für Drag and Drop: Schlüssel zwischen zwei Nachbarn, ohne andere Zeilen umzunummerieren.
// Reihenfolge = einfacher String-Vergleich (ASCII), nie localeCompare.
const D = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = D.length;

function midpoint(a, b) {
  let res = '';
  let i = 0;
  let upper = b;
  for (;;) {
    const da = i < a.length ? D.indexOf(a[i]) : 0;
    const db = upper !== null && i < upper.length ? D.indexOf(upper[i]) : BASE;
    if (upper !== null && da === db) { res += D[da]; i++; continue; }
    const mid = (da + db) >> 1;
    if (mid > da) return res + D[mid];
    res += D[da]; i++; upper = null; // db = da+1 → oben offen
  }
}

export function keyBetween(a, b) {
  if (a != null && b != null && !(a < b)) throw new Error(`keyBetween: ${a} muss kleiner als ${b} sein`);
  if (a == null && b == null) return 'U';
  const k = midpoint(a ?? '', b ?? null);
  return k;
}

// Schlüssel für Einfügen an Position index in einer bereits sortierten Liste
export function keyForIndex(sortedKeys, index) {
  const a = index > 0 ? sortedKeys[index - 1] : null;
  const b = index < sortedKeys.length ? sortedKeys[index] : null;
  if (a != null && b != null && a === b) return keyBetween(a, null); // Duplikat-Schlüssel (paralleles Einfügen): nach hinten ausweichen
  return keyBetween(a, b);
}
