import { Controller, Get, Module, Param, ParseIntPipe, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { hoyMexico } from '../common/fechas';
import { BitacoraService } from '../common/bitacora.service';
import { PUEDEN_OPERAR, Usuario, type UsuarioActual } from '../common/usuario-actual';
import { QuincenaModule } from '../quincena/quincena.module';
import { DispersionService } from './dispersion.service';

@Controller('calculos/:id/dispersion')
@UseGuards(JwtAuthGuard, RolesGuard)
export class DispersionController {
  constructor(
    private readonly dispersion: DispersionService,
    private readonly bitacora: BitacoraService,
  ) {}

  @Get()
  resumen(@Param('id', ParseIntPipe) id: number) {
    return this.dispersion.resumen(id);
  }

  @Get('archivo')
  @Roles(...PUEDEN_OPERAR)
  async archivo(
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
    @Usuario() u: UsuarioActual,
    @Query('layout') layout = 'citibanamex',
    @Query('fecha') fecha?: string,
    @Query('secuencia') secuencia?: string,
    @Query('disparo') disparo?: string,
  ) {
    const cual = disparo === '1' || disparo === '2' ? Number(disparo) : undefined;
    const { nombre, contenido } = await this.dispersion.archivo(id, layout, fecha || hoyMexico(), Number(secuencia) || 1, cual);
    await this.bitacora.registrar({ usuario: u.usuario, entidad: 'calculo', entidadId: id, accion: 'genera_dispersion', despues: { archivo: nombre, layout, fecha: fecha || hoyMexico(), secuencia: Number(secuencia) || 1, ...(cual ? { disparo: cual } : {}) } });
    res.setHeader('Content-Type', layout === 'csv' ? 'text/csv; charset=utf-8' : 'text/plain; charset=us-ascii');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(contenido);
  }
}

@Module({
  imports: [QuincenaModule],
  controllers: [DispersionController],
  providers: [DispersionService],
})
export class DispersionModule {}
