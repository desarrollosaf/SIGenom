import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/sequelize';
import { QueryTypes, Sequelize } from 'sequelize';
import { claseDeduccion, type LineaTimbrado, partidasLegales, repartirTimbrado } from '../motor/timbrado';
import { PeriodosService } from '../quincena/periodos.service';

interface FilaLinea {
  recibo_id: number;
  empleado_id: number;
  nombre: string;
  concepto_id: number;
  clave: number;
  descripcion: string;
  naturaleza: 'P' | 'D';
  centavos: number;
  timbra: boolean;
  partida: string | null;
  calculado: string | null;
}

export interface CasoTimbrado {
  empleadoId: number;
  nombre: string;
  deposito: number;
  xmlAntes: number;
  xmlDespues: number;
  resuelto: boolean;
  noTimbrado: { clave: number; descripcion: string; importe: number }[];
  /** Deducciones (o la parte de ellas) que saldrían del XML con el reparto. */
  movidos: { clave: number; descripcion: string; importe: number; clase: string }[];
}

const pesos = (centavos: number) => centavos / 100;
const MAXIMO_CASOS = 100;

/**
 * Lo timbrado contra lo depositado, recibo por recibo: a quién le sale negativo el XML por una
 * percepción que no se timbra y qué se propone. También simula "¿y si esta clave no se timbrara?"
 * sobre un cálculo ya hecho, sin guardar nada.
 */
@Injectable()
export class TimbradoService {
  constructor(
    @InjectConnection() private readonly db: Sequelize,
    private readonly periodos: PeriodosService,
  ) {}

  /** El último cálculo de la quincena; si SIGenom no ha calculado, lo que pagó el sistema anterior. */
  private async calculoDe(periodoId: number, soloSigenom: boolean) {
    const [fila] = await this.db.query<{ id: number; tipo: string }>(
      `SELECT id, tipo FROM calculos
       WHERE periodo_id = :periodo AND estado = 'terminado'
         AND (tipo IN ('prenomina', 'nomina') OR (tipo = 'legado' AND error IS NULL AND NOT :solo))
       ORDER BY (tipo = 'legado'), id DESC LIMIT 1`,
      { replacements: { periodo: periodoId, solo: soloSigenom }, type: QueryTypes.SELECT },
    );
    return fila ?? null;
  }

  /**
   * @param sinTimbrar claves de percepción que se simulan como no timbradas, además de las que ya lo están.
   * @param soloSigenom para Verificación: solo cálculos de SIGenom, no lo pagado por el sistema anterior.
   */
  async analizar(periodoId: number, sinTimbrar: number[] = [], soloSigenom = false) {
    const periodo = await this.periodos.buscar(periodoId);
    const calculo = await this.calculoDe(periodoId, soloSigenom);
    const vacio = { recibos: 0, conNoTimbrado: 0, totalNoTimbrado: 0, negativos: 0, resueltos: 0, sinSalida: 0 };
    if (!calculo) return { calculo: null, simuladas: sinTimbrar, claves: [], resumen: vacio, casos: [] as CasoTimbrado[] };

    const simuladas = new Set(sinTimbrar);
    const [filas, claves, legales, [{ recibos }]] = await Promise.all([
      // Solo los recibos que tienen (o tendrían) alguna percepción sin timbrar.
      this.db.query<FilaLinea>(
        `SELECT r.id recibo_id, r.empleado_id, r.nombre, rc.concepto_id, rc.clave, rc.descripcion, rc.naturaleza,
                round(rc.importe * 100)::int centavos, rc.timbra, co.partida, co.calculado
         FROM recibos r JOIN recibo_conceptos rc ON rc.recibo_id = r.id JOIN conceptos co ON co.id = rc.concepto_id
         WHERE r.calculo_id = :calculo AND rc.importe <> 0 AND r.id IN (
           SELECT x.recibo_id FROM recibo_conceptos x JOIN recibos y ON y.id = x.recibo_id
           WHERE y.calculo_id = :calculo AND x.naturaleza = 'P' AND x.importe <> 0 AND (NOT x.timbra OR x.clave IN (:claves)))
         ORDER BY r.id, rc.naturaleza DESC, rc.clave`,
        { replacements: { calculo: calculo.id, claves: sinTimbrar.length ? sinTimbrar : [-1] }, type: QueryTypes.SELECT },
      ),
      // Las percepciones del cálculo, para elegir cuáles simular.
      this.db.query<{ clave: number; descripcion: string; grava: boolean; timbra: boolean; recibos: number; total: string }>(
        `SELECT rc.clave, max(rc.descripcion) descripcion, bool_or(rc.gravado_isr > 0) grava, bool_and(rc.timbra) timbra,
                count(DISTINCT rc.recibo_id)::int recibos, sum(rc.importe) total
         FROM recibo_conceptos rc JOIN recibos r ON r.id = rc.recibo_id
         WHERE r.calculo_id = :calculo AND rc.naturaleza = 'P' AND rc.importe <> 0
         GROUP BY rc.clave ORDER BY rc.clave`,
        { replacements: { calculo: calculo.id }, type: QueryTypes.SELECT },
      ),
      this.db
        .query<{ naturaleza: string; partida: string | null; calculado: string | null }>(
          'SELECT naturaleza, partida, calculado FROM conceptos WHERE tipo_nomina = :tipo',
          { replacements: { tipo: periodo.tipoNomina }, type: QueryTypes.SELECT },
        )
        .then(partidasLegales),
      this.db.query<{ recibos: number }>('SELECT count(*)::int recibos FROM recibos WHERE calculo_id = :calculo', {
        replacements: { calculo: calculo.id },
        type: QueryTypes.SELECT,
      }),
    ]);

    const porRecibo = new Map<number, { empleadoId: number; nombre: string; lineas: LineaTimbrado[] }>();
    for (const f of filas) {
      let recibo = porRecibo.get(f.recibo_id);
      if (!recibo) porRecibo.set(f.recibo_id, (recibo = { empleadoId: f.empleado_id, nombre: f.nombre, lineas: [] }));
      recibo.lineas.push({
        conceptoId: f.concepto_id,
        clave: f.clave,
        descripcion: f.descripcion,
        naturaleza: f.naturaleza,
        centavos: f.centavos,
        timbra: f.timbra && !(f.naturaleza === 'P' && simuladas.has(f.clave)),
        clase: f.naturaleza === 'D' ? claseDeduccion(f, legales) : undefined,
      });
    }

    const resumen = { ...vacio, recibos, conNoTimbrado: porRecibo.size };
    const casos: CasoTimbrado[] = [];
    for (const { empleadoId, nombre, lineas } of porRecibo.values()) {
      const r = repartirTimbrado(lineas);
      resumen.totalNoTimbrado += r.fuera;
      if (r.xmlAntes >= 0) continue;
      resumen.negativos++;
      if (r.resuelto) resumen.resueltos++;
      else resumen.sinSalida++;
      casos.push({
        empleadoId,
        nombre,
        deposito: pesos(r.deposito),
        xmlAntes: pesos(r.xmlAntes),
        xmlDespues: pesos(r.xmlDespues),
        resuelto: r.resuelto,
        noTimbrado: lineas
          .filter((l) => l.naturaleza === 'P' && !l.timbra)
          .map((l) => ({ clave: l.clave, descripcion: l.descripcion, importe: pesos(l.centavos) })),
        movidos: r.movidos.map((m) => ({ clave: m.clave, descripcion: m.descripcion, importe: pesos(m.centavos), clase: m.clase })),
      });
    }
    casos.sort((a, b) => a.xmlAntes - b.xmlAntes);
    return {
      calculo,
      simuladas: sinTimbrar,
      claves: claves.map((c) => ({ ...c, total: Number(c.total) })),
      resumen: { ...resumen, totalNoTimbrado: pesos(resumen.totalNoTimbrado) },
      casos: casos.slice(0, MAXIMO_CASOS),
    };
  }
}
