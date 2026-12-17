import { Component, computed, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService, mensajeDeError } from '../../core/services/api.service';
import { AuthService } from '../../core/services/auth.service';
import { AvisosService } from '../../core/services/avisos.service';
import { ContextoService } from '../../core/services/contexto.service';
import { guardarArchivo } from '../../core/services/descarga';
import type { Aguinaldo, IsrAguinaldo, PagoAguinaldo } from '../../core/services/modelos';
import { FORMATO } from '../../shared/formato';
import { Icono } from '../../shared/icono/icono';

const POR_PAGINA = 50;
/** Las nóminas que cobran aguinaldo: principal y diputados. */
const CON_AGUINALDO = ['P', 'D'];
const hoy = new Date();

/**
 * Aguinaldo y prima vacacional (1CAL-A-P.W): se ve cuánto le toca a cada quien antes de guardarlo en
 * una quincena. Ver no guarda nada.
 */
@Component({
  selector: 'app-aguinaldo',
  imports: [FormsModule, RouterLink, Icono, ...FORMATO],
  template: `
    <div class="pagina">
      <header class="encabezado">
        <div>
          <p class="antetitulo">Quincena · {{ contexto.nombreNomina() }}</p>
          <h1 class="titulo">Aguinaldo y prima</h1>
          <p class="apagado">Revisa cuánto le toca a cada quien. Nada se guarda hasta que tú lo digas.</p>
        </div>
      </header>

      @if (!paga()) {
        <div class="tarjeta vacio"><p class="titulo-chico">En esta nómina no se paga aguinaldo</p><p>Elige Principal o Diputados arriba.</p></div>
      } @else {
        <div class="tarjeta con-relleno controles">
          <div>
            <span class="etiqueta" id="agui-pago">Qué pago</span>
            <div class="selector" role="group" aria-labelledby="agui-pago">
              <button type="button" [class.activo]="pago() === 'abril'" [attr.aria-pressed]="pago() === 'abril'" (click)="pago.set('abril')">Abril</button>
              <button type="button" [class.activo]="pago() === 'diciembre'" [attr.aria-pressed]="pago() === 'diciembre'" (click)="pago.set('diciembre')">Diciembre</button>
            </div>
          </div>
          <label>
            <span class="etiqueta">Año</span>
            <select class="campo" [ngModel]="anio()" (ngModelChange)="anio.set($event)">
              @for (a of anios; track a) {<option [ngValue]="a">{{ a }}</option>}
            </select>
          </label>
          <label class="ancho">
            <span class="etiqueta">ISR</span>
            <select class="campo" [ngModel]="isr()" (ngModelChange)="isr.set($event)">
              <option ngValue="anterior">{{ contexto.tipoNomina() === 'D' ? 'Como siempre: 34 % (clave 601)' : 'Como siempre: no se retiene' }}</option>
              <option ngValue="retener">Retener sobre lo que pasa de la parte exenta</option>
            </select>
          </label>
        </div>

        @if (datos(); as d) {
          <p class="nota">
            <app-icono nombre="info" [tamano]="16" />
            @if (d.pago === 'abril') { Se adelantan {{ d.dias.aguinaldo }} días de aguinaldo{{ d.dias.prima ? ' y ' + d.dias.prima + ' de prima vacacional' : '' }}, sobre el sueldo base. }
            @else { Son {{ d.dias.aguinaldo }} días de aguinaldo{{ d.dias.prima ? ' y ' + d.dias.prima + ' de prima vacacional' : '' }} del año, sobre el sueldo base de hoy, menos lo ya cobrado en el año. }
            Quien entró en el año o tuvo licencia sin goce cobra lo proporcional.
          </p>
          @if (d.isr === 'retener') {
            <p class="nota ambar"><app-icono nombre="alerta" [tamano]="16" />Retención estimada: quedan exentas 30 UMA de aguinaldo y 15 de prima al año, y el resto se suma a lo que gana en el mes. El área fiscal debe validarla.</p>
          }

          <div class="cifras" [class.cargando]="cargando()">
            <div class="cifra-bloque"><span class="antetitulo">Aguinaldo</span><span class="valor">{{ d.resumen.aguinaldo | moneda }}</span><small class="tenue">{{ d.resumen.personas | numero }} personas</small></div>
            @if (d.dias.prima) {<div class="cifra-bloque"><span class="antetitulo">Prima vacacional</span><span class="valor">{{ d.resumen.prima | moneda }}</span></div>}
            <div class="cifra-bloque"><span class="antetitulo">Descuentos</span><span class="valor">{{ d.resumen.isr + d.resumen.pension | moneda }}</span><small class="tenue">ISR {{ d.resumen.isr | moneda }} · pensión {{ d.resumen.pension | moneda }}</small></div>
            <div class="cifra-bloque"><span class="antetitulo">Neto a pagar</span><span class="valor total">{{ d.resumen.neto | moneda }}</span>@if (d.resumen.yaCobrado) {<small class="tenue">ya se restaron {{ d.resumen.yaCobrado | moneda }} cobrados en el año</small>}</div>
          </div>

          <section class="tarjeta con-relleno guardar">
            @if (d.comparacion; as c) {
              <div>
                <strong>Este pago ya lo hizo el sistema anterior</strong>
                <p class="apagado">Aquí solo se compara: {{ c.iguales | numero }} de {{ c.total | numero }} personas salen iguales. El sistema anterior pagó {{ c.pagado | moneda }} antes de descuentos.</p>
              </div>
              <button type="button" class="boton chico" [attr.aria-pressed]="distintos()" (click)="alternar(distintos)">{{ distintos() ? 'Ver a todos' : 'Ver a quienes salen distinto' }}</button>
            } @else if (d.guardado; as g) {
              <div>
                @switch (g.estado) {
                  @case ('terminado') {
                    <strong>Guardado en la quincena {{ g.quincena }}</strong>
                    <p class="apagado">{{ g.totalEmpleados | numero }} recibos por {{ g.totalNeto | moneda }}, calculados por {{ g.solicitadoPor }} el {{ g.creadoEl | fecha: true }}.
                      @if (g.totalNeto !== d.resumen.neto) {<span class="distinto">Lo de arriba ya no es igual: vuelve a calcular si cambió algo.</span>}</p>
                  }
                  @case ('error') {<strong>No se pudo guardar</strong><p class="negativo">{{ g.error }}</p>}
                  @default {<strong>Guardando…</strong><p class="apagado">{{ g.procesados | numero }} de {{ g.totalEmpleados | numero }} recibos.</p>}
                }
              </div>
              <div class="acciones">
                @if (g.estado === 'terminado') {<a class="boton chico primario" routerLink="/pagos" [queryParams]="{ periodo: g.periodoId, calculo: g.id }">Ir a pagar</a>}
                @if (g.estado === 'terminado') {<a class="boton chico" routerLink="/calculo">Ver recibos</a>}
                @if (g.estado === 'terminado' && esAdmin()) {<button type="button" class="boton chico fantasma" [disabled]="enviando()" (click)="descartar(g.id)">Descartar</button>}
                @if (puede() && d.periodos.length && (g.estado === 'terminado' || g.estado === 'error')) {<button type="button" class="boton chico" [disabled]="enviando()" (click)="guardar(g.periodoId)">Volver a calcular</button>}
              </div>
            } @else if (!d.periodos.length) {
              <div><strong>Todavía no se puede guardar</strong><p class="apagado">El pago de {{ d.pago }} se guarda en una quincena abierta de la {{ d.quincenas[0] }} a la {{ d.quincenas[1] }} de {{ d.anio }}, y aún no hay ninguna. Cuando la haya, aquí sale el botón Calcular y guardar, y después Ir a pagar.</p></div>
            } @else {
              <div><strong>Guardar para pagar</strong><p class="apagado">Se crean los recibos en la quincena que elijas y aparece el botón Ir a pagar, con el archivo del banco. Se puede volver a calcular mientras no cierre.</p></div>
              @if (puede()) {
                <div class="acciones">
                  <select class="campo" aria-label="Quincena en que se guarda" [ngModel]="periodoId()" (ngModelChange)="periodoId.set($event)">
                    @for (p of d.periodos; track p.id) {<option [ngValue]="p.id">Quincena {{ p.quincena }}</option>}
                  </select>
                  <button type="button" class="boton primario" [disabled]="enviando() || cargando()" (click)="guardar(periodoId())">Calcular y guardar</button>
                </div>
              }
            }
          </section>

          <div class="barra-filtros">
            <input class="campo buscar" type="search" placeholder="Buscar por nombre o adscripción" aria-label="Buscar" [ngModel]="q()" (ngModelChange)="q.set($event); pagina.set(0)" />
            <label class="casilla"><input type="checkbox" [ngModel]="conAvisos()" (ngModelChange)="conAvisos.set($event); pagina.set(0)" />Solo con avisos ({{ d.resumen.conAvisos | numero }})</label>
            <span class="hueco"></span>
            <button type="button" class="boton chico" [disabled]="bajando()" (click)="excel()"><app-icono nombre="excel" [tamano]="15" />Excel</button>
          </div>

          <div class="tabla-marco">
            <table class="tabla">
              <thead>
                <tr>
                  <th>Servidor público</th><th class="der">Días</th><th class="der">Le corresponde</th>
                  @if (d.pago === 'diciembre') {<th class="der">Ya cobró</th>}
                  <th class="der">Aguinaldo</th>
                  @if (d.dias.prima) {<th class="der">Prima</th>}
                  <th class="der">Descuentos</th><th class="der">Neto</th>
                  @if (d.comparacion) {<th class="der">Pagó el anterior</th>}
                </tr>
              </thead>
              <tbody>
                @for (p of visibles(); track p.empleadoId) {
                  <tr>
                    <td data-et="Servidor público">
                      <a class="principal" [routerLink]="['/empleados', p.empleadoId]">{{ p.nombre }}</a>
                      <span class="sub">{{ p.nivel }}-{{ p.rango }} · {{ p.sueldoDiario | moneda }} diarios{{ p.diasPermiso ? ' · ' + p.diasPermiso + ' días de licencia' : '' }}</span>
                      @for (o of p.observaciones; track $index) {<span class="aviso">{{ o }}</span>}
                    </td>
                    <td class="der cifra" data-et="Días">{{ p.diasLaborados }}/{{ p.diasPeriodo }}</td>
                    <td class="der cifra" data-et="Le corresponde">{{ p.corresponde | moneda }}</td>
                    @if (d.pago === 'diciembre') {<td class="der cifra" data-et="Ya cobró">{{ p.yaCobrado | moneda }}</td>}
                    <td class="der cifra" data-et="Aguinaldo">{{ p.aguinaldo | moneda }}</td>
                    @if (d.dias.prima) {<td class="der cifra" data-et="Prima">{{ p.prima | moneda }}</td>}
                    <td class="der cifra" data-et="Descuentos">{{ p.isr + p.pension | moneda }}</td>
                    <td class="der cifra principal" data-et="Neto">{{ p.neto | moneda }}</td>
                    @if (d.comparacion) {<td class="der cifra" data-et="Pagó el anterior" [class.distinto]="difiere(p)">{{ p.pagado | moneda }}</td>}
                  </tr>
                } @empty {
                  <tr><td colspan="9" class="tenue">Nadie con estos filtros.</td></tr>
                }
              </tbody>
            </table>
          </div>
          @if (paginas() > 1) {
            <div class="paginacion">
              <span>{{ filtradas().length | numero }} personas · página {{ pagina() + 1 }} de {{ paginas() }}</span>
              <div class="acciones">
                <button type="button" class="boton chico" [disabled]="pagina() === 0" (click)="pagina.set(pagina() - 1)">Anterior</button>
                <button type="button" class="boton chico" [disabled]="pagina() + 1 >= paginas()" (click)="pagina.set(pagina() + 1)">Siguiente</button>
              </div>
            </div>
          }
        } @else if (cargando()) {
          <p class="tenue espera"><span class="giro"></span> Calculando…</p>
        } @else if (error()) {
          <div class="tarjeta vacio"><p class="titulo-chico">No se pudo calcular</p><p>{{ error() }}</p></div>
        }
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .controles { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 16px; }
    .controles > label { min-width: 110px; }
    .controles > .ancho { flex: 1 1 260px; max-width: 420px; }
    .controles .etiqueta { display: block; margin-bottom: 6px; }
    .selector { display: inline-flex; padding: 3px; border: 1px solid var(--linea-fuerte); border-radius: var(--radio-chico); background: var(--fondo-2); }
    .selector button { padding: 7px 16px; border: 0; border-radius: calc(var(--radio-chico) - 2px); background: transparent; color: var(--apagado); font: inherit; font-size: .875rem; cursor: pointer; }
    .selector button.activo { background: var(--superficie); color: var(--tinta); font-weight: 600; box-shadow: 0 0 0 1px var(--linea); }
    .nota { margin-top: 14px; }
    .cifras { margin-top: 16px; }
    .cifras.cargando { opacity: .5; }
    .cifra-bloque .valor { font-size: 1.25rem; }
    .cifra-bloque .total { color: var(--verde); }
    .cifra-bloque small { display: block; margin-top: 4px; font-size: .75rem; }
    .guardar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 14px; margin-top: 16px; }
    .guardar > div:first-child { flex: 1 1 320px; }
    .guardar p { margin: 4px 0 0; font-size: .875rem; }
    .acciones { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .acciones .campo { width: auto; }
    .barra-filtros { margin-top: 18px; }
    .hueco { flex: 1; }
    td a.principal { color: var(--tinta); text-decoration: none; }
    td a.principal:hover { color: var(--acento); text-decoration: underline; }
    .aviso { display: block; max-width: 46ch; margin-top: 3px; color: var(--ambar); font-size: .75rem; white-space: normal; }
    .distinto { color: var(--ambar); }
    .espera { display: flex; align-items: center; gap: 8px; margin-top: 18px; }
    @media (max-width: 760px) { .controles > .ancho { max-width: none; } }
  `,
})
export class AguinaldoPagina {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly avisos = inject(AvisosService);
  protected readonly contexto = inject(ContextoService);

  protected readonly anios = [hoy.getFullYear() + 1, hoy.getFullYear(), hoy.getFullYear() - 1];
  protected readonly pago = signal<PagoAguinaldo>(hoy.getMonth() < 5 ? 'abril' : 'diciembre');
  protected readonly anio = signal(hoy.getFullYear());
  protected readonly isr = signal<IsrAguinaldo>('anterior');
  protected readonly periodoId = signal<number | null>(null);

  protected readonly datos = signal<Aguinaldo | null>(null);
  protected readonly cargando = signal(false);
  protected readonly enviando = signal(false);
  protected readonly bajando = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly q = signal('');
  protected readonly conAvisos = signal(false);
  protected readonly distintos = signal(false);
  protected readonly pagina = signal(0);

  protected readonly paga = computed(() => CON_AGUINALDO.includes(this.contexto.tipoNomina()));
  protected readonly puede = computed(() => !!this.auth.currentUser()?.capacidades.calcular);
  protected readonly esAdmin = computed(() => !!this.auth.currentUser()?.capacidades.administrar);
  protected readonly filtradas = computed(() => {
    const q = sinAcentos(this.q().trim());
    return (this.datos()?.personas ?? []).filter(
      (p) =>
        (!q || sinAcentos(`${p.nombre} ${p.adscripcion ?? ''}`).includes(q)) &&
        (!this.conAvisos() || p.observaciones.length > 0) &&
        (!this.distintos() || !this.datos()?.comparacion || this.difiere(p)),
    );
  });
  protected readonly paginas = computed(() => Math.max(1, Math.ceil(this.filtradas().length / POR_PAGINA)));
  protected readonly visibles = computed(() => this.filtradas().slice(this.pagina() * POR_PAGINA, (this.pagina() + 1) * POR_PAGINA));

  private turno = 0;
  private espera: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect(() => {
      const filtro = this.filtro();
      const paga = this.paga();
      untracked(() => {
        this.datos.set(null);
        this.pagina.set(0);
        this.distintos.set(false);
        if (paga) this.cargar(filtro);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.turno++;
      this.detener();
    });
  }

  protected difiere(p: Aguinaldo['personas'][number]): boolean {
    return p.pagado !== null && Math.abs(p.aguinaldo + p.prima - p.pagado) >= 0.015;
  }

  protected alternar(filtro: typeof this.distintos): void {
    filtro.set(!filtro());
    this.pagina.set(0);
  }

  protected guardar(periodoId: number | null): void {
    if (!periodoId || this.enviando()) return;
    this.enviando.set(true);
    this.api.guardarAguinaldo({ periodoId, pago: this.pago(), isr: this.isr() }).subscribe({
      next: () => {
        this.enviando.set(false);
        this.cargar(this.filtro());
      },
      error: (e) => this.fallo(e),
    });
  }

  protected descartar(id: number): void {
    if (!confirm('¿Descartar este aguinaldo? Dejará de contar como pagado; los recibos quedan en el historial.')) return;
    this.enviando.set(true);
    this.api.descartarAguinaldo(id).subscribe({
      next: () => {
        this.enviando.set(false);
        this.avisos.exito('Aguinaldo descartado.');
        this.cargar(this.filtro());
      },
      error: (e) => this.fallo(e),
    });
  }

  protected excel(): void {
    this.bajando.set(true);
    this.api.archivo('aguinaldo/excel', this.filtro()).subscribe({
      next: (blob) => {
        this.bajando.set(false);
        guardarArchivo(blob, `aguinaldo-${this.pago()}-${this.anio()}.xlsx`);
      },
      error: (e) => {
        this.bajando.set(false);
        this.avisos.error(mensajeDeError(e));
      },
    });
  }

  private filtro() {
    return { tipoNomina: this.contexto.tipoNomina(), anio: this.anio(), pago: this.pago(), isr: this.isr() };
  }

  private cargar(filtro: ReturnType<typeof this.filtro>): void {
    this.detener();
    const turno = ++this.turno;
    this.cargando.set(true);
    this.error.set(null);
    this.api.aguinaldo(filtro).subscribe({
      next: (d) => {
        if (turno !== this.turno) return;
        this.cargando.set(false);
        this.datos.set(d);
        if (!d.periodos.some((p) => p.id === this.periodoId())) this.periodoId.set(d.periodos.at(-1)?.id ?? null);
        // Mientras el worker guarda, se vuelve a preguntar.
        if (d.guardado && ['en_cola', 'procesando'].includes(d.guardado.estado)) this.espera = setTimeout(() => this.cargar(filtro), 2000);
      },
      error: (e) => {
        if (turno !== this.turno) return;
        this.cargando.set(false);
        this.error.set(mensajeDeError(e));
      },
    });
  }

  private fallo(e: unknown): void {
    this.enviando.set(false);
    this.avisos.error(mensajeDeError(e));
  }

  private detener(): void {
    if (this.espera) clearTimeout(this.espera);
    this.espera = null;
  }
}

const sinAcentos = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
