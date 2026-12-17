import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/sequelize';
import { Op, QueryTypes, Sequelize } from 'sequelize';
import { hoyMexico, nombreQuincena } from '../common/fechas';
import { EntradaService } from '../common/entrada.service';
import { TablasService } from '../common/tablas.service';
import { Captura, Periodo } from '../database/models/nomina.models';
import { DescuentoPlazo, Empleado, EmpleadoConcepto, MovimientoPersonal } from '../database/models/personal.models';
import { type ConfigDisparos, esMando, partirPago, tablasConDisparos } from '../motor/disparos';
import { claseDeduccion, partidasLegales } from '../motor/timbrado';
import type { ResultadoRecibo, TablasMotor } from '../motor/tipos';
import { calcularRecibo, diasPagables } from '../motor/motor';
import { fechasDeQuincena, quincenaDeFecha } from '../motor/periodos';

export type OrigenClave = 'calculado' | 'fija' | 'plazo' | 'captura';

/**
 * Cómo queda la quincena en curso de una persona, con todas sus claves juntas y de dónde sale cada
 * una. Usa el mismo motor que el worker y no guarda nada: es lo que mostraba la pantalla de
 * captura del sistema anterior (1CAP-Q-N.W) antes de calcular.
 */
@Injectable()
export class QuincenaEmpleadoService {
  constructor(
    private readonly tablas: TablasService,
    private readonly entrada: EntradaService,
    @InjectConnection() private readonly db: Sequelize,
    @InjectModel(Empleado) private readonly empleados: typeof Empleado,
    @InjectModel(Periodo) private readonly periodos: typeof Periodo,
    @InjectModel(Captura) private readonly capturas: typeof Captura,
    @InjectModel(MovimientoPersonal) private readonly movimientos: typeof MovimientoPersonal,
  ) {}

  /**
   * La última pensión alimenticia que le descontó el sistema anterior y a qué porcentaje equivale
   * con su fórmula. Sirve de guía para registrar el porcentaje; no registra nada.
   */
  private async pensionPagada(id: number) {
    const [fila] = await this.db.query<{ anio: number; quincena: number; pension: number; base: number }>(
      `SELECT p.anio, p.quincena, sum(rc.importe) FILTER (WHERE rc.clave IN (502, 602))::float pension,
         (sum(rc.importe) FILTER (WHERE rc.naturaleza = 'P' AND NOT (rc.clave BETWEEN 60 AND 69 OR rc.clave BETWEEN 160 AND 169 OR rc.clave = 417))
          - coalesce(sum(rc.importe) FILTER (WHERE rc.clave IN (:legales)), 0))::float base
       FROM recibos r JOIN calculos c ON c.id = r.calculo_id JOIN periodos p ON p.id = c.periodo_id JOIN recibo_conceptos rc ON rc.recibo_id = r.id
       WHERE r.empleado_id = :id AND c.tipo = 'legado' AND c.estado = 'terminado' AND c.error IS NULL
       GROUP BY p.anio, p.quincena HAVING sum(rc.importe) FILTER (WHERE rc.clave IN (502, 602)) > 0
       ORDER BY p.anio DESC, p.quincena DESC LIMIT 1`,
      { replacements: { id, legales: ISR_Y_CUOTAS }, type: QueryTypes.SELECT },
    );
    if (!fila || fila.base <= 0) return null;
    const exacto = (100 * fila.pension) / fila.base;
    const porcentaje = Math.round(exacto * 10) / 10;
    // Un porcentaje de juzgado es un número cerrado; si no lo es, lo más probable es una cantidad fija.
    return { quincena: nombreQuincena(fila.anio, fila.quincena), importe: fila.pension, porcentaje, cerrado: Math.abs(exacto - porcentaje) < 0.02 };
  }

  async estimar(id: number) {
    const empleado = await this.empleados.findByPk(id, {
      include: [{ model: EmpleadoConcepto }, { model: DescuentoPlazo, where: { activo: true }, required: false }],
    });
    if (!empleado) throw new NotFoundException('El empleado no existe');

    // La quincena abierta de su nómina; si no hay, la que corresponde a hoy.
    const periodo = await this.periodos.findOne({
      where: { tipoNomina: empleado.tipoNomina, estado: { [Op.ne]: 'cerrado' } },
      order: [['anio', 'ASC'], ['quincena', 'ASC']],
    });
    const q = periodo ?? quincenaDeFecha(hoyMexico());
    const fechas = periodo ? { inicio: periodo.fechaInicio, fin: periodo.fechaFin } : fechasDeQuincena(q.anio, q.quincena);

    const [tab, capturas, permisos, generales] = await Promise.all([
      this.tablas.tabuladorVigente(fechas.fin).then((t) => t.get(`${empleado.nivel}-${empleado.rango}`) ?? null),
      periodo ? this.capturas.findAll({ where: { periodoId: periodo.id, empleadoId: id } }) : Promise.resolve([] as Captura[]),
      this.movimientos.findAll({
        where: {
          empleadoId: id,
          tipo: 'permiso',
          cancelado: false,
          fechaInicio: { [Op.lte]: fechas.fin },
          [Op.or]: [{ fechaFin: null }, { fechaFin: { [Op.gte]: fechas.inicio } }],
        },
      }),
      this.tablas.paraNomina(empleado.tipoNomina, fechas.fin),
    ]);
    if (periodo) await this.tablas.aplicarAjustes(generales, periodo.id);
    const disparos = periodo ? ((await this.tablas.disparosDe(periodo.id))?.config ?? null) : null;
    const tablas = disparos ? tablasConDisparos(generales, disparos)[esMando(empleado.nivel, disparos) ? 'mandos' : 'operativos'] : generales;
    const primeraQuincena = periodo ? ((await this.entrada.primerasQuincenas(periodo, [id])).get(id) ?? null) : null;

    const fijos = empleado.conceptosFijos.map((f) => ({ conceptoId: f.conceptoId, importe: f.importe, gravaIsr: f.gravaIsr, timbra: f.timbra }));
    const plazos = empleado.descuentosPlazo
      .filter((d) => d.quincenasPendientes === null || d.quincenasPendientes > 0)
      .map((d) => ({ conceptoId: d.conceptoId, importeQuincenal: d.importeQuincenal, porcentaje: d.porcentaje }));
    const capturados = capturas.map((c) => ({ conceptoId: c.conceptoId, importe: c.importe, gravaIsr: c.gravaIsr, timbra: c.timbra }));

    const resultado = calcularRecibo(
      {
        empleadoId: id,
        sueldoMensual: tab?.sueldoMensual ?? 0,
        compensacionMensual: tab?.compensacionMensual ?? 0,
        gratificacionMensual: tab?.gratificacionMensual ?? 0,
        sci: empleado.sci,
        primeraQuincena,
        dias: diasPagables(fechas, empleado, permisos.map((p) => ({ inicio: p.fechaInicio, fin: p.fechaFin })), tablas.parametros.diasQuincena),
        fijos,
        capturas: capturados,
        descuentosPlazo: plazos,
      },
      tablas,
    );
    if (!tab) resultado.observaciones.unshift(`Nivel ${empleado.nivel} rango ${empleado.rango} no está en el tabulador: no se le calcula sueldo.`);

    // De dónde sale cada línea. Una clave puede venir de dos lados (fija y además capturada).
    const origenes = (conceptoId: number): OrigenClave[] => {
      const lista: OrigenClave[] = [];
      if (tablas.conceptos.get(conceptoId)?.calculado) lista.push('calculado');
      if (fijos.some((f) => f.conceptoId === conceptoId)) lista.push('fija');
      if (plazos.some((p) => p.conceptoId === conceptoId)) lista.push('plazo');
      if (capturados.some((c) => c.conceptoId === conceptoId)) lista.push('captura');
      return lista;
    };

    return {
      periodo: { id: periodo?.id ?? null, nombre: nombreQuincena(q.anio, q.quincena), estado: periodo?.estado ?? null },
      dias: resultado.dias,
      lineas: resultado.lineas.map((l) => ({
        ...l,
        origenes: origenes(l.conceptoId),
        // Lo que se puede editar de la línea: su clave fija y cada captura de la quincena.
        fija: fijos.find((f) => f.conceptoId === l.conceptoId) ?? null,
        capturas: capturas
          .filter((c) => c.conceptoId === l.conceptoId)
          .map((c) => ({ id: c.id, importe: c.importe, gravaIsr: c.gravaIsr, timbra: c.timbra, origen: c.origen, referencia: c.referencia })),
      })),
      baseIsr: resultado.baseIsr,
      baseIssemym: resultado.baseIssemym,
      isrCausado: resultado.isrCausado,
      subsidio: resultado.subsidio,
      totalPercepciones: resultado.totalPercepciones,
      totalDeducciones: resultado.totalDeducciones,
      neto: resultado.neto,
      observaciones: resultado.observaciones,
      pensiones: resultado.pensiones,
      pensionPagada: await this.pensionPagada(id),
      disparos: disparos ? enDisparos(resultado, empleado.nivel, disparos, tablas) : null,
    };
  }
}

/** Claves de ISR y cuotas en lo que pagó el sistema anterior: se restan antes de aplicar el porcentaje de la pensión. */
const ISR_Y_CUOTAS = [501, 511, 512, 549, 601, 611, 612, 649];

/** Cómo se le deposita si la quincena va en dos disparos: los dos comprobantes y, de lo que se cobra en ambos, por qué. */
function enDisparos(resultado: ResultadoRecibo, nivel: number, config: ConfigDisparos, tablas: TablasMotor) {
  const conceptos = [...tablas.conceptos.values()];
  const pago = partirPago(resultado.lineas, nivel, config, conceptos);
  const legales = partidasLegales(conceptos);
  const porClave = new Map(conceptos.map((c) => [c.clave, c]));
  const movidas = new Set(pago.movidos.map((m) => m.clave));
  const [uno, dos] = pago.lineas;
  const repartidos = uno
    .filter((l) => l.naturaleza === 'D' && !l.incluye)
    .flatMap((l) => {
      const otra = dos.find((x) => x.naturaleza === 'D' && !x.incluye && x.clave === l.clave);
      if (!otra) return [];
      const c = porClave.get(l.clave);
      const clase = claseDeduccion({ descripcion: l.descripcion, partida: c?.partida ?? null, calculado: c?.calculado ?? null }, legales);
      const motivo = movidas.has(l.clave)
        ? 'En un depósito no alcanzaba para cobrarlo completo, y el resto pasó al otro.'
        : clase === 'legal'
          ? 'Es una cuota sobre lo que cotiza: se cobra de cada depósito por lo que cotiza en él.'
          : clase === 'pension'
            ? 'Es un porcentaje de lo que cobra: se toma de cada depósito según lo que queda en él después de ISR y cuotas.'
            : 'Se cobra de cada depósito en proporción a lo que se paga en él.';
      return [{ clave: l.clave, descripcion: l.descripcion, total: Math.round((l.importe + otra.importe) * 100) / 100, primero: l.importe, segundo: otra.importe, motivo }];
    });
  return { mando: esMando(nivel, config), enUno: pago.enUno, primero: pago.primero, segundo: pago.segundo, lineas: pago.lineas, repartidos };
}
