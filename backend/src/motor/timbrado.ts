/**
 * Qué pasa con el XML (CFDI) de un recibo cuando alguna percepción no se timbra.
 *
 * En el XML van solo las percepciones que se timbran, pero los descuentos se calcularon sobre todo
 * lo que se paga. Si a alguien con pensión alimenticia o préstamos se le deja fuera una percepción,
 * en el XML los descuentos pueden superar a las percepciones: sale negativo y el SAT lo rechaza.
 *
 * El reparto lo resuelve sin cambiar lo que se deposita: los descuentos que se cobraron de lo no
 * timbrado salen del XML junto con ese dinero. Solo actúa en los recibos cuyo XML sale negativo.
 */

/** Cómo se trata cada deducción al repartir. */
export type ClaseDeduccion =
  /** ISR, ISSEMYM y SCI: siempre van en el XML. */
  | 'legal'
  /** Pensión alimenticia: va sobre el neto, así que se reparte en la misma proporción que el ingreso. */
  | 'pension'
  /** Préstamos, caja de ahorro, cuotas sindicales, seguros: se le retienen para un tercero. */
  | 'tercero'
  /** Faltas, licencias sin goce y devoluciones: reducen el sueldo. */
  | 'reduccion';

export interface LineaTimbrado {
  conceptoId: number;
  clave: number;
  descripcion: string;
  naturaleza: 'P' | 'D';
  centavos: number;
  timbra: boolean;
  /** Solo para deducciones. */
  clase?: ClaseDeduccion;
}

export interface MovimientoTimbrado {
  conceptoId: number;
  clave: number;
  descripcion: string;
  centavos: number;
  clase: ClaseDeduccion;
}

export interface RepartoTimbrado {
  /** Lo que llega al banco. */
  deposito: number;
  /** Percepciones que no se timbran. */
  fuera: number;
  /** Neto del XML con las marcas como están. */
  xmlAntes: number;
  /** Neto del XML después del reparto (igual a xmlAntes si no hizo falta). */
  xmlDespues: number;
  /** Deducciones, o parte de ellas, que saldrían del XML. */
  movidos: MovimientoTimbrado[];
  /** El XML ya no queda negativo. */
  resuelto: boolean;
}

/** Cuentas por pagar o por cobrar a terceros: así empiezan sus partidas en el catálogo. */
const PARTIDA_TERCERO = /^(21|11)/;
const ES_PENSION = /PENSI[OÓ]N ALIMENT/i;

/** Clasifica una deducción. `partidasLegales`: las partidas de ISR, ISSEMYM y SCI de esa nómina. */
export function claseDeduccion(
  concepto: { descripcion: string; partida: string | null; calculado: string | null },
  partidasLegales: ReadonlySet<string>,
): ClaseDeduccion {
  if (concepto.calculado || (concepto.partida && partidasLegales.has(concepto.partida))) return 'legal';
  if (ES_PENSION.test(concepto.descripcion)) return 'pension';
  if (concepto.partida && PARTIDA_TERCERO.test(concepto.partida)) return 'tercero';
  return 'reduccion';
}

/** Partidas de las deducciones que calcula el sistema (ISR, ISSEMYM, SCI): sus retroactivos también son legales. */
export function partidasLegales(conceptos: Iterable<{ naturaleza: string; partida: string | null; calculado: string | null }>): Set<string> {
  const partidas = new Set<string>();
  for (const c of conceptos) if (c.naturaleza === 'D' && c.calculado && c.partida) partidas.add(c.partida);
  return partidas;
}

const suma = (lineas: LineaTimbrado[], filtro: (l: LineaTimbrado) => boolean) =>
  lineas.filter(filtro).reduce((s, l) => s + l.centavos, 0);

/**
 * Calcula el neto del XML y, si sale negativo, qué deducciones tendrían que salir del XML para que
 * no lo sea. Orden: la pensión alimenticia en proporción a lo no timbrado; luego los descuentos de
 * terceros, del mayor al menor; al final las reducciones de sueldo. Nunca ISR, ISSEMYM ni SCI, y
 * nunca más de lo que suman las percepciones no timbradas. No cambia el depósito.
 */
export function repartirTimbrado(lineas: LineaTimbrado[]): RepartoTimbrado {
  const esP = (l: LineaTimbrado) => l.naturaleza === 'P';
  const percepciones = suma(lineas, esP);
  const deducciones = suma(lineas, (l) => !esP(l));
  const fuera = suma(lineas, (l) => esP(l) && !l.timbra);
  const deduccionesFuera = suma(lineas, (l) => !esP(l) && !l.timbra);
  const deposito = percepciones - deducciones;
  const xmlAntes = deposito - fuera + deduccionesFuera;

  const movidos: MovimientoTimbrado[] = [];
  let xml = xmlAntes;
  /** Lo no timbrado que todavía no tiene descuentos encima. */
  let cupo = fuera - deduccionesFuera;
  const mover = (l: LineaTimbrado, centavos: number) => {
    if (centavos <= 0) return;
    xml += centavos;
    cupo -= centavos;
    movidos.push({ conceptoId: l.conceptoId, clave: l.clave, descripcion: l.descripcion, centavos, clase: l.clase ?? 'reduccion' });
  };

  if (xml < 0 && cupo > 0) {
    const movibles = (clase: ClaseDeduccion) =>
      lineas.filter((l) => !esP(l) && l.timbra && l.centavos > 0 && l.clase === clase).sort((a, b) => b.centavos - a.centavos);

    // La pensión se calculó sobre el neto completo: la parte que corresponde a lo no timbrado sale con ello.
    const pensiones = movibles('pension');
    const totalPension = pensiones.reduce((s, l) => s + l.centavos, 0);
    const netoSinPension = deposito + totalPension;
    if (totalPension > 0 && netoSinPension > 0) {
      const proporcion = Math.min(1, cupo / netoSinPension);
      for (const l of pensiones) mover(l, Math.min(l.centavos, cupo, Math.round(l.centavos * proporcion)));
    }
    // Lo demás, solo lo necesario: líneas completas mientras quepan; la última, la parte que falte.
    for (const l of [...movibles('tercero'), ...movibles('reduccion')]) {
      if (xml >= 0 || cupo <= 0) break;
      mover(l, l.centavos <= cupo ? l.centavos : Math.min(cupo, -xml));
    }
  }
  return { deposito, fuera, xmlAntes, xmlDespues: xml, movidos, resuelto: xml >= 0 };
}
