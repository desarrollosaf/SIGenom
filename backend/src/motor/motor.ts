import { aCentavos, aPesos, porTasa } from './centavos';
import { aCincoCentavos, isrDeTarifa, isrMensual, subsidioDeTabla } from './isr';
import { claseDeduccion, partidasLegales, repartirTimbrado } from './timbrado';
import type {
  ConceptoCalculado,
  ConceptoMotor,
  EmpleadoMotor,
  LineaRecibo,
  ResultadoRecibo,
  TablasMotor, CuentaPension } from './tipos';

/** ISR del retroactivo por alta o reingreso, que se calcula aparte (601). */
const CLAVE_ISR_RETRO = 601;
/** En la numeración de Cata-pd, las percepciones arriba de 100 son retroactivos (clave + 100). */
const esRetro = (c: ConceptoMotor) => c.naturaleza === 'P' && c.clave > 100;

interface Linea {
  concepto: ConceptoMotor;
  centavos: number;
  gravadoCentavos: number;
  timbra: boolean;
}

/**
 * Calcula el recibo de un empleado. Es una función pura: no lee la base ni el reloj, así que el
 * worker, el simulador de sueldo y las pruebas obtienen exactamente el mismo resultado.
 *
 * Orden quincenal (el mismo de 1CAL-N-P.W):
 *   1. Sueldo, compensación y gratificación del tabulador, proporcionales a los días pagados.
 *   2. Percepciones y deducciones fijas del empleado, más lo capturado en la quincena.
 *   3. Base gravable e ISR con la tarifa (mensual o quincenal); se resta el subsidio para el empleo.
 *   4. Cuotas ISSEMYM y SCI sobre la base de cotización; las de los retroactivos van aparte.
 *   5. Descuentos a plazo y pensiones alimenticias, al final porque pueden ir sobre el neto.
 */
export function calcularRecibo(empleado: EmpleadoMotor, tablas: TablasMotor): ResultadoRecibo {
  const p = tablas.parametros;
  const lineas: Linea[] = [];
  const observaciones: string[] = [];

  const agregar = (
    concepto: ConceptoMotor | undefined,
    centavos: number,
    gravado?: number,
    marcas: { gravaIsr?: boolean | null; timbra?: boolean | null } = {},
  ) => {
    if (!concepto || centavos === 0) return;
    const timbra = marcas.timbra ?? concepto.timbra;
    // Lo que se timbra y lo que no, de una misma clave, van en líneas separadas. Un importe negativo
    // corrige a la línea que ya está, aunque tenga otra marca: no se deja una línea en negativo.
    const existente =
      lineas.find((l) => l.concepto.id === concepto.id && l.timbra === timbra) ??
      (centavos < 0 ? lineas.find((l) => l.concepto.id === concepto.id) : undefined);
    const gravadoCentavos =
      gravado ?? (concepto.naturaleza === 'P' && (marcas.gravaIsr ?? concepto.gravaIsr) ? centavos : 0);
    if (existente) {
      existente.centavos += centavos;
      existente.gravadoCentavos += gravadoCentavos;
    } else {
      lineas.push({ concepto, centavos, gravadoCentavos, timbra });
    }
  };
  const calculado = (clave: ConceptoCalculado) => tablas.calculados[clave];
  const porId = (id: number) => {
    const concepto = tablas.conceptos.get(id);
    if (!concepto) observaciones.push(`Concepto ${id} no existe en el catálogo; se omitió.`);
    return concepto;
  };

  const dias = Math.max(0, Math.min(empleado.dias, p.diasQuincena));

  if (dias === 0) observaciones.push('Sin días por pagar en la quincena.');
  const proporcion = dias / p.diasQuincena;
  // Sueldo mensual entre dos quincenas, proporcional a los días: 15 días = media mensualidad.
  agregar(calculado('sueldo'), Math.round((aCentavos(empleado.sueldoMensual) / 2) * proporcion));
  agregar(
    calculado('compensacion'),
    Math.round((aCentavos(empleado.compensacionMensual) / 2) * proporcion),
  );
  agregar(
    calculado('gratificacion'),
    Math.round((aCentavos(empleado.gratificacionMensual ?? 0) / 2) * proporcion),
  );
  for (const fijo of empleado.fijos) {
    const concepto = porId(fijo.conceptoId);
    if (!concepto) continue;
    // Las percepciones fijas se pagan por día trabajado; las deducciones fijas van completas.
    const factor = concepto.naturaleza === 'P' ? proporcion : 1;
    agregar(concepto, Math.round(aCentavos(fijo.importe) * factor), undefined, fijo);
  }

  for (const captura of empleado.capturas) {
    agregar(porId(captura.conceptoId), aCentavos(captura.importe), undefined, captura);
  }

  // --- ISR -------------------------------------------------------------------------------------
  // El retroactivo se integra a la base, salvo que su ISR venga aparte (601, alta o reingreso).
  const isrRetroAparte = lineas.some((l) => l.concepto.clave === CLAVE_ISR_RETRO && l.centavos > 0);
  const baseIsr = lineas
    .filter((l) => l.concepto.naturaleza === 'P' && !(isrRetroAparte && esRetro(l.concepto)))
    .reduce((suma, l) => suma + l.gravadoCentavos, 0);
  let isrCausado: number;
  let subsidio: number;
  let baseTarifa = baseIsr;
  if (p.isrMensual) {
    const cinco = p.redondeoIsr === 5;
    const primera = p.isrAjusteMensual && empleado.primeraQuincena;
    const r = isrMensual(baseIsr, tablas.isr, tablas.subsidio, {
      redondeo: p.redondeoIsr ?? 1,
      minimo: aCentavos(p.isrMinimo ?? 0),
      primera: primera
        ? { base: cinco ? aCincoCentavos(aCentavos(primera.baseIsr)) : aCentavos(primera.baseIsr), isr: aCentavos(primera.isr) }
        : null,
    });
    ({ subsidio, baseTarifa } = r);
    isrCausado = r.causado;
    agregar(calculado('isr'), r.isr);
  } else {
    isrCausado = isrDeTarifa(baseIsr, tablas.isr);
    subsidio = subsidioDeTabla(baseIsr, tablas.subsidio);
    // Desde 2024 el subsidio solo reduce el impuesto: si es mayor, la diferencia no se entrega.
    agregar(calculado('isr'), Math.max(0, isrCausado - subsidio));
  }

  // --- ISSEMYM ---------------------------------------------------------------------------------
  let baseIssemym = 0;
  let baseIssemymRetro = 0;
  // Sin claves para el retroactivo (611/612), sus cuotas se quedan en las normales.
  const aparte = !!(calculado('issemym_pens_retro') && calculado('issemym_salud_retro'));
  const cotiza = (retro: boolean) => {
    const base = lineas
      .filter((l) => l.concepto.naturaleza === 'P' && (aparte ? esRetro(l.concepto) === retro : !retro))
      .reduce((suma, l) => suma + Math.round(l.centavos * l.concepto.factorIssemym), 0);
    return p.topeIssemym > 0 ? Math.min(base, aCentavos(p.topeIssemym)) : base;
  };
  baseIssemym = cotiza(false);
  agregar(calculado('issemym_salud'), porTasa(baseIssemym, p.tasaIssemymSalud));
  agregar(calculado('issemym_pension'), porTasa(baseIssemym, p.tasaIssemymPension));
  if (aparte) {
    baseIssemymRetro = cotiza(true);
    agregar(calculado('issemym_salud_retro'), porTasa(baseIssemymRetro, p.tasaIssemymSalud));
    agregar(calculado('issemym_pens_retro'), porTasa(baseIssemymRetro, p.tasaIssemymPension));
  }
  if (empleado.sci) {
    agregar(calculado('sci'), porTasa(baseIssemym, p.tasaSci ?? 0));
    agregar(calculado('sci_retro'), porTasa(baseIssemymRetro, p.tasaSci ?? 0));
  }

  // --- Descuentos a plazo y pensiones ----------------------------------------------------------
  // La pensión por porcentaje va como en el sistema anterior (1CAL-N-P.W): sobre las percepciones,
  // menos las que no cuentan, menos ISR y cuotas; los demás descuentos no la reducen. La cantidad
  // fija, si hay, se suma.
  const pensiones: CuentaPension[] = [];
  const percepcionesPension = sumar(lineas, 'P');
  const noCuentan = lineas.filter((l) => l.concepto.naturaleza === 'P' && fueraDePension(l.concepto.clave)).reduce((s, l) => s + l.centavos, 0);
  const isrYCuotas = lineas.filter((l) => l.concepto.naturaleza === 'D' && l.concepto.calculado).reduce((s, l) => s + l.centavos, 0);
  for (const descuento of empleado.descuentosPlazo) {
    const concepto = porId(descuento.conceptoId);
    if (!concepto) continue;
    let centavos = aCentavos(descuento.importeQuincenal);
    if (descuento.porcentaje) {
      const fija = centavos;
      const base = Math.max(0, percepcionesPension - noCuentan - isrYCuotas);
      const yaCapturada = lineas.filter((l) => l.concepto.id === concepto.id).reduce((s, l) => s + l.centavos, 0);
      centavos = yaCapturada ? 0 : porTasa(base, descuento.porcentaje / 100) + fija;
      pensiones.push({
        conceptoId: concepto.id, percepciones: aPesos(percepcionesPension), noCuentan: aPesos(noCuentan), isrYCuotas: aPesos(isrYCuotas), base: aPesos(base),
        porcentaje: descuento.porcentaje, fija: aPesos(fija), importe: aPesos(yaCapturada || centavos), capturada: yaCapturada !== 0,
      });
    }
    agregar(concepto, centavos);
  }

  // --- Decisión del administrador: timbrar todo lo de esta persona -------------------------------
  // Lo que no se timbraba se une a su línea timbrada (o cambia de marca). No cambia el ISR ni el neto.
  if (empleado.timbrado === 'timbrar') {
    for (const l of lineas.filter((x) => !x.timbra)) {
      const timbrada = lineas.find((x) => x.concepto.id === l.concepto.id && x.timbra);
      if (timbrada) {
        timbrada.centavos += l.centavos;
        timbrada.gravadoCentavos += l.gravadoCentavos;
        l.centavos = 0;
      } else {
        l.timbra = true;
      }
    }
  }

  // --- Reparto de lo no timbrado -----------------------------------------------------------------
  // Si una percepción no se timbra y con eso el XML saldría negativo, los descuentos que se cobraron
  // de ese dinero salen del XML con él. El depósito no cambia. Aplica a todos con el parámetro
  // encendido, o solo a quien el administrador se lo decidió (repartir o dos pagos).
  const repartir = p.repartoTimbrado || empleado.timbrado === 'repartir' || empleado.timbrado === 'dos_pagos';
  if (repartir && lineas.some((l) => l.concepto.naturaleza === 'P' && !l.timbra && l.centavos !== 0)) {
    const legales = partidasLegales(tablas.conceptos.values());
    const reparto = repartirTimbrado(
      lineas.map((l) => ({
        conceptoId: l.concepto.id,
        clave: l.concepto.clave,
        descripcion: l.concepto.descripcion,
        naturaleza: l.concepto.naturaleza,
        centavos: l.centavos,
        timbra: l.timbra,
        clase: l.concepto.naturaleza === 'D' ? claseDeduccion(l.concepto, legales) : undefined,
      })),
    );
    for (const m of reparto.movidos) {
      const origen = lineas.find((l) => l.concepto.id === m.conceptoId && l.timbra);
      if (!origen) continue;
      origen.centavos -= m.centavos;
      const destino = lineas.find((l) => l.concepto.id === m.conceptoId && !l.timbra);
      if (destino) destino.centavos += m.centavos;
      else lineas.push({ concepto: origen.concepto, centavos: m.centavos, gravadoCentavos: 0, timbra: false });
    }
    if (reparto.movidos.length) {
      observaciones.push(
        `Para que el XML no saliera negativo, salieron del timbrado: ${reparto.movidos
          .map((m) => `${String(m.clave).padStart(3, '0')} $${aPesos(m.centavos).toFixed(2)}`)
          .join(', ')}.`,
      );
    }
    if (!reparto.resuelto) observaciones.push('El XML sale negativo: lo que se timbra no alcanza ni para el ISR y las cuotas.');
  }

  const totalPercepciones = sumar(lineas, 'P');
  const totalDeducciones = sumar(lineas, 'D');
  const neto = totalPercepciones - totalDeducciones;
  if (neto < 0) observaciones.push('Neto negativo: las deducciones superan a las percepciones.');
  else if (neto === 0 && totalPercepciones > 0) observaciones.push('Neto en cero: no hay nada que depositar.');

  return {
    lineas: lineas
      .filter((l) => l.centavos !== 0)
      .sort(
        (a, b) =>
          b.concepto.naturaleza.localeCompare(a.concepto.naturaleza) ||
          a.concepto.clave - b.concepto.clave,
      )
      .map(
        (l): LineaRecibo => ({
          conceptoId: l.concepto.id,
          clave: l.concepto.clave,
          descripcion: l.concepto.descripcion,
          naturaleza: l.concepto.naturaleza,
          importe: aPesos(l.centavos),
          gravadoIsr: aPesos(l.gravadoCentavos),
          partida: l.concepto.partida,
          timbra: l.timbra,
          factorIssemym: l.concepto.factorIssemym,
        }),
      ),
    dias,
    baseIsr: aPesos(baseIsr),
    baseIssemym: aPesos(baseIssemym),
    baseIssemymRetro: aPesos(baseIssemymRetro),
    baseTarifa: aPesos(baseTarifa),
    isrCausado: aPesos(isrCausado),
    subsidio: aPesos(subsidio),
    totalPercepciones: aPesos(totalPercepciones),
    totalDeducciones: aPesos(totalDeducciones),
    neto: aPesos(neto),
    observaciones,
    pensiones,
  };
}

/** Percepciones que el sistema anterior deja fuera de la base de la pensión alimenticia. */
const fueraDePension = (clave: number) => (clave >= 60 && clave <= 69) || (clave >= 160 && clave <= 169) || clave === 417;

function sumar(lineas: Linea[], naturaleza: 'P' | 'D'): number {
  return lineas
    .filter((l) => l.concepto.naturaleza === naturaleza)
    .reduce((suma, l) => suma + l.centavos, 0);
}

/**
 * Días a pagar de una quincena según alta, baja y permisos sin goce. Quincena comercial: cada
 * quincena vale 15 días aunque el mes tenga 28 o 31, como en el sistema anterior.
 */
export function diasPagables(
  quincena: { inicio: string; fin: string },
  empleado: { fechaAlta: string; fechaBaja: string | null },
  permisos: { inicio: string; fin: string | null }[],
  diasQuincena = 15,
): number {
  const inicio = maxFecha(quincena.inicio, empleado.fechaAlta);
  const fin = empleado.fechaBaja ? minFecha(quincena.fin, empleado.fechaBaja) : quincena.fin;
  if (inicio > fin) return 0;

  const naturales = diferenciaDias(quincena.inicio, quincena.fin) + 1;
  let trabajados = diferenciaDias(inicio, fin) + 1;
  for (const permiso of permisos) {
    const desde = maxFecha(inicio, permiso.inicio);
    const hasta = minFecha(fin, permiso.fin ?? fin);
    if (desde <= hasta) trabajados -= diferenciaDias(desde, hasta) + 1;
  }
  trabajados = Math.max(0, trabajados);
  if (trabajados === naturales) return diasQuincena;
  // Proporción sobre los días naturales de la quincena, llevada a 15 días comerciales.
  return Math.round((trabajados / naturales) * diasQuincena * 100) / 100;
}

const maxFecha = (a: string, b: string) => (a > b ? a : b);
const minFecha = (a: string, b: string) => (a < b ? a : b);
const diferenciaDias = (desde: string, hasta: string) =>
  Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000);
