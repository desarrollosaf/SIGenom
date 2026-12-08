import { homologar, partir, type PersonaHomologar } from './homologacion';

const persona = (id: number, nivel: number, tabulador: number, clave: number, rango = 1): PersonaHomologar => ({
  empleadoId: id, nombre: `P${id}`, adscripcion: null, nivel, rango, tabulador, clave,
});

describe('homologación de rangos', () => {
  it('parte donde está el hueco más grande', () => {
    expect(partir([100, 110, 500, 520], [1, 1, 1, 1], 2, 'nadie-baja')).toEqual([1, 3]);
    expect(partir([100, 110, 500, 520], [1, 1, 1, 1], 2, 'mismo-costo')).toEqual([1, 3]);
  });

  it('pesa cuánta gente hay en cada importe', () => {
    // Subir a 50 personas de 100 a 200 cuesta más que subir a una de 200 a 300.
    expect(partir([100, 200, 300], [50, 1, 1], 2, 'nadie-baja')).toEqual([0, 2]);
  });

  it('con "nadie baja" todos quedan en el mayor de su grupo y nadie pierde', () => {
    const r = homologar([persona(1, 5, 1000, 100), persona(2, 5, 1000, 150), persona(3, 5, 1000, 900)], { regla: 'nadie-baja', rangos: 2 });
    expect(r.niveles[0].grupos.map((g) => g.importe)).toEqual([1150, 1900]);
    expect(r.resumen).toMatchObject({ bajan: 0, suben: 1, diferencia: 50, costoClave: 1150 });
    expect(r.personas.find((p) => p.empleadoId === 1)).toMatchObject({ hoy: 1100, propuesto: 1150, diferencia: 50, rangoNuevo: 1 });
  });

  it('con "mismo costo" el grupo va al promedio y el costo no cambia', () => {
    const r = homologar([persona(1, 5, 1000, 100), persona(2, 5, 1000, 300)], { regla: 'mismo-costo', rangos: 1 });
    expect(r.niveles[0].grupos[0].importe).toBe(1200);
    expect(r.resumen).toMatchObject({ diferencia: 0, suben: 1, bajan: 1 });
  });

  it('con tantos rangos como importes distintos nadie cambia', () => {
    const r = homologar([persona(1, 5, 1000, 100), persona(2, 5, 1000, 300), persona(3, 5, 1000, 300)], { regla: 'nadie-baja', rangos: 10 });
    expect(r.niveles[0]).toMatchObject({ rangos: 2, importesDistintos: 2, diferencia: 0, suben: 0, bajan: 0 });
  });

  it('con "nadie cambia" hay un rango por cada importe y nadie se mueve, se pidan los rangos que se pidan', () => {
    const gente = [persona(1, 5, 1000, 100), persona(2, 5, 1000, 300), persona(3, 5, 1000, 300), persona(4, 5, 1200, 100, 2)];
    const r = homologar(gente, { regla: 'nadie-cambia', rangos: 1 });
    expect(r.niveles[0].grupos.map((g) => [g.importe, g.personas])).toEqual([[1100, 1], [1300, 3]]);
    expect(r.resumen).toMatchObject({ diferencia: 0, suben: 0, bajan: 0, rangos: 2 });
  });

  it('respeta los rangos pedidos para un nivel en particular', () => {
    const gente = [persona(1, 5, 1000, 100), persona(2, 5, 1000, 300), persona(3, 6, 2000, 0), persona(4, 6, 2000, 500)];
    const r = homologar(gente, { regla: 'nadie-baja', rangos: 1, porNivel: { 6: 2 } });
    expect(r.niveles.map((n) => n.rangos)).toEqual([1, 2]);
  });
});

describe('homologar con rangos fijos y más niveles', () => {
  const gente = (importes: number[]) =>
    importes.map((clave, i) => ({ empleadoId: i + 1, nombre: `P${i}`, adscripcion: null, nivel: 1 + (i % 3), rango: 1, tabulador: 1000, clave }));

  it('junta a toda la nómina y arma niveles de 4 rangos por importe, sin importar el nivel de hoy', () => {
    const r = homologar(gente([10, 20, 30, 40, 500, 510, 520, 530, 9000]), { regla: 'nadie-baja', rangos: 4, nivelesNuevos: 2 });
    expect(r.niveles.length).toBe(2);
    expect(r.niveles.every((n) => n.grupos.length <= 4)).toBe(true);
    expect(r.resumen.bajan).toBe(0);
    // El nivel nuevo va de menos a más: nadie del nivel 1 cobra más que alguien del 2.
    const tope1 = Math.max(...r.personas.filter((p) => p.nivelNuevo === 1).map((p) => p.propuesto));
    const piso2 = Math.min(...r.personas.filter((p) => p.nivelNuevo === 2).map((p) => p.propuesto));
    expect(tope1).toBeLessThan(piso2);
  });

  it('con casillas de sobra nadie cambia', () => {
    const r = homologar(gente([10, 20, 30, 40, 50]), { regla: 'nadie-baja', rangos: 4, nivelesNuevos: 5 });
    expect(r.resumen.diferencia).toBe(0);
  });

  it('el reparto rápido da el mismo costo que probar todos los cortes', () => {
    const valores = Array.from({ length: 60 }, (_, i) => Math.round(1000 + i * i * 7.3 + (i % 7) * 111)).sort((a, b) => a - b);
    const personas = valores.map((_, i) => 1 + (i % 5));
    const costo = (finales: number[]) => {
      let inicio = 0;
      let total = 0;
      for (const fin of finales) {
        for (let i = inicio; i <= fin; i++) total += (valores[fin] - valores[i]) * personas[i];
        inicio = fin + 1;
      }
      return total;
    };
    // Fuerza bruta por programación dinámica directa.
    const bruto = (k: number) => {
      const n = valores.length;
      const c = (i: number, j: number) => { let s = 0; for (let x = i; x <= j; x++) s += (valores[j] - valores[x]) * personas[x]; return s; };
      let prev = valores.map((_, j) => c(0, j));
      for (let g = 1; g < k; g++) {
        const cur = new Array<number>(n).fill(Infinity);
        for (let j = g; j < n; j++) for (let i = g; i <= j; i++) cur[j] = Math.min(cur[j], prev[i - 1] + c(i, j));
        prev = cur;
      }
      return prev[n - 1];
    };
    for (const k of [2, 5, 12, 30]) expect(costo(partir(valores, personas, k, 'nadie-baja'))).toBe(bruto(k));
  });
});

describe('homologar con gente aparte', () => {
  it('los que van aparte quedan en un nivel propio al final y no mueven el costo', () => {
    const base = [10, 20, 30, 40, 500, 510, 520, 530, 9000].map((clave, i) => ({ empleadoId: i + 1, nombre: `P${i}`, adscripcion: null, nivel: 1, rango: 1, tabulador: 1000, clave }));
    const diputados = [1, 2, 3].map((i) => ({ empleadoId: 100 + i, nombre: `D${i}`, adscripcion: null, nivel: 32, rango: 1, tabulador: 5000, clave: 0, nomina: 'Diputados', aparte: true }));
    const solos = homologar(base, { regla: 'nadie-baja', rangos: 4, nivelesNuevos: 2 });
    const todos = homologar([...base, ...diputados], { regla: 'nadie-baja', rangos: 4, nivelesNuevos: 2 });
    expect(todos.resumen.diferencia).toBe(solos.resumen.diferencia);
    expect(todos.niveles.length).toBe(3);
    const ultimo = todos.niveles[2];
    expect(ultimo).toMatchObject({ nivel: 3, personas: 3, rangos: 1, diferencia: 0, aparte: 'Diputados' });
    expect(todos.personas.filter((p) => p.aparte).every((p) => p.nivelNuevo === 3 && p.rangoNuevo === 1 && p.propuesto === 5000)).toBe(true);
  });
});
