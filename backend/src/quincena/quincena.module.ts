import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { COLA_CALCULOS } from '../config/conexiones';
import { AguinaldoController } from './aguinaldo.controller';
import { AjusteNetoService } from './ajuste-neto.service';
import { CalculosService } from './calculos.service';
import { CapturasService } from './capturas.service';
import { DisparosController } from './disparos.controller';
import { MasivasService } from './masivas.service';
import { PeriodosService } from './periodos.service';
import { QuincenaController } from './quincena.controller';
import { ReciboPdfService } from './recibo-pdf.service';
import { RetroactivoService } from './retroactivo.service';

/** Lado API: abre quincenas, captura y encola cálculos. No procesa la cola. */
@Module({
  imports: [BullModule.registerQueue({ name: COLA_CALCULOS })],
  controllers: [QuincenaController, AguinaldoController, DisparosController],
  providers: [PeriodosService, CapturasService, CalculosService, ReciboPdfService, AjusteNetoService, RetroactivoService, MasivasService],
  exports: [PeriodosService, CalculosService, CapturasService],
})
export class QuincenaModule {}
