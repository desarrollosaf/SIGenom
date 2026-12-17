import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/sequelize';
import { Op, QueryTypes, Sequelize } from 'sequelize';
import { Concepto } from '../database/models/catalogos.models';
import { Periodo } from '../database/models/nomina.models';
import { DescuentoPlazo, Empleado, EmpleadoConcepto } from '../database/models/personal.models';
import { agrupadasDe, claveOtrosDe, type ConfigDisparos, type DondeDescuento, dondeOmision, esMando, type MarcaClave, NIVEL_MANDO, partirPago, vaEnSegundo } from '../motor/disparos';
import { calcularRecibo } from '../motor/motor';
import { fechasDeQuincena } from '../motor/periodos';
import { claseDeduccion, partidasLegales } from '../motor/timbrado';
import type { ResultadoRecibo } from '../motor/tipos';
import { BitacoraService } from './bitacora.service';
import { EntradaService } from './entrada.service';
import { TablasService } from './tablas.service';

const LOTE = 500;
const CUOTAS = ['issemym_salud', 'issemym_pension', 'issemym_salud_retro', 'issemym_pens_retro', 'sci', 'sci_retro'];
const centavos = (n: number) => Math.round(n * 100);

/** Los dos disparos de una quincena: leerlos, guardarlos y probarlos sin guardar nada. */
@Injectable()
export class DisparosService {
  constructor(
    private readonly tablas: TablasService,
    private readonly entrada: EntradaService,
    private readonly bitacora: BitacoraService,
    @InjectConnection() private readonly db: Sequelize,
    @InjectModel(Periodo) private readonly periodos: typeof Periodo,
    @InjectModel(Concepto) private readonly conceptos: typeof Concepto,
    @InjectModel(Empleado) private readonly empleados: typeof Empleado,
  ) {}

  /** La pantalla: quincenas para probar, lo guardado (o lo de la última quincena que tuvo) y las claves con su importe. */
  async ver(tipoNomina: string, periodoId?: number) {
    const periodos = await this.periodos.findAll({ where: { tipoNomina }, order: [['anio', 'DESC'], ['quincena', 'DESC']], limit: 24 });
    const conCapturas = periodos.length
      ? new Set(
          (await this.db.query<{ id: number }>('SELECT DISTINCT periodo_id id FROM capturas WHERE periodo_id IN (:ids)', {
            replacements: { ids: periodos.map((p) => p.id) }, type: QueryTypes.SELECT,
          })).map((x) => x.id),
        )
      : new Set<number>();
    // Por omisión, la última que tiene algo capturado: es la que se parece a la que sigue.
    const periodo = periodos.find((p) => p.id === periodoId) ?? periodos.find((p) => conCapturas.has(p.id)) ?? periodos[0];
    if (!periodo) throw new BadRequestException('Esta nómina todavía no tiene quincenas.');
    const disponible = await this.tablas.hayDisparos();
    const guardado = await this.tablas.disparosDe(periodo.id);
    const anterior = guardado || !disponible ? null : await this.ultimos(periodo);
    const [catalogo, usos] = await Promise.all([
      this.conceptos.findAll({ where: { tipoNomina, activo: true }, order: [['clave', 'ASC']] }),
      this.db.query<{ concepto_id: number; personas: number; total: number }>(
        `SELECT rc.concepto_id, count(*)::int personas, sum(rc.importe)::float total FROM recibo_conceptos rc JOIN recibos r ON r.id = rc.recibo_id
         WHERE r.calculo_id = (SELECT id FROM calculos WHERE periodo_id = :periodo AND estado = 'terminado'
           AND (tipo IN ('prenomina', 'nomina') OR (tipo = 'legado' AND error IS NULL)) ORDER BY (tipo = 'legado'), id DESC LIMIT 1)
         GROUP BY 1`,
        { replacements: { periodo: periodo.id }, type: QueryTypes.SELECT },
      ),
    ]);
    const uso = new Map(usos.map((u) => [u.concepto_id, u]));
    const config: ConfigDisparos = guardado?.config ?? anterior?.config ?? { nivelMando: NIVEL_MANDO, mandosTodo: true, claves: {} };
    const legales = partidasLegales(catalogo);
    const vacia: ConfigDisparos = { nivelMando: config.nivelMando, mandosTodo: config.mandosTodo, claves: {} };
    return {
      periodos: periodos.map((p) => ({ id: p.id, anio: p.anio, quincena: p.quincena, estado: p.estado, conCapturas: conCapturas.has(p.id) })),
      periodoId: periodo.id,
      abierta: periodo.estado !== 'cerrado',
      disponible,
      guardado: guardado ? { sustento: guardado.sustento, usuario: guardado.usuario, fecha: guardado.fecha } : null,
      copiadoDe: anterior?.quincena ?? null,
      config,
      descuentos: catalogo
        .filter((c) => c.naturaleza === 'D')
        .map((c) => ({
          clave: c.clave,
          descripcion: c.descripcion,
          personas: uso.get(c.id)?.personas ?? 0,
          total: uso.get(c.id)?.total ?? 0,
          omision: dondeOmision(c.clave, claseDeduccion(c, legales), c.calculado),
        })),
      agrupadas: agrupadasDe(config),
      claveOtros: claveOtrosDe(config),
      claves: catalogo.filter((c) => c.naturaleza === 'P').map((c) => ({
        clave: c.clave,
        descripcion: c.descripcion,
        personas: uso.get(c.id)?.personas ?? 0,
        total: uso.get(c.id)?.total ?? 0,
        catalogo: { segundo: vaEnSegundo(c.clave, vacia), grava: c.gravaIsr, timbra: c.timbra, cotiza: Number(c.factorIssemym) > 0 },
      })),
    };
  }

  /**
   * Calcula a toda la nómina con lo capturado en esa quincena, dos veces: como está el catálogo y con
   * los disparos. No guarda nada.
   * @param empleadoId solo a esa persona, con sus dos comprobantes.
   * @param como para probar una quincena que aún no se abre con las capturas de otra.
   * @param soloDistintas regresa solo a quienes no cobran lo mismo que les pagó el sistema anterior.
   */
  async simular(periodoId: number, config: ConfigDisparos, como?: { anio: number; quincena: number }, empleadoId?: number, soloDistintas = false) {
    const guardado = await this.periodos.findByPk(periodoId);
    if (!guardado) throw new BadRequestException('La quincena no existe.');
    const limpia = this.limpiar(config);
    await this.otrosLibre(guardado.tipoNomina, limpia);
    // Lo que pagó el sistema anterior en esa quincena, por persona; el extraordinario (con nota) no cuenta.
    const pagado = new Map(
      como
        ? []
        : (await this.db.query<{ empleado_id: number; nombre: string; nivel: number; rango: number; neto: number }>(
            `SELECT r.empleado_id, max(r.nombre) nombre, max(r.nivel)::int nivel, max(r.rango)::int rango, sum(r.neto)::float neto
             FROM recibos r JOIN calculos c ON c.id = r.calculo_id
             WHERE c.periodo_id = :periodoId AND c.tipo = 'legado' AND c.estado = 'terminado' AND c.error IS NULL
               ${empleadoId ? 'AND r.empleado_id = :empleadoId' : ''} GROUP BY 1`,
            { replacements: { periodoId, empleadoId: empleadoId ?? null }, type: QueryTypes.SELECT },
          )).map((x) => [x.empleado_id, x]),
    );
    const anterior = { hay: pagado.size > 0, total: 0, personas: pagado.size, iguales: 0, distintas: 0, diferencia: 0 };
    for (const x of pagado.values()) anterior.total += centavos(x.neto);
    let periodo = guardado;
    if (como) {
      const f = fechasDeQuincena(como.anio, como.quincena);
      periodo = {
        id: guardado.id, tipoNomina: guardado.tipoNomina, anio: como.anio, quincena: como.quincena, fechaInicio: f.inicio, fechaFin: f.fin,
      } as Periodo;
    }
    // Dos contextos: sin disparos (aunque la quincena ya los tenga) y con los que se están probando.
    const [hoy, con] = await Promise.all([this.entrada.contexto(periodo, null), this.entrada.contexto(periodo, limpia)]);
    const conceptos = [...con.tablas.conceptos.values()];
    const calculado = new Map(conceptos.map((c) => [c.id, c.calculado]));
    const nada = () => ({ personas: 0, percepciones: 0, isr: 0, issemym: 0, descuentos: 0, neto: 0, xml: 0 });
    const totales = { hoy: nada(), con: nada() };
    const pagos = { primero: 0, segundo: 0, conSegundo: 0, mandos: 0, operativos: 0, movidos: 0, enUno: 0, negativos: 0, xmlNegativo: 0 };
    const suma = (r: ResultadoRecibo, t: ReturnType<typeof nada>) => {
      const de = (claves: string[]) => r.lineas.filter((l) => claves.includes(calculado.get(l.conceptoId) ?? '')).reduce((s, l) => s + centavos(l.importe), 0);
      const isr = de(['isr']);
      const issemym = de(CUOTAS);
      const xml = r.lineas.filter((l) => l.timbra).reduce((s, l) => s + (l.naturaleza === 'P' ? 1 : -1) * centavos(l.importe), 0);
      t.personas++;
      t.percepciones += centavos(r.totalPercepciones);
      t.isr += isr;
      t.issemym += issemym;
      t.descuentos += centavos(r.totalDeducciones) - isr - issemym;
      t.neto += centavos(r.neto);
      t.xml += xml;
      return { isr, issemym, xml };
    };

    const personas: {
      empleadoId: number; nombre: string; nivel: number; rango: number; mando: boolean; isrHoy: number; isr: number; issemym: number;
      netoHoy: number; neto: number; primero: number; segundo: number; xml: number; avisos: string[];
      /** Lo que le pagó el sistema anterior; null si esa quincena no lo tiene. */
      pagado: number | null;
      comprobantes?: ReturnType<typeof partirPago>['lineas'];
    }[] = [];
    let ultimoId = 0;
    for (;;) {
      const lote = await this.empleados.findAll({
        where: {
          id: { [Op.gt]: ultimoId, ...(empleadoId ? { [Op.eq]: empleadoId } : {}) }, tipoNomina: periodo.tipoNomina, fechaAlta: { [Op.lte]: periodo.fechaFin },
          [Op.or]: [{ fechaBaja: null }, { fechaBaja: { [Op.gte]: periodo.fechaInicio } }],
        },
        include: [{ model: EmpleadoConcepto }, { model: DescuentoPlazo, where: { activo: true }, required: false }],
        order: [['id', 'ASC']],
        limit: LOTE,
      });
      if (!lote.length) break;
      ultimoId = lote[lote.length - 1].id;
      const [unas, otras] = await Promise.all([this.entrada.entradas(hoy, lote), this.entrada.entradas(con, lote)]);
      unas.forEach(({ empleado, entrada, tablas }, i) => {
        const a = calcularRecibo(entrada, tablas);
        if (a.totalPercepciones <= 0) return;
        const b = calcularRecibo(otras[i].entrada, otras[i].tablas);
        const antes = suma(a, totales.hoy);
        const ahora = suma(b, totales.con);
        const pago = partirPago(b.lineas, empleado.nivel, limpia, conceptos);
        const mando = esMando(empleado.nivel, limpia);
        pagos[mando ? 'mandos' : 'operativos']++;
        pagos.primero += centavos(pago.primero);
        pagos.segundo += centavos(pago.segundo);
        if (pago.segundo > 0) pagos.conSegundo++;
        if (pago.movidos.length) pagos.movidos++;
        if (pago.enUno) pagos.enUno++;
        if (b.neto <= 0) pagos.negativos++;
        if (ahora.xml < 0) pagos.xmlNegativo++;
        const antesPagado = pagado.get(empleado.id);
        pagado.delete(empleado.id);
        const falta = anterior.hay ? centavos(b.neto) - centavos(antesPagado?.neto ?? 0) : 0;
        if (anterior.hay) {
          anterior[falta ? 'distintas' : 'iguales']++;
          anterior.diferencia += falta;
        }
        if (soloDistintas && !falta) return;
        personas.push({
          pagado: anterior.hay ? (antesPagado?.neto ?? 0) : null,
          empleadoId: empleado.id, nombre: empleado.nombreCompleto, nivel: empleado.nivel, rango: empleado.rango, mando,
          isrHoy: antes.isr / 100, isr: ahora.isr / 100, issemym: ahora.issemym / 100, netoHoy: a.neto, neto: b.neto,
          primero: pago.primero, segundo: pago.segundo, xml: ahora.xml / 100,
          ...(empleadoId ? { comprobantes: pago.lineas } : {}),
          avisos: [
            ...(b.neto <= 0 ? ['Neto negativo o en cero.'] : []),
            ...(pago.enUno ? ['No alcanza para dos disparos: se paga en uno.'] : []),
            ...(pago.movidos.length
              ? [`Cambian de disparo porque no alcanza: ${pago.movidos.map((m) => `${String(m.clave).padStart(3, '0')} $${m.importe.toFixed(2)} al ${m.a}º`).join(', ')}.`]
              : []),
            ...(ahora.xml < 0 ? ['El XML sale negativo.'] : []),
            ...(falta
              ? [antesPagado
                  ? `El sistema anterior le pagó $${antesPagado.neto.toFixed(2)}: aquí cobra $${(Math.abs(falta) / 100).toFixed(2)} ${falta > 0 ? 'más' : 'menos'}.`
                  : 'El sistema anterior no le pagó esta quincena.']
              : []),
          ],
        });
      });
    }
    // A quien el sistema anterior le pagó y aquí no sale.
    for (const [id, x] of pagado) {
      anterior.distintas++;
      anterior.diferencia -= centavos(x.neto);
      personas.push({
        empleadoId: id, nombre: x.nombre, nivel: x.nivel, rango: x.rango, mando: esMando(x.nivel, limpia), isrHoy: 0, isr: 0, issemym: 0, netoHoy: 0, neto: 0,
        primero: 0, segundo: 0, xml: 0, pagado: x.neto, avisos: [`El sistema anterior le pagó $${x.neto.toFixed(2)} y aquí no sale en la quincena.`],
      });
    }
    const pesos = <T extends Record<string, number>>(t: T, menos: string[]) =>
      Object.fromEntries(Object.entries(t).map(([k, v]) => [k, menos.includes(k) ? v : v / 100])) as T;
    personas.sort((x, y) => x.nombre.localeCompare(y.nombre, 'es'));
    return {
      quincena: { anio: periodo.anio, quincena: periodo.quincena },
      capturasDe: { anio: guardado.anio, quincena: guardado.quincena },
      hoy: pesos(totales.hoy, ['personas']),
      con: pesos(totales.con, ['personas']),
      pagos: pesos(pagos, ['conSegundo', 'mandos', 'operativos', 'movidos', 'enUno', 'negativos', 'xmlNegativo']),
      anterior: { ...anterior, total: anterior.total / 100, diferencia: anterior.diferencia / 100 },
      personas,
    };
  }

  /** Guarda los disparos de la quincena; valen desde el siguiente cálculo. Con `config` nula, se quitan. */
  async guardar(periodoId: number, config: ConfigDisparos | null, sustento: string | undefined, usuario: string) {
    if (!(await this.tablas.hayDisparos())) throw new BadRequestException('Falta aplicar la migración "disparos" en esta base; por ahora solo se puede probar.');
    const periodo = await this.periodos.findByPk(periodoId);
    if (!periodo) throw new BadRequestException('La quincena no existe.');
    if (periodo.estado === 'cerrado') throw new BadRequestException('La quincena ya está cerrada.');
    const antes = await this.tablas.disparosDe(periodoId);
    if (!config) {
      await this.db.query('DELETE FROM disparos WHERE periodo_id = :periodoId', { replacements: { periodoId } });
    } else {
      const limpia = this.limpiar(config);
      await this.otrosLibre(periodo.tipoNomina, limpia);
      const catalogo = await this.conceptos.findAll({ where: { tipoNomina: periodo.tipoNomina, naturaleza: 'P' } });
      const fuera = catalogo.filter((c) => {
        const m = limpia.claves[c.clave];
        return m && ((c.gravaIsr && !m.grava) || !m.timbra);
      });
      // Dejar de retener o de timbrar no puede quedar sin responsable: se pide con qué se respalda.
      if (fuera.length && !sustento?.trim()) {
        throw new BadRequestException(
          `Escribe con qué oficio o criterio fiscal se respalda: ${fuera.map((c) => String(c.clave).padStart(3, '0')).join(', ')} no grava o no va en el XML.`,
        );
      }
      await this.db.query(
        `INSERT INTO disparos (periodo_id, config, sustento, usuario) VALUES (:periodoId, :config, :sustento, :usuario)
         ON CONFLICT (periodo_id) DO UPDATE SET config = excluded.config, sustento = excluded.sustento, usuario = excluded.usuario, updated_at = now()`,
        { replacements: { periodoId, config: JSON.stringify(limpia), sustento: sustento?.trim() || null, usuario } },
      );
      config = limpia;
    }
    await this.bitacora.registrar({
      usuario, entidad: 'periodo', entidadId: periodoId, accion: config ? 'guarda_disparos' : 'quita_disparos',
      antes: antes ? { ...antes.config, sustento: antes.sustento } : null, despues: config ? { ...config, sustento } : null,
    });
    return this.ver(periodo.tipoNomina, periodoId);
  }

  private async ultimos(periodo: Periodo) {
    const [fila] = await this.db.query<{ config: ConfigDisparos; quincena: number }>(
      `SELECT d.config, p.quincena FROM disparos d JOIN periodos p ON p.id = d.periodo_id
       WHERE p.tipo_nomina = :tipo AND p.anio * 100 + p.quincena < :orden ORDER BY p.anio DESC, p.quincena DESC LIMIT 1`,
      { replacements: { tipo: periodo.tipoNomina, orden: periodo.anio * 100 + periodo.quincena }, type: QueryTypes.SELECT },
    );
    return fila ?? null;
  }

  /** "Otros" no puede llevar el número de una clave que ya existe: se confundiría con ella en el XML. */
  private async otrosLibre(tipoNomina: string, config: ConfigDisparos) {
    const clave = claveOtrosDe(config);
    const ocupada = await this.conceptos.findOne({ where: { tipoNomina, clave } });
    if (ocupada) throw new BadRequestException(`La clave ${clave} ya existe en el catálogo (${ocupada.descripcion}). Elige otro número para "Otros".`);
  }

  private limpiar(config: ConfigDisparos): ConfigDisparos {
    const claves: Record<string, MarcaClave> = {};
    for (const [clave, m] of Object.entries(config.claves ?? {})) {
      if (!/^\d{1,3}$/.test(clave) || !m) throw new BadRequestException('Hay una clave no válida.');
      claves[clave] = { segundo: m.segundo === true, grava: m.grava === true, timbra: m.timbra === true, cotiza: m.cotiza === true };
    }
    const deducciones: Record<string, DondeDescuento> = {};
    for (const [clave, donde] of Object.entries(config.deducciones ?? {})) {
      if (!/^\d{1,3}$/.test(clave) || ![1, 2, 'repartir'].includes(donde)) throw new BadRequestException('Hay un descuento no válido.');
      deducciones[clave] = donde;
    }
    if (config.agrupar?.some((c) => !Number.isInteger(c))) throw new BadRequestException('Hay una clave no válida.');
    if (config.claveOtros != null && (!Number.isInteger(config.claveOtros) || config.claveOtros < 500 || config.claveOtros > 999)) {
      throw new BadRequestException('El número de "Otros" va de 500 a 999, como los demás descuentos.');
    }
    if (!Number.isInteger(config.nivelMando) || config.nivelMando < 1 || config.nivelMando > 999) throw new BadRequestException('Indica desde qué nivel es mando.');
    return { nivelMando: config.nivelMando, mandosTodo: config.mandosTodo === true, claves, deducciones, ...(config.agrupar ? { agrupar: [...new Set(config.agrupar)] } : {}), ...(config.claveOtros != null ? { claveOtros: config.claveOtros } : {}) };
  }
}
