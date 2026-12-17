import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsInt, IsObject, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import type { Response } from 'express';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { DisparosService } from '../common/disparos.service';
import { tablaAExcel } from '../common/excel';
import { PUEDEN_OPERAR, ROL_ADMINISTRADOR, Usuario, type UsuarioActual } from '../common/usuario-actual';
import type { DondeDescuento, MarcaClave } from '../motor/disparos';

class ConfigDto {
  @IsInt() @Min(1) @Max(999) nivelMando: number;
  @IsBoolean() mandosTodo: boolean;
  @IsObject() claves: Record<string, MarcaClave>;
  @IsOptional() @IsObject() deducciones?: Record<string, DondeDescuento>;
  @IsOptional() @IsArray() @IsInt({ each: true }) agrupar?: number[];
  @IsOptional() @IsInt() @Min(500) @Max(999) claveOtros?: number;
}

class SimularDto {
  @IsInt() periodoId: number;
  @ValidateNested() @Type(() => ConfigDto) config: ConfigDto;
  /** Para probar una quincena que no se ha abierto con las capturas de `periodoId`. */
  @IsOptional() @IsInt() @Min(2020) @Max(2100) anio?: number;
  @IsOptional() @IsInt() @Min(1) @Max(24) quincena?: number;
  /** Solo una persona, con sus dos comprobantes. */
  @IsOptional() @IsInt() empleadoId?: number;
  /** Solo quienes no cobran lo mismo que les pagó el sistema anterior. */
  @IsOptional() @IsBoolean() soloDistintas?: boolean;
}

class GuardarDto {
  @IsOptional() @ValidateNested() @Type(() => ConfigDto) config?: ConfigDto | null;
  @IsOptional() @IsString() @MaxLength(300) sustento?: string;
}

/** Pago de la quincena en dos disparos: qué claves van en cada uno y si gravan, se timbran y cotizan. */
@Controller('disparos')
@UseGuards(JwtAuthGuard, RolesGuard)
export class DisparosController {
  constructor(private readonly disparos: DisparosService) {}

  @Get()
  ver(@Query('tipoNomina') tipoNomina: string, @Query('periodoId') periodoId?: string) {
    return this.disparos.ver(tipoNomina, Number(periodoId) || undefined);
  }

  /** Prueba: calcula a todos y no guarda nada. */
  @Post('simular')
  @Roles(...PUEDEN_OPERAR)
  @HttpCode(HttpStatus.OK)
  simular(@Body() dto: SimularDto) {
    return this.disparos.simular(dto.periodoId, dto.config, dto.anio && dto.quincena ? { anio: dto.anio, quincena: dto.quincena } : undefined, dto.empleadoId, dto.soloDistintas === true);
  }

  @Post('excel')
  @Roles(...PUEDEN_OPERAR)
  @HttpCode(HttpStatus.OK)
  async excel(@Body() dto: SimularDto, @Res() res: Response) {
    const r = await this.simular(dto);
    const dinero = (clave: string, titulo: string) => ({ clave, titulo, tipo: 'dinero' as const });
    const claves = Object.entries(dto.config.claves).map(([c, m]) =>
      `${c.padStart(3, '0')}: ${m.segundo ? '2o' : '1er'} disparo, ${m.grava ? 'grava' : 'no grava'}, ${m.timbra ? 'en XML' : 'fuera del XML'}, ${m.cotiza ? 'cotiza' : 'no cotiza'}`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="dos-disparos.xlsx"');
    res.send(
      await tablaAExcel({
        titulo: `Dos disparos Q${r.quincena.quincena} ${r.quincena.anio}`,
        subtitulo: `Prueba con lo capturado en la Q${r.capturasDe.quincena}. Mando desde el nivel ${dto.config.nivelMando}. No es el pago.`,
        nota: ['Primer disparo: tabulador (001, 011, 012, 017). Segundo: lo demás.', ...claves].join(' | '),
        columnas: [
          { clave: 'nombre', titulo: 'Servidor público' }, { clave: 'nivel', titulo: 'Nivel', tipo: 'numero' }, { clave: 'rango', titulo: 'Rango', tipo: 'numero' },
          { clave: 'grupo', titulo: 'Grupo' }, dinero('primero', 'Primer disparo'), dinero('segundo', 'Segundo disparo'), dinero('neto', 'Neto total'),
          dinero('pagado', 'Pagó el sistema anterior'), dinero('diferencia', 'Diferencia'), dinero('netoHoy', 'Neto sin dos disparos'), dinero('isr', 'ISR'), dinero('isrHoy', 'ISR como hoy'), dinero('issemym', 'ISSEMYM y SCI'), dinero('xml', 'Neto en el XML'),
          { clave: 'avisos', titulo: 'Avisos' },
        ],
        filas: r.personas.map((p) => ({ ...p, diferencia: p.pagado == null ? null : Math.round((p.neto - p.pagado) * 100) / 100, grupo: p.mando ? 'Mando' : 'Operativo', avisos: p.avisos.join(' ') })),
        totales: {
          primero: r.pagos.primero, segundo: r.pagos.segundo, neto: r.con.neto, ...(r.anterior.hay ? { pagado: r.anterior.total, diferencia: r.anterior.diferencia } : {}), netoHoy: r.hoy.neto, isr: r.con.isr, isrHoy: r.hoy.isr, issemym: r.con.issemym, xml: r.con.xml,
        },
      }),
    );
  }

  @Put(':periodoId')
  @Roles(ROL_ADMINISTRADOR)
  guardar(@Param('periodoId', ParseIntPipe) periodoId: number, @Body() dto: GuardarDto, @Usuario() u: UsuarioActual) {
    return this.disparos.guardar(periodoId, dto.config ?? null, dto.sustento, u.usuario);
  }
}
