import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Op, QueryTypes } from 'sequelize';
import { Concepto, Parametro, TipoNomina } from '../database/models/catalogos.models';
import { Recibo, ReciboConcepto } from '../database/models/nomina.models';
import { SucursalBancaria } from '../database/models/personal.models';
import { type ConfigDisparos, partirPago } from '../motor/disparos';
import { CalculosService } from '../quincena/calculos.service';
import { archivoBanamex, cuentaDispersable } from './layouts/citibanamex';

export const LAYOUTS = [
  { clave: 'citibanamex', nombre: 'Citibanamex · pago de nómina', extension: 'txt', legado: '1TRA-BAN.W' },
  { clave: 'csv', nombre: 'CSV genérico (nombre, cuenta, importe)', extension: 'csv', legado: '1LIS-COM.W' },
];

@Injectable()
export class DispersionService {
  constructor(
    private readonly calculos: CalculosService,
    @InjectModel(Recibo) private readonly recibos: typeof Recibo,
    @InjectModel(SucursalBancaria) private readonly sucursales: typeof SucursalBancaria,
    @InjectModel(Parametro) private readonly parametros: typeof Parametro,
    @InjectModel(TipoNomina) private readonly tipos: typeof TipoNomina,
    @InjectModel(Concepto) private readonly conceptos: typeof Concepto,
  ) {}

  /** Cómo se va a pagar el cálculo: cuántos por transferencia, cuántos con cheque y quiénes no se pueden pagar. */
  async resumen(calculoId: number) {
    const calculo = await this.exigirTerminado(calculoId);
    const recibos = await this.recibos.findAll({ where: { calculoId, neto: { [Op.gt]: 0 } }, order: [['nombre', 'ASC']] });
    const grupos = { transferencia: [] as Recibo[], cheque: [] as Recibo[], sinCuenta: [] as Recibo[] };
    for (const r of recibos) {
      if (r.pagoCheque) grupos.cheque.push(r);
      else if (cuentaDispersable(r.cuentaBancaria)) grupos.transferencia.push(r);
      else grupos.sinCuenta.push(r);
    }
    const suma = (lista: Recibo[]) => lista.reduce((s, r) => s + Math.round(r.neto * 100), 0) / 100;
    const vista = (r: Recibo) => ({ id: r.id, empleadoId: r.empleadoId, nombre: r.nombre, rfc: r.rfc, cuenta: r.cuentaBancaria, neto: r.neto });
    const partes = await this.dosPagos(calculo.periodoId, calculoId);
    const disparos = await this.disparos(calculo.id, calculo.tablas, calculo.periodo.tipoNomina);
    const divididos = grupos.transferencia.filter((r) => partes.has(r.id));
    return {
      calculo: { id: calculo.id, tipo: calculo.tipo, periodoId: calculo.periodoId },
      layouts: LAYOUTS,
      transferencia: { total: grupos.transferencia.length, importe: suma(grupos.transferencia) },
      cheque: { total: grupos.cheque.length, importe: suma(grupos.cheque), recibos: grupos.cheque.map(vista) },
      sinCuenta: { total: grupos.sinCuenta.length, importe: suma(grupos.sinCuenta), recibos: grupos.sinCuenta.map(vista) },
      // A quienes el administrador decidió pagar en dos depósitos: lo que ampara el XML y lo no timbrado.
      // La quincena en dos disparos: cuánto va en cada uno y a cuántas personas, solo por transferencia.
      disparos: disparos && {
        primero: this.sumar(grupos.transferencia.map((r) => disparos.get(r.id)?.primero ?? r.neto)),
        segundo: this.sumar(grupos.transferencia.map((r) => disparos.get(r.id)?.segundo ?? 0)),
      },
      dosPagos: divididos.map((r) => ({ ...vista(r), ...partes.get(r.id)! })),
    };
  }

  async archivo(calculoId: number, layout: string, fecha: string, secuencia: number, disparo?: number) {
    const calculo = await this.exigirTerminado(calculoId);
    const recibos = (await this.recibos.findAll({ where: { calculoId, neto: { [Op.gt]: 0 }, pagoCheque: false }, order: [['nombre', 'ASC']] }))
      .filter((r) => cuentaDispersable(r.cuentaBancaria));
    if (recibos.length === 0) throw new BadRequestException('No hay recibos para dispersar.');

    const definicion = LAYOUTS.find((l) => l.clave === layout);
    if (!definicion) throw new BadRequestException('Layout no válido.');
    const nombre = `dispersion-${calculo.periodo.tipoNomina}-${calculo.periodo.anio}-${String(calculo.periodo.quincena).padStart(2, '0')}-${secuencia}${disparo ? `-disparo${disparo}` : ''}.${definicion.extension}`;

    // Un pago por recibo; dos (timbrado y no timbrado) para quien así se decidió.
    const partes = await this.dosPagos(calculo.periodo.id, calculoId);
    const disparos = await this.disparos(calculoId, calculo.tablas, calculo.periodo.tipoNomina);
    if (disparo && !disparos) throw new BadRequestException('Este cálculo no se hizo en dos disparos.');
    const pagos = recibos.flatMap((r) => {
      if (disparos) {
        const d = disparos.get(r.id) ?? { primero: r.neto, segundo: 0 };
        return [{ recibo: r, importe: d.primero, parte: 'Primer disparo', n: 1 }, { recibo: r, importe: d.segundo, parte: 'Segundo disparo', n: 2 }]
          .filter((x) => x.importe > 0 && (!disparo || x.n === disparo));
      }
      const p = partes.get(r.id);
      return p
        ? [{ recibo: r, importe: p.timbrado, parte: 'Timbrado' }, { recibo: r, importe: p.noTimbrado, parte: 'No timbrado' }]
        : [{ recibo: r, importe: r.neto, parte: '' }];
    });

    if (!pagos.length) throw new BadRequestException('No hay nada que pagar en ese disparo.');

    if (layout === 'csv') {
      // La columna "Pago" solo aparece cuando hay alguien con dos pagos, para no cambiar el archivo de siempre.
      const conPartes = partes.size > 0 || !!disparos;
      const filas = pagos.map((x) =>
        [x.recibo.nombre, x.recibo.rfc, x.recibo.cuentaBancaria, x.importe.toFixed(2), ...(conPartes ? [x.parte] : [])]
          .map((c) => `"${String(c).replace(/"/g, '""')}"`)
          .join(','),
      );
      return { nombre, contenido: [`"Nombre","RFC","Cuenta","Importe"${conPartes ? ',"Pago"' : ''}`, ...filas].join('\r\n') + '\r\n' };
    }

    const p = new Map((await this.parametros.findAll({ where: { clave: { [Op.like]: 'banamex_%' } }, order: [['vigencia', 'ASC']] })).map((x) => [x.clave, x.valor.trim()]));
    const faltan = ['banamex_cliente', 'banamex_sucursal_cargo', 'banamex_cuenta_cargo'].filter((c) => !p.get(c));
    if (faltan.length) {
      throw new BadRequestException(`Captura en Catálogos > Parámetros los datos del contrato: ${faltan.join(', ')}.`);
    }
    const tipo = await this.tipos.findByPk(calculo.periodo.tipoNomina);
    const sucursales = new Map(
      (await this.sucursales.findAll({ where: { empleadoId: recibos.map((r) => r.empleadoId) } })).map((s) => [s.empleadoId, s.sucursal]),
    );
    const contenido = archivoBanamex(
      {
        cliente: p.get('banamex_cliente')!,
        sucursalCargo: p.get('banamex_sucursal_cargo')!,
        cuentaCargo: p.get('banamex_cuenta_cargo')!,
        razonSocial: p.get('banamex_razon_social') ?? '',
        descripcion: `TE N ${tipo?.nombre ?? ''}`,
      },
      fecha,
      secuencia,
      pagos.map((x) => ({ nombre: x.recibo.nombre, cuenta: x.recibo.cuentaBancaria!, sucursal: sucursales.get(x.recibo.empleadoId) ?? null, importe: x.importe })),
    );
    return { nombre, contenido };
  }

  /**
   * Recibos que se pagan en dos depósitos porque así lo decidió el administrador (decisión "dos_pagos"):
   * lo que ampara el XML y lo que no se timbra. Solo cuando las dos partes son mayores que cero; si
   * no, se paga en uno. Las dos partes suman el neto.
   */
  private async dosPagos(periodoId: number, calculoId: number) {
    const filas = await this.recibos.sequelize!.query<{ recibo_id: number; neto: string; timbrado: string | null }>(
      `SELECT r.id recibo_id, r.neto,
              (SELECT sum(CASE WHEN rc.naturaleza = 'P' THEN rc.importe ELSE -rc.importe END)
               FROM recibo_conceptos rc WHERE rc.recibo_id = r.id AND rc.timbra) timbrado
       FROM recibos r JOIN decisiones_timbrado d ON d.empleado_id = r.empleado_id AND d.periodo_id = :periodo AND d.decision = 'dos_pagos'
       WHERE r.calculo_id = :calculo AND r.neto > 0 AND NOT r.pago_cheque`,
      { type: QueryTypes.SELECT, replacements: { periodo: periodoId, calculo: calculoId } },
    );
    const partes = new Map<number, { timbrado: number; noTimbrado: number }>();
    for (const f of filas) {
      const neto = Math.round(Number(f.neto) * 100);
      const timbrado = Math.round(Number(f.timbrado ?? 0) * 100);
      if (timbrado > 0 && timbrado < neto) partes.set(f.recibo_id, { timbrado: timbrado / 100, noTimbrado: (neto - timbrado) / 100 });
    }
    return partes;
  }

  /** Los dos disparos de cada recibo, con la configuración con que se calculó. Null si se paga en uno. */
  private async disparos(calculoId: number, tablas: Record<string, unknown> | null, tipoNomina: string) {
    const config = tablas?.['disparos'] as ConfigDisparos | undefined;
    if (!config) return null;
    // Cómo cotizaba cada clave cuando se calculó, aunque después cambie el catálogo.
    const usadas = new Map(((tablas?.['claves'] as [number, string, boolean, number][] | undefined) ?? []).map((c) => [c[0], c[3]]));
    const [catalogo, recibos] = await Promise.all([
      this.conceptos.findAll({ where: { tipoNomina } }),
      this.recibos.findAll({ where: { calculoId }, include: [ReciboConcepto] }),
    ]);
    const conceptos = catalogo.map((c) => ({
      clave: c.clave, naturaleza: c.naturaleza, partida: c.partida, calculado: c.calculado, factorIssemym: usadas.get(c.clave) ?? Number(c.factorIssemym),
    }));
    return new Map(recibos.map((r) => [r.id, partirPago(r.conceptos.map((c) => c.get({ plain: true })), r.nivel, config, conceptos)]));
  }

  private sumar(importes: number[]) {
    return { total: importes.filter((n) => n > 0).length, importe: importes.reduce((s, n) => s + Math.round(n * 100), 0) / 100 };
  }

  private async exigirTerminado(calculoId: number) {
    const calculo = await this.calculos.buscar(calculoId);
    if (calculo.estado !== 'terminado') throw new BadRequestException('El cálculo todavía no termina.');
    return calculo;
  }
}
