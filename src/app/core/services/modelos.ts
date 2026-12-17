/** Tipos de lo que regresa la API. */

export type EstadoEmpleado = 'activo' | 'permiso' | 'baja';
export type EstadoPeriodo = 'captura' | 'prenomina' | 'nomina' | 'cerrado';
/** `legado`: recibos tal como los pagó el sistema anterior (importar:txt-legado); no se recalcula. */
export type TipoCalculo = 'prenomina' | 'nomina' | 'aguinaldo' | 'prima_vacacional' | 'legado';
export type EstadoCalculo = 'en_cola' | 'procesando' | 'terminado' | 'error' | 'reemplazado';

export interface TipoNomina {
  clave: string;
  nombre: string;
}

export interface Opciones {
  tiposNomina: TipoNomina[];
  adscripciones: { id: number; nombre: string }[];
  puestos: { clave: string; nombre: string }[];
  motivos: { clave: string; nombre: string; aplica: 'B' | 'P' }[];
  conceptos: ConceptoOpcion[];
}

export interface ConceptoOpcion {
  id: number;
  tipoNomina: string;
  clave: number;
  nombre: string;
  naturaleza: 'P' | 'D';
  periodicidad: 'F' | 'E';
  calculado: string | null;
  gravaIsr: boolean;
  timbra: boolean;
  cotizaIssemym: boolean;
}

/** El recibo de una persona antes y después de un movimiento que todavía no se guarda. */
export interface ImpactoMovimiento {
  antes: { baseIsr: number; isr: number; issemym: number; neto: number };
  despues: { baseIsr: number; isr: number; issemym: number; neto: number };
}

/** Una clave que en una quincena grava o se timbra distinto del catálogo (null = como el catálogo). */
export interface AjusteQuincena {
  conceptoId: number;
  clave: number;
  descripcion: string;
  naturaleza: 'P' | 'D';
  catalogo: { gravaIsr: boolean; timbra: boolean };
  gravaIsr: boolean | null;
  timbra: boolean | null;
  motivo: string | null;
  registradoPor: string;
  actualizadoEl: string;
}

export interface Periodo {
  id: number;
  tipoNomina: string;
  anio: number;
  quincena: number;
  nombre: string;
  fechaInicio: string;
  fechaFin: string;
  fechaPago: string | null;
  estado: EstadoPeriodo;
  cerradoPor: string | null;
  cerradoEl: string | null;
}

export interface Calculo {
  id: number;
  periodoId: number;
  tipo: TipoCalculo;
  estado: EstadoCalculo;
  totalEmpleados: number;
  procesados: number;
  totalPercepciones: number;
  totalDeducciones: number;
  totalNeto: number;
  error: string | null;
  solicitadoPor: string;
  iniciadoEl: string | null;
  terminadoEl: string | null;
  creadoEl: string;
}

export interface PeriodoDetalle extends Periodo {
  capturas: number;
  calculos: Calculo[];
}

export interface GrupoHomologado {
  rango: number;
  personas: number;
  importe: number;
  minimoHoy: number;
  maximoHoy: number;
  costoHoy: number;
  costoPropuesto: number;
  diferencia: number;
  suben: number;
  bajan: number;
}

export interface NivelHomologado {
  nivel: number;
  personas: number;
  rangosHoy: number;
  /** De qué niveles de hoy viene la gente de este nivel. */
  deNivel: number;
  aNivel: number;
  /** Nómina que va aparte en este nivel (los diputados), si es el caso. */
  aparte?: string | null;
  importesDistintos: number;
  rangos: number;
  costoHoy: number;
  costoPropuesto: number;
  diferencia: number;
  suben: number;
  bajan: number;
  grupos: GrupoHomologado[];
}

/** Simulación de quitar una clave y pasarla al tabulador con más rangos. Importes por quincena. */
export interface Homologacion {
  quincena: string;
  claves: { id: number; clave: number; nombre: string }[];
  regla: 'nadie-baja' | 'mismo-costo' | 'nadie-cambia';
  /** `rangos`: más rangos en cada nivel de hoy. `niveles`: rangos fijos por nivel y más niveles. */
  estructura: 'rangos' | 'niveles';
  resumen: {
    nivelesHoy: number; niveles: number; deUno: number;
    personas: number; conClave: number; costoClave: number; costoHoy: number; costoPropuesto: number; diferencia: number;
    suben: number; bajan: number; rangosHoy: number; rangos: number; importesDistintos: number;
  };
  niveles: NivelHomologado[];
  personas: {
    empleadoId: number; nombre: string; adscripcion: string | null; nivel: number; rango: number; nomina?: string; tabulador: number; clave: number;
    hoy: number; nivelNuevo: number; rangoNuevo: number; propuesto: number; diferencia: number;
  }[];
}

export interface EstadoFotos {
  enCurso: boolean;
  conFoto: number;
  faltantes: number;
  total: number;
  procesados: number;
  bajadas: number;
  sinFoto: number;
  errores: number;
  terminadoEl: string | null;
  mensaje: string | null;
}

export interface EmpleadoResumen {
  id: number;
  curp: string;
  rfc: string;
  nombre: string;
  apellidoPaterno: string;
  apellidoMaterno: string | null;
  nombres: string;
  tipoNomina: string;
  adscripcionId: number;
  adscripcion: string | null;
  direccion?: string | null;
  dependencia?: string | null;
  tieneFoto?: boolean;
  puestoClave: string;
  puesto: string | null;
  nivel: number;
  rango: number;
  numeroIssemym: number | null;
  sindicalizado: boolean;
  sci: boolean;
  estado: EstadoEmpleado;
  fechaAlta: string;
  fechaBaja: string | null;
  fechaIngresoGobierno: string | null;
  fechaNacimiento: string | null;
  codigoPostalFiscal: string | null;
  banco: string | null;
  cuentaBancaria: string | null;
  pagoCheque: boolean;
}

export interface ConceptoCorto {
  id: number;
  clave: number;
  nombre: string;
  naturaleza: 'P' | 'D';
}

export interface DatosPersonales {
  sexo: string | null;
  estadoCivil: string | null;
  correo: string | null;
  telefono: string | null;
  domicilio: string | null;
  colonia: string | null;
  codigoPostal: string | null;
  entidad: string | null;
  profesion: string | null;
  observaciones: string | null;
}

export interface Movimiento {
  id: number;
  tipo: 'alta' | 'baja' | 'permiso' | 'reingreso' | 'cambio';
  motivo: string | null;
  fechaInicio: string;
  fechaFin: string | null;
  detalle: Record<string, unknown> | null;
  observaciones: string | null;
  cancelado: boolean;
  registradoPor: string;
}

export interface FichaEmpleado extends EmpleadoResumen {
  datosPersonales: DatosPersonales | null;
  tabulador: { vigencia: string; sueldoMensual: number; compensacionMensual: number; gratificacionMensual: number } | null;
  sucursal: { sucursal: number; tipo: string } | null;
  fijos: { id: number; importe: number; gravaIsr: boolean | null; timbra: boolean | null; concepto: ConceptoCorto }[];
  descuentosPlazo: {
    id: number;
    importeQuincenal: number;
    porcentaje: number | null;
    quincenasPendientes: number | null;
    beneficiario: string | null;
    activo: boolean;
    concepto: ConceptoCorto;
  }[];
  cuentasContables: { id: number; partida: string; concepto: ConceptoCorto }[];
  movimientos: Movimiento[];
  recibos: {
    id: number;
    tipo: TipoCalculo;
    extraordinario?: boolean;
    anio: number;
    quincena: number;
    totalPercepciones: number;
    totalDeducciones: number;
    neto: number;
  }[];
}

export type OrigenClave = 'calculado' | 'fija' | 'plazo' | 'captura';

export interface QuincenaEmpleado {
  periodo: { id: number | null; nombre: string; estado: EstadoPeriodo | null };
  dias: number;
  lineas: {
    conceptoId: number;
    clave: number;
    descripcion: string;
    naturaleza: 'P' | 'D';
    importe: number;
    gravadoIsr: number;
    timbra: boolean;
    factorIssemym: number;
    origenes: OrigenClave[];
    /** Su clave fija, si tiene; null en las marcas = como el catálogo. */
    fija: { importe: number; gravaIsr: boolean | null; timbra: boolean | null } | null;
    capturas: { id: number; importe: number; gravaIsr: boolean | null; timbra: boolean | null; origen: string; referencia: string | null }[];
  }[];
  baseIsr: number;
  baseIssemym: number;
  isrCausado: number;
  subsidio: number;
  totalPercepciones: number;
  totalDeducciones: number;
  neto: number;
  observaciones: string[];
  /** Cómo salió cada pensión alimenticia por porcentaje. */
  pensiones: {
    conceptoId: number; percepciones: number; noCuentan: number; isrYCuotas: number; base: number; porcentaje: number; fija: number; importe: number;
    /** La quincena ya la trae capturada: vale esa. */
    capturada: boolean;
  }[];
  /** Lo último que le descontó el sistema anterior y a qué porcentaje equivale. */
  pensionPagada: { quincena: string; importe: number; porcentaje: number; cerrado: boolean } | null;
  /** Si su quincena se paga en dos disparos: los dos depósitos y lo que se cobra en ambos. */
  disparos: {
    mando: boolean;
    enUno: boolean;
    primero: number;
    segundo: number;
    lineas: [LineaDisparo[], LineaDisparo[]];
    repartidos: { clave: number; descripcion: string; total: number; primero: number; segundo: number; motivo: string }[];
  } | null;
}

/** Un recibo calculado sin guardarse. */
export interface ReciboPrueba {
  lineas: { conceptoId: number; clave: number; descripcion: string; naturaleza: 'P' | 'D'; importe: number }[];
  totalPercepciones: number;
  totalDeducciones: number;
  neto: number;
}

export interface OpcionAjuste {
  conceptoId: number;
  clave: number;
  descripcion: string;
  gravaIsr: boolean;
  importe: number;
}

export interface AjusteNeto {
  empleadoId: number;
  nombre: string;
  recibo: ReciboPrueba;
  percepciones: OpcionAjuste[];
  deducciones: OpcionAjuste[];
  ajustes: { id: number; clave: number; descripcion: string; importe: number; referencia: string | null; registradoPor: string }[];
}

export interface VistaRetroactivo {
  desde: string;
  quincenas: number;
  empleados: number;
  total: number;
  sinNivel: number;
  yaRetro: number;
  claves: { clave: number; descripcion: string; empleados: number; total: number }[];
  muestra: { empleadoId: number; nombre: string; quincenas: number; total: number }[];
}

export interface ResultadoTablaRang {
  vigencia: string;
  niveles: number;
  nuevos: number;
  cambian: number;
  iguales: number;
  faltan: number[];
  muestra: { nivel: number; antes: number | null; despues: number }[];
  aplicado: boolean;
}

export interface MetodoIsr {
  /** Tarifa mensual (doble de la quincena entre dos) en lugar de quincenal. */
  mensual: boolean;
  /** En la 2a quincena, ISR del mes menos lo retenido en la 1a. */
  ajuste: boolean;
  redondeo: number;
  minimo: number;
  tarifa: [number, number, number][];
  subsidio: [number, number][];
}

/** Datos del Análisis de ISR. Las líneas van compactas: [índice del recibo, concepto, centavos]. */
export interface DatosAnalisis {
  tipoNomina: string;
  anio: number;
  anios: number[];
  parametros: { umaDiaria: number; diasQuincena: number };
  tarifa: [number, number, number][];
  subsidio: [number, number][];
  conceptos: { id: number; clave: number; descripcion: string; naturaleza: 'P' | 'D'; gravaIsr: boolean; calculado: string | null }[];
  periodos: { tipo: TipoCalculo; anio: number; quincena: number; cerrado: boolean; metodo: number }[];
  /** Con qué tablas y método se calculó cada quincena. */
  metodos: MetodoIsr[];
  empleados: { id: number; nombre: string; rfc: string; adscripcion: string; nivel: number; rango: number }[];
  recibos: { id: number; e: number; p: number; dias: number }[];
  lineas: [number, number, number][];
}

export interface MovimientoLista {
  id: number;
  empleadoId: number;
  nombre: string;
  curp: string;
  tipo: Movimiento['tipo'];
  motivo: string | null;
  fechaInicio: string;
  fechaFin: string | null;
  observaciones: string | null;
  cancelado: boolean;
  registradoPor: string;
}

export interface Captura {
  id: number;
  empleadoId: number;
  nombre: string;
  curp: string;
  conceptoId: number;
  clave: number;
  concepto: string;
  naturaleza: 'P' | 'D';
  importe: number;
  /** null = como la quincena o el catálogo. */
  gravaIsr: boolean | null;
  timbra: boolean | null;
  /** La calcula el sistema (la captura es solo una diferencia): sus marcas no se cambian aquí. */
  calculado: boolean;
  origen: string;
  referencia: string | null;
  registradoPor: string;
  creadoEl: string;
}

export interface ReciboFila {
  id: number;
  empleadoId: number;
  nombre: string;
  curp: string;
  adscripcion: string;
  nivel: number;
  rango: number;
  dias: number;
  totalPercepciones: number;
  totalDeducciones: number;
  neto: number;
  observaciones: string[];
}

export interface ReciboDetalle {
  id: number;
  calculo: Calculo;
  periodo: Periodo;
  empleadoId: number;
  nombre: string;
  curp: string;
  rfc: string;
  adscripcion: string;
  puesto: string;
  nivel: number;
  rango: number;
  dias: number;
  baseIsr: number;
  baseIssemym: number;
  isrCausado: number;
  subsidio: number;
  totalPercepciones: number;
  totalDeducciones: number;
  neto: number;
  cuentaBancaria: string | null;
  pagoCheque: boolean;
  observaciones: string[];
  conceptos: { clave: number; claveGem: number | null; descripcion: string; naturaleza: 'P' | 'D'; importe: number; gravadoIsr: number; timbra: boolean }[];
}

export interface Diagnostico {
  clave: string;
  titulo: string;
  descripcion: string;
  severidad: 'error' | 'aviso';
  legado: string;
  total: number;
  muestras: { empleadoId: number | null; nombre: string; detalle: string }[];
}

export interface ReciboPago {
  id: number;
  empleadoId: number;
  nombre: string;
  rfc: string;
  cuenta: string | null;
  neto: number;
}

export interface ResumenDispersion {
  calculo: { id: number; tipo: TipoCalculo; periodoId: number };
  layouts: { clave: string; nombre: string; extension: string; legado: string }[];
  transferencia: { total: number; importe: number };
  cheque: { total: number; importe: number; recibos: ReciboPago[] };
  sinCuenta: { total: number; importe: number; recibos: ReciboPago[] };
  /** Quienes reciben dos depósitos por decisión del administrador. */
  dosPagos: (ReciboPago & { timbrado: number; noTimbrado: number })[];
  /** Si la quincena se calculó en dos disparos: cuánto va en cada archivo del banco. */
  disparos: { primero: { total: number; importe: number }; segundo: { total: number; importe: number } } | null;
}

/** Cómo se trata una clave en los dos disparos; las cuatro marcas son independientes. */
export interface MarcaDisparo {
  segundo: boolean;
  grava: boolean;
  timbra: boolean;
  cotiza: boolean;
}

export interface ConfigDisparos {
  nivelMando: number;
  mandosTodo: boolean;
  claves: Record<string, MarcaDisparo>;
  deducciones?: Record<string, DondeDescuento>;
  agrupar?: number[];
  /** Número con que sale la clave "Otros". */
  claveOtros?: number;
}

/** En qué disparo se cobra un descuento. */
export type DondeDescuento = 1 | 2 | 'repartir';

export interface LineaDisparo {
  clave: number;
  descripcion: string;
  naturaleza: 'P' | 'D';
  importe: number;
  incluye?: number[];
}

export interface Disparos {
  periodos: { id: number; anio: number; quincena: number; estado: EstadoPeriodo; conCapturas: boolean }[];
  periodoId: number;
  abierta: boolean;
  /** La base ya tiene dónde guardarlos. */
  disponible: boolean;
  guardado: { sustento: string | null; usuario: string; fecha: string } | null;
  copiadoDe: number | null;
  config: ConfigDisparos;
  claves: { clave: number; descripcion: string; personas: number; total: number; catalogo: MarcaDisparo }[];
  descuentos: { clave: number; descripcion: string; personas: number; total: number; omision: DondeDescuento }[];
  /** Los descuentos que se enseñan juntos como "Otros". */
  agrupadas: number[];
  claveOtros: number;
}

export interface TotalesDisparos {
  personas: number;
  percepciones: number;
  isr: number;
  issemym: number;
  descuentos: number;
  neto: number;
  xml: number;
}

export interface PruebaDisparos {
  quincena: { anio: number; quincena: number };
  capturasDe: { anio: number; quincena: number };
  hoy: TotalesDisparos;
  con: TotalesDisparos;
  pagos: { primero: number; segundo: number; conSegundo: number; mandos: number; operativos: number; movidos: number; enUno: number; negativos: number; xmlNegativo: number };
  personas: {
    empleadoId: number; nombre: string; nivel: number; rango: number; mando: boolean; isrHoy: number; isr: number; issemym: number;
    netoHoy: number; neto: number; primero: number; segundo: number; xml: number; avisos: string[];
    /** Lo que le pagó el sistema anterior en esa quincena. */
    pagado: number | null;
    comprobantes?: [LineaDisparo[], LineaDisparo[]];
  }[];
  /** Contra lo que pagó el sistema anterior en esa quincena, si lo tiene. */
  anterior: { hay: boolean; total: number; personas: number; iguales: number; distintas: number; diferencia: number };
}

export interface ColumnaReporte {
  clave: string;
  titulo: string;
  tipo?: 'texto' | 'dinero' | 'numero' | 'fecha';
}

export interface DefinicionReporte {
  clave: string;
  titulo: string;
  descripcion: string;
  grupo: string;
  legado: string;
  filtro: 'calculo' | 'mes' | 'anio' | 'nomina';
  columnas: ColumnaReporte[];
  totales?: string[];
  ordenes?: { valor: string; etiqueta: string }[];
}

export interface TablaReporte {
  titulo: string;
  subtitulo?: string;
  columnas: ColumnaReporte[];
  filas: Record<string, unknown>[];
  totales?: Record<string, number>;
}

export interface FilaPorClave {
  empleadoId: number;
  nombre: string;
  curp: string;
  adscripcion: string | null;
  conceptoId: number;
  clave: string;
  concepto: string;
  naturaleza: 'P' | 'D';
  importe: number;
  timbra: string;
  origen: string;
  detalle: string | null;
}

/** Quién tiene una clave en una quincena, con el resumen por clave. */
export interface TablaPorClave {
  titulo: string;
  subtitulo: string;
  filas: FilaPorClave[];
  resumen: { conceptoId: number; clave: string; concepto: string; naturaleza: 'P' | 'D'; personas: number; importe: number }[];
}

export interface CampoCatalogo {
  clave: string;
  titulo: string;
  tipo: 'texto' | 'entero' | 'dinero' | 'decimal' | 'fecha' | 'booleano' | 'opcion';
  requerido?: boolean;
  max?: number;
  opciones?: { valor: string; etiqueta: string }[] | 'tiposNomina';
  llave?: boolean;
  soloFormulario?: boolean;
  ayuda?: string;
}

export interface DefinicionCatalogo {
  clave: string;
  titulo: string;
  descripcion: string;
  legado: string;
  llave: string;
  campos: CampoCatalogo[];
  porTipoNomina?: boolean;
  soloEdicion?: boolean;
  total: number;
}

export interface Tablero {
  periodo: Periodo | null;
  plantilla: { activos: number; permiso: number; bajas: number };
  capturas: { total: number; empleados: number };
  movimientos: Record<string, number>;
  calculos: (Pick<Calculo, 'id' | 'tipo' | 'estado' | 'totalNeto' | 'totalPercepciones' | 'totalDeducciones' | 'totalEmpleados' | 'procesados' | 'terminadoEl'>)[];
  historico: { etiqueta: string; anio: number; quincena: number; neto: number; percepciones: number; empleados: number }[];
}

export interface ResultadoSimulacion {
  lineas: { conceptoId: number; clave: number; descripcion: string; naturaleza: 'P' | 'D'; importe: number; gravadoIsr: number }[];
  dias: number;
  baseIsr: number;
  baseIssemym: number;
  isrCausado: number;
  subsidio: number;
  totalPercepciones: number;
  totalDeducciones: number;
  neto: number;
  observaciones: string[];
}

export interface UsuarioSistema {
  id: number;
  usuario: string;
  nombre: string;
  rol: string;
  activo: boolean;
  ultimoAcceso: string | null;
}

/** La misma clave a muchas personas. */
export interface DatosMasiva {
  conceptoId: number;
  importe: number;
  gravaIsr: boolean | null;
  timbra: boolean | null;
  referencia?: string;
  filtro: { adscripciones?: number[]; nivelDesde?: number; nivelHasta?: number; omitirConClave: boolean; soloConPago: boolean };
}

export interface VistaMasiva {
  personas: number;
  total: number;
  isr: number;
  issemym: number;
  neto: number;
  netoMenor: number;
  netoMayor: number;
  conClave: number;
  sinPago: number;
  quedanNegativos: number;
  naturaleza: 'P' | 'D';
  cotiza: boolean;
}

export interface MasivaHecha {
  id: number;
  clave: number;
  descripcion: string;
  naturaleza: 'P' | 'D';
  importe: number;
  gravaIsr: boolean;
  timbra: boolean;
  referencia: string | null;
  personas: number;
  registradoPor: string;
  creadaEl: string;
  deshechoPor: string | null;
  deshechoEl: string | null;
}

export type EstadoExterno = 'pendiente' | 'aplicando' | 'aplicado' | 'descartado';

/** Un sistema del que se traen movimientos. */
export interface SistemaExterno {
  clave: 'personal' | 'checador' | 'prestamos';
  nombre: string;
  descripcion: string;
  tipos: Record<string, string>;
  conectado: boolean;
  pendientes: number;
  aplicados: number;
  descartados: number;
  ultima: { fecha: string; usuario: string; nuevos: number; error: string | null } | null;
}

export interface AjustesExterno {
  banco?: string | null;
  cuentaBancaria?: string | null;
  pagoCheque?: boolean;
  claves?: { clave: number; importe: number; cada: 'quincena' | 'esta' }[];
}

export interface ReciboExterno {
  problema: string | null;
  quincena?: string;
  nivel?: number;
  rango?: number;
  dias?: number;
  lineas?: { clave: number; descripcion: string; naturaleza: 'P' | 'D'; importe: number }[];
  totalPercepciones?: number;
  totalDeducciones?: number;
  neto?: number;
  /** Suma de las percepciones que se capturaron en Personal, que van por mes. */
  percepcionesPersonalMes?: number | null;
}

export interface MovimientoExterno {
  id: number;
  tipo: string;
  tipoNombre: string;
  subtipo: string | null;
  nombre: string;
  curp: string | null;
  tipoNomina: string | null;
  anio: number | null;
  quincena: number | null;
  fecha: string | null;
  lote: string | null;
  estado: EstadoExterno;
  mensaje: string | null;
  empleadoId: number | null;
  efecto: string[];
  avisos: string[];
  problema: string | null;
  ajustes: AjustesExterno | null;
  /** La cuenta que mandó Personal, si mandó. */
  cuentaPersonal: string | null;
  atendidoPor: string | null;
  atendidoEl: string | null;
  traidoEl: string;
}

export type PagoAguinaldo = 'abril' | 'diciembre';
/** `anterior`: como se ha pagado siempre; `retener`: sobre lo que pasa de la parte exenta. */
export type IsrAguinaldo = 'anterior' | 'retener';

/** Vista previa del aguinaldo y la prima vacacional de toda una nómina. */
export interface Aguinaldo {
  anio: number;
  pago: PagoAguinaldo;
  isr: IsrAguinaldo;
  dias: { aguinaldo: number; prima: number };
  /** En qué quincenas se puede guardar este pago. */
  quincenas: [number, number];
  resumen: { personas: number; aguinaldo: number; prima: number; yaCobrado: number; isr: number; pension: number; neto: number; conAvisos: number };
  /** Si el sistema anterior ya hizo este pago. */
  comparacion: { quincena: number; pagado: number; iguales: number; total: number } | null;
  periodos: { id: number; quincena: number }[];
  guardado: (Calculo & { quincena: number | null }) | null;
  personas: {
    empleadoId: number; nombre: string; adscripcion: string | null; nivel: number; rango: number; fechaAlta: string;
    sueldoDiario: number; diasLaborados: number; diasPeriodo: number; diasPermiso: number;
    corresponde: number; yaCobrado: number; aguinaldo: number; prima: number; isr: number; pension: number; neto: number;
    pagado: number | null; observaciones: string[];
  }[];
}

export interface RegistroBitacora {
  id: number;
  usuario: string;
  entidad: string;
  entidadId: string | null;
  accion: string;
  antes: Record<string, unknown> | null;
  despues: Record<string, unknown> | null;
  fecha: string;
  persona: string | null;
  clave: string | null;
  quincena: string | null;
}

export const NOMBRE_CALCULO: Record<TipoCalculo, string> = {
  prenomina: 'Prenómina',
  nomina: 'Nómina',
  aguinaldo: 'Aguinaldo y prima',
  prima_vacacional: 'Prima vacacional',
  legado: 'Pagado (sistema anterior)',
};

export const NOMBRE_ESTADO_PERIODO: Record<EstadoPeriodo, string> = {
  captura: 'En captura',
  prenomina: 'Prenómina calculada',
  nomina: 'Nómina calculada',
  cerrado: 'Cerrada',
};

/** Lo que cambia cada año (Catálogos): salario mínimo, UMA, tope ISSEMYM, ISR, subsidio y tabulador. */
export interface RenglonAnual {
  limite?: number;
  cuota?: number;
  porcentaje?: number;
  desde?: number;
  subsidio?: number;
}
export interface VersionAnual {
  desde: string;
  valor?: number;
  renglones?: RenglonAnual[];
  resumen?: string;
}
export interface ConceptoAnual {
  clave: string;
  titulo: string;
  tipo: 'parametro' | 'isr' | 'subsidio' | 'tabulador';
  unidad?: string;
  quien: string;
  uso: string;
  hoy: string;
  vigente: VersionAnual | null;
  futuro: VersionAnual[];
  historial: VersionAnual[];
}

/** Un valor anual visto para el arranque de un año: cuál se usaría y si ya es el de ese año. */
export interface ValorArranque {
  clave: string;
  titulo: string;
  tipo: 'parametro' | 'isr' | 'subsidio' | 'tabulador';
  unidad?: string;
  quien: string;
  uso: string;
  estado: 'listo' | 'falta' | 'confirmar' | 'sin-cambio' | 'despues';
  confirmable: boolean;
  /** Fecha en que la nómina ya lo necesita. */
  necesita: string;
  cuando: string;
  version: { desde: string; valor?: number; resumen?: string } | null;
  confirmadoPor: string | null;
  confirmadoEl: string | null;
}

export interface ArranqueAnual {
  anio: number;
  hoy: string;
  anios: number[];
  resumen: { faltan: number; porConfirmar: number; listos: number };
  valores: ValorArranque[];
  nominas: { clave: string; nombre: string; anio: number; quincena: number; estado: string; abiertasDelAnio: number; porCerrar: number }[];
  estables: { clave: string; descripcion: string; valor: number; desde: string }[];
}

/** Lo que el administrador decide para alguien cuyo XML saldría negativo. */
export type DecisionTimbrado = 'timbrar' | 'repartir' | 'dos_pagos';

/** A quién le sale negativo el XML por una percepción que no se timbra, y qué se propone. */
export interface CasoTimbrado {
  empleadoId: number;
  nombre: string;
  deposito: number;
  xmlAntes: number;
  xmlDespues: number;
  resuelto: boolean;
  noTimbrado: { clave: number; descripcion: string; importe: number }[];
  movidos: { clave: number; descripcion: string; importe: number; clase: string }[];
  /** Si se divide en dos pagos: lo que ampara el XML y lo que va aparte. */
  pagoTimbrado: number;
  pagoNoTimbrado: number;
  decision: DecisionTimbrado | null;
}

export interface DecisionTomada {
  empleadoId: number;
  nombre: string;
  decision: DecisionTimbrado;
  usuario: string;
  fecha: string;
  /** El último cálculo ya se hizo con esta decisión. */
  aplicada: boolean;
  deposito: number | null;
  xml: number | null;
}

export interface AnalisisTimbrado {
  calculo: { id: number; tipo: string } | null;
  simuladas: number[];
  claves: { clave: number; descripcion: string; grava: boolean; timbra: boolean; recibos: number; total: number }[];
  resumen: { recibos: number; conNoTimbrado: number; totalNoTimbrado: number; negativos: number; resueltos: number; sinSalida: number };
  casos: CasoTimbrado[];
  decisiones: DecisionTomada[];
}

/** Resultado de revisar o cargar un archivo de movimientos (CSV o TXT). */
export interface ArchivoCapturas {
  aplicado: boolean;
  resumen: { renglones: number; entran: number; avisos: number; repetidas: number; errores: number; personas: number; percepciones: number; deducciones: number };
  filas: {
    renglon: number;
    texto: string;
    estado: 'ok' | 'aviso' | 'repetida' | 'error';
    mensaje: string;
    empleadoId: number | null;
    nombre: string;
    curp: string | null;
    clave: number | null;
    concepto: string | null;
    naturaleza: 'P' | 'D' | null;
    importe: number | null;
  }[];
}
