import { aCentavos, aPesos, porTasa } from './centavos';
import { aCincoCentavos, isrDeTarifa } from './isr';
import type { ConceptoMotor, FilaIsr, LineaRecibo, ParametrosMotor, ResultadoRecibo } from './tipos';

/** Los dos pagos del año: un adelanto en abril y el resto en diciembre. */
export type PagoAguinaldo = 'abril' | 'diciembre';
/** `anterior`: como se ha pagado siempre. `retener`: ISR sobre lo que pasa de la parte exenta. */
export type IsrAguinaldo = 'anterior' | 'retener';

export interface EntradaAguinaldo {
  sueldoMensual: number;
  /** Desde cuándo cuenta para el aguinaldo. */
  fechaAlta: string;
  /** Días de licencia sin goce en el año, hasta el corte del pago. */
  diasPermiso: number;
  /** Lo ya pagado en el año de aguinaldo y prima (incluye los retroactivos 137 y 138). */
  pagado: { aguinaldo: number; prima: number };
  /** Pensiones, en por ciento de lo que queda después del ISR. */
  pensiones: { concepto: ConceptoMotor; porcentaje: number }[];
  /** Base gravable de su última quincena, para acumular el ISR al mes. Solo con `retener`. */
  baseIsrQuincena: number;
}

export interface ReglasAguinaldo {
  anio: number;
  pago: PagoAguinaldo;
  isr: IsrAguinaldo;
  parametros: ParametrosMotor;
  /** Tarifa mensual. */
  tarifa: FilaIsr[];
  aguinaldo: ConceptoMotor;
  /** Sin ella, la nómina no paga prima (diputados). */
  prima: ConceptoMotor | null;
  claveIsr: ConceptoMotor;
  /** Tasa fija con que se ha retenido el ISR en esta nómina (34 % a diputados); 0, no se retiene. */
  tasaIsrAnterior: number;
}

export interface ResultadoAguinaldo extends ResultadoRecibo {
  sueldoDiario: number;
  /** Días del año (o del cuatrimestre, en abril) que le cuentan, y de cuántos. */
  diasLaborados: number;
  diasPeriodo: number;
  /** Lo que le toca antes de restar lo ya cobrado. */
  corresponde: { aguinaldo: number; prima: number };
  aguinaldo: number;
  prima: number;
}

const DIA = 86_400_000;
const contarDias = (desde: string, hasta: string) => Math.round((Date.parse(hasta) - Date.parse(desde)) / DIA) + 1;

/** Día de corte de cada pago. */
export const corteDe = (anio: number, pago: PagoAguinaldo) => (pago === 'abril' ? `${anio}-04-30` : `${anio}-12-31`);

/**
 * Aguinaldo y prima vacacional, como 1CAL-A-P.W:
 *  - Abril: 20 días de aguinaldo y 12.5 de prima, proporcionales al cuatrimestre.
 *  - Diciembre: 60 y 25 días con el sueldo de hoy, proporcionales al año, MENOS lo ya pagado.
 * Van sobre el sueldo base diario (la quincena entre 15) y se redondean a cinco centavos.
 */
export function calcularAguinaldo(e: EntradaAguinaldo, r: ReglasAguinaldo): ResultadoAguinaldo {
  const p = r.parametros;
  const observaciones: string[] = [];
  const inicio = `${r.anio}-01-01`;
  const corte = corteDe(r.anio, r.pago);
  const nuevo = e.fechaAlta > inicio;
  const diasPeriodo = contarDias(inicio, corte);
  const diasLaborados = Math.max(0, (nuevo ? contarDias(e.fechaAlta, corte) : diasPeriodo) - e.diasPermiso);
  const proporcion = diasLaborados / diasPeriodo;
  const diario = Math.round(aCentavos(e.sueldoMensual) / 2) / 15;

  let aguinaldo: number;
  let prima: number;
  if (r.pago === 'abril') {
    aguinaldo = diario * p.diasAguinaldoAbril * proporcion;
    // Nuevo ingreso: una doceava parte de la prima por cada 15 días, contados al 31 de marzo.
    const quincenas = Math.max(0, contarDias(e.fechaAlta, `${r.anio}-03-31`)) / 15;
    prima = nuevo
      ? ((diario * p.diasPrimaAbril) / 12) * quincenas
      : (diario * p.diasPrimaAbril * Math.max(0, 181 - e.diasPermiso)) / 181;
  } else {
    aguinaldo = diario * p.diasAguinaldoAnual * proporcion;
    prima = diario * p.diasPrimaAnual * proporcion;
  }
  if (!r.prima) prima = 0;

  const yaAguinaldo = aCentavos(e.pagado.aguinaldo);
  const yaPrima = aCentavos(e.pagado.prima);
  const resta = r.pago === 'diciembre' ? 1 : 0;
  const porPagar = (bruto: number, nombre: string) => {
    const centavos = aCincoCentavos(Math.round(bruto));
    if (centavos >= 0) return centavos;
    observaciones.push(`Ya cobró $${aPesos(-centavos).toFixed(2)} de más de ${nombre} en el año; aquí no se le paga ni se le descuenta.`);
    return 0;
  };
  const cAguinaldo = porPagar(aguinaldo - resta * yaAguinaldo, 'aguinaldo');
  const cPrima = r.prima ? porPagar(prima - resta * yaPrima, 'prima vacacional') : 0;

  // --- ISR: la parte exenta es del año, así que lo pagado antes ya usó un tramo -----------------
  const gravado = (centavos: number, veces: number, yaPagado: number) =>
    Math.max(0, centavos - Math.max(0, aCentavos(p.umaDiaria * veces) - yaPagado));
  const gAguinaldo = gravado(cAguinaldo, 30, yaAguinaldo);
  const gPrima = gravado(cPrima, 15, yaPrima);
  const mes = aCentavos(e.baseIsrQuincena) * 2;
  // Al retener, se suma a lo que gana en el mes y se cobra la diferencia (artículo 96 de la LISR).
  const isr =
    r.isr === 'retener'
      ? isrDeTarifa(mes + gAguinaldo + gPrima, r.tarifa) - isrDeTarifa(mes, r.tarifa)
      : // A diez centavos, como lo retenía el sistema anterior.
        porTasa((cAguinaldo + cPrima) / 10, r.tasaIsrAnterior / 100) * 10;

  const lineas: LineaRecibo[] = [];
  const agregar = (c: ConceptoMotor, centavos: number, gravadoCentavos = 0) => {
    if (centavos <= 0) return;
    lineas.push({
      conceptoId: c.id,
      clave: c.clave,
      descripcion: c.descripcion,
      naturaleza: c.naturaleza,
      importe: aPesos(centavos),
      gravadoIsr: aPesos(gravadoCentavos),
      partida: c.partida,
      timbra: c.timbra,
      factorIssemym: c.factorIssemym,
    });
  };
  if (r.prima) agregar(r.prima, cPrima, gPrima);
  agregar(r.aguinaldo, cAguinaldo, gAguinaldo);
  agregar(r.claveIsr, isr);

  const percepciones = cAguinaldo + cPrima;
  let deducciones = isr;
  for (const pension of e.pensiones) {
    const centavos = porTasa(Math.max(0, percepciones - isr), pension.porcentaje / 100);
    agregar(pension.concepto, centavos);
    deducciones += centavos;
  }
  if (!e.sueldoMensual) observaciones.push('Su nivel y rango no tienen sueldo en el tabulador.');
  const neto = percepciones - deducciones;
  if (neto < 0) observaciones.push('Neto negativo: las deducciones superan a las percepciones.');

  return {
    pensiones: [],
    lineas,
    dias: 0,
    baseIsr: aPesos(gAguinaldo + gPrima),
    baseIssemym: 0,
    baseIssemymRetro: 0,
    baseTarifa: r.isr === 'retener' ? aPesos(mes + gAguinaldo + gPrima) : 0,
    isrCausado: aPesos(isr),
    subsidio: 0,
    totalPercepciones: aPesos(percepciones),
    totalDeducciones: aPesos(deducciones),
    neto: aPesos(neto),
    observaciones,
    sueldoDiario: Math.round(diario) / 100,
    diasLaborados,
    diasPeriodo,
    corresponde: { aguinaldo: Math.round(aguinaldo) / 100, prima: Math.round(prima) / 100 },
    aguinaldo: aPesos(cAguinaldo),
    prima: aPesos(cPrima),
  };
}
