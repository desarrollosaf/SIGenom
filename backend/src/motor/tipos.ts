export type Naturaleza = 'P' | 'D';

/**
 * Conceptos que el motor genera por su cuenta. El resto (despensa, préstamos, cuotas sindicales…)
 * llega como fijo del empleado, captura de la quincena o descuento a plazo.
 */
export type ConceptoCalculado =
  | 'sueldo'
  | 'compensacion'
  | 'gratificacion'
  | 'isr'
  | 'issemym_salud'
  | 'issemym_pension'
  | 'issemym_salud_retro'
  | 'issemym_pens_retro'
  | 'sci'
  | 'sci_retro'
  | 'aguinaldo'
  | 'prima_vacacional';

export interface ConceptoMotor {
  id: number;
  clave: number;
  descripcion: string;
  naturaleza: Naturaleza;
  gravaIsr: boolean;
  /** Porción del importe que integra la base ISSEMYM (0 a 1). */
  factorIssemym: number;
  partida: string | null;
  calculado: ConceptoCalculado | null;
  /** Va en el CFDI de nómina. */
  timbra: boolean;
}

export interface FilaIsr {
  limiteInferior: number;
  cuotaFija: number;
  /** Porcentaje sobre el excedente, en por ciento (10.88, no 0.1088). */
  porcentaje: number;
}

export interface FilaSubsidio {
  ingresoDesde: number;
  subsidio: number;
}

export interface ParametrosMotor {
  /** Días que paga una quincena completa. */
  diasQuincena: number;
  /** Cuotas del trabajador al ISSEMYM, en tasa (0.04625 = 4.625 %). */
  tasaIssemymSalud: number;
  tasaIssemymPension: number;
  /** Tope de la base de cotización quincenal ISSEMYM; 0 sin tope. */
  topeIssemym: number;
  /** Días de sueldo base: el año completo y el adelanto de abril. Ver motor/aguinaldo.ts. */
  diasAguinaldoAnual: number;
  diasAguinaldoAbril: number;
  diasPrimaAnual: number;
  diasPrimaAbril: number;
  /** Diputados: quincena base de su aguinaldo; 0 usa la dieta del tabulador. */
  baseAguinaldoDiputados?: number;
  /** 1: ISR con la tarifa mensual (tablas en mensual); 0: con la quincenal. */
  isrMensual?: number;
  /** 1: en la 2a quincena, ISR del mes menos lo retenido en la 1a. Solo con tarifa mensual. */
  isrAjusteMensual?: number;
  /** Redondeo del ISR en centavos: 5 (como el sistema anterior hasta 2025) o 1. */
  redondeoIsr?: number;
  /** ISR que se retiene cuando el subsidio lo deja en cero (pesos). */
  isrMinimo?: number;
  /** Cuota obligatoria del Sistema de Capitalización Individual (tasa). */
  tasaSci?: number;
  /**
   * 1: si por una percepción que no se timbra el XML saldría negativo, los descuentos cobrados de
   * ese dinero también salen del XML (ver timbrado.ts). 0: no se toca y Verificación lo marca.
   */
  repartoTimbrado?: number;
  /** UMA diaria, para las partes exentas de aguinaldo (30 UMA) y prima vacacional (15 UMA). */
  umaDiaria: number;
}

export interface TablasMotor {
  isr: FilaIsr[];
  subsidio: FilaSubsidio[];
  parametros: ParametrosMotor;
  conceptos: Map<number, ConceptoMotor>;
  /** El concepto de cada cálculo automático para este tipo de nómina. */
  calculados: Partial<Record<ConceptoCalculado, ConceptoMotor>>;
}

export interface ImporteConcepto {
  conceptoId: number;
  importe: number;
  /** Solo para este movimiento; sin valor, como el concepto. */
  gravaIsr?: boolean | null;
  timbra?: boolean | null;
}

export interface DescuentoPlazoMotor {
  conceptoId: number;
  importeQuincenal: number;
  /**
   * Pensión alimenticia: porcentaje de lo que cobra después de ISR y cuotas de ISSEMYM y SCI. Si
   * además hay importe quincenal, se suma como cantidad fija.
   */
  porcentaje: number | null;
}

/** Cómo salió una pensión por porcentaje, para enseñarlo. */
export interface CuentaPension {
  conceptoId: number;
  percepciones: number;
  /** Percepciones que no cuentan para la pensión (claves 60 a 69, 160 a 169 y 417). */
  noCuentan: number;
  isrYCuotas: number;
  base: number;
  porcentaje: number;
  fija: number;
  importe: number;
  /** La quincena ya trae la pensión capturada: vale esa y el porcentaje no se aplica. */
  capturada: boolean;
}

/** Lo que se decidió para una persona cuyo XML saldría negativo. Ver motor/timbrado.ts. */
export type DecisionTimbrado = 'timbrar' | 'repartir' | 'dos_pagos';

export interface EmpleadoMotor {
  empleadoId: number;
  sueldoMensual: number;
  compensacionMensual: number;
  gratificacionMensual?: number;
  /** Días a pagar en la quincena; menos de 15 si hubo alta, baja o permiso a media quincena. */
  dias: number;
  fijos: ImporteConcepto[];
  capturas: ImporteConcepto[];
  descuentosPlazo: DescuentoPlazoMotor[];
  /** Aporta al Sistema de Capitalización Individual. */
  sci?: boolean;
  /** Solo en la 2a quincena: base gravable e ISR retenido en la 1a del mismo mes. */
  primeraQuincena?: { baseIsr: number; isr: number } | null;
  /** Decisión del administrador para esta quincena cuando su XML saldría negativo. */
  timbrado?: DecisionTimbrado | null;
}

export interface LineaRecibo {
  conceptoId: number;
  clave: number;
  descripcion: string;
  naturaleza: Naturaleza;
  importe: number;
  gravadoIsr: number;
  partida: string | null;
  timbra: boolean;
  /** Porción que integra la base ISSEMYM (0 a 1). */
  factorIssemym: number;
}

export interface ResultadoRecibo {
  lineas: LineaRecibo[];
  dias: number;
  baseIsr: number;
  baseIssemym: number;
  /** Base de cotización de las percepciones retroactivas (611, 612 y 649). */
  baseIssemymRetro: number;
  /** Base sobre la que se aplicó la tarifa: la quincena, su doble o el mes completo. */
  baseTarifa: number;
  isrCausado: number;
  subsidio: number;
  totalPercepciones: number;
  totalDeducciones: number;
  neto: number;
  observaciones: string[];
  pensiones: CuentaPension[];
}
