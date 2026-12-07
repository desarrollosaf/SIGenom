import { Module } from '@nestjs/common';
import { EmpleadosController, MovimientosController } from './empleados.controller';
import { EmpleadosService } from './empleados.service';
import { FotosController } from './fotos.controller';
import { FotosService } from './fotos.service';
import { MovimientosService } from './movimientos.service';
import { QuincenaEmpleadoService } from './quincena-empleado.service';

@Module({
  controllers: [EmpleadosController, MovimientosController, FotosController],
  providers: [EmpleadosService, MovimientosService, QuincenaEmpleadoService, FotosService],
  exports: [EmpleadosService, MovimientosService],
})
export class EmpleadosModule {}
