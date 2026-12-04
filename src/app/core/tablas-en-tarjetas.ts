/**
 * En pantallas angostas las tablas se leen como tarjetas: cada celda muestra a su izquierda el
 * nombre de su columna. Para eso cada <td> necesita saber su encabezado; aquí se copia el texto del
 * <th> correspondiente al atributo data-et, sin tocar las plantillas. Las tablas con la clase
 * `sin-tarjetas` se quedan como tabla.
 */
export function etiquetarTablasEnTarjetas(): void {
  if (typeof window === 'undefined' || typeof MutationObserver === 'undefined') return;
  const angosta = window.matchMedia('(max-width: 640px)');
  let pendiente = false;

  const etiquetar = (): void => {
    pendiente = false;
    if (!angosta.matches) return;
    for (const tabla of Array.from(document.querySelectorAll<HTMLTableElement>('table.tabla:not(.sin-tarjetas)'))) {
      const encabezados: string[] = [];
      const fila = tabla.tHead?.rows[tabla.tHead.rows.length - 1];
      for (const th of Array.from(fila?.cells ?? [])) {
        for (let i = 0; i < th.colSpan; i++) encabezados.push(th.textContent?.trim() ?? '');
      }
      const filas = [...Array.from(tabla.tBodies).flatMap((b) => Array.from(b.rows)), ...Array.from(tabla.tFoot?.rows ?? [])];
      for (const tr of filas) {
        let columna = 0;
        for (const td of Array.from(tr.cells)) {
          const et = td.colSpan > 1 ? '' : (encabezados[columna] ?? '');
          if (td.getAttribute('data-et') !== et) td.setAttribute('data-et', et);
          columna += td.colSpan;
        }
      }
    }
  };

  const programar = (): void => {
    if (pendiente) return;
    pendiente = true;
    requestAnimationFrame(etiquetar);
  };

  new MutationObserver(programar).observe(document.body, { childList: true, subtree: true, characterData: true });
  angosta.addEventListener('change', programar);
  programar();
}
