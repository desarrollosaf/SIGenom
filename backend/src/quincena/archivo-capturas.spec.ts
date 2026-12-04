import { aImporte, leerArchivoCapturas, llaveNombre } from './archivo-capturas';

const solo = (contenido: string) => leerArchivoCapturas(contenido).map((r) => [r.curp, r.nombre, r.clave, r.importe]);

describe('leerArchivoCapturas', () => {
  it('lee CSV con encabezado en cualquier orden y omite columnas que no interesan', () => {
    expect(solo('Clave;Adscripción;CURP;Neto\n034;Finanzas;PELJ800101HMCRPN09;1,250.50\n526;Finanzas;PELJ800101HMCRPN09;300')).toEqual([
      ['PELJ800101HMCRPN09', null, 34, 1250.5],
      ['PELJ800101HMCRPN09', null, 526, 300],
    ]);
  });
  it('sin encabezado reconoce la CURP, la clave y el importe por su forma', () => {
    expect(solo('pelj800101hmcrpn09,34,609.50\n45,PELJ800101HMCRPN09,12000.00')).toEqual([
      ['PELJ800101HMCRPN09', null, 34, 609.5],
      ['PELJ800101HMCRPN09', null, 45, 12000],
    ]);
  });
  it('lee TXT separado por espacios o tabuladores, con nombre en vez de CURP', () => {
    expect(solo('PÉREZ LÓPEZ JUAN CARLOS   034   609.50\n\nABASOLO ALVARADO LAURA\t526\t$ 1,200.00')).toEqual([
      [null, 'PEREZ LOPEZ JUAN CARLOS', 34, 609.5],
      [null, 'ABASOLO ALVARADO LAURA', 526, 1200],
    ]);
  });
  it('si solo viene la persona y el importe, la clave queda vacía para ponerla en pantalla', () => {
    expect(solo('NOMBRE,IMPORTE\n"LOPEZ, ANA",500\nPELJ800101HMCRPN09,75.25')).toEqual([
      [null, 'LOPEZ ANA', null, 500],
      ['PELJ800101HMCRPN09', null, null, 75.25],
    ]);
    expect(solo('PELJ800101HMCRPN09|500')).toEqual([['PELJ800101HMCRPN09', null, null, 500]]);
  });
  it('conserva el número de renglón del archivo', () => {
    expect(leerArchivoCapturas('CURP,CLAVE,IMPORTE\n\nPELJ800101HMCRPN09,34,1').map((r) => r.renglon)).toEqual([3]);
  });
});

describe('aImporte y llaveNombre', () => {
  it('entiende miles, pesos y coma decimal', () => {
    expect(['1,234.50', '$ 1234,5', '1234', '-50.00', 'abc', '1.2.3x'].map(aImporte)).toEqual([1234.5, 1234.5, 1234, -50, null, null]);
  });
  it('el nombre vale en cualquier orden y sin acentos', () => {
    expect(llaveNombre('Juan Pérez López')).toBe(llaveNombre('PEREZ LOPEZ JUAN'));
  });
});
