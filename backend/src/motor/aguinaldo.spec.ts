import { calcularAguinaldo, type EntradaAguinaldo, type ReglasAguinaldo } from './aguinaldo';
import type { ConceptoMotor, ParametrosMotor } from './tipos';

const concepto = (clave: number, naturaleza: 'P' | 'D'): ConceptoMotor => ({
  id: clave, clave, descripcion: String(clave), naturaleza, gravaIsr: false, factorIssemym: 0, partida: null, calculado: null, timbra: true,
});

const diciembre: ReglasAguinaldo = {
  anio: 2025,
  pago: 'diciembre',
  isr: 'anterior',
  parametros: { diasAguinaldoAnual: 60, diasAguinaldoAbril: 20, diasPrimaAnual: 25, diasPrimaAbril: 12.5, umaDiaria: 100 } as ParametrosMotor,
  tarifa: [
    { limiteInferior: 0.01, cuotaFija: 0, porcentaje: 10 },
    { limiteInferior: 20000.01, cuotaFija: 2000, porcentaje: 20 },
  ],
  aguinaldo: concepto(38, 'P'),
  prima: concepto(37, 'P'),
  claveIsr: concepto(501, 'D'),
  tasaIsrAnterior: 0,
};
const abril: ReglasAguinaldo = { ...diciembre, pago: 'abril' };
// Quincena de 4,500: 300 diarios.
const persona: EntradaAguinaldo = { sueldoMensual: 9000, fechaAlta: '2020-03-01', diasPermiso: 0, pagado: { aguinaldo: 0, prima: 0 }, pensiones: [], baseIsrQuincena: 0 };

describe('calcularAguinaldo', () => {
  it('abril: 20 días de aguinaldo y 12.5 de prima, sin ISR', () => {
    const r = calcularAguinaldo(persona, abril);
    expect([r.aguinaldo, r.prima, r.totalDeducciones, r.neto]).toEqual([6000, 3750, 0, 9750]);
  });

  it('diciembre: 60 y 25 días con el sueldo de hoy, menos lo ya pagado', () => {
    const r = calcularAguinaldo({ ...persona, sueldoMensual: 9600, pagado: { aguinaldo: 6000, prima: 3750 } }, diciembre);
    // 320 diarios: 19,200 − 6,000 y 8,000 − 3,750
    expect([r.aguinaldo, r.prima]).toEqual([13200, 4250]);
    expect(r.corresponde).toEqual({ aguinaldo: 19200, prima: 8000 });
  });

  it('quien entró en el año cobra la parte que trabajó', () => {
    const r = calcularAguinaldo({ ...persona, fechaAlta: '2025-07-01' }, diciembre);
    expect(r.diasLaborados).toBe(184);
    // 300 × 60 × 184 / 365 = 9,073.97 → a cinco centavos
    expect(r.aguinaldo).toBe(9073.95);
  });

  it('abril, nuevo ingreso: la prima va por quincenas al 31 de marzo', () => {
    const r = calcularAguinaldo({ ...persona, fechaAlta: '2025-03-02' }, abril);
    expect(r.diasLaborados).toBe(60);
    expect(r.aguinaldo).toBe(3000);
    // 3,750 / 12 por quincena, dos quincenas
    expect(r.prima).toBe(625);
    expect(calcularAguinaldo({ ...persona, fechaAlta: '2025-04-16' }, abril).prima).toBe(0);
  });

  it('descuenta las licencias sin goce', () => {
    expect(calcularAguinaldo({ ...persona, diasPermiso: 73 }, diciembre).aguinaldo).toBe(14400);
  });

  it('si ya cobró de más, no paga ni descuenta, y avisa', () => {
    const r = calcularAguinaldo({ ...persona, pagado: { aguinaldo: 20000, prima: 0 } }, diciembre);
    expect(r.aguinaldo).toBe(0);
    expect(r.observaciones[0]).toContain('2000.00 de más');
  });

  it('diputados: sin prima, con tasa fija, y la pensión va después del ISR', () => {
    const pension = concepto(602, 'D');
    const r = calcularAguinaldo({ ...persona, pensiones: [{ concepto: pension, porcentaje: 20 }] }, { ...abril, prima: null, tasaIsrAnterior: 34 });
    expect(r.prima).toBe(0);
    expect(r.lineas.map((l) => [l.clave, l.importe])).toEqual([[38, 6000], [501, 2040], [602, 792]]);
  });

  it('al retener, la parte exenta es una sola en el año y el ISR se acumula al mes', () => {
    const entrada = { ...persona, baseIsrQuincena: 10000, pagado: { aguinaldo: 6000, prima: 3750 } };
    const r = calcularAguinaldo(entrada, { ...diciembre, isr: 'retener' });
    // Las 30 y 15 UMA (3,000 y 1,500) se usaron en abril: todo lo de diciembre grava.
    expect(r.baseIsr).toBe(15750);
    // El mes ya gana 20,000: los 15,750 caen en el renglón de 20 %
    expect(r.isrCausado).toBe(3150);
    expect(calcularAguinaldo({ ...entrada, pagado: { aguinaldo: 0, prima: 0 } }, { ...abril, isr: 'retener' }).baseIsr).toBe(5250);
  });
});
