import { type ClaseDeduccion, claseDeduccion, partidasLegales } from './timbrado';
import type { ConceptoMotor, LineaRecibo, TablasMotor } from './tipos';

/**
 * El pago de una quincena en dos disparos.
 *
 * A los mandos medios y superiores (del nivel `nivelMando` en adelante) se les paga todo en uno, y
 * con `mandosTodo` todo se timbra y todo grava. A los demás se les aplica, clave por clave, lo que
 * se haya marcado: en qué disparo va y, por separado, si grava ISR, si va en el XML y si cotiza al
 * ISSEMYM. Las cuatro marcas son independientes: mandar algo al segundo disparo no cambia impuestos.
 */
export interface MarcaClave {
  segundo: boolean;
  grava: boolean;
  timbra: boolean;
  cotiza: boolean;
}

export interface ConfigDisparos {
  nivelMando: number;
  mandosTodo: boolean;
  /** Por número de clave; solo percepciones. La que no está queda como el catálogo; las del tabulador en el primero y las demás en el segundo. */
  claves: Record<string, MarcaClave>;
  /** Descuentos que no van donde dice `dondeOmision`. */
  deducciones?: Record<string, DondeDescuento>;
  /** Descuentos que se enseñan juntos en una sola clave "Otros". Sin valor, las cuotas del sindicato. */
  agrupar?: number[];
  /** Número con que sale la clave "Otros" en el comprobante y en el XML. Sin valor, la 600. */
  claveOtros?: number;
}

export const NIVEL_MANDO = 24;

/** Dinero que se le regresa a la persona o que tiene su propia exención: no se grava por ser mando. */
const NO_ES_INGRESO = /DEVOLUCI|\bDEV\b|SUBSIDIO|VIATICOS|^ISR|AGUINALDO|PRIMA VACACIONAL|ANTIG|FINIQUITO|VACACIONES/i;

export const esMando = (nivel: number, config: Pick<ConfigDisparos, 'nivelMando'>) => nivel >= config.nivelMando;

/** Las tablas del cálculo para mandos y para los demás. No toca las originales. */
export function tablasConDisparos(tablas: TablasMotor, config: ConfigDisparos): { mandos: TablasMotor; operativos: TablasMotor } {
  const copia = (cambio: (c: ConceptoMotor) => ConceptoMotor, parametros = tablas.parametros): TablasMotor => {
    const conceptos = new Map([...tablas.conceptos].map(([id, c]) => [id, cambio({ ...c })]));
    const calculados: TablasMotor['calculados'] = {};
    for (const c of conceptos.values()) if (c.calculado) calculados[c.calculado] = c;
    return { ...tablas, parametros, conceptos, calculados };
  };
  return {
    mandos: copia((c) => {
      if (!config.mandosTodo || c.naturaleza !== 'P') return c;
      return { ...c, timbra: true, gravaIsr: c.gravaIsr || !NO_ES_INGRESO.test(c.descripcion) };
    }),
    operativos: copia(
      (c) => {
        const m = c.naturaleza === 'P' ? config.claves[c.clave] : undefined;
        if (!m) return c;
        return { ...c, gravaIsr: m.grava, timbra: m.timbra, factorIssemym: m.cotiza ? c.factorIssemym || 1 : 0 };
      },
      // Si algo no se timbra, sus descuentos salen del XML con él: el XML nunca queda negativo.
      Object.values(config.claves).some((m) => !m.timbra) ? { ...tablas.parametros, repartoTimbrado: 1 } : tablas.parametros,
    ),
  };
}

/** Las del tabulador: sueldo, compensación, gratificación y gratificación extraordinaria. Van en el primer disparo. */
export const CLAVES_TABULADOR = [1, 2, 11, 12, 17];
/** Cuotas del sindicato: en el segundo disparo y juntas en una sola clave. */
const CLAVES_SINDICATO = [561, 563, 564];
/** Número de la clave "Otros" mientras el administrador no ponga otro; la 599 ya es del D.I.F. */
export const CLAVE_OTROS = 600;
export const claveOtrosDe = (config: Pick<ConfigDisparos, 'claveOtros'>) => config.claveOtros ?? CLAVE_OTROS;

/** Dónde se cobra un descuento: en el 1, en el 2 o repartido según lo que le toca a cada disparo. */
export type DondeDescuento = 1 | 2 | 'repartir';

export const vaEnSegundo = (clave: number, config: ConfigDisparos) => config.claves[clave]?.segundo ?? !CLAVES_TABULADOR.includes(clave);

/** Las cuotas y la pensión siguen al dinero del que salen; el ISR va con el sueldo; lo demás, en el primero. */
export function dondeOmision(clave: number, clase: ClaseDeduccion, calculado: string | null): DondeDescuento {
  if (calculado === 'isr') return 1;
  if (clase === 'legal' && calculado) return 'repartir';
  if (clase === 'pension') return 'repartir';
  return CLAVES_SINDICATO.includes(clave) ? 2 : 1;
}

export const agrupadasDe = (config: ConfigDisparos) => config.agrupar ?? CLAVES_SINDICATO;

export interface LineaDisparo {
  clave: number;
  descripcion: string;
  naturaleza: 'P' | 'D';
  importe: number;
  /** Las claves que se juntaron en esta línea. */
  incluye?: number[];
}

export interface PagoEnDos {
  primero: number;
  segundo: number;
  /** El comprobante de cada disparo. Sin segundo, todo está en el primero. */
  lineas: [LineaDisparo[], LineaDisparo[]];
  /** Descuentos que cambian de disparo porque en el suyo no alcanzaba. */
  movidos: { clave: number; descripcion: string; importe: number; a: 1 | 2 }[];
  /** Le tocaba segundo disparo, pero ni moviendo descuentos alcanza en los dos: va en uno. */
  enUno: boolean;
}

type LineaPago = Pick<LineaRecibo, 'conceptoId' | 'clave' | 'descripcion' | 'naturaleza' | 'importe' | 'partida'>;
export interface ConceptoPago {
  naturaleza: string;
  clave: number;
  partida: string | null;
  calculado: string | null;
  factorIssemym: number;
}

/**
 * Parte el pago de una persona en dos comprobantes. Cada percepción va donde se marcó. De los
 * descuentos, el ISR va en el primero; las cuotas de ISSEMYM y SCI se parten según lo que cotiza en
 * cada disparo; la pensión, según lo que queda en cada uno después de ISR y cuotas; los demás van
 * donde diga la configuración. Los dos disparos suman exactamente el neto.
 */
export function partirPago(lineas: LineaPago[], nivel: number, config: ConfigDisparos, conceptos: Iterable<ConceptoPago>): PagoEnDos {
  const catalogo = [...conceptos];
  const porClave = new Map(catalogo.map((c) => [c.clave, c]));
  const legales = partidasLegales(catalogo);
  // Una clave puede venir en dos líneas (timbrada y no): aquí es una sola.
  const juntas = new Map<number, LineaPago & { centavos: number }>();
  for (const l of lineas) {
    const ya = juntas.get(l.conceptoId);
    if (ya) ya.centavos += Math.round(l.importe * 100);
    else juntas.set(l.conceptoId, { ...l, centavos: Math.round(l.importe * 100) });
  }
  const todas = [...juntas.values()];
  const percepciones = todas.filter((l) => l.naturaleza === 'P');
  const deducciones = todas.filter((l) => l.naturaleza === 'D');
  const neto = todas.reduce((s, l) => s + (l.naturaleza === 'P' ? l.centavos : -l.centavos), 0);

  const comprobante = (partes: { l: LineaPago; centavos: number }[]): LineaDisparo[] => {
    const salida: LineaDisparo[] = [];
    const agrupar = agrupadasDe(config);
    for (const { l, centavos } of partes) {
      if (!centavos) continue;
      if (l.naturaleza === 'D' && agrupar.includes(l.clave)) {
        const otros = salida.find((x) => x.incluye);
        if (otros) {
          otros.importe = Math.round(otros.importe * 100 + centavos) / 100;
          otros.incluye!.push(l.clave);
        } else salida.push({ clave: claveOtrosDe(config), descripcion: 'OTROS', naturaleza: 'D', importe: centavos / 100, incluye: [l.clave] });
      } else salida.push({ clave: l.clave, descripcion: l.descripcion, naturaleza: l.naturaleza, importe: centavos / 100 });
    }
    return salida.sort((a, b) => b.naturaleza.localeCompare(a.naturaleza) || a.clave - b.clave);
  };
  const enUno = (aviso: boolean): PagoEnDos => ({
    primero: neto / 100, segundo: 0, movidos: [], enUno: aviso, lineas: [comprobante(todas.map((l) => ({ l, centavos: l.centavos }))), []],
  });
  if (esMando(nivel, config) || neto <= 0) return enUno(false);

  const en2 = (l: LineaPago) => vaEnSegundo(l.clave, config);
  const total = [0, 0];
  for (const l of percepciones) total[en2(l) ? 1 : 0] += l.centavos;
  if (total[1] <= 0 || total[0] <= 0) return enUno(false);

  // Lo que cotiza en cada disparo; los retroactivos (claves arriba de 100) tienen sus propias cuotas.
  const cotiza = (retro: boolean) => {
    const base = [0, 0];
    for (const l of percepciones) {
      if (l.clave > 100 !== retro) continue;
      const marca = config.claves[l.clave];
      const factor = Number(porClave.get(l.clave)?.factorIssemym ?? 0);
      base[en2(l) ? 1 : 0] += l.centavos * (marca ? (marca.cotiza ? factor || 1 : 0) : factor);
    }
    return base;
  };
  const bases = { normal: cotiza(false), retro: cotiza(true) };

  const partes = deducciones.map((l) => {
    const calculado = porClave.get(l.clave)?.calculado ?? null;
    const clase = claseDeduccion({ descripcion: l.descripcion, partida: l.partida, calculado }, legales);
    const donde = config.deducciones?.[l.clave] ?? dondeOmision(l.clave, clase, calculado);
    return { l, clase, calculado, donde, segundo: donde === 2 ? l.centavos : 0 };
  });
  const proporcion = (centavos: number, [a, b]: number[]) => (b <= 0 ? 0 : a <= 0 ? centavos : centavos - Math.round((centavos * a) / (a + b)));
  for (const p of partes) {
    if (p.donde !== 'repartir' || p.clase === 'pension') continue;
    const base = p.clase !== 'legal' ? total : p.calculado?.endsWith('_retro') ? bases.retro : bases.normal;
    p.segundo = proporcion(p.l.centavos, base);
  }
  // La pensión va sobre lo que queda después de ISR y cuotas, en cada disparo.
  const libre = [...total];
  for (const p of partes) {
    if (p.clase !== 'legal') continue;
    libre[0] -= p.l.centavos - p.segundo;
    libre[1] -= p.segundo;
  }
  for (const p of partes) if (p.donde === 'repartir' && p.clase === 'pension') p.segundo = proporcion(p.l.centavos, libre);

  // Si en un disparo no alcanza, pasan al otro los descuentos que hagan falta; nunca ISR ni cuotas.
  let segundo = total[1] - partes.reduce((s, p) => s + p.segundo, 0);
  const movidos: PagoEnDos['movidos'] = [];
  const orden = [...partes].filter((p) => p.clase !== 'legal').sort((a, b) => Number(a.clase === 'pension') - Number(b.clase === 'pension') || b.l.centavos - a.l.centavos);
  for (const p of orden) {
    const primero = neto - segundo;
    const falta = primero < 0 ? -primero : segundo < 0 ? segundo : 0;
    if (!falta) break;
    // Positivo: pasa del primero al segundo. Negativo: del segundo al primero.
    const mueve = falta > 0 ? Math.min(falta, p.l.centavos - p.segundo) : -Math.min(-falta, p.segundo);
    if (!mueve) continue;
    p.segundo += mueve;
    segundo -= mueve;
    movidos.push({ clave: p.l.clave, descripcion: p.l.descripcion, importe: Math.abs(mueve) / 100, a: mueve > 0 ? 2 : 1 });
  }
  if (segundo < 0 || neto - segundo < 0) return enUno(true);
  return {
    primero: (neto - segundo) / 100,
    segundo: segundo / 100,
    movidos,
    enUno: false,
    lineas: [
      comprobante([...percepciones.filter((l) => !en2(l)).map((l) => ({ l, centavos: l.centavos })), ...partes.map((p) => ({ l: p.l, centavos: p.l.centavos - p.segundo }))]),
      comprobante([...percepciones.filter(en2).map((l) => ({ l, centavos: l.centavos })), ...partes.map((p) => ({ l: p.l, centavos: p.segundo }))]),
    ],
  };
}
