// Drag and Drop per Pointer-Events (Maus, Stift, Touch). Keine Inline-Styles: nur CSS-Klassen.
// Nutzung: sortable(container, { itemSelector, handleSelector, zoneSelector, onDrop })
// onDrop({ id, zone, before, after }) – before/after sind IDs der Nachbarn in der Zielzone.
export function enableDnd(root, { itemSelector = '[data-id]', handleSelector = '.handle', zoneSelector = '[data-zone]', onDrop }) {
  let drag = null;

  const clearMarks = () => {
    root.querySelectorAll('.drop-before,.drop-after').forEach((e) => e.classList.remove('drop-before', 'drop-after'));
    root.querySelectorAll('.drop-over').forEach((e) => e.classList.remove('drop-over'));
  };

  function locate(x, y) {
    const el = document.elementFromPoint(x, y);
    const zone = el?.closest(zoneSelector);
    if (!zone || !root.contains(zone)) return null;
    const items = [...zone.querySelectorAll(itemSelector)].filter((e) => e !== drag.el);
    let before = null; let after = null;
    for (const it of items) {
      const r = it.getBoundingClientRect();
      if (y < r.top + r.height / 2) { after = it; break; }
      before = it;
    }
    return { zone, before, after };
  }

  root.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest(handleSelector);
    if (!handle || !root.contains(handle) || e.button > 0) return;
    const el = handle.closest(itemSelector);
    if (!el) return;
    e.preventDefault();
    drag = { el, id: el.dataset.id, pointer: e.pointerId };
    el.classList.add('dragging');
    handle.setPointerCapture?.(e.pointerId);
  });

  root.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointer) return;
    clearMarks();
    const loc = locate(e.clientX, e.clientY);
    if (!loc) return;
    loc.zone.classList.add('drop-over');
    if (loc.after) loc.after.classList.add('drop-before');
    else if (loc.before) loc.before.classList.add('drop-after');
  });

  const finish = (e, cancelled) => {
    if (!drag || e.pointerId !== drag.pointer) return;
    const d = drag; drag = null;
    d.el.classList.remove('dragging');
    const loc = cancelled ? null : locate2(e, d);
    clearMarks();
    if (loc) onDrop({ id: d.id, zone: loc.zone.dataset.zone, before: loc.before?.dataset.id ?? null, after: loc.after?.dataset.id ?? null });
  };
  function locate2(e, d) { drag = d; const r = locate(e.clientX, e.clientY); drag = null; return r; }
  root.addEventListener('pointerup', (e) => finish(e, false));
  root.addEventListener('pointercancel', (e) => finish(e, true));
}
