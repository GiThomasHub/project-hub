// todo.md erzeugen und Abhaken zurücklesen. Nur der Block zwischen den Markern gehört dem Hub.
export const BEGIN = '<!-- project-hub:begin -->';
export const END = '<!-- project-hub:end -->';

export const shortId = (uuid) => String(uuid).replace(/-/g, '').slice(0, 8);

const clean = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').replace(/<!--|-->/g, '').trim();

export function renderBlock(projectName, todos, nowIso) {
  const open = todos.filter((t) => !t.done && !t.deleted_at);
  const done = todos.filter((t) => t.done && !t.deleted_at).slice(0, 20);
  const line = (t, mark) => {
    const due = t.due_at ? ` (bis ${String(t.due_at).slice(0, 10)})` : '';
    return `- [${mark}] ${clean(t.title)}${due} <!-- id:${shortId(t.id)} -->`;
  };
  return [
    BEGIN,
    `## Todos – ${clean(projectName)}`,
    `<sub>Automatisch aus Project Hub, Stand ${nowIso.slice(0, 16).replace('T', ' ')} UTC. Abhaken ist erlaubt; Änderungen ausserhalb dieses Blocks bleiben unberührt.</sub>`,
    '',
    ...open.map((t) => line(t, ' ')),
    ...(done.length ? ['', '<details><summary>Erledigt</summary>', '', ...done.map((t) => line(t, 'x')), '', '</details>'] : []),
    END,
  ].join('\n');
}

// Ersetzt nur den Hub-Block; ohne Block wird er ans Ende gehängt. Rest bleibt byte-genau.
export function mergeIntoFile(existing, block) {
  const text = existing ?? '';
  const b = text.indexOf(BEGIN);
  const e = text.indexOf(END);
  if (b !== -1 && e !== -1 && e > b) return text.slice(0, b) + block + text.slice(e + END.length);
  const sep = text.length === 0 ? '' : text.endsWith('\n') ? '\n' : '\n\n';
  return text + sep + block + '\n';
}

// Liefert { shortId: done } für alle Zeilen mit Hub-ID im Block
export function parseChecks(fileText) {
  const out = {};
  const b = fileText.indexOf(BEGIN);
  const e = fileText.indexOf(END);
  if (b === -1 || e === -1 || e < b) return out;
  const block = fileText.slice(b, e);
  const re = /^\s*-\s*\[( |x|X)\].*<!--\s*id:([0-9a-f]{8})\s*-->\s*$/gm;
  let m;
  while ((m = re.exec(block))) out[m[2]] = m[1].toLowerCase() === 'x';
  return out;
}
