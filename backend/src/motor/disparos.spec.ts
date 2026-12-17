import { type ConfigDisparos, partirPago, tablasConDisparos } from './disparos';
import { calcularRecibo } from './motor';
import type { ConceptoMotor, EmpleadoMotor, TablasMotor } from './tipos';

const c = (id: number, naturaleza: 'P' | 'D', extra: Partial<ConceptoMotor> = {}): ConceptoMotor => ({
  id, clave: id, descripcion: `C${id}`, naturaleza, gravaIsr: false, factorIssemym: 0, partida: null, calculado: null, timbra: true, ...extra,
});
const lista = [
  c(1, 'P', { calculado: 'sueldo', gravaIsr: true, factorIssemym: 1 }),
  c(14, 'P', { descripcion: 'PRIMA POR PERMANENCIA' }),
  c(17, 'P', { gravaIsr: true, factorIssemym: 1 }),
  c(67, 'P', { descripcion: 'OTRAS DEVOLUCIONES' }),
  c(501, 'D', { calculado: 'isr', partida: '2117-1' }),
  c(511, 'D', { calculado: 'issemym_pension', partida: '2117-2' }),
  c(512, 'D', { calculado: 'issemym_salud', partida: '2117-2' }),
  c(526, 'D', { partida: '2119-1' }),
];
const tablas: TablasMotor = {
  isr: [{ limiteInferior: 0.01, cuotaFija: 0, porcentaje: 10 }],
  subsidio: [],
  parametros: { diasQuincena: 15, tasaIssemymSalud: 0.05, tasaIssemymPension: 0.06, topeIssemym: 0, umaDiaria: 100, diasAguinaldoAnual: 60, diasAguinaldoAbril: 20, diasPrimaAnual: 25, diasPrimaAbril: 12.5 },
  conceptos: new Map(lista.map((x) => [x.id, x])),
  calculados: Object.fromEntries(lista.filter((x) => x.calculado).map((x) => [x.calculado, x])),
};
const config = (claves: ConfigDisparos['claves']): ConfigDisparos => ({ nivelMando: 24, mandosTodo: true, claves });
const persona = (capturas: EmpleadoMotor['capturas']): EmpleadoMotor => ({
  empleadoId: 1, sueldoMensual: 10_000, compensacionMensual: 0, dias: 15, fijos: [], descuentosPlazo: [], capturas,
});
const de = (r: ReturnType<typeof calcularRecibo>, clave: number) => r.lineas.filter((l) => l.clave === clave).reduce((s, l) => s + l.importe, 0);

describe('Dos disparos', () => {
  const entrada = persona([{ conceptoId: 17, importe: 4000 }]);
  const normal = calcularRecibo(entrada, tablas);

  it('mandar una clave al segundo disparo no cambia ISR, cuotas ni neto', () => {
    const cfg = config({ 17: { segundo: true, grava: true, timbra: true, cotiza: true } });
    const r = calcularRecibo(entrada, tablasConDisparos(tablas, cfg).operativos);
    expect(r).toEqual(normal);
    const p = partirPago(r.lineas, 5, cfg, lista);
    // Cada disparo paga las cuotas de lo suyo (11 % de 4,000); el ISR completo va en el primero.
    expect(p.segundo).toBe(3560);
    expect(p.primero).toBeCloseTo(normal.neto - 3560, 2);
  });

  it('sin gravar y fuera del XML, pero cotizando: baja el ISR y las cuotas quedan igual', () => {
    const cfg = config({ 17: { segundo: true, grava: false, timbra: false, cotiza: true } });
    const r = calcularRecibo(entrada, tablasConDisparos(tablas, cfg).operativos);
    expect(de(normal, 501) - de(r, 501)).toBeCloseTo(400, 1);
    expect([de(r, 511), de(r, 512)]).toEqual([de(normal, 511), de(normal, 512)]);
  });

  it('sin cotizar, la clave sale de la base del ISSEMYM; y una que no cotizaba puede cotizar', () => {
    const t = tablasConDisparos(tablas, config({
      17: { segundo: false, grava: true, timbra: true, cotiza: false }, 14: { segundo: false, grava: false, timbra: true, cotiza: true },
    })).operativos;
    expect(calcularRecibo(entrada, t).baseIssemym).toBe(5000);
    expect(calcularRecibo(persona([{ conceptoId: 14, importe: 100 }]), t).baseIssemym).toBe(5100);
  });

  it('si el primer disparo no alcanza, pasan descuentos de terceros, nunca ISR ni cuotas', () => {
    const cfg = config({ 17: { segundo: true, grava: true, timbra: true, cotiza: true } });
    const r = calcularRecibo(persona([{ conceptoId: 17, importe: 4000 }, { conceptoId: 526, importe: 5000 }]), tablas);
    const p = partirPago(r.lineas, 5, cfg, lista);
    expect(p.primero).toBe(0);
    expect(p.primero + p.segundo).toBeCloseTo(r.neto, 2);
    expect(p.movidos.map((m) => [m.clave, m.a])).toEqual([[526, 2]]);
  });

  it('a un mando se le paga en uno y todo grava, menos lo que es devolución', () => {
    const cfg = config({ 17: { segundo: true, grava: false, timbra: false, cotiza: true } });
    const { mandos } = tablasConDisparos(tablas, cfg);
    const r = calcularRecibo(persona([{ conceptoId: 17, importe: 4000 }, { conceptoId: 14, importe: 100 }, { conceptoId: 67, importe: 50 }]), mandos);
    expect(r.baseIsr).toBe(9100);
    expect(r.lineas.every((l) => l.timbra)).toBe(true);
    expect(partirPago(r.lineas, 24, cfg, lista)).toMatchObject({ primero: r.neto, segundo: 0 });
    expect(tablas.conceptos.get(14)!.gravaIsr).toBe(false);
  });

  it('reproduce la hoja de referencia: tabulador en el primero y lo demás en el segundo', () => {
    const l = (clave: number, importe: number, extra: Partial<ConceptoMotor> = {}) => ({ ...c(clave, clave > 500 ? 'D' : 'P', extra), conceptoId: clave, importe, timbra: true });
    const cot = { factorIssemym: 1 };
    const recibo = [
      l(1, 5741.4, cot), l(11, 1790.35, cot), l(12, 2530.35, cot), l(14, 568), l(16, 593), l(17, 530.2, cot), l(33, 211, cot), l(34, 646.05, cot), l(45, 12000, cot),
      l(501, 1318.34, { calculado: 'isr', partida: '2117-1' }), l(502, 3116.55, { descripcion: 'PENSION ALIMENTICIA' }),
      l(511, 1430.41, { calculado: 'issemym_pension' }), l(512, 1084.53, { calculado: 'issemym_salud' }),
      l(526, 2000), l(555, 352), l(561, 57.4), l(563, 57.4), l(564, 2),
    ];
    const p = partirPago(recibo, 14, config({}), recibo);
    const de = (n: 0 | 1, clave: number) => p.lineas[n].find((x) => x.clave === clave)?.importe;
    expect(p.lineas[0].filter((x) => x.naturaleza === 'P').map((x) => x.clave)).toEqual([1, 11, 12, 17]);
    expect([de(0, 511), de(1, 511)]).toEqual([646.13, 784.28]);
    expect([de(0, 512), de(1, 512)]).toEqual([489.89, 594.64]);
    expect([de(0, 502), de(1, 502)]).toEqual([1220.69, 1895.86]);
    expect([de(0, 501), de(1, 501)]).toEqual([1318.34, undefined]);
    expect(p.lineas[1].find((x) => x.incluye)).toMatchObject({ clave: 600, importe: 116.8, incluye: [561, 563, 564] });
    expect([p.primero, p.segundo]).toEqual([4565.25, 10626.47]);
    expect(p.primero + p.segundo).toBeCloseTo(15191.72, 2);
  });
});
