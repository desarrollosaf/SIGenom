import { Body, Controller, Get, Module, Param, ParseIntPipe, Put, Query, UseGuards } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { ROL_ADMINISTRADOR, Usuario, type UsuarioActual } from '../common/usuario-actual';
import type { DecisionTimbrado } from '../motor/tipos';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { QuincenaModule } from '../quincena/quincena.module';
import { TimbradoService } from './timbrado.service';
import { VerificacionService } from './verificacion.service';

@Controller('periodos/:id/diagnosticos')
@UseGuards(JwtAuthGuard)
export class VerificacionController {
  constructor(private readonly verificacion: VerificacionService) {}

  @Get()
  diagnosticos(@Param('id', ParseIntPipe) id: number) {
    return this.verificacion.diagnosticos(id);
  }
}

/** Lo timbrado contra lo depositado, el simulador de "¿y si esta clave no se timbrara?" y lo que el administrador decide. */
@Controller('periodos/:id/timbrado')
@UseGuards(JwtAuthGuard, RolesGuard)
export class TimbradoController {
  constructor(private readonly timbrado: TimbradoService) {}

  @Get()
  analizar(@Param('id', ParseIntPipe) id: number, @Query('claves') claves?: string) {
    const lista = (claves ?? '').split(',').map(Number).filter((c) => Number.isInteger(c) && c > 0 && c < 1000);
    return this.timbrado.analizar(id, [...new Set(lista)].slice(0, 100));
  }

  /** Qué hacer con quienes su XML saldría negativo: timbrar, repartir o dos pagos; nulo quita la decisión. */
  @Put('decisiones')
  @Roles(ROL_ADMINISTRADOR)
  decidir(
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: { empleadoIds?: number[] | 'negativos'; decision?: DecisionTimbrado | null },
    @Usuario() u: UsuarioActual,
  ) {
    const quienes = cuerpo.empleadoIds === 'negativos' ? 'negativos' : Array.isArray(cuerpo.empleadoIds) ? cuerpo.empleadoIds.map(Number) : [];
    return this.timbrado.decidir(id, quienes, cuerpo.decision ?? null, u.usuario);
  }
}

@Module({
  imports: [QuincenaModule],
  controllers: [VerificacionController, TimbradoController],
  providers: [VerificacionService, TimbradoService],
})
export class VerificacionModule {}
