import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/sequelize';
import { QueryTypes, Sequelize } from 'sequelize';
import type { TablaReporte } from '../common/excel';
import { MESES, nombreQuincena } from '../common/fechas';
import { REPORTES } from './definiciones';

const NOMBRE = "concat_ws(' ', e.apellido_paterno, e.apellido_materno, e.nombres)";

export interface FiltrosClave {
  periodoId?: number;
  /** Con cálculo: lo que salió en los recibos. Sin él: lo que está cargado para la quincena. */
  calculoId?: number;
  conceptoIds: number[];
}

export interface TablaPorClave extends TablaReporte {
  resumen: { conceptoId: number; clave: string; concepto: string; naturaleza: 'P' | 'D'; personas: number; importe: number }[];
}

export interface FiltrosReporte {
  calculoId?: number;
  tipoNomina?: string;
  anio?: number;
  mes?: number;
  orden?: string;
}

@Injectable()
export class ReportesService {
  constructor(@InjectConnection() private readonly db: Sequelize) {}

  catalogo() {
    return REPORTES.map(({ sql: _sql, ...def }) => def);
  }

  async ejecutar(clave: string, filtros: FiltrosReporte): Promise<TablaReporte> {
    const def = REPORTES.find((r) => r.clave === clave);
    if (!def) throw new NotFoundException('Ese reporte no existe');

    let subtitulo = '';
    let calculos: number[] = [];
    if (def.filtro === 'calculo') {
      if (!filtros.calculoId) throw new BadRequestException('Elige la quincena y el cálculo.');
      subtitulo = await this.describirCalculo(filtros.calculoId);
    } else {
      if (!filtros.tipoNomina) throw new BadRequestException('Elige el tipo de nómina.');
      if (def.filtro !== 'nomina') {
        if (!filtros.anio) throw new BadRequestException('Elige el año.');
        if (def.filtro === 'mes' && !filtros.mes) throw new BadRequestException('Elige el mes.');
        subtitulo = def.filtro === 'mes' ? `${MESES[filtros.mes! - 1]} ${filtros.anio}` : `Año ${filtros.anio}`;
        if (def.sql.includes(':calculos')) {
          calculos = await this.calculosDe(filtros.tipoNomina, filtros.anio, def.filtro === 'mes' ? filtros.mes : undefined);
        }
      }
    }

    const filas =
      def.sql.includes(':calculos') && calculos.length === 0
        ? []
        : await this.db.query<Record<string, unknown>>(def.sql, {
            replacements: {
              calculo: filtros.calculoId ?? null,
              calculos: calculos.length ? calculos : [0],
              tipo: filtros.tipoNomina ?? null,
              anio: filtros.anio ?? null,
              mes: filtros.mes ?? null,
              orden: filtros.orden ?? def.ordenes?.[0]?.valor ?? '',
            },
            type: QueryTypes.SELECT,
          });

    const totales = def.totales
      ? Object.fromEntries(def.totales.map((c) => [c, Math.round(filas.reduce((s, f) => s + Number(f[c] ?? 0), 0) * 100) / 100]))
      : undefined;
    return { titulo: def.titulo, subtitulo, columnas: def.columnas, filas, totales };
  }

  /**
   * Quién tiene una clave en una quincena. Con cálculo, los renglones de sus recibos (incluye lo que
   * calcula el sistema: sueldo, ISR…). Sin cálculo, lo que está cargado y entrará al calcular:
   * capturas de la quincena, claves fijas del empleado y descuentos a plazo activos.
   */
  async porClave(filtros: FiltrosClave): Promise<TablaPorClave> {
    const ids = [...new Set(filtros.conceptoIds.filter((n) => Number.isInteger(n) && n > 0))];
    if (!filtros.periodoId) throw new BadRequestException('Elige la quincena.');
    if (!ids.length) throw new BadRequestException('Elige al menos una clave.');
    const [periodo] = await this.db.query<{ anio: number; quincena: number; tipo: string; nomina: string }>(
      `SELECT p.anio, p.quincena, p.tipo_nomina tipo, t.nombre nomina FROM periodos p
       JOIN tipos_nomina t ON t.clave = p.tipo_nomina WHERE p.id = :id`,
      { replacements: { id: filtros.periodoId }, type: QueryTypes.SELECT },
    );
    if (!periodo) throw new NotFoundException('La quincena no existe');

    const persona = `e.id "empleadoId", ${NOMBRE} nombre, e.curp, a.descripcion adscripcion`;
    const clave = `co.id "conceptoId", lpad(co.clave::text, 3, '0') clave, co.descripcion concepto, co.naturaleza`;
    let subtitulo: string;
    let sql: string;
    if (filtros.calculoId) {
      subtitulo = await this.describirCalculo(filtros.calculoId);
      sql = `SELECT r.empleado_id "empleadoId", r.nombre, r.curp, a.descripcion adscripcion,
                    rc.concepto_id "conceptoId", lpad(rc.clave::text, 3, '0') clave, rc.descripcion concepto, rc.naturaleza,
                    rc.importe::float importe, CASE WHEN rc.timbra THEN 'Sí' ELSE 'No' END timbra,
                    'Recibo calculado' origen, NULL detalle
             FROM recibo_conceptos rc JOIN recibos r ON r.id = rc.recibo_id
             LEFT JOIN adscripciones a ON a.id = r.adscripcion_id
             WHERE r.calculo_id = :calculo AND rc.concepto_id IN (:ids)
               AND EXISTS (SELECT 1 FROM calculos c WHERE c.id = r.calculo_id AND c.periodo_id = :periodo)
             ORDER BY rc.clave, r.nombre`;
    } else {
      subtitulo = `${periodo.nomina} · ${nombreQuincena(periodo.anio, periodo.quincena)} · Cargado para la quincena`;
      const desde = `JOIN empleados e ON e.id = x.empleado_id JOIN conceptos co ON co.id = x.concepto_id
                     LEFT JOIN adscripciones a ON a.id = e.adscripcion_id`;
      const vigente = `x.concepto_id IN (:ids) AND e.tipo_nomina = :tipo AND e.estado <> 'baja'`;
      sql = `SELECT * FROM (
               SELECT ${persona}, ${clave}, x.importe::float importe,
                      CASE WHEN coalesce(x.timbra, co.timbra) THEN 'Sí' ELSE 'No' END timbra,
                      CASE x.origen WHEN 'captura' THEN 'Captura de la quincena' WHEN 'masiva' THEN 'Captura masiva'
                        WHEN 'legado' THEN 'Sistema anterior' ELSE initcap(x.origen) END origen, x.referencia detalle
               FROM capturas x ${desde} WHERE x.periodo_id = :periodo AND x.concepto_id IN (:ids)
               UNION ALL
               SELECT ${persona}, ${clave}, x.importe::float, CASE WHEN coalesce(x.timbra, co.timbra) THEN 'Sí' ELSE 'No' END,
                      'Clave fija del empleado', NULL
               FROM empleado_conceptos x ${desde} WHERE ${vigente}
               UNION ALL
               SELECT ${persona}, ${clave}, x.importe_quincenal::float, CASE WHEN co.timbra THEN 'Sí' ELSE 'No' END,
                      'Descuento a plazo',
                      nullif(concat_ws(' · ', x.beneficiario,
                        CASE WHEN x.porcentaje IS NOT NULL THEN trim(to_char(x.porcentaje, 'FM990.###')) || ' %' END,
                        CASE WHEN x.quincenas_pendientes IS NOT NULL THEN 'faltan ' || x.quincenas_pendientes || ' quincenas' END), '')
               FROM descuentos_plazo x ${desde} WHERE x.activo AND ${vigente}
             ) t ORDER BY clave, nombre`;
    }

    const filas = await this.db.query<Record<string, unknown>>(sql, {
      replacements: { periodo: filtros.periodoId, calculo: filtros.calculoId ?? null, ids, tipo: periodo.tipo },
      type: QueryTypes.SELECT,
    });

    const grupos = new Map<number, { conceptoId: number; clave: string; concepto: string; naturaleza: 'P' | 'D'; gente: Set<number>; centavos: number }>();
    for (const f of filas) {
      const id = Number(f['conceptoId']);
      const g = grupos.get(id) ?? { conceptoId: id, clave: String(f['clave']), concepto: String(f['concepto']), naturaleza: f['naturaleza'] as 'P' | 'D', gente: new Set<number>(), centavos: 0 };
      g.gente.add(Number(f['empleadoId']));
      g.centavos += Math.round(Number(f['importe'] ?? 0) * 100);
      grupos.set(id, g);
    }
    const resumen = [...grupos.values()].map(({ gente, centavos, ...g }) => ({ ...g, personas: gente.size, importe: centavos / 100 }));
    return {
      titulo: 'Búsqueda por clave',
      subtitulo,
      columnas: [
        { clave: 'nombre', titulo: 'Servidor público' },
        { clave: 'curp', titulo: 'CURP' },
        { clave: 'adscripcion', titulo: 'Adscripción' },
        { clave: 'clave', titulo: 'Clave' },
        { clave: 'concepto', titulo: 'Concepto' },
        { clave: 'importe', titulo: 'Importe', tipo: 'dinero' },
        { clave: 'timbra', titulo: 'Se timbra' },
        { clave: 'origen', titulo: 'De dónde viene' },
        { clave: 'detalle', titulo: 'Detalle' },
      ],
      filas,
      totales: { importe: resumen.reduce((s, g) => s + Math.round(g.importe * 100), 0) / 100 },
      resumen,
    };
  }

  /**
   * Lo pagado en un año o un mes: las nóminas terminadas de SIGenom (y aguinaldo o prima). En las
   * quincenas que pagó el sistema anterior y SIGenom no calculó, sus recibos (cálculo legado); sus
   * pagos extraordinarios siempre, porque SIGenom no los reproduce.
   */
  private async calculosDe(tipoNomina: string, anio: number, mes?: number) {
    const filas = await this.db.query<{ id: number }>(
      `WITH del_periodo AS (
         SELECT c.* FROM calculos c JOIN periodos p ON p.id = c.periodo_id
         WHERE p.tipo_nomina = :tipo AND p.anio = :anio AND c.estado = 'terminado'
           ${mes ? 'AND ceil(p.quincena / 2.0) = :mes' : ''})
       SELECT id FROM (
         SELECT DISTINCT ON (periodo_id, tipo) id FROM del_periodo
         WHERE tipo IN ('nomina', 'aguinaldo', 'prima_vacacional') ORDER BY periodo_id, tipo, id DESC) propios
       UNION
       SELECT id FROM del_periodo l
       WHERE l.tipo = 'legado' AND (l.error IS NOT NULL
         OR NOT EXISTS (SELECT 1 FROM del_periodo n WHERE n.periodo_id = l.periodo_id AND n.tipo = 'nomina'))`,
      { replacements: { tipo: tipoNomina, anio, mes: mes ?? null }, type: QueryTypes.SELECT },
    );
    return filas.map((f) => f.id);
  }

  private async describirCalculo(calculoId: number) {
    const [fila] = await this.db.query<{ anio: number; quincena: number; tipo: string; nomina: string }>(
      `SELECT p.anio, p.quincena, c.tipo, t.nombre nomina FROM calculos c
       JOIN periodos p ON p.id = c.periodo_id JOIN tipos_nomina t ON t.clave = p.tipo_nomina WHERE c.id = :id`,
      { replacements: { id: calculoId }, type: QueryTypes.SELECT },
    );
    if (!fila) throw new NotFoundException('El cálculo no existe');
    const tipo = { prenomina: 'Prenómina', nomina: 'Nómina', aguinaldo: 'Aguinaldo y prima', prima_vacacional: 'Prima vacacional', legado: 'Pagado (sistema anterior)' }[fila.tipo] ?? fila.tipo;
    return `${fila.nomina} · ${nombreQuincena(fila.anio, fila.quincena)} · ${tipo}`;
  }
}
