import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/sequelize';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Op } from 'sequelize';
import { Empleado } from '../database/models/personal.models';

export interface EstadoFotos {
  enCurso: boolean;
  /** Empleados vigentes con foto y sin foto, ahora mismo. */
  conFoto: number;
  faltantes: number;
  /** Avance de la descarga en curso, o resultado de la última. */
  total: number;
  procesados: number;
  bajadas: number;
  sinFoto: number;
  errores: number;
  terminadoEl: string | null;
  mensaje: string | null;
}

const MAXIMO = 8 * 1024 * 1024;
const A_LA_VEZ = 6;

/**
 * Fotos de los empleados. Se bajan del servidor de credenciales y se guardan en disco con el id del
 * empleado como nombre. La descarga corre en segundo plano dentro de la API: son miles de archivos y
 * la pantalla solo pregunta cómo va.
 */
@Injectable()
export class FotosService {
  private readonly logger = new Logger(FotosService.name);
  private readonly plantilla: string;
  private readonly carpeta: string;
  private avance = { enCurso: false, total: 0, procesados: 0, bajadas: 0, sinFoto: 0, errores: 0, terminadoEl: null as string | null, mensaje: null as string | null };

  constructor(
    config: ConfigService,
    @InjectModel(Empleado) private readonly empleados: typeof Empleado,
  ) {
    this.plantilla = config.get<string>('operacion.fotos.url') ?? '';
    this.carpeta = resolve(config.get<string>('operacion.fotos.carpeta') ?? 'almacen/fotos');
  }

  async estado(): Promise<EstadoFotos> {
    const vigentes = { estado: { [Op.ne]: 'baja' } };
    const [conFoto, faltantes] = await Promise.all([
      this.empleados.count({ where: { ...vigentes, fotoEl: { [Op.ne]: null } } }),
      this.empleados.count({ where: { ...vigentes, fotoEl: null } }),
    ]);
    return { ...this.avance, conFoto, faltantes };
  }

  /** Arranca la descarga de quienes no tienen foto. Si ya hay una corriendo, no arranca otra. */
  async bajarFaltantes(): Promise<EstadoFotos> {
    if (!this.avance.enCurso) {
      const pendientes = await this.empleados.findAll({
        where: { estado: { [Op.ne]: 'baja' }, fotoEl: null },
        attributes: ['id', 'rfc', 'curp'],
        order: [['id', 'ASC']],
      });
      this.avance = { enCurso: pendientes.length > 0, total: pendientes.length, procesados: 0, bajadas: 0, sinFoto: 0, errores: 0, terminadoEl: null, mensaje: null };
      if (pendientes.length) void this.correr(pendientes);
    }
    return this.estado();
  }

  async leer(id: number): Promise<Buffer> {
    try {
      return await readFile(this.ruta(id));
    } catch {
      throw new NotFoundException('Este empleado no tiene foto.');
    }
  }

  private ruta(id: number) {
    return join(this.carpeta, `${id}.jpg`);
  }

  private async correr(pendientes: Empleado[]) {
    try {
      await mkdir(this.carpeta, { recursive: true });
      let siguiente = 0;
      const trabajar = async () => {
        for (;;) {
          const e = pendientes[siguiente++];
          if (!e) return;
          try {
            const foto = await this.bajar(e);
            if (foto) {
              // Se escribe aparte y se renombra: un corte a media escritura no deja una foto rota.
              await writeFile(`${this.ruta(e.id)}.tmp`, foto);
              await rename(`${this.ruta(e.id)}.tmp`, this.ruta(e.id));
              await this.empleados.update({ fotoEl: new Date() }, { where: { id: e.id }, silent: true });
              this.avance.bajadas++;
            } else {
              this.avance.sinFoto++;
            }
          } catch (error) {
            this.avance.errores++;
            this.avance.mensaje = error instanceof Error ? error.message : String(error);
          }
          this.avance.procesados++;
        }
      };
      await Promise.all(Array.from({ length: A_LA_VEZ }, trabajar));
      this.logger.log(`Fotos: ${this.avance.bajadas} bajadas, ${this.avance.sinFoto} sin foto, ${this.avance.errores} con error.`);
    } catch (error) {
      this.avance.mensaje = error instanceof Error ? error.message : String(error);
      this.logger.error(`La descarga de fotos se detuvo: ${this.avance.mensaje}`);
    } finally {
      this.avance.enCurso = false;
      this.avance.terminadoEl = new Date().toISOString();
    }
  }

  /**
   * El servidor de credenciales nombra casi todas con el RFC sin homoclave; algunas con la CURP.
   * Se prueba en ese orden y al final con el RFC completo. `null` = no hay foto de esta persona.
   */
  private async bajar(e: Empleado): Promise<Buffer | null> {
    const nombres = [...new Set([e.rfc?.slice(0, 10), e.curp, e.rfc].filter((n): n is string => !!n && /^[A-ZÑ&0-9]{10,18}$/.test(n)))];
    for (const nombre of nombres) {
      const respuesta = await fetch(this.plantilla.replace('{RFC}', encodeURIComponent(nombre)), { signal: AbortSignal.timeout(20_000) });
      if (respuesta.status === 404) continue;
      if (!respuesta.ok) throw new Error(`El servidor de fotos respondió ${respuesta.status}.`);
      const datos = Buffer.from(await respuesta.arrayBuffer());
      // Solo JPEG de verdad: una página de error con estado 200 no se guarda como foto.
      if (datos.length < 4 || datos.length > MAXIMO || datos[0] !== 0xff || datos[1] !== 0xd8) continue;
      return datos;
    }
    return null;
  }
}
