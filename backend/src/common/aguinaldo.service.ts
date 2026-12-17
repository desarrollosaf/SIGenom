import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Op, QueryTypes } from 'sequelize';
import { TablasService } from './tablas.service';
import type { Tabulador } from '../database/models/catalogos.models';
import { DescuentoPlazo, Empleado } from '../database/models/personal.models';
import { calcularAguinaldo, corteDe, type IsrAguinaldo, type PagoAguinaldo, type ResultadoAguinaldo } from '../motor/aguinaldo';
import type { ConceptoMotor, TablasMotor } from '../motor/tipos';

export interface OpcionesAguinaldo {
  pago: PagoAguinaldo;
  isr: IsrAguinaldo;
}

/** Quincenas en las que se puede guardar cada pago. Abril se mueve con la Semana Santa. */
export const QUINCENAS_PAGO: Record<PagoAguinaldo, [number, number]> = { abril: [5, 8], diciembre: [22, 24] };

/** Con qué claves se paga en cada nómina y cómo se ha retenido el ISR (visto en los pagos de 2025 y 2026). */
const NOMINAS: Record<string, { aguinaldo: number; prima: number | null; isr: number; pension: number; tasaIsr: number }> = {
  P: { aguinaldo: 38, prima: 37, isr: 501, pension: 502, tasaIsr: 0 },
  // Diputados: en la 138, sin prima, con 34 % fijo de ISR en la 601.
  D: { aguinaldo: 138, prima: null, isr: 601, pension: 602, tasaIsr: 34 },
};

/** Descuentos que no son porcentaje: en los pagos anteriores se capturaron a mano. */
const A_MANO = [503, 504, 521, 603, 604];

export interface PersonaAguinaldo {
  empleado: Empleado;
  tab: Tabulador | null;
  fechaAlta: string;
  diasPermiso: number;
  /** Lo que se restó por pagos anteriores del año. */
  anticipo: { aguinaldo: number; prima: number };
  resultado: ResultadoAguinaldo;
  /** Si ese pago ya se hizo en el sistema anterior: lo que cobró de aguinaldo y prima. */
  yaPagado: { aguinaldo: number; prima: number } | null;
}

export interface CorridaAguinaldo {
  tablas: TablasMotor;
  tabulador: Map<string, Tabulador>;
  personas: PersonaAguinaldo[];
  /** El mismo pago, hecho por el sistema anterior. */
  pagadoAntes: { calculoId: number; quincena: number } | null;
}

interface Renglon {
  empleado_id: number;
  clave: number;
  importe: number;
}

/** Arma y calcula el aguinaldo de toda una nómina. Lo usan la vista previa y el worker, para que den lo mismo. */
@Injectable()
export class AguinaldoService {
  constructor(
    private readonly tablas: TablasService,
    @InjectModel(Empleado) private readonly empleados: typeof Empleado,
  ) {}

  async calcular(tipoNomina: string, anio: number, opciones: OpcionesAguinaldo): Promise<CorridaAguinaldo> {
    const nomina = NOMINAS[tipoNomina];
    if (!nomina) throw new BadRequestException('En esta nómina no se paga aguinaldo.');
    const { pago, isr } = opciones;
    const corte = corteDe(anio, pago);
    const tablas = await this.tablas.paraNomina(tipoNomina, corte, 'M');
    const porClave = new Map([...tablas.conceptos.values()].map((c) => [c.clave, c]));
    const clave = (n: number): ConceptoMotor => {
      const c = porClave.get(n);
      if (!c) throw new BadRequestException(`Falta la clave ${String(n).padStart(3, '0')} en el catálogo de conceptos de esta nómina.`);
      return c;
    };

    const tabulador = await this.tablas.tabuladorVigente(corte);
    const pagadoAntes = await this.delSistemaAnterior(tipoNomina, anio, pago);
    const cobrado = pagadoAntes ? this.porPersona(await this.lineas([pagadoAntes.calculoId])) : null;
    const empleados = await this.empleados.findAll({
      where: cobrado
        ? { id: [...cobrado.keys()] }
        : { tipoNomina, estado: { [Op.ne]: 'baja' }, fechaAlta: { [Op.lte]: corte } },
      include: [{ model: DescuentoPlazo, where: { activo: true }, required: false }],
      order: [['id', 'ASC']],
    });
    const [pagos, recibos, altas, permisos, ultimoPago] = await Promise.all([
      this.pagadoEnElAnio(tipoNomina, anio, pago),
      this.recibosDelAnio(tipoNomina, anio, QUINCENAS_PAGO[pago][1]),
      this.altasDelSistemaAnterior(tipoNomina),
      this.permisos(tipoNomina, `${anio}-01-01`, corte),
      this.ultimoPagoAnual(tipoNomina, anio, pago),
    ]);

    const reglas = {
      anio, pago, isr, parametros: tablas.parametros, tarifa: tablas.isr, aguinaldo: clave(nomina.aguinaldo),
      prima: nomina.prima ? clave(nomina.prima) : null, claveIsr: clave(nomina.isr), tasaIsrAnterior: nomina.tasaIsr,
    };
    const personas = empleados.map((empleado): PersonaAguinaldo => {
      const tab = tabulador.get(`${empleado.nivel}-${empleado.rango}`) ?? null;
      const suyos = recibos.get(empleado.id) ?? [];
      // La fecha de alta de quien viene del sistema anterior es la de su primer TXT; la buena es la de ingreso.
      const fechaAlta = altas.has(empleado.id) ? (empleado.fechaIngresoGobierno ?? empleado.fechaAlta) : empleado.fechaAlta;
      const diasPermiso = (permisos.get(empleado.id) ?? [])
        .filter((p) => p.hasta >= fechaAlta)
        .reduce((s, p) => s + dias(p.desde > fechaAlta ? p.desde : fechaAlta, p.hasta), 0);
      const pagado = pagos.get(empleado.id) ?? { aguinaldo: 0, prima: 0 };
      const avisos: string[] = [];

      // Para comparar con un pago ya hecho, el sueldo es el que cobraba entonces, no el del tabulador de hoy.
      const referencia = pago === 'abril' ? [7, 8, 6, 5] : [24, 23, 22];
      const cobraba = cobrado ? referencia.map((q) => suyos.find((r) => r.quincena === q)?.sueldo).find((s) => s) : undefined;
      const base = tipoNomina === 'D' ? (tablas.parametros.baseAguinaldoDiputados ?? 0) : 0;
      const sueldoMensual = base > 0 ? base * 2 : cobrado ? (cobraba ?? 0) * 2 : (tab?.sueldoMensual ?? 0);

      const resultado = calcularAguinaldo(
        {
          sueldoMensual, fechaAlta, diasPermiso, pagado,
          pensiones: this.pensiones(empleado, suyos, ultimoPago.get(empleado.id), clave(nomina.pension), avisos),
          baseIsrQuincena: suyos.at(-1)?.baseIsr ?? 0,
        },
        reglas,
      );
      const niveles = [...new Set([...suyos.map((r) => `${r.nivel}-${r.rango}`), ...(cobrado ? [] : [`${empleado.nivel}-${empleado.rango}`])])];
      if (niveles.length > 1) avisos.push(`Cambió de nivel en el año (${niveles.join(', ')}): se calcula con el sueldo de hoy; revisa si se ajusta.`);
      const aMano = [...(ultimoPago.get(empleado.id) ?? new Map<number, number>()).keys()].filter((c) => A_MANO.includes(c));
      if (aMano.length) avisos.push(`En el pago anterior se le descontó la ${aMano.join(', ')} a mano; aquí no se descuenta.`);
      if (!cobrado && !empleado.pagoCheque && !empleado.cuentaBancaria) avisos.push('Sin cuenta bancaria.');
      resultado.observaciones.push(...avisos);

      const antes = cobrado?.get(empleado.id);
      return {
        empleado, tab, fechaAlta, diasPermiso, resultado,
        anticipo: pago === 'diciembre' ? pagado : { aguinaldo: 0, prima: 0 },
        yaPagado: antes ? { aguinaldo: (antes.get(38) ?? 0) + (antes.get(138) ?? 0), prima: (antes.get(37) ?? 0) + (antes.get(137) ?? 0) } : null,
      };
    });
    return { tablas, tabulador, personas, pagadoAntes };
  }

  /**
   * Pensión alimenticia: el porcentaje registrado en sus descuentos. Si no está registrado pero se le
   * sigue descontando en la quincena, el que se le aplicó en el pago anual anterior; y se avisa.
   */
  private pensiones(
    empleado: Empleado,
    recibos: { pension: number }[],
    ultimo: Map<number, number> | undefined,
    concepto: ConceptoMotor,
    avisos: string[],
  ) {
    const registradas = empleado.descuentosPlazo.filter((d) => d.porcentaje && (d.quincenasPendientes === null || d.quincenasPendientes > 0));
    if (registradas.length) return registradas.map((d) => ({ concepto, porcentaje: d.porcentaje! }));
    const de = (c: number) => ultimo?.get(c) ?? 0;
    if (!recibos.slice(-2).some((r) => r.pension)) {
      if (de(502) + de(602)) avisos.push('En su pago anual anterior se le descontó pensión alimenticia, pero ya no la trae en la quincena: no se le descontó. Revísalo.');
      return [];
    }
    const base = de(37) + de(38) + de(137) + de(138) - de(501) - de(601);
    const exacto = base > 0 ? (100 * (de(502) + de(602))) / base : 0;
    const porcentaje = Math.round(exacto * 2) / 2;
    if (porcentaje > 0 && Math.abs(exacto - porcentaje) < 0.05) {
      avisos.push(`Pensión alimenticia: se usó el ${porcentaje} % de su pago anual anterior; confírmalo.`);
      return [{ concepto, porcentaje }];
    }
    avisos.push('Tiene pensión alimenticia y no se sabe su porcentaje: NO se le descontó. Regístralo en sus descuentos.');
    return [];
  }

  /** El mismo pago hecho por el sistema anterior (archivo 0101_0430 o 0501_1231). */
  async delSistemaAnterior(tipo: string, anio: number, pago: PagoAguinaldo) {
    const [desde, hasta] = QUINCENAS_PAGO[pago];
    const [fila] = await this.consulta<{ id: number; quincena: number }>(
      `SELECT c.id, p.quincena FROM calculos c JOIN periodos p ON p.id = c.periodo_id
       WHERE p.tipo_nomina = :tipo AND p.anio = :anio AND p.quincena BETWEEN :desde AND :hasta
         AND c.tipo = 'legado' AND c.error IS NOT NULL AND c.estado = 'terminado'
         AND EXISTS (SELECT 1 FROM recibos r JOIN recibo_conceptos rc ON rc.recibo_id = r.id
                     WHERE r.calculo_id = c.id AND rc.clave IN (38, 138))
       ORDER BY c.id DESC LIMIT 1`,
      { tipo, anio, desde, hasta },
    );
    return fila ? { calculoId: fila.id, quincena: fila.quincena } : null;
  }

  /** Aguinaldo y prima ya cobrados en el año, sin contar este mismo pago. */
  private async pagadoEnElAnio(tipo: string, anio: number, pago: PagoAguinaldo) {
    const [desde, hasta] = QUINCENAS_PAGO[pago];
    const filas = await this.consulta<{ empleado_id: number; aguinaldo: number; prima: number }>(
      `WITH del_anio AS (
         SELECT c.id, c.periodo_id, c.tipo, c.error, c.tablas->'aguinaldo'->>'pago' pago, p.quincena
         FROM calculos c JOIN periodos p ON p.id = c.periodo_id
         WHERE p.tipo_nomina = :tipo AND p.anio = :anio AND p.quincena <= :hasta AND c.estado = 'terminado')
       SELECT r.empleado_id,
              sum(rc.importe) FILTER (WHERE rc.clave IN (38, 138))::float aguinaldo,
              sum(rc.importe) FILTER (WHERE rc.clave IN (37, 137))::float prima
       FROM del_anio c JOIN recibos r ON r.calculo_id = c.id JOIN recibo_conceptos rc ON rc.recibo_id = r.id
       WHERE rc.clave IN (37, 38, 137, 138) AND (
         c.tipo = 'nomina'
         OR (c.tipo = 'aguinaldo' AND c.pago IS DISTINCT FROM :pago)
         OR (c.tipo = 'legado' AND c.error IS NULL
             AND NOT EXISTS (SELECT 1 FROM del_anio n WHERE n.periodo_id = c.periodo_id AND n.tipo = 'nomina'))
         OR (c.tipo = 'legado' AND c.error IS NOT NULL AND c.quincena < :desde))
       GROUP BY 1`,
      { tipo, anio, pago, desde, hasta },
    );
    return new Map(filas.map((f) => [f.empleado_id, { aguinaldo: f.aguinaldo ?? 0, prima: f.prima ?? 0 }]));
  }

  /** Recibos ordinarios del año, en orden: sueldo, nivel, base de ISR y si traía pensión. */
  private async recibosDelAnio(tipo: string, anio: number, hasta: number) {
    const filas = await this.consulta<{ empleado_id: number; quincena: number; nivel: number; rango: number; base_isr: number; sueldo: number; pension: number }>(
      `WITH ordinarios AS (
         SELECT DISTINCT ON (p.id) c.id, p.quincena FROM calculos c JOIN periodos p ON p.id = c.periodo_id
         WHERE p.tipo_nomina = :tipo AND p.anio = :anio AND p.quincena <= :hasta AND c.estado = 'terminado'
           AND (c.tipo = 'nomina' OR (c.tipo = 'legado' AND c.error IS NULL))
         ORDER BY p.id, (c.tipo = 'nomina') DESC, c.id DESC)
       SELECT r.empleado_id, o.quincena, r.nivel, r.rango, r.base_isr::float base_isr,
              coalesce(sum(rc.importe) FILTER (WHERE rc.clave = 1), 0)::float sueldo,
              coalesce(sum(rc.importe) FILTER (WHERE rc.clave IN (502, 602)), 0)::float pension
       FROM ordinarios o JOIN recibos r ON r.calculo_id = o.id JOIN recibo_conceptos rc ON rc.recibo_id = r.id
       GROUP BY r.id, o.quincena ORDER BY o.quincena`,
      { tipo, anio, hasta },
    );
    return agrupar(filas, (f) => ({ quincena: f.quincena, nivel: f.nivel, rango: f.rango, baseIsr: f.base_isr, sueldo: f.sueldo, pension: f.pension }));
  }

  /** A quiénes dio de alta la carga del sistema anterior y no han reingresado en SIGenom. */
  private async altasDelSistemaAnterior(tipo: string) {
    const filas = await this.consulta<{ empleado_id: number }>(
      `SELECT empleado_id FROM (
         SELECT DISTINCT ON (m.empleado_id) m.empleado_id, m.registrado_por FROM movimientos_personal m
         JOIN empleados e ON e.id = m.empleado_id
         WHERE e.tipo_nomina = :tipo AND m.tipo IN ('alta', 'reingreso') AND NOT m.cancelado
         ORDER BY m.empleado_id, m.fecha_inicio DESC, m.id DESC) u WHERE registrado_por = 'LEGADO'`,
      { tipo },
    );
    return new Set(filas.map((f) => f.empleado_id));
  }

  /** Licencias sin goce, recortadas al año. */
  private async permisos(tipo: string, inicio: string, corte: string) {
    const filas = await this.consulta<{ empleado_id: number; desde: string; hasta: string }>(
      `SELECT m.empleado_id, greatest(m.fecha_inicio, :inicio::date)::text desde, least(coalesce(m.fecha_fin, :corte::date), :corte::date)::text hasta
       FROM movimientos_personal m JOIN empleados e ON e.id = m.empleado_id
       WHERE e.tipo_nomina = :tipo AND m.tipo = 'permiso' AND NOT m.cancelado
         AND m.fecha_inicio <= :corte AND coalesce(m.fecha_fin, :corte::date) >= :inicio`,
      { tipo, inicio, corte },
    );
    return agrupar(filas, (f) => ({ desde: f.desde, hasta: f.hasta }));
  }

  /** Lo que cada quien cobró y se le descontó en el pago anual inmediato anterior (puede ser del otro año). */
  private async ultimoPagoAnual(tipo: string, anio: number, pago: PagoAguinaldo) {
    const [fila] = await this.consulta<{ id: number }>(
      `SELECT c.id FROM calculos c JOIN periodos p ON p.id = c.periodo_id
       WHERE p.tipo_nomina = :tipo AND c.estado = 'terminado' AND p.anio * 100 + p.quincena < :antes
         AND (c.tipo = 'aguinaldo' OR (c.tipo = 'legado' AND c.error IS NOT NULL
              AND EXISTS (SELECT 1 FROM recibos r JOIN recibo_conceptos rc ON rc.recibo_id = r.id
                          WHERE r.calculo_id = c.id AND rc.clave IN (38, 138))))
       ORDER BY p.anio DESC, p.quincena DESC, c.id DESC LIMIT 1`,
      { tipo, antes: anio * 100 + QUINCENAS_PAGO[pago][0] },
    );
    return fila ? this.porPersona(await this.lineas([fila.id])) : new Map<number, Map<number, number>>();
  }

  private lineas(calculos: number[]) {
    return this.consulta<Renglon>(
      `SELECT r.empleado_id, rc.clave, sum(rc.importe)::float importe FROM recibos r JOIN recibo_conceptos rc ON rc.recibo_id = r.id
       WHERE r.calculo_id IN (:calculos) GROUP BY 1, 2`,
      { calculos },
    );
  }

  private porPersona(lineas: Renglon[]) {
    const mapa = new Map<number, Map<number, number>>();
    for (const l of lineas) {
      const suyas = mapa.get(l.empleado_id) ?? new Map<number, number>();
      suyas.set(l.clave, l.importe);
      mapa.set(l.empleado_id, suyas);
    }
    return mapa;
  }

  private consulta<T extends object>(sql: string, replacements: Record<string, unknown>) {
    return this.empleados.sequelize!.query<T>(sql, { type: QueryTypes.SELECT, replacements });
  }
}

const dias = (desde: string, hasta: string) => Math.round((Date.parse(hasta) - Date.parse(desde)) / 86_400_000) + 1;

function agrupar<F extends { empleado_id: number }, T>(filas: F[], vista: (f: F) => T) {
  const mapa = new Map<number, T[]>();
  for (const f of filas) {
    const lista = mapa.get(f.empleado_id);
    if (lista) lista.push(vista(f));
    else mapa.set(f.empleado_id, [vista(f)]);
  }
  return mapa;
}
