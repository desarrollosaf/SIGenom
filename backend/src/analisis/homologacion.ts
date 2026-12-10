/**
 * Homologación de rangos: qué pasaría si una clave que hoy cada quien cobra distinto (la gratificación
 * extraordinaria) desapareciera y su importe pasara al tabulador, con los rangos que hagan falta para
 * que todos los de un mismo nivel y rango ganen lo mismo.
 *
 * Dentro de cada nivel se ordena a la gente por lo que hoy cobra fijo (tabulador + la clave) y se
 * parte en tantos rangos como se pida, buscando el reparto que menos mueva a las personas.
 */

/** `nadie-cambia`: un rango por cada importe distinto; solo se reacomoda a la gente. */
export type Regla = 'nadie-baja' | 'mismo-costo' | 'nadie-cambia';

export interface PersonaHomologar {
  empleadoId: number;
  nombre: string;
  adscripcion: string | null;
  nivel: number;
  rango: number;
  /** Nómina a la que pertenece, cuando se juntan varias. */
  nomina?: string;
  /** No se homologa con los demás: con niveles nuevos queda en un nivel propio, al final. */
  aparte?: boolean;
  /** Bruto quincenal del tabulador (sueldo + compensación + gratificación). */
  tabulador: number;
  /** Lo que cobra de la clave en la quincena. */
  clave: number;
  /** Del tabulador, por separado (quincenal). La gratificación es `tabulador - sueldo - compensacion`. */
  sueldo?: number;
  compensacion?: number;
}

export interface OpcionesHomologar {
  regla: Regla;
  rangos: number;
  /** Rangos para un nivel en particular, si se quiere distinto al general. */
  porNivel?: Record<number, number>;
  /**
   * Otra estructura: los rangos por nivel son fijos (`rangos`) y lo que crece es el número de
   * niveles. Se junta a toda la nómina, se ordena por lo que cobra y se reparte en estos niveles;
   * el nivel nuevo ya no es el de hoy: lo decide el importe.
   */
  nivelesNuevos?: number;
}

const centavos = (n: number) => Math.round(n * 100);

/**
 * Parte valores ordenados (con cuántas personas tiene cada uno) en `k` grupos seguidos.
 * - nadie-baja: todos suben al mayor de su grupo; se busca que eso cueste lo menos posible.
 * - mismo-costo: todos van al promedio de su grupo; se busca que cada quien se mueva lo menos posible.
 * Devuelve dónde termina cada grupo (índice del último valor).
 */
export function partir(valores: number[], personas: number[], k: number, regla: Regla): number[] {
  const n = valores.length;
  if (n === 0) return [];
  const grupos = Math.max(1, Math.min(k, n));
  const cuenta = [0];
  const suma = [0];
  const cuadrados = [0];
  for (let i = 0; i < n; i++) {
    cuenta.push(cuenta[i] + personas[i]);
    suma.push(suma[i] + valores[i] * personas[i]);
    cuadrados.push(cuadrados[i] + valores[i] * valores[i] * personas[i]);
  }
  const costo = (i: number, j: number) => {
    const c = cuenta[j + 1] - cuenta[i];
    const s = suma[j + 1] - suma[i];
    return regla === 'nadie-baja' ? c * valores[j] - s : cuadrados[j + 1] - cuadrados[i] - (s * s) / c;
  };
  // mejor[g][j]: menor costo de repartir los valores 0..j en g+1 grupos.
  const mejor = Array.from({ length: grupos }, () => new Array<number>(n).fill(Infinity));
  const corte = Array.from({ length: grupos }, () => new Array<number>(n).fill(0));
  for (let j = 0; j < n; j++) mejor[0][j] = costo(0, j);
  // El mejor corte nunca retrocede al avanzar j: se resuelve la mitad y se acota cada lado.
  for (let g = 1; g < grupos; g++) {
    const resolver = (lo: number, hi: number, desde: number, hasta: number): void => {
      if (lo > hi) return;
      const j = (lo + hi) >> 1;
      let elegido = Math.max(desde, g);
      for (let i = Math.max(desde, g); i <= Math.min(j, hasta); i++) {
        const c = mejor[g - 1][i - 1] + costo(i, j);
        if (c < mejor[g][j]) {
          mejor[g][j] = c;
          elegido = i;
        }
      }
      corte[g][j] = elegido;
      resolver(lo, j - 1, desde, elegido);
      resolver(j + 1, hi, elegido, hasta);
    };
    resolver(g, n - 1, g, n - 1);
  }
  const finales: number[] = [];
  let j = n - 1;
  for (let g = grupos - 1; g >= 0; g--) {
    finales.unshift(j);
    j = corte[g][j] - 1;
  }
  return finales;
}

export function homologar(personas: PersonaHomologar[], opciones: OpcionesHomologar) {
  const hoy = (p: PersonaHomologar) => centavos(p.tabulador) + centavos(p.clave);
  const porNivel = new Map<number, PersonaHomologar[]>();
  const nuevos = Math.floor(opciones.nivelesNuevos ?? 0);
  if (nuevos > 0) {
    // Toda la nómina junta en `nuevos` niveles de `rangos` casillas: se parte en casillas seguidas
    // y cada `rangos` casillas forman un nivel, del que menos cobra al que más.
    const porNivelFijo = Math.max(1, Math.floor(opciones.rangos));
    const juntos = personas.filter((p) => !p.aparte);
    const conteo = new Map<number, number>();
    for (const p of juntos) conteo.set(hoy(p), (conteo.get(hoy(p)) ?? 0) + 1);
    const valores = [...conteo.keys()].sort((a, b) => a - b);
    const finales = partir(valores.map((v) => v / 100), valores.map((v) => conteo.get(v)!), nuevos * porNivelFijo, opciones.regla);
    const nivelDe = new Map<number, number>();
    let inicio = 0;
    finales.forEach((fin, casilla) => {
      for (let i = inicio; i <= fin; i++) nivelDe.set(valores[i], Math.floor(casilla / porNivelFijo) + 1);
      inicio = fin + 1;
    });
    for (const p of juntos) {
      const nivel = nivelDe.get(hoy(p))!;
      porNivel.set(nivel, [...(porNivel.get(nivel) ?? []), p]);
    }
    // Los que van aparte (los diputados): un nivel propio después del último, tal como cobran hoy.
    const aparte = personas.filter((p) => p.aparte);
    if (aparte.length) porNivel.set(Math.max(0, ...porNivel.keys()) + 1, aparte);
  } else {
    for (const p of personas) porNivel.set(p.nivel, [...(porNivel.get(p.nivel) ?? []), p]);
  }

  const detalle: Array<PersonaHomologar & { hoy: number; nivelNuevo: number; rangoNuevo: number; propuesto: number; diferencia: number }> = [];
  const niveles = [...porNivel.entries()]
    .sort(([a], [b]) => a - b)
    .map(([nivel, gente]) => {
      const conteo = new Map<number, number>();
      for (const p of gente) conteo.set(hoy(p), (conteo.get(hoy(p)) ?? 0) + 1);
      const valores = [...conteo.keys()].sort((a, b) => a - b);
      const pedidos = nuevos > 0
        ? Math.max(1, Math.floor(opciones.rangos))
        : opciones.regla === 'nadie-cambia' ? valores.length : Math.max(1, Math.floor(opciones.porNivel?.[nivel] ?? opciones.rangos));
      const finales = partir(valores.map((v) => v / 100), valores.map((v) => conteo.get(v)!), pedidos, opciones.regla);

      let inicio = 0;
      const grupos = finales.map((fin, i) => {
        const desde = valores[inicio];
        const hasta = valores[fin];
        const miembros = gente.filter((p) => hoy(p) >= desde && hoy(p) <= hasta);
        const total = miembros.reduce((s, p) => s + hoy(p), 0);
        const importe = opciones.regla === 'mismo-costo' ? Math.round(total / miembros.length) : hasta;
        let suben = 0;
        let bajan = 0;
        for (const p of miembros) {
          const diferencia = importe - hoy(p);
          if (diferencia > 0) suben++;
          else if (diferencia < 0) bajan++;
          detalle.push({ ...p, hoy: hoy(p) / 100, nivelNuevo: nivel, rangoNuevo: i + 1, propuesto: importe / 100, diferencia: diferencia / 100 });
        }
        inicio = fin + 1;
        return {
          rango: i + 1,
          personas: miembros.length,
          importe: importe / 100,
          minimoHoy: desde / 100,
          maximoHoy: hasta / 100,
          costoHoy: total / 100,
          costoPropuesto: (importe * miembros.length) / 100,
          diferencia: (importe * miembros.length - total) / 100,
          suben,
          bajan,
        };
      });
      const sumar = (campo: 'costoHoy' | 'costoPropuesto' | 'diferencia' | 'suben' | 'bajan') =>
        Math.round(grupos.reduce((s, g) => s + g[campo] * 100, 0)) / 100;
      return {
        nivel,
        personas: gente.length,
        rangosHoy: new Set(gente.map((p) => `${p.nivel}-${p.rango}`)).size,
        /** De qué niveles de hoy viene la gente (solo cambia con niveles nuevos). */
        deNivel: Math.min(...gente.map((p) => p.nivel)),
        aNivel: Math.max(...gente.map((p) => p.nivel)),
        aparte: gente.every((p) => p.aparte) ? (gente[0].nomina ?? null) : null,
        /** Rangos que harían falta para que nadie cambie ni un centavo. */
        importesDistintos: valores.length,
        rangos: grupos.length,
        costoHoy: sumar('costoHoy'),
        costoPropuesto: sumar('costoPropuesto'),
        diferencia: sumar('diferencia'),
        suben: sumar('suben'),
        bajan: sumar('bajan'),
        grupos,
      };
    });

  const total = (campo: 'personas' | 'rangosHoy' | 'importesDistintos' | 'rangos' | 'costoHoy' | 'costoPropuesto' | 'diferencia' | 'suben' | 'bajan') =>
    Math.round(niveles.reduce((s, n) => s + n[campo] * 100, 0)) / 100;
  return {
    resumen: {
      personas: personas.length,
      conClave: personas.filter((p) => p.clave > 0).length,
      costoClave: Math.round(personas.reduce((s, p) => s + centavos(p.clave), 0)) / 100,
      costoHoy: total('costoHoy'),
      costoPropuesto: total('costoPropuesto'),
      diferencia: total('diferencia'),
      suben: total('suben'),
      bajan: total('bajan'),
      rangosHoy: nuevos > 0 ? new Set(personas.map((p) => `${p.nivel}-${p.rango}`)).size : total('rangosHoy'),
      nivelesHoy: new Set(personas.map((p) => p.nivel)).size,
      niveles: niveles.length,
      /** Casillas (nivel-rango) que quedarían con una sola persona. */
      deUno: niveles.reduce((s, n) => s + n.grupos.filter((g) => g.personas === 1).length, 0),
      rangos: total('rangos'),
      importesDistintos: total('importesDistintos'),
    },
    niveles,
    personas: detalle.sort((a, b) => a.nivelNuevo - b.nivelNuevo || a.rangoNuevo - b.rangoNuevo || a.nombre.localeCompare(b.nombre)),
  };
}

export type Homologacion = ReturnType<typeof homologar>;
