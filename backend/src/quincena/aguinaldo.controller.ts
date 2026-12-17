import { BadRequestException, Body, Controller, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Post, Query, Res, UseGuards } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { IsIn, IsInt } from 'class-validator';
import type { Response } from 'express';
import { Op } from 'sequelize';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AguinaldoService, type OpcionesAguinaldo, QUINCENAS_PAGO } from '../common/aguinaldo.service';
import { tablaAExcel } from '../common/excel';
import { PUEDEN_OPERAR, ROL_ADMINISTRADOR, Usuario, type UsuarioActual } from '../common/usuario-actual';
import { Adscripcion } from '../database/models/catalogos.models';
import { Calculo, Periodo } from '../database/models/nomina.models';
import type { IsrAguinaldo, PagoAguinaldo } from '../motor/aguinaldo';
import { CalculosService } from './calculos.service';
import { vistaCalculo } from './periodos.service';

class CalcularAguinaldoDto {
  @IsInt() periodoId: number;
  @IsIn(['abril', 'diciembre']) pago: PagoAguinaldo;
  @IsIn(['anterior', 'retener']) isr: IsrAguinaldo;
}

interface Filtro {
  tipoNomina?: string;
  anio?: string;
  pago?: string;
  isr?: string;
}

const pesos = (n: number) => Math.round(n * 100) / 100;

/** Aguinaldo y prima vacacional (1CAL-A-P.W): se revisa persona por persona antes de guardarlo. */
@Controller('aguinaldo')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AguinaldoController {
  constructor(
    private readonly aguinaldo: AguinaldoService,
    private readonly calculos: CalculosService,
    @InjectModel(Adscripcion) private readonly adscripciones: typeof Adscripcion,
    @InjectModel(Periodo) private readonly periodos: typeof Periodo,
    @InjectModel(Calculo) private readonly modeloCalculo: typeof Calculo,
  ) {}

  /** Vista previa: calcula a todos y no guarda nada. */
  @Get()
  async ver(@Query() q: Filtro) {
    const { tipoNomina, anio, opciones } = this.leer(q);
    const [desde, hasta] = QUINCENAS_PAGO[opciones.pago];
    const [corrida, nombres, periodos] = await Promise.all([
      this.aguinaldo.calcular(tipoNomina, anio, opciones),
      this.adscripciones.findAll({ attributes: ['id', 'descripcion'] }),
      this.periodos.findAll({ where: { tipoNomina, anio, quincena: { [Op.between]: [desde, hasta] } }, order: [['quincena', 'ASC']] }),
    ]);
    const guardados = periodos.length
      ? await this.modeloCalculo.findAll({ where: { periodoId: periodos.map((p) => p.id), tipo: 'aguinaldo', estado: { [Op.ne]: 'reemplazado' } }, order: [['id', 'DESC']] })
      : [];
    const adscripcion = new Map(nombres.map((a) => [a.id, a.descripcion]));
    const personas = corrida.personas
      .map((p) => {
        const r = p.resultado;
        const de = (claves: number[]) => r.lineas.filter((l) => claves.includes(l.clave)).reduce((s, l) => s + l.importe, 0);
        return {
          empleadoId: p.empleado.id,
          nombre: p.empleado.nombreCompleto,
          adscripcion: adscripcion.get(p.empleado.adscripcionId) ?? null,
          nivel: p.empleado.nivel,
          rango: p.empleado.rango,
          fechaAlta: p.fechaAlta,
          sueldoDiario: r.sueldoDiario,
          diasLaborados: r.diasLaborados,
          diasPeriodo: r.diasPeriodo,
          diasPermiso: p.diasPermiso,
          corresponde: pesos(r.corresponde.aguinaldo + r.corresponde.prima),
          yaCobrado: pesos(p.anticipo.aguinaldo + p.anticipo.prima),
          aguinaldo: r.aguinaldo,
          prima: r.prima,
          isr: pesos(de([501, 601])),
          pension: pesos(de([502, 602])),
          neto: r.neto,
          pagado: p.yaPagado ? pesos(p.yaPagado.aguinaldo + p.yaPagado.prima) : null,
          observaciones: r.observaciones,
        };
      })
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    const suma = (campo: 'aguinaldo' | 'prima' | 'isr' | 'pension' | 'neto' | 'yaCobrado') => pesos(personas.reduce((s, p) => s + p[campo], 0));
    const p = corrida.tablas.parametros;
    const diciembre = opciones.pago === 'diciembre';
    return {
      anio,
      ...opciones,
      dias: {
        aguinaldo: diciembre ? p.diasAguinaldoAnual : p.diasAguinaldoAbril,
        prima: tipoNomina === 'D' ? 0 : diciembre ? p.diasPrimaAnual : p.diasPrimaAbril,
      },
      quincenas: [desde, hasta],
      resumen: {
        personas: personas.filter((x) => x.aguinaldo + x.prima > 0).length,
        aguinaldo: suma('aguinaldo'), prima: suma('prima'), yaCobrado: suma('yaCobrado'), isr: suma('isr'), pension: suma('pension'), neto: suma('neto'),
        conAvisos: personas.filter((x) => x.observaciones.length).length,
      },
      comparacion: corrida.pagadoAntes
        ? {
            quincena: corrida.pagadoAntes.quincena,
            pagado: pesos(personas.reduce((s, x) => s + (x.pagado ?? 0), 0)),
            iguales: personas.filter((x) => Math.abs(x.aguinaldo + x.prima - (x.pagado ?? 0)) < 0.015).length,
            total: personas.length,
          }
        : null,
      periodos: periodos.filter((x) => x.estado !== 'cerrado').map((x) => ({ id: x.id, quincena: x.quincena })),
      guardado: guardados[0] ? { ...vistaCalculo(guardados[0]), quincena: periodos.find((x) => x.id === guardados[0].periodoId)?.quincena ?? null } : null,
      personas,
    };
  }

  @Get('excel')
  async excel(@Query() q: Filtro, @Res() res: Response) {
    const r = await this.ver(q);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="aguinaldo-${r.pago}-${r.anio}.xlsx"`);
    res.send(
      await tablaAExcel({
        titulo: `Aguinaldo y prima ${r.pago} ${r.anio}`,
        subtitulo: `${r.dias.aguinaldo} días de aguinaldo${r.dias.prima ? ` y ${r.dias.prima} de prima vacacional` : ''} sobre el sueldo base${r.pago === 'diciembre' ? ', menos lo ya cobrado en el año' : ''}. Vista previa: no es el pago.`,
        columnas: [
          { clave: 'nombre', titulo: 'Servidor público' },
          { clave: 'adscripcion', titulo: 'Adscripción' },
          { clave: 'nivel', titulo: 'Nivel', tipo: 'numero' },
          { clave: 'rango', titulo: 'Rango', tipo: 'numero' },
          { clave: 'fechaAlta', titulo: 'Cuenta desde' },
          { clave: 'diasLaborados', titulo: 'Días que cuentan', tipo: 'numero' },
          { clave: 'sueldoDiario', titulo: 'Sueldo diario', tipo: 'dinero' },
          { clave: 'corresponde', titulo: 'Le corresponde', tipo: 'dinero' },
          { clave: 'yaCobrado', titulo: 'Ya cobró en el año', tipo: 'dinero' },
          { clave: 'aguinaldo', titulo: 'Aguinaldo', tipo: 'dinero' },
          { clave: 'prima', titulo: 'Prima vacacional', tipo: 'dinero' },
          { clave: 'isr', titulo: 'ISR', tipo: 'dinero' },
          { clave: 'pension', titulo: 'Pensión alimenticia', tipo: 'dinero' },
          { clave: 'neto', titulo: 'Neto', tipo: 'dinero' },
          ...(r.comparacion ? [{ clave: 'pagado', titulo: 'Pagó el sistema anterior', tipo: 'dinero' as const }] : []),
          { clave: 'avisos', titulo: 'Avisos' },
        ],
        filas: r.personas.map((p) => ({ ...p, avisos: p.observaciones.join(' ') })),
        totales: { yaCobrado: r.resumen.yaCobrado, aguinaldo: r.resumen.aguinaldo, prima: r.resumen.prima, isr: r.resumen.isr, pension: r.resumen.pension, neto: r.resumen.neto, pagado: r.comparacion?.pagado ?? 0 },
      }),
    );
  }

  /** Lo guarda en una quincena para pagarlo: lo procesa el worker, como la nómina. */
  @Post()
  @Roles(...PUEDEN_OPERAR)
  calcular(@Body() dto: CalcularAguinaldoDto, @Usuario() u: UsuarioActual) {
    return this.calculos.solicitar(dto.periodoId, 'aguinaldo', u.usuario, { pago: dto.pago, isr: dto.isr });
  }

  @Post(':id/descartar')
  @Roles(ROL_ADMINISTRADOR)
  @HttpCode(HttpStatus.OK)
  descartar(@Param('id', ParseIntPipe) id: number, @Usuario() u: UsuarioActual) {
    return this.calculos.descartarAguinaldo(id, u.usuario);
  }

  private leer(q: Filtro): { tipoNomina: string; anio: number; opciones: OpcionesAguinaldo } {
    const anio = Number(q.anio);
    if (!q.tipoNomina) throw new BadRequestException('Indica el tipo de nómina.');
    if (!Number.isInteger(anio) || anio < 2020 || anio > 2100) throw new BadRequestException('Indica el año.');
    if (q.pago !== 'abril' && q.pago !== 'diciembre') throw new BadRequestException('Indica si es el pago de abril o el de diciembre.');
    return { tipoNomina: q.tipoNomina, anio, opciones: { pago: q.pago, isr: q.isr === 'retener' ? 'retener' : 'anterior' } };
  }
}
