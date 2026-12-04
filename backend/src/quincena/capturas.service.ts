import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Op, QueryTypes, Sequelize, type WhereOptions } from 'sequelize';
import { BitacoraService } from '../common/bitacora.service';
import { contiene, patron } from '../common/busqueda';
import { Concepto } from '../database/models/catalogos.models';
import { Captura } from '../database/models/nomina.models';
import { Empleado } from '../database/models/personal.models';
import { leerArchivoCapturas, llaveNombre, type RenglonArchivo } from './archivo-capturas';
import { PeriodosService } from './periodos.service';

/** De dónde puede venir un movimiento de la quincena. Cada uno era un "traspaso" en el sistema anterior. */
export const ORIGENES = {
  captura: 'Captura manual',
  inasistencias: 'Inasistencias y premio de puntualidad (1TRA-I-P)',
  reintegros: 'Reintegros por justificación (1TRA-REI)',
  caja: 'Caja de ahorro (1TRA-D-C)',
  comedor: 'Comedor',
  otro: 'Otro archivo',
} as const;

export type Origen = keyof typeof ORIGENES;

/** Orígenes que pone el sistema: se muestran y se filtran, pero no se eligen al importar un archivo. */
export const ORIGENES_SISTEMA = {
  masiva: 'Captura a varias personas',
  ajuste_neto: 'Ajuste de neto (Verificación)',
  retroactivo: 'Retroactivo de aumento',
  checador: 'Checadores',
  prestamos: 'Préstamos',
  legado: 'Sistema anterior (TXT)',
} as const;

/** Filtro de la lista de capturas: por persona, por origen o por texto (nombre, CURP o clave). */
export interface FiltroCapturas {
  empleadoId?: number;
  origen?: string;
  q?: string;
  limite?: number;
}

/** Cuántos renglones devuelve la lista como máximo; los totales siempre son de todo. */
export const LIMITE_LISTA = 500;

@Injectable()
export class CapturasService {
  constructor(
    private readonly periodos: PeriodosService,
    private readonly bitacora: BitacoraService,
    @InjectModel(Captura) private readonly capturas: typeof Captura,
    @InjectModel(Empleado) private readonly empleados: typeof Empleado,
    @InjectModel(Concepto) private readonly conceptos: typeof Concepto,
  ) {}

  /**
   * Las capturas más recientes que cumplen el filtro (hasta LIMITE_LISTA). Una quincena puede traer
   * más de 10 mil movimientos: la búsqueda se hace aquí, no sobre lo que ya se mostró.
   */
  async listar(periodoId: number, filtro: FiltroCapturas = {}) {
    const q = filtro.q?.trim();
    const where: WhereOptions = {
      periodoId,
      ...(filtro.empleadoId ? { empleadoId: filtro.empleadoId } : {}),
      ...(filtro.origen ? { origen: filtro.origen } : {}),
      ...(q
        ? {
            [Op.or]: [
              { '$empleado.curp$': { [Op.iLike]: patron(q) } },
              contiene(
                Sequelize.fn('concat_ws', ' ', Sequelize.col('empleado.apellido_paterno'), Sequelize.col('empleado.apellido_materno'), Sequelize.col('empleado.nombres')),
                q,
              ),
              ...(/^\d{1,4}$/.test(q) ? [{ '$concepto.clave$': Number(q) }] : []),
            ],
          }
        : {}),
    };
    const filas = await this.capturas.findAll({
      where,
      include: [Empleado, Concepto],
      order: [['id', 'DESC']],
      limit: Math.min(filtro.limite ?? LIMITE_LISTA, 5000),
    });
    return filas.map((c) => ({
      id: c.id,
      empleadoId: c.empleadoId,
      nombre: c.empleado.nombreCompleto,
      curp: c.empleado.curp,
      conceptoId: c.conceptoId,
      clave: c.concepto.clave,
      concepto: c.concepto.descripcion,
      naturaleza: c.concepto.naturaleza,
      importe: c.importe,
      gravaIsr: c.gravaIsr,
      timbra: c.timbra,
      calculado: !!c.concepto.calculado,
      origen: c.origen,
      referencia: c.referencia,
      registradoPor: c.registradoPor,
      creadoEl: c.createdAt,
    }));
  }

  /**
   * Totales de todas las capturas de la quincena que cumplen el filtro. `desde`: por cada fecha,
   * cuántas se registraron después (para saber si un cálculo ya no refleja todo lo capturado).
   */
  async resumen(periodoId: number, filtro: Omit<FiltroCapturas, 'limite'> & { desde?: string[] } = {}) {
    const q = filtro.q?.trim();
    const desde = (filtro.desde ?? []).filter((d) => !Number.isNaN(Date.parse(d)));
    const [fila] = await this.capturas.sequelize!.query<Record<string, string | number>>(
      `SELECT count(*)::int total, count(DISTINCT c.empleado_id)::int personas,
              coalesce(sum(c.importe) FILTER (WHERE k.naturaleza = 'P'), 0)::float p,
              coalesce(sum(c.importe) FILTER (WHERE k.naturaleza = 'D'), 0)::float d
              ${desde.map((_, i) => `, count(*) FILTER (WHERE c.updated_at > :desde${i})::int posteriores${i}`).join('')}
       FROM capturas c JOIN empleados e ON e.id = c.empleado_id JOIN conceptos k ON k.id = c.concepto_id
       WHERE c.periodo_id = :periodoId
         AND (CAST(:empleadoId AS int) IS NULL OR c.empleado_id = :empleadoId)
         AND (CAST(:origen AS text) IS NULL OR c.origen = :origen)
         AND (CAST(:q AS text) IS NULL OR e.curp ILIKE :patron
              OR sin_acentos(concat_ws(' ', e.apellido_paterno, e.apellido_materno, e.nombres)) LIKE :patron
              OR k.clave::text = :q)`,
      {
        type: QueryTypes.SELECT,
        replacements: {
          periodoId,
          empleadoId: filtro.empleadoId ?? null,
          origen: filtro.origen || null,
          q: q || null,
          patron: q ? patron(q) : '',
          ...Object.fromEntries(desde.map((d, i) => [`desde${i}`, new Date(d)])),
        },
      },
    );
    return {
      total: Number(fila.total),
      personas: Number(fila.personas),
      p: Number(fila.p),
      d: Number(fila.d),
      posteriores: desde.map((_, i) => Number(fila[`posteriores${i}`])),
    };
  }

  async crear(
    periodoId: number,
    datos: { empleadoId: number; conceptoId: number; importe: number; referencia?: string; gravaIsr?: boolean | null; timbra?: boolean | null },
    usuario: string,
    origen = 'captura',
  ) {
    const periodo = await this.periodos.abierto(periodoId);
    const empleado = await this.empleados.findByPk(datos.empleadoId);
    if (!empleado || empleado.tipoNomina !== periodo.tipoNomina) {
      throw new BadRequestException('El empleado no pertenece a esta nómina.');
    }
    const concepto = await this.conceptos.findByPk(datos.conceptoId);
    if (!concepto || concepto.tipoNomina !== periodo.tipoNomina || !concepto.activo) {
      throw new BadRequestException('La clave no pertenece a esta nómina.');
    }
    if (concepto.calculado) throw new BadRequestException(`${concepto.descripcion} lo calcula el sistema.`);
    if (concepto.naturaleza === 'D' && datos.gravaIsr != null) throw new BadRequestException('Las deducciones no gravan ISR.');
    const captura = await this.capturas.create({
      periodoId,
      ...datos,
      referencia: datos.referencia ?? null,
      origen,
      registradoPor: usuario,
    });
    await this.bitacora.registrar({ usuario, entidad: 'captura', entidadId: captura.id, accion: 'alta', despues: { periodoId, ...datos, ...(origen === 'captura' ? {} : { origen }) } });
    return { id: captura.id };
  }

  /** Cambia si esta captura grava o se timbra (null = como la quincena o el catálogo). */
  /** Grava y timbra de una captura y, si se manda, su importe. */
  async marcar(id: number, marcas: { gravaIsr: boolean | null; timbra: boolean | null }, usuario: string, importe?: number) {
    const captura = await this.capturas.findByPk(id, { include: [Concepto] });
    if (!captura) throw new NotFoundException('La captura ya no existe');
    await this.periodos.abierto(captura.periodoId);
    if (captura.concepto.calculado) throw new BadRequestException(`${captura.concepto.descripcion} lo calcula el sistema; usa los ajustes de la quincena.`);
    if (captura.concepto.naturaleza === 'D' && marcas.gravaIsr !== null) throw new BadRequestException('Las deducciones no gravan ISR.');
    const antes = { gravaIsr: captura.gravaIsr, timbra: captura.timbra, importe: captura.importe };
    await captura.update({ ...marcas, ...(importe !== undefined ? { importe } : {}) });
    await this.bitacora.registrar({
      usuario, entidad: 'captura', entidadId: id, accion: importe !== undefined && importe !== antes.importe ? 'edita' : 'marcas', antes,
      despues: { ...marcas, importe: captura.importe, empleadoId: captura.empleadoId, conceptoId: captura.conceptoId, periodoId: captura.periodoId },
    });
  }

  async eliminar(id: number, usuario: string) {
    const captura = await this.capturas.findByPk(id);
    if (!captura) throw new NotFoundException('La captura ya no existe');
    await this.periodos.abierto(captura.periodoId);
    await captura.destroy();
    await this.bitacora.registrar({ usuario, entidad: 'captura', entidadId: id, accion: 'baja', antes: captura.get({ plain: true }) });
  }

  /**
   * Carga movimientos desde un archivo CSV o TXT. Cada renglón trae a la persona (CURP, RFC o nombre),
   * el importe y la clave del concepto; si el archivo no trae clave, vale `opciones.clave` para todos.
   * Con la clave se sabe si es percepción o deducción. Primero se revisa (`aplicar` false) y no guarda
   * nada; al aplicar entran los renglones sin error. Lo que ya está capturado igual no se repite.
   */
  async importar(
    periodoId: number,
    contenido: string,
    origen: Origen,
    usuario: string,
    opciones: { aplicar?: boolean; clave?: number | null; referencia?: string | null } = {},
  ) {
    const periodo = await this.periodos.abierto(periodoId);
    if (!ORIGENES[origen]) throw new BadRequestException('Origen no válido.');
    const leidos = leerArchivoCapturas(contenido);
    if (!leidos.length) throw new BadRequestException('El archivo está vacío.');
    if (leidos.length > 20000) throw new BadRequestException('El archivo trae más de 20 mil renglones; divídelo.');

    const [empleados, conceptos, existentes] = await Promise.all([
      this.empleados.findAll({
        where: { tipoNomina: periodo.tipoNomina },
        attributes: ['id', 'curp', 'rfc', 'estado', 'apellidoPaterno', 'apellidoMaterno', 'nombres'],
      }),
      this.conceptos.findAll({ where: { tipoNomina: periodo.tipoNomina, activo: true } }),
      this.capturas.findAll({ where: { periodoId }, attributes: ['empleadoId', 'conceptoId', 'importe'] }),
    ]);
    // Si hay homónimos o reingresos, gana quien no está de baja.
    const activosPrimero = [...empleados].sort((a, b) => Number(a.estado === 'baja') - Number(b.estado === 'baja'));
    const porCurp = new Map<string, Empleado>();
    const porRfc = new Map<string, Empleado[]>();
    const porNombre = new Map<string, Empleado[]>();
    const agregar = (mapa: Map<string, Empleado[]>, llave: string, e: Empleado) => mapa.set(llave, [...(mapa.get(llave) ?? []), e]);
    for (const e of activosPrimero) {
      if (!porCurp.has(e.curp)) porCurp.set(e.curp, e);
      if (e.rfc) agregar(porRfc, e.rfc.toUpperCase(), e);
      agregar(porNombre, llaveNombre(e.nombreCompleto), e);
    }
    const porClave = new Map(conceptos.map((c) => [c.clave, c]));
    const yaCapturado = new Map<string, number[]>();
    for (const c of existentes) {
      const llave = `${c.empleadoId}:${c.conceptoId}`;
      yaCapturado.set(llave, [...(yaCapturado.get(llave) ?? []), Number(c.importe)]);
    }

    /** Un solo candidato vigente, o uno solo en total. */
    const unico = (candidatos: Empleado[] | undefined) => {
      if (!candidatos?.length) return null;
      const vigentes = candidatos.filter((e) => e.estado !== 'baja');
      return vigentes.length === 1 ? vigentes[0] : candidatos.length === 1 ? candidatos[0] : 'varios';
    };
    const buscar = (r: RenglonArchivo): Empleado | string => {
      if (r.curp) return porCurp.get(r.curp) ?? 'CURP no encontrada en esta nómina';
      if (r.rfc) {
        const e = unico(porRfc.get(r.rfc));
        return e === 'varios' ? 'Hay varias personas con ese RFC; usa la CURP' : (e ?? 'RFC no encontrado en esta nómina');
      }
      if (!r.nombre) return 'No trae CURP, RFC ni nombre';
      let e = unico(porNombre.get(llaveNombre(r.nombre)));
      if (!e) {
        // Nombre incompleto (sin segundo nombre o segundo apellido): vale si solo una persona lo contiene.
        const palabras = llaveNombre(r.nombre).split(' ');
        if (palabras.length >= 3) {
          const contienen = activosPrimero.filter((x) => {
            const suyas = new Set(llaveNombre(x.nombreCompleto).split(' '));
            return palabras.every((p) => suyas.has(p));
          });
          e = unico(contienen);
        }
      }
      return e === 'varios' ? 'Hay varias personas con ese nombre; usa la CURP' : (e ?? 'Nombre no encontrado en esta nómina');
    };

    type Estado = 'ok' | 'aviso' | 'repetida' | 'error';
    const enArchivo = new Set<string>();
    const filas = leidos.map((r) => {
      const empleado = buscar(r);
      const clave = r.clave ?? opciones.clave ?? null;
      const concepto = clave ? porClave.get(clave) : undefined;
      let estado: Estado = 'ok';
      let mensaje = '';
      const marcar = (e: Estado, m: string) => {
        if (estado === 'ok' || e === 'error') [estado, mensaje] = [e, m];
      };
      if (typeof empleado === 'string') marcar('error', empleado);
      else if (!clave) marcar('error', 'No trae la clave del concepto; elige una para todo el archivo');
      else if (!concepto) marcar('error', `La clave ${clave} no existe en esta nómina`);
      else if (concepto.calculado) marcar('error', `${concepto.descripcion} la calcula el sistema`);
      else if (r.importe === null || r.importe === 0) marcar('error', 'No trae un importe válido');
      else {
        const llave = `${empleado.id}:${concepto.id}`;
        const previos = yaCapturado.get(llave) ?? [];
        if (previos.includes(r.importe)) marcar('repetida', 'Ya está capturado igual en esta quincena; no se repite');
        else if (enArchivo.has(`${llave}:${r.importe}`)) marcar('repetida', 'Viene dos veces en el archivo; entra una sola');
        else if (previos.length) marcar('aviso', `Ya tiene ${previos.length === 1 ? 'otra captura' : 'otras capturas'} de esa clave; esta se suma`);
        else if (r.importe < 0) marcar('aviso', 'Importe negativo: resta de lo que tenga de esa clave');
        else if (empleado.estado === 'baja') marcar('aviso', 'Está de baja');
        enArchivo.add(`${llave}:${r.importe}`);
      }
      const persona = typeof empleado === 'string' ? null : empleado;
      return {
        renglon: r.renglon,
        texto: r.texto,
        estado: estado as Estado,
        mensaje,
        empleadoId: persona?.id ?? null,
        nombre: persona?.nombreCompleto ?? r.nombre ?? r.curp ?? r.rfc ?? '',
        curp: persona?.curp ?? r.curp,
        conceptoId: concepto?.id ?? null,
        clave,
        concepto: concepto?.descripcion ?? null,
        naturaleza: concepto?.naturaleza ?? null,
        importe: r.importe,
      };
    });

    const entran = filas.filter((f) => f.estado === 'ok' || f.estado === 'aviso');
    const suma = (naturaleza: 'P' | 'D') => Math.round(entran.filter((f) => f.naturaleza === naturaleza).reduce((s, f) => s + f.importe! * 100, 0)) / 100;
    const resumen = {
      renglones: filas.length,
      entran: entran.length,
      avisos: filas.filter((f) => f.estado === 'aviso').length,
      repetidas: filas.filter((f) => f.estado === 'repetida').length,
      errores: filas.filter((f) => f.estado === 'error').length,
      personas: new Set(entran.map((f) => f.empleadoId)).size,
      percepciones: suma('P'),
      deducciones: suma('D'),
    };

    const aplicar = !!opciones.aplicar && entran.length > 0;
    if (aplicar) {
      const referencia = opciones.referencia?.trim().slice(0, 80) || null;
      await this.capturas.bulkCreate(
        entran.map((f) => ({ periodoId, empleadoId: f.empleadoId!, conceptoId: f.conceptoId!, importe: f.importe!, referencia, origen, registradoPor: usuario })),
      );
      await this.bitacora.registrar({
        usuario,
        entidad: 'periodo',
        entidadId: periodoId,
        accion: `importa_${origen}`,
        despues: { archivo: referencia, ...resumen },
      });
    }
    // Primero lo que hay que atender; la pantalla no necesita los 20 mil renglones.
    const orden: Record<Estado, number> = { error: 0, repetida: 1, aviso: 2, ok: 3 };
    return {
      aplicado: aplicar,
      resumen,
      filas: [...filas].sort((a, b) => orden[a.estado] - orden[b.estado] || a.renglon - b.renglon).slice(0, 500),
    };
  }
}
