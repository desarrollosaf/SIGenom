/**
 * Lee un archivo de movimientos (CSV o TXT) sin exigir un formato fijo. Cada renglón trae a la
 * persona (CURP, RFC o nombre), el importe y, si viene, la clave del concepto. Acepta comas, punto
 * y coma, tabuladores, barras o espacios, con o sin encabezado y en cualquier orden de columnas.
 */
export interface RenglonArchivo {
  renglon: number;
  texto: string;
  curp: string | null;
  rfc: string | null;
  nombre: string | null;
  clave: number | null;
  importe: number | null;
}

const CURP = /^[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d$/;
const RFC = /^[A-ZÑ&]{4}\d{6}[A-Z0-9]{3}$/;
const NUMERO = /^-?\$?\s*-?\d[\d,.\s]*$/;

type Campo = 'curp' | 'rfc' | 'nombre' | 'clave' | 'importe';
const ENCABEZADOS: [RegExp, Campo][] = [
  [/CURP/, 'curp'],
  [/RFC/, 'rfc'],
  [/NOMBRE|EMPLEAD|TRABAJADOR|PERSONA|SERVIDOR/, 'nombre'],
  [/CLAVE|CVE|CONCEPTO|CPTO/, 'clave'],
  [/IMPORTE|NETO|MONTO|CANTIDAD|TOTAL|DESCUENTO|PAGO/, 'importe'],
];

/** Mayúsculas, sin acentos ni signos: para comparar nombres. */
export const normalizarNombre = (texto: string) =>
  texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-ZÑ ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** "1,234.50", "$ 1234,5" o "1234" a número; null si no lo es. */
export function aImporte(texto: string): number | null {
  let t = texto.replace(/[$\s]/g, '');
  if (!/^-?\d[\d.,]*$/.test(t)) return null;
  if (t.includes(',') && t.includes('.')) t = t.replace(/,/g, '');
  else if (/,\d{1,2}$/.test(t)) t = t.replace(',', '.');
  else t = t.replace(/,/g, '');
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/** Parte un renglón respetando las comillas. */
function partir(linea: string, separador: string): string[] {
  const celdas: string[] = [];
  let actual = '';
  let comillas = false;
  for (const c of linea) {
    if (c === '"') comillas = !comillas;
    else if (c === separador && !comillas) {
      celdas.push(actual);
      actual = '';
    } else actual += c;
  }
  celdas.push(actual);
  return celdas.map((x) => x.trim());
}

function separadorDe(lineas: string[]): string | null {
  const muestra = lineas.slice(0, 20);
  let mejor: string | null = null;
  let veces = 0;
  for (const s of ['\t', ';', '|', ',']) {
    const n = muestra.reduce((t, l) => t + (l.split(s).length - 1), 0);
    // La coma solo cuenta si casi todos los renglones la traen: también va en nombres e importes.
    if (n > veces && (s !== ',' || muestra.filter((l) => l.includes(',')).length >= muestra.length * 0.8)) {
      mejor = s;
      veces = n;
    }
  }
  return mejor;
}

export function leerArchivoCapturas(contenido: string): RenglonArchivo[] {
  const lineas = contenido.split(/\r\n|\r|\n/);
  const conTexto = lineas.filter((l) => l.trim());
  if (!conTexto.length) return [];
  const separador = separadorDe(conTexto);
  const celdasDe = (linea: string) => {
    const celdas = separador ? partir(linea, separador) : [];
    // Un renglón sin el separador del archivo (o un TXT de columnas) se parte por espacios.
    return celdas.length > 1 ? celdas : linea.trim().split(/\s+/);
  };

  // Encabezado: el primer renglón no trae ni un número ni una CURP y nombra alguna columna.
  let columnas: (Campo | null)[] | null = null;
  const primeras = celdasDe(conTexto[0]);
  const esDato = (c: string) => NUMERO.test(c) || CURP.test(c.toUpperCase());
  if (!primeras.some(esDato)) {
    const nombres = primeras.map((c) => ENCABEZADOS.find(([patron]) => patron.test(normalizarNombre(c)))?.[1] ?? null);
    if (nombres.some(Boolean)) columnas = nombres;
  }

  const renglones: RenglonArchivo[] = [];
  const encabezado = columnas ? lineas.findIndex((l) => l.trim()) : -1;
  lineas.forEach((linea, i) => {
    if (!linea.trim() || i === encabezado) return;
    const celdas = celdasDe(linea);
    const r: RenglonArchivo = { renglon: i + 1, texto: linea.trim().slice(0, 200), curp: null, rfc: null, nombre: null, clave: null, importe: null };
    const numeros: { texto: string; valor: number }[] = [];
    const palabras: string[] = [];
    celdas.forEach((celda, j) => {
      const mayus = celda.toUpperCase();
      const campo = columnas?.[j] ?? null;
      if (!celda) return;
      // Una CURP o un RFC se reconocen donde vengan, aunque la columna se llame "Nombre" o "Empleado".
      if (CURP.test(mayus) || campo === 'curp') r.curp = mayus;
      else if (campo === 'rfc' || (RFC.test(mayus) && campo !== 'nombre')) r.rfc = mayus;
      else if (campo === 'clave') r.clave = Number.isInteger(Number(celda)) ? Number(celda) : null;
      else if (campo === 'importe') r.importe = aImporte(celda);
      else if (campo === 'nombre') palabras.push(celda);
      else if (columnas) return; // columna que no interesa (referencia, adscripción…)
      else if (aImporte(celda) !== null) numeros.push({ texto: celda, valor: aImporte(celda)! });
      else if (/[A-Za-zÑñ]/.test(celda)) palabras.push(celda);
    });
    if (!columnas && numeros.length) {
      // Sin encabezado: el importe es el que trae centavos; si ninguno o varios, el último número.
      const conCentavos = numeros.filter((n) => /[.,]\d{1,2}$/.test(n.texto));
      const importe = conCentavos.length === 1 ? conCentavos[0] : numeros[numeros.length - 1];
      r.importe = importe.valor;
      const clave = numeros.find((n) => n !== importe && Number.isInteger(n.valor) && n.valor > 0 && n.valor < 1000);
      r.clave = clave?.valor ?? null;
    }
    r.nombre = palabras.length ? normalizarNombre(palabras.join(' ')) || null : null;
    renglones.push(r);
  });
  return renglones;
}

/** Llave de un nombre sin importar el orden: "JUAN PEREZ LOPEZ" y "PEREZ LOPEZ JUAN" dan la misma. */
export const llaveNombre = (nombre: string) => normalizarNombre(nombre).split(' ').filter(Boolean).sort().join(' ');
