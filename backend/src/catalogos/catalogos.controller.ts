import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PUEDEN_OPERAR, Usuario, type UsuarioActual } from '../common/usuario-actual';
import { AnualesService, type Renglon } from './anuales.service';
import { CatalogosService } from './catalogos.service';
import { TablaRangService } from './tabla-rang.service';

@Controller('catalogos')
@UseGuards(JwtAuthGuard, RolesGuard)
export class CatalogosController {
  constructor(
    private readonly catalogos: CatalogosService,
    private readonly tablaRang: TablaRangService,
    private readonly anuales: AnualesService,
  ) {}

  @Get()
  definiciones() {
    return this.catalogos.definiciones();
  }

  @Get('opciones')
  opciones(@Query('tipoNomina') tipoNomina?: string) {
    return this.catalogos.opciones(tipoNomina);
  }

  /** Lo que cambia cada año (salario mínimo, UMA, tope ISSEMYM, ISR, subsidio, tabulador), con su historial. */
  @Get('anuales')
  resumenAnuales() {
    return this.anuales.resumen();
  }

  /** Arranque del año: qué valores ya son los de ese año y cuáles siguen con el anterior. */
  @Get('arranque')
  arranque(@Query('anio') anio?: string) {
    return this.anuales.arranque(anio ? Number(anio) : undefined);
  }

  @Post('arranque/:anio/:clave/sin-cambio')
  @Roles(...PUEDEN_OPERAR)
  @HttpCode(HttpStatus.OK)
  confirmarSinCambio(@Param('anio') anio: string, @Param('clave') clave: string, @Usuario() usuario: UsuarioActual) {
    return this.anuales.confirmarSinCambio(Number(anio), clave, true, usuario.usuario);
  }

  @Delete('arranque/:anio/:clave/sin-cambio')
  @Roles(...PUEDEN_OPERAR)
  quitarSinCambio(@Param('anio') anio: string, @Param('clave') clave: string, @Usuario() usuario: UsuarioActual) {
    return this.anuales.confirmarSinCambio(Number(anio), clave, false, usuario.usuario);
  }

  @Post('anuales/:clave')
  @Roles(...PUEDEN_OPERAR)
  agregarAnual(
    @Param('clave') clave: string,
    @Body() datos: { vigencia?: string; valor?: number; renglones?: Renglon[] },
    @Usuario() usuario: UsuarioActual,
  ) {
    return this.anuales.agregar(clave, datos, usuario.usuario);
  }

  @Get(':clave')
  listar(@Param('clave') clave: string, @Query('tipoNomina') tipoNomina?: string) {
    return this.catalogos.listar(clave, tipoNomina);
  }

  /** Tabla-rang del sistema anterior: primero se revisa (aplicar=false) y luego se guarda. */
  @Post('tabulador/importar')
  @Roles(...PUEDEN_OPERAR)
  @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: 1024 * 1024 } }))
  importarTablaRang(
    @UploadedFile() archivo: Express.Multer.File | undefined,
    @Body('vigencia') vigencia: string,
    @Body('aplicar') aplicar: string,
    @Usuario() usuario: UsuarioActual,
  ) {
    if (!archivo) throw new BadRequestException('Adjunta el archivo de la tabla-rang.');
    return this.tablaRang.importar(archivo.buffer.toString('latin1').replace(/^\u00ef\u00bb\u00bf/, ''), vigencia ?? '', aplicar === 'true', usuario.usuario);
  }

  @Post(':clave')
  @Roles(...PUEDEN_OPERAR)
  crear(
    @Param('clave') clave: string,
    @Body() datos: Record<string, unknown>,
    @Usuario() usuario: UsuarioActual,
  ) {
    return this.catalogos.crear(clave, datos, usuario.usuario);
  }

  @Put(':clave/:id')
  @Roles(...PUEDEN_OPERAR)
  actualizar(
    @Param('clave') clave: string,
    @Param('id') id: string,
    @Body() datos: Record<string, unknown>,
    @Usuario() usuario: UsuarioActual,
  ) {
    return this.catalogos.actualizar(clave, id, datos, usuario.usuario);
  }

  @Delete(':clave/:id')
  @Roles(...PUEDEN_OPERAR)
  @HttpCode(HttpStatus.NO_CONTENT)
  eliminar(@Param('clave') clave: string, @Param('id') id: string, @Usuario() usuario: UsuarioActual) {
    return this.catalogos.eliminar(clave, id, usuario.usuario);
  }
}
