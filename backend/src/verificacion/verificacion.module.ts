import { Controller, Get, Module, Param, ParseIntPipe, Query, UseGuards } from '@nestjs/common';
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

/** Lo timbrado contra lo depositado y el simulador de "¿y si esta clave no se timbrara?". No guarda nada. */
@Controller('periodos/:id/timbrado')
@UseGuards(JwtAuthGuard)
export class TimbradoController {
  constructor(private readonly timbrado: TimbradoService) {}

  @Get()
  analizar(@Param('id', ParseIntPipe) id: number, @Query('claves') claves?: string) {
    const lista = (claves ?? '').split(',').map(Number).filter((c) => Number.isInteger(c) && c > 0 && c < 1000);
    return this.timbrado.analizar(id, [...new Set(lista)].slice(0, 100));
  }
}

@Module({
  imports: [QuincenaModule],
  controllers: [VerificacionController, TimbradoController],
  providers: [VerificacionService, TimbradoService],
})
export class VerificacionModule {}
