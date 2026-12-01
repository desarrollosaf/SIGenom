import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/sequelize';
import { QueryTypes, Sequelize } from 'sequelize';
import { BitacoraService } from '../common/bitacora.service';
import { hoyMexico } from '../common/fechas';

/**
 * Lo que se publica cada año y sin lo cual la nómina no sale bien: salario mínimo, UMA, tope
 * ISSEMYM, tarifa de ISR, subsidio al empleo y tabulador. Cada valor se guarda con su fecha de
 * inicio; las quincenas anteriores conservan el de su año.
 */
type Tipo = 'parametro' | 'isr' | 'subsidio' | 'tabulador';

interface Definicion {
  clave: string;
  titulo: string;
  tipo: Tipo;
  /** Cómo se lee el valor (diario, quincenal…). */
  unidad?: string;
  quien: string;
  /** Para qué lo usa la nómina. */
  uso: string;
  descripcion?: string;
}

const ANUALES: Definicion[] = [
  {
    clave: 'salarioMinimo', titulo: 'Salario mínimo', tipo: 'parametro', unidad: 'diario',
    quien: 'CONASAMI, en diciembre, para el 1 de enero.',
    uso: 'Nadie puede ganar menos: los niveles bajos del tabulador suben hasta él.',
    descripcion: 'Salario mínimo general diario.',
  },
  {
    clave: 'umaDiaria', titulo: 'UMA', tipo: 'parametro', unidad: 'diaria',
    quien: 'INEGI, en enero; vale desde el 1 de febrero.',
    uso: 'Parte exenta del aguinaldo (30 UMA) y de la prima vacacional (15 UMA).',
    descripcion: 'Valor diario de la UMA vigente.',
  },
  {
    clave: 'topeIssemym', titulo: 'Tope ISSEMYM', tipo: 'parametro', unidad: 'quincenal',
    quien: 'ISSEMYM, a inicio de año (16 salarios).',
    uso: 'Lo más que cotiza una persona; de ahí salen los topes de las cuotas 511, 512 y 549.',
    descripcion: 'Tope quincenal de la base de cotización ISSEMYM; 0 sin tope.',
  },
  {
    clave: 'tarifaIsr', titulo: 'Tarifa de ISR', tipo: 'isr', unidad: 'mensual',
    quien: 'SAT, Anexo 8 de la RMF. Se actualiza cuando la inflación acumulada pasa de 10 %.',
    uso: 'El impuesto de cada quincena.',
  },
  {
    clave: 'subsidio', titulo: 'Subsidio al empleo', tipo: 'subsidio', unidad: 'mensual',
    quien: 'Decreto federal, normalmente en enero.',
    uso: 'Reduce el ISR de quien gana hasta el tope de ingreso.',
  },
  {
    clave: 'tabulador', titulo: 'Tabulador', tipo: 'tabulador', unidad: 'mensual',
    quien: 'Administración / Gobierno del Estado; el aumento suele llegar a mitad de año, con retroactivo.',
    uso: 'Sueldo, compensación y gratificación (001, 011 y 012) de cada nivel y rango.',
  },
];

const pesos = (n: number) => n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });

export interface Renglon {
  limite?: number;
  cuota?: number;
  porcentaje?: number;
  desde?: number;
  subsidio?: number;
}

@Injectable()
export class AnualesService {
  constructor(
    @InjectConnection() private readonly db: Sequelize,
    private readonly bitacora: BitacoraService,
  ) {}

  private q<T extends object>(sql: string, replacements: Record<string, unknown> = {}) {
    return this.db.query<T>(sql, { replacements, type: QueryTypes.SELECT });
  }

  /** Cada concepto con su historial (de lo más reciente a lo más viejo) y cuál vale hoy. */
  async resumen() {
    const hoy = hoyMexico();
    return Promise.all(
      ANUALES.map(async (d) => {
        const historial = await this.historial(d);
        const vigente = historial.find((h) => h.desde <= hoy) ?? null;
        const futuro = historial.filter((h) => h.desde > hoy);
        return { ...d, hoy, vigente, futuro, historial };
      }),
    );
  }

  private async historial(d: Definicion): Promise<{ desde: string; valor?: number; renglones?: Renglon[]; resumen?: string }[]> {
    if (d.tipo === 'parametro') {
      const filas = await this.q<{ desde: string; valor: string }>(
        `SELECT vigencia::text desde, valor FROM parametros WHERE clave = :clave ORDER BY vigencia DESC`, { clave: d.clave });
      return filas.map((f) => ({ desde: f.desde, valor: Number(f.valor) }));
    }
    if (d.tipo === 'isr') {
      const filas = await this.q<{ desde: string; limite: string; cuota: string; porcentaje: string }>(
        `SELECT vigencia::text desde, limite_inferior limite, cuota_fija cuota, porcentaje FROM tabla_isr
         WHERE periodicidad = 'M' ORDER BY vigencia DESC, limite_inferior`);
      return agrupar(filas, (f) => ({ limite: Number(f.limite), cuota: Number(f.cuota), porcentaje: Number(f.porcentaje) }),
        (r) => `${r.length} renglones · tasa máxima ${r[r.length - 1]?.porcentaje ?? 0} %`);
    }
    if (d.tipo === 'subsidio') {
      const filas = await this.q<{ desde: string; ingreso: string; subsidio: string }>(
        `SELECT vigencia::text desde, ingreso_desde ingreso, subsidio FROM tabla_subsidio
         WHERE periodicidad = 'M' ORDER BY vigencia DESC, ingreso_desde`);
      return agrupar(filas, (f) => ({ desde: Number(f.ingreso), subsidio: Number(f.subsidio) }), (r) => {
        const tope = r.find((x) => !x.subsidio && (x.desde ?? 0) > 0);
        return `${pesos(r.find((x) => x.subsidio)?.subsidio ?? 0)} al mes${tope ? ` · para ingresos hasta ${pesos(tope.desde! - 0.01)}` : ''}`;
      }, (r) => r.find((x) => x.subsidio)?.subsidio);
    }
    // Tabulador: cada fecha en que se cargó una tabla, con cuántos niveles y rangos trae.
    const filas = await this.q<{ desde: string; escalones: number; niveles: number; minimo: string; maximo: string }>(
      `SELECT vigencia::text desde, count(*)::int escalones, count(DISTINCT nivel)::int niveles,
              min(sueldo_mensual) FILTER (WHERE sueldo_mensual >= 1000) minimo, max(sueldo_mensual) maximo
       FROM tabulador WHERE nivel > 0 GROUP BY vigencia ORDER BY vigencia DESC`);
    return filas.map((f) => ({
      desde: f.desde,
      resumen: `${f.niveles} niveles, ${f.escalones} nivel-rango · sueldo mensual de ${pesos(Number(f.minimo))} a ${pesos(Number(f.maximo))}`,
    }));
  }

  /** Agrega el valor de un año nuevo. No cambia ni borra lo anterior: queda en el historial. */
  async agregar(clave: string, datos: { vigencia?: string; valor?: number; renglones?: Renglon[] }, usuario: string) {
    const d = ANUALES.find((x) => x.clave === clave);
    if (!d) throw new NotFoundException('Ese concepto no existe.');
    if (d.tipo === 'tabulador') throw new BadRequestException('El tabulador se carga con Importar tabla-rang.');
    const vigencia = String(datos.vigencia ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(vigencia)) throw new BadRequestException('Indica desde qué fecha vale.');

    if (d.tipo === 'parametro') {
      const valor = Number(datos.valor);
      if (!Number.isFinite(valor) || valor <= 0) throw new BadRequestException('Escribe el valor nuevo.');
      const [existe] = await this.q<{ valor: string }>(`SELECT valor FROM parametros WHERE clave = :clave AND vigencia = :vigencia`, { clave, vigencia });
      if (existe) throw new BadRequestException(`Ya hay un valor desde esa fecha (${existe.valor}). Corrígelo en Parámetros de cálculo.`);
      await this.db.query(
        `INSERT INTO parametros (clave, vigencia, valor, descripcion, created_at, updated_at) VALUES (:clave, :vigencia, :valor, :descripcion, now(), now())`,
        { replacements: { clave, vigencia, valor: String(valor), descripcion: d.descripcion ?? d.titulo } },
      );
      await this.bitacora.registrar({ usuario, entidad: 'catalogo:anuales', entidadId: clave, accion: 'alta', despues: { vigencia, valor } });
      return { ok: true };
    }

    const renglones = (datos.renglones ?? []).map((r) => ({ ...r }));
    if (!renglones.length) throw new BadRequestException('Captura los renglones de la tabla.');
    const tabla = d.tipo === 'isr' ? 'tabla_isr' : 'tabla_subsidio';
    const [existe] = await this.q<{ n: number }>(`SELECT count(*)::int n FROM ${tabla} WHERE periodicidad = 'M' AND vigencia = :vigencia`, { vigencia });
    if (existe.n > 0) throw new BadRequestException('Ya hay una tabla desde esa fecha. Corrígela en su catálogo o usa otra fecha.');

    if (d.tipo === 'isr') {
      const limpios = renglones.map((r) => ({ limite: Number(r.limite), cuota: Number(r.cuota), porcentaje: Number(r.porcentaje) }));
      if (limpios.some((r) => ![r.limite, r.cuota, r.porcentaje].every(Number.isFinite) || r.limite <= 0 || r.cuota < 0 || r.porcentaje <= 0 || r.porcentaje > 100)) {
        throw new BadRequestException('Revisa los renglones: límite y porcentaje mayores que cero, cuota de cero en adelante.');
      }
      limpios.sort((a, b) => a.limite - b.limite);
      if (limpios.some((r, i) => i > 0 && (r.limite <= limpios[i - 1].limite || r.cuota < limpios[i - 1].cuota || r.porcentaje < limpios[i - 1].porcentaje))) {
        throw new BadRequestException('Los límites, las cuotas y los porcentajes deben ir creciendo de un renglón al siguiente.');
      }
      await this.db.transaction(async (transaction) => {
        for (const r of limpios) {
          await this.db.query(
            `INSERT INTO tabla_isr (periodicidad, vigencia, limite_inferior, cuota_fija, porcentaje, created_at, updated_at)
             VALUES ('M', :vigencia, :limite, :cuota, :porcentaje, now(), now())`,
            { replacements: { vigencia, ...r }, transaction },
          );
        }
      });
      await this.bitacora.registrar({ usuario, entidad: 'catalogo:anuales', entidadId: clave, accion: 'alta', despues: { vigencia, renglones: limpios } });
      return { ok: true };
    }

    const limpios = renglones.map((r) => ({ desde: Number(r.desde), subsidio: Number(r.subsidio) }));
    if (limpios.some((r) => !Number.isFinite(r.desde) || !Number.isFinite(r.subsidio) || r.desde < 0 || r.subsidio < 0)) {
      throw new BadRequestException('Revisa los renglones: ingreso y subsidio de cero en adelante.');
    }
    limpios.sort((a, b) => a.desde - b.desde);
    if (limpios[0].desde !== 0) throw new BadRequestException('El primer renglón debe empezar en ingreso 0.');
    if (new Set(limpios.map((r) => r.desde)).size !== limpios.length) throw new BadRequestException('Hay dos renglones con el mismo ingreso.');
    await this.db.transaction(async (transaction) => {
      for (const r of limpios) {
        await this.db.query(
          `INSERT INTO tabla_subsidio (periodicidad, vigencia, ingreso_desde, subsidio, created_at, updated_at)
           VALUES ('M', :vigencia, :desde, :subsidio, now(), now())`,
          { replacements: { vigencia, ...r }, transaction },
        );
      }
    });
    await this.bitacora.registrar({ usuario, entidad: 'catalogo:anuales', entidadId: clave, accion: 'alta', despues: { vigencia, renglones: limpios } });
    return { ok: true };
  }
}

/** Agrupa renglones por fecha de vigencia, de la más reciente a la más vieja. */
function agrupar<F extends { desde: string }>(
  filas: F[],
  renglon: (f: F) => Renglon,
  resumen: (r: Renglon[]) => string,
  valor?: (r: Renglon[]) => number | undefined,
) {
  const grupos = new Map<string, Renglon[]>();
  for (const f of filas) {
    if (!grupos.has(f.desde)) grupos.set(f.desde, []);
    grupos.get(f.desde)!.push(renglon(f));
  }
  return [...grupos].map(([desde, renglones]) => ({ desde, renglones, resumen: resumen(renglones), valor: valor?.(renglones) }));
}
