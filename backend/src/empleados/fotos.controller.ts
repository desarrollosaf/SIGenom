import { Controller, Get, Header, HttpCode, HttpStatus, Param, ParseIntPipe, Post, StreamableFile, UseGuards } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PUEDEN_OPERAR } from '../common/usuario-actual';
import { FotosService } from './fotos.service';

@Controller('fotos-empleados')
@UseGuards(JwtAuthGuard, RolesGuard)
export class FotosController {
  constructor(private readonly fotos: FotosService) {}

  @Get('estado')
  estado() {
    return this.fotos.estado();
  }

  @Post('bajar-faltantes')
  @HttpCode(HttpStatus.ACCEPTED)
  @Roles(...PUEDEN_OPERAR)
  bajarFaltantes() {
    return this.fotos.bajarFaltantes();
  }

  @Get(':id')
  @Header('Content-Type', 'image/jpeg')
  @Header('Cache-Control', 'private, max-age=3600')
  async foto(@Param('id', ParseIntPipe) id: number) {
    return new StreamableFile(await this.fotos.leer(id));
  }
}
