import { Module } from '@nestjs/common';
import { AnualesService } from './anuales.service';
import { CatalogosController } from './catalogos.controller';
import { CatalogosService } from './catalogos.service';
import { TablaRangService } from './tabla-rang.service';

@Module({
  controllers: [CatalogosController],
  providers: [CatalogosService, TablaRangService, AnualesService],
  exports: [CatalogosService],
})
export class CatalogosModule {}
