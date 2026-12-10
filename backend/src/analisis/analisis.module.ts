import { BadRequestException, Controller, Get, Injectable, Module, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { InjectConnection } from '@nestjs/sequelize';
import { QueryTypes, Sequelize } from 'sequelize';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { tablaAExcel } from '../common/excel';
import { TablasService } from '../common/tablas.service';
import { homologar, type PersonaHomologar, type Regla } from './homologacion';
import type { TablasMotor } from '../motor/tipos';

type Evidencia = Pick<TablasMotor, 'parametros' | 'isr' | 'subsidio'>;

/** Lo que el navegador necesita para repetir el ISR de un cálculo. */
const metodoDe = (t: Evidencia) => ({
  mensual: !!t.parametros.isrMensual,
  ajuste: !!t.parametros.isrAjusteMensual,
  redondeo: t.parametros.redondeoIsr ?? 1,
  minimo: t.parametros.isrMinimo ?? 0,
  tarifa: t.isr.map((f) => [f.limiteInferior, f.cuotaFija, f.porcentaje]),
  subsidio: t.subsidio.map((f) => [f.ingresoDesde, f.subsidio]),
});

/**
 * Datos para el Análisis de ISR: todas las líneas de los recibos pagados de una nómina en un año,
 * en forma compacta, más la tarifa y el catálogo de claves. El navegador recalcula el ISR con las
 * marcas que la persona cambie, como la "Calculadora ISR Nómina" que trabajaba sobre los TXT.
 */
@Injectable()
export class AnalisisService {
  constructor(
    @InjectConnection() private readonly db: Sequelize,
    private readonly tablas: TablasService,
  ) {}

  async datos(tipoNomina: string, anio: number) {
    const consulta = <T extends object>(sql: string) =>
      this.db.query<T>(sql, { replacements: { tipo: tipoNomina, anio }, type: QueryTypes.SELECT });

    // El cálculo vigente de cada quincena y tipo (nómina, aguinaldo, prima): lo que sí se pagó.
    const calculos = `
      SELECT DISTINCT ON (c.periodo_id, c.tipo) c.id, c.tipo, p.anio, p.quincena, p.estado, c.tablas
      FROM calculos c JOIN periodos p ON p.id = c.periodo_id
      WHERE p.tipo_nomina = :tipo AND p.anio = :anio AND c.estado = 'terminado'
        AND c.tipo IN ('nomina', 'aguinaldo', 'prima_vacacional')
      ORDER BY c.periodo_id, c.tipo, c.id DESC`;

    const [periodos, recibos, lineas, anios] = await Promise.all([
      consulta<{ id: number; tipo: string; anio: number; quincena: number; estado: string; tablas: Evidencia | null }>(`${calculos}`),
      consulta<{ id: number; calculo_id: number; empleado_id: number; nombre: string; rfc: string; adscripcion: string | null; nivel: number; rango: number; dias: string }>(`
        SELECT r.id, r.calculo_id, r.empleado_id, r.nombre, r.rfc, a.descripcion adscripcion, r.nivel, r.rango, r.dias
        FROM recibos r LEFT JOIN adscripciones a ON a.id = r.adscripcion_id
        WHERE r.calculo_id IN (SELECT id FROM (${calculos}) x)
        ORDER BY r.nombre, r.id`),
      consulta<{ recibo_id: number; concepto_id: number; importe: string }>(`
        SELECT rc.recibo_id, rc.concepto_id, rc.importe FROM recibo_conceptos rc
        WHERE rc.recibo_id IN (SELECT r.id FROM recibos r WHERE r.calculo_id IN (SELECT id FROM (${calculos}) x))`),
      consulta<{ anio: number }>(`SELECT DISTINCT anio FROM periodos WHERE tipo_nomina = :tipo ORDER BY anio DESC`),
    ]);

    let tablas;
    let quincenales;
    try {
      tablas = await this.tablas.paraNomina(tipoNomina, `${anio}-12-31`);
      quincenales = await this.tablas.paraNomina(tipoNomina, `${anio}-12-31`, 'Q');
    } catch {
      throw new BadRequestException(`No hay tarifa de ISR vigente para ${anio}.`);
    }

    // Índices en lugar de repetir textos: con miles de recibos la respuesta sigue siendo ligera.
    const indicePeriodo = new Map(periodos.map((p, i) => [p.id, i]));
    const empleados: { id: number; nombre: string; rfc: string; adscripcion: string; nivel: number; rango: number }[] = [];
    const indiceEmpleado = new Map<number, number>();
    const indiceRecibo = new Map<number, number>();
    const listaRecibos = recibos.map((r, i) => {
      if (!indiceEmpleado.has(r.empleado_id)) {
        indiceEmpleado.set(r.empleado_id, empleados.length);
        empleados.push({ id: r.empleado_id, nombre: r.nombre, rfc: r.rfc, adscripcion: r.adscripcion ?? '—', nivel: r.nivel, rango: r.rango });
      }
      indiceRecibo.set(r.id, i);
      return { id: r.id, e: indiceEmpleado.get(r.empleado_id)!, p: indicePeriodo.get(r.calculo_id)!, dias: Number(r.dias) };
    });

    // Cada cálculo con las tablas que guardó; los anteriores a que se guardaran usaron la tarifa quincenal.
    const metodos: { llave: string; metodo: ReturnType<typeof metodoDe> }[] = [];
    const indiceMetodo = periodos.map((p) => {
      const metodo = metodoDe(p.tablas ?? quincenales);
      const llave = JSON.stringify(metodo);
      const i = metodos.findIndex((m) => m.llave === llave);
      return i >= 0 ? i : metodos.push({ llave, metodo }) - 1;
    });

    return {
      tipoNomina,
      anio,
      anios: anios.map((a) => a.anio),
      parametros: { umaDiaria: tablas.parametros.umaDiaria, diasQuincena: tablas.parametros.diasQuincena },
      tarifa: tablas.isr.map((f) => [f.limiteInferior, f.cuotaFija, f.porcentaje]),
      subsidio: tablas.subsidio.map((f) => [f.ingresoDesde, f.subsidio]),
      conceptos: [...tablas.conceptos.values()]
        .sort((a, b) => b.naturaleza.localeCompare(a.naturaleza) || a.clave - b.clave)
        .map((c) => ({ id: c.id, clave: c.clave, descripcion: c.descripcion, naturaleza: c.naturaleza, gravaIsr: c.gravaIsr, calculado: c.calculado })),
      periodos: periodos.map((p, i) => ({ tipo: p.tipo, anio: p.anio, quincena: p.quincena, cerrado: p.estado === 'cerrado', metodo: indiceMetodo[i] })),
      metodos: metodos.map((m) => m.metodo),
      empleados,
      recibos: listaRecibos,
      // [índice del recibo, concepto, importe en centavos]
      lineas: lineas.map((l) => [indiceRecibo.get(l.recibo_id)!, l.concepto_id, Math.round(Number(l.importe) * 100)]),
    };
  }
}

@Controller('analisis')
@UseGuards(JwtAuthGuard)
export class AnalisisController {
  constructor(private readonly analisis: AnalisisService) {}

  @Get()
  datos(@Query('tipoNomina') tipoNomina = 'P', @Query('anio') anio?: string) {
    const elegido = Number(anio) || new Date().getFullYear();
    return this.analisis.datos(tipoNomina, elegido);
  }
}

/** Simulación de homologar rangos: no guarda ni cambia nada. */
@Injectable()
export class HomologacionService {
  constructor(@InjectConnection() private readonly db: Sequelize) {}

  async simular(q: Record<string, string>) {
    const periodoId = Number(q['periodoId']);
    const conceptoIds = (q['conceptos'] ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
    if (!periodoId) throw new BadRequestException('Elige la quincena.');
    if (!conceptoIds.length) throw new BadRequestException('Elige al menos una clave.');
    const regla: Regla = q['regla'] === 'mismo-costo' || q['regla'] === 'nadie-cambia' ? q['regla'] : 'nadie-baja';
    const rangos = Math.min(60, Math.max(1, Number(q['rangos']) || 5));
    // "3:8,14:12" = el nivel 3 con 8 rangos y el 14 con 12.
    const porNivel: Record<number, number> = {};
    for (const par of (q['niveles'] ?? '').split(',').filter(Boolean)) {
      const [nivel, n] = par.split(':').map(Number);
      if (Number.isInteger(nivel) && n >= 1) porNivel[nivel] = Math.min(200, Math.floor(n));
    }

    // Otra estructura: rangos fijos por nivel y más niveles ("estructura=niveles&niveles=50").
    const porNiveles = q['estructura'] === 'niveles';
    const nivelesNuevos = porNiveles ? Math.min(200, Math.max(1, Number(q['nivelesNuevos']) || 50)) : 0;
    const reglaFinal: Regla = porNiveles && regla === 'nadie-cambia' ? 'nadie-baja' : regla;

    const [periodo] = await this.db.query<{ tipo_nomina: string; anio: number; quincena: number; fecha_fin: string }>(
      'SELECT tipo_nomina, anio, quincena, fecha_fin FROM periodos WHERE id = :periodoId',
      { replacements: { periodoId }, type: QueryTypes.SELECT },
    );
    if (!periodo) throw new BadRequestException('La quincena no existe.');

    // Otras nóminas que entran a la misma corrida (los diputados): misma quincena y mismas claves.
    const otras = (q['tambien'] ?? '').split(',').map((s) => s.trim().toUpperCase()).filter((s) => /^[A-Z]$/.test(s) && s !== periodo.tipo_nomina);
    const extras = (
      await Promise.all(
        [...new Set(otras)].map(async (tipo) => {
          const [nomina] = await this.db.query<{ nombre: string; periodo_id: number | null }>(
            `SELECT tn.nombre, (SELECT id FROM periodos p WHERE p.tipo_nomina = tn.clave AND p.anio = :anio AND p.quincena = :quincena) periodo_id
             FROM tipos_nomina tn WHERE tn.clave = :tipo`,
            { replacements: { tipo, anio: periodo.anio, quincena: periodo.quincena }, type: QueryTypes.SELECT },
          );
          if (!nomina) return [];
          return this.db.query<{ id: number; nombre: string; adscripcion: string | null; nivel: number; rango: number; tabulador: string; sueldo_mensual: string; compensacion_mensual: string; clave: string; nomina: string }>(
            `SELECT e.id, concat_ws(' ', e.apellido_paterno, e.apellido_materno, e.nombres) nombre, a.descripcion adscripcion,
                    e.nivel, e.rango, :nomina nomina,
                    COALESCE((SELECT round((t.sueldo_mensual + t.compensacion_mensual + t.gratificacion_mensual) / 2, 2)
                              FROM tabulador t WHERE t.nivel = e.nivel AND t.rango = e.rango AND t.vigencia <= :fecha
                              ORDER BY t.vigencia DESC LIMIT 1), 0) tabulador,
                    COALESCE(tb.sueldo_mensual, 0) sueldo_mensual, COALESCE(tb.compensacion_mensual, 0) compensacion_mensual,
                    COALESCE((SELECT sum(c.importe) FROM capturas c JOIN conceptos k ON k.id = c.concepto_id
                              WHERE c.periodo_id = :periodoOtra AND c.empleado_id = e.id AND k.clave IN (SELECT clave FROM conceptos WHERE id IN (:conceptoIds))),
                             (SELECT sum(ec.importe) FROM empleado_conceptos ec JOIN conceptos k ON k.id = ec.concepto_id
                              WHERE ec.empleado_id = e.id AND k.clave IN (SELECT clave FROM conceptos WHERE id IN (:conceptoIds))), 0) clave
             FROM empleados e LEFT JOIN adscripciones a ON a.id = e.adscripcion_id
             LEFT JOIN LATERAL (SELECT t.sueldo_mensual, t.compensacion_mensual FROM tabulador t
                                WHERE t.nivel = e.nivel AND t.rango = e.rango AND t.vigencia <= :fecha ORDER BY t.vigencia DESC LIMIT 1) tb ON true
             WHERE e.tipo_nomina = :tipo AND e.estado = 'activo'`,
            { replacements: { tipo, nomina: nomina.nombre, periodoOtra: nomina.periodo_id ?? 0, conceptoIds, fecha: periodo.fecha_fin }, type: QueryTypes.SELECT },
          );
        }),
      )
    ).flat();

    const [claves, filas] = await Promise.all([
      this.db.query<{ id: number; clave: number; descripcion: string }>(
        'SELECT id, clave, descripcion FROM conceptos WHERE id IN (:conceptoIds) AND tipo_nomina = :tipo ORDER BY clave',
        { replacements: { conceptoIds, tipo: periodo.tipo_nomina }, type: QueryTypes.SELECT },
      ),
      // Lo que cobra de la clave: lo capturado en la quincena y, si no hay, su clave fija.
      this.db.query<{ id: number; nombre: string; adscripcion: string | null; nivel: number; rango: number; tabulador: string; sueldo_mensual: string; compensacion_mensual: string; clave: string }>(
        `SELECT e.id, concat_ws(' ', e.apellido_paterno, e.apellido_materno, e.nombres) nombre, a.descripcion adscripcion,
                e.nivel, e.rango,
                COALESCE((SELECT round((t.sueldo_mensual + t.compensacion_mensual + t.gratificacion_mensual) / 2, 2)
                          FROM tabulador t WHERE t.nivel = e.nivel AND t.rango = e.rango AND t.vigencia <= :fecha
                          ORDER BY t.vigencia DESC LIMIT 1), 0) tabulador,
                    COALESCE(tb.sueldo_mensual, 0) sueldo_mensual, COALESCE(tb.compensacion_mensual, 0) compensacion_mensual,
                COALESCE((SELECT sum(c.importe) FROM capturas c WHERE c.periodo_id = :periodoId AND c.empleado_id = e.id AND c.concepto_id IN (:conceptoIds)),
                         (SELECT sum(ec.importe) FROM empleado_conceptos ec WHERE ec.empleado_id = e.id AND ec.concepto_id IN (:conceptoIds)), 0) clave
         FROM empleados e LEFT JOIN adscripciones a ON a.id = e.adscripcion_id
             LEFT JOIN LATERAL (SELECT t.sueldo_mensual, t.compensacion_mensual FROM tabulador t
                                WHERE t.nivel = e.nivel AND t.rango = e.rango AND t.vigencia <= :fecha ORDER BY t.vigencia DESC LIMIT 1) tb ON true
         WHERE e.tipo_nomina = :tipo AND e.estado = 'activo'`,
        { replacements: { periodoId, conceptoIds, tipo: periodo.tipo_nomina, fecha: periodo.fecha_fin }, type: QueryTypes.SELECT },
      ),
    ]);
    if (!claves.length) throw new BadRequestException('Esas claves no son de esta nómina.');

    const personas: PersonaHomologar[] = [...filas.map((f) => ({ ...f, nomina: undefined as string | undefined })), ...extras].map((f) => ({
      empleadoId: f.id, nombre: f.nombre, adscripcion: f.adscripcion, nivel: f.nivel, rango: f.rango, nomina: f.nomina, aparte: !!f.nomina,
      tabulador: Number(f.tabulador), clave: Number(f.clave),
      // Por separado, para el Excel. La gratificación sale por diferencia para que las tres sumen el tabulador.
      sueldo: Math.round(Number(f.sueldo_mensual) * 50) / 100,
      compensacion: Math.round(Number(f.compensacion_mensual) * 50) / 100,
    }));
    return {
      quincena: `Q${String(periodo.quincena).padStart(2, '0')}/${periodo.anio}`,
      claves: claves.map((c) => ({ id: c.id, clave: c.clave, nombre: c.descripcion })),
      regla: reglaFinal,
      estructura: porNiveles ? ('niveles' as const) : ('rangos' as const),
      ...homologar(personas, { regla: reglaFinal, rangos, porNivel, nivelesNuevos }),
    };
  }
}

@Controller('homologacion')
@UseGuards(JwtAuthGuard)
export class HomologacionController {
  constructor(private readonly homologacion: HomologacionService) {}

  @Get()
  simular(@Query() q: Record<string, string>) {
    return this.homologacion.simular(q);
  }

  @Get('excel')
  async excel(@Query() q: Record<string, string>, @Res() res: Response) {
    const r = await this.homologacion.simular(q);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="homologacion-de-rangos.xlsx"');
    const desaparece = r.claves.map((c) => String(c.clave).padStart(3, '0')).join(' + ');
    const pesos = (n: number) => Math.round(n * 100) / 100;
    // La clave que desaparece se suma a la gratificación: sueldo base y compensación quedan como están.
    const filas = r.personas.map((p) => {
      const sueldo = p.sueldo ?? 0;
      const compensacion = p.compensacion ?? 0;
      return {
        ...p, sueldo, compensacion, gratificacion: pesos(p.tabulador - sueldo - compensacion),
        sueldoNuevo: sueldo, compensacionNueva: compensacion, gratificacionNueva: pesos(p.propuesto - sueldo - compensacion),
      };
    });
    type Importe = 'sueldo' | 'compensacion' | 'gratificacion' | 'sueldoNuevo' | 'compensacionNueva' | 'gratificacionNueva';
    const suma = (campo: Importe) => pesos(filas.reduce((s, f) => s + f[campo], 0));
    res.send(
      await tablaAExcel({
        titulo: 'Homologación de rangos',
        nota: `Dónde queda el dinero: lo que hoy se paga en la ${desaparece} se suma a la gratificación (012). Sueldo base (001) y compensación (011) no cambian, así que aguinaldo y prima vacacional, que se calculan sobre el sueldo base, quedan igual. Si se mandara a sueldo base, subirían.`,
        subtitulo: `${r.quincena} · ${r.estructura === 'niveles' ? `${r.resumen.niveles} niveles de hasta ${q['rangos'] || 5} rangos · ` : ''}sin ${r.claves.map((c) => String(c.clave).padStart(3, '0')).join(', ')} · ${{ 'nadie-baja': 'nadie baja', 'mismo-costo': 'mismo costo', 'nadie-cambia': 'nadie cambia' }[r.regla]} · importes por quincena`,
        columnas: [
          { clave: 'nombre', titulo: 'Servidor público' },
          { clave: 'adscripcion', titulo: 'Adscripción' },
          ...(r.personas.some((p) => p.nomina) ? [{ clave: 'nomina', titulo: 'Nómina' }] : []),
          { clave: 'nivel', titulo: 'Nivel hoy', tipo: 'numero' },
          { clave: 'rango', titulo: 'Rango hoy', tipo: 'numero' },
          { clave: 'nivelNuevo', titulo: 'Nivel propuesto', tipo: 'numero' },
          { clave: 'rangoNuevo', titulo: 'Rango propuesto', tipo: 'numero' },
          { clave: 'sueldo', titulo: 'Hoy: sueldo base (001)', tipo: 'dinero' },
          { clave: 'compensacion', titulo: 'Hoy: compensación (011)', tipo: 'dinero' },
          { clave: 'gratificacion', titulo: 'Hoy: gratificación (012)', tipo: 'dinero' },
          { clave: 'clave', titulo: `Hoy: ${desaparece} (desaparece)`, tipo: 'dinero' },
          { clave: 'hoy', titulo: 'Cobra hoy', tipo: 'dinero' },
          { clave: 'sueldoNuevo', titulo: 'Propuesto: sueldo base (001)', tipo: 'dinero' },
          { clave: 'compensacionNueva', titulo: 'Propuesto: compensación (011)', tipo: 'dinero' },
          { clave: 'gratificacionNueva', titulo: 'Propuesto: gratificación (012)', tipo: 'dinero' },
          { clave: 'propuesto', titulo: 'Cobraría', tipo: 'dinero' },
          { clave: 'diferencia', titulo: 'Diferencia', tipo: 'dinero' },
        ],
        filas,
        totales: {
          sueldo: suma('sueldo'), compensacion: suma('compensacion'), gratificacion: suma('gratificacion'), clave: r.resumen.costoClave, hoy: r.resumen.costoHoy,
          sueldoNuevo: suma('sueldoNuevo'), compensacionNueva: suma('compensacionNueva'), gratificacionNueva: suma('gratificacionNueva'),
          propuesto: r.resumen.costoPropuesto, diferencia: r.resumen.diferencia,
        },
      }),
    );
  }
}

@Module({
  controllers: [AnalisisController, HomologacionController],
  providers: [AnalisisService, HomologacionService],
})
export class AnalisisModule {}
