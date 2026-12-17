import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService, mensajeDeError } from '../../core/services/api.service';
import { AvisosService } from '../../core/services/avisos.service';
import type { ArranqueAnual, ValorArranque } from '../../core/services/modelos';
import { FORMATO } from '../../shared/formato';

const ESTADOS: Record<ValorArranque['estado'], { texto: string; color: string }> = {
  listo: { texto: 'Listo', color: 'verde' },
  'sin-cambio': { texto: 'Confirmado: sigue igual', color: 'verde' },
  falta: { texto: 'Falta', color: 'rojo' },
  confirmar: { texto: 'Por confirmar', color: 'ambar' },
  despues: { texto: 'No toca todavía', color: 'azul' },
};

/**
 * Arranque del año: una sola lista para saber si la nómina ya tiene los valores del año que empieza.
 * Si falta uno, el cálculo no falla ni avisa: sigue con el del año anterior. Aquí se ve antes.
 */
@Component({
  selector: 'app-arranque',
  imports: [RouterLink, ...FORMATO],
  template: `
    <div class="pagina">
      <header class="encabezado">
        <div>
          <p class="antetitulo">Configuración</p>
          <h1 class="titulo">Arranque del año</h1>
          <p class="apagado">Lo que la nómina necesita tener cargado al empezar el año. Si un valor falta, el cálculo no se detiene ni avisa: usa el del año anterior.</p>
        </div>
        @if (datos(); as d) {
          <div class="selector" role="group" aria-label="Año">
            @for (a of d.anios; track a) {
              <button type="button" [class.activo]="a === d.anio" [attr.aria-pressed]="a === d.anio" (click)="cargar(a)">{{ a }}</button>
            }
          </div>
        }
      </header>

      @if (datos(); as d) {
        <div class="tarjeta cifras">
          <div class="cifra-bloque">
            <span class="antetitulo">Faltan para la Q01</span>
            <span class="valor" [class.mal]="urgentes() > 0">{{ urgentes() }}</span>
            <small class="tenue">{{ urgentes() ? 'valores que cambian cada año y siguen con el de ' + (d.anio - 1) : 'nada pendiente para la primera quincena' }}</small>
          </div>
          <div class="cifra-bloque">
            <span class="antetitulo">Por confirmar</span>
            <span class="valor" [class.aviso]="d.resumen.porConfirmar > 0">{{ d.resumen.porConfirmar }}</span>
            <small class="tenue">no cambian todos los años: revisa si hubo nuevo</small>
          </div>
          <div class="cifra-bloque">
            <span class="antetitulo">Para después</span>
            <span class="valor">{{ despues() }}</span>
            <small class="tenue">se publican o cambian ya empezado el año</small>
          </div>
          <div class="cifra-bloque">
            <span class="antetitulo">Listos</span>
            <span class="valor">{{ d.resumen.listos }} de {{ d.valores.length }}</span>
            <small class="tenue">ya tienen el valor de {{ d.anio }}</small>
          </div>
        </div>

        <h2 class="titulo-medio seccion">Valores de {{ d.anio }}</h2>
        <ul class="lista">
          @for (v of d.valores; track v.clave) {
            <li [class]="'tarjeta con-relleno renglon ' + (masTarde(v) ? 'confirmar' : v.estado)">
              <div class="que">
                @if (masTarde(v)) {<span class="insignia ambar">Falta, para febrero</span>}
                @else {<span [class]="'insignia ' + estados[v.estado].color">{{ estados[v.estado].texto }}</span>}
                <h3 class="titulo-chico">{{ v.titulo }}</h3>
                <p class="chico apagado">{{ v.uso }}</p>
              </div>
              <div class="cual">
                <span class="etiqueta">{{ v.estado === 'listo' ? 'Valor de ' + d.anio : 'Se usaría' }}</span>
                @if (v.version; as x) {
                  <p class="valor-chico">
                    @if (v.tipo === 'parametro') { {{ x.valor | moneda }} <span class="unidad">{{ v.unidad }}</span> }
                    @else { {{ x.resumen }} }
                  </p>
                  <p class="chico tenue">Vigente desde el {{ x.desde | fecha }}</p>
                } @else {
                  <p class="valor-chico tenue">Sin capturar</p>
                }
              </div>
              <div class="cuando">
                <span class="etiqueta">Para cuándo</span>
                <p class="chico">{{ v.cuando }}</p>
                <p class="chico tenue">{{ v.quien }}</p>
                @if (v.estado === 'sin-cambio') {<p class="chico tenue">Lo confirmó {{ v.confirmadoPor }} el {{ v.confirmadoEl! | fecha }}.</p>}
              </div>
              <div class="acciones-renglon">
                @if (v.estado !== 'listo') {
                  <a class="boton chico"  [class.primario]="v.estado === 'falta' && !masTarde(v)" [routerLink]="v.tipo === 'tabulador' ? '/catalogos/tabulador' : '/catalogos'">
                    {{ v.tipo === 'tabulador' ? 'Ir al tabulador' : 'Capturar el de ' + d.anio }}
                  </a>
                }
                @if (v.estado === 'confirmar') {
                  <button type="button" class="boton chico fantasma" [disabled]="ocupado()" (click)="confirmar(v, true)">No cambió en {{ d.anio }}</button>
                }
                @if (v.estado === 'sin-cambio') {
                  <button type="button" class="boton chico fantasma" [disabled]="ocupado()" (click)="confirmar(v, false)">Quitar confirmación</button>
                }
              </div>
            </li>
          }
        </ul>

        <h2 class="titulo-medio seccion">Quincenas</h2>
        <p class="apagado chico">Las quincenas no se cargan: al cerrar una se abre la siguiente, también de diciembre a enero.</p>
        <div class="tabla-marco">
          <table class="tabla">
            <thead><tr><th>Nómina</th><th>Va en</th><th>Para llegar a la Q01 de {{ d.anio }}</th></tr></thead>
            <tbody>
              @for (n of d.nominas; track n.clave) {
                <tr>
                  <td data-et="Nómina"><strong>{{ n.nombre }}</strong></td>
                  <td data-et="Va en"><span class="mono">Q{{ n.quincena.toString().padStart(2, '0') }}/{{ n.anio }}</span></td>
                  <td data-et="Para la Q01">
                    @if (n.abiertasDelAnio > 0 || n.anio >= d.anio) {<span class="insignia verde">Ya está en {{ d.anio }}</span>}
                    @else {Faltan por cerrar {{ n.porCerrar }} {{ n.porCerrar === 1 ? 'quincena' : 'quincenas' }} de {{ n.anio }}}
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>

        <h2 class="titulo-medio seccion">Lo que casi nunca cambia</h2>
        <p class="apagado chico">No se pide cada año. Dale una leída al arrancar y, si algo cambió, corrígelo en <a routerLink="/catalogos">Catálogos</a>.</p>
        <div class="tabla-marco">
          <table class="tabla">
            <thead><tr><th>Regla</th><th class="der">Valor</th><th>Desde</th></tr></thead>
            <tbody>
              @for (e of d.estables; track e.clave) {
                <tr>
                  <td data-et="Regla">{{ e.descripcion }}</td>
                  <td class="der cifra" data-et="Valor">{{ valorEstable(e) }}</td>
                  <td data-et="Desde">{{ e.desde.startsWith('2000') ? 'Siempre' : (e.desde | fecha) }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      } @else if (cargando()) {
        <p class="apagado">Revisando…</p>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .encabezado { align-items: flex-end; }
    .selector { display: inline-flex; overflow: hidden; border: 1px solid var(--linea-fuerte); border-radius: var(--radio); }
    .selector button { padding: 8px 16px; border: 0; background: var(--superficie); color: var(--tinta); font: inherit; font-size: 0.875rem; cursor: pointer; }
    .selector button.activo { background: var(--acento-suave); color: var(--acento); font-weight: 600; }
    .cifra-bloque small { display: block; margin-top: 4px; font-size: 0.75rem; }
    .cifra-bloque .valor { font-size: 1.25rem; }
    .valor.mal { color: var(--rojo); }
    .valor.aviso { color: var(--ambar); }
    .seccion { margin: 28px 0 8px; }
    .lista { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
    .renglon { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1.2fr) minmax(0, 1.3fr) auto; gap: 18px; align-items: start; border-left: 3px solid var(--linea-fuerte); }
    .renglon.falta { border-left-color: var(--rojo); }
    .renglon.confirmar { border-left-color: var(--ambar); }
    .renglon.listo, .renglon.sin-cambio { border-left-color: var(--verde); }
    .renglon p { margin: 2px 0 0; }
    .renglon h3 { margin: 8px 0 0; }
    .renglon .etiqueta { display: block; margin: 0; }
    .valor-chico { font-size: 1.05rem; font-weight: 600; font-variant-numeric: tabular-nums; }
    .unidad { font-size: 0.8rem; font-weight: 400; color: var(--apagado); }
    .acciones-renglon { display: flex; flex-direction: column; gap: 6px; align-items: stretch; min-width: 170px; }
    .acciones-renglon .boton { justify-content: center; text-align: center; }
    @media (max-width: 900px) {
      .renglon { grid-template-columns: 1fr 1fr; }
      .acciones-renglon { grid-column: 1 / -1; flex-direction: row; flex-wrap: wrap; }
    }
    @media (max-width: 640px) {
      .renglon { grid-template-columns: 1fr; gap: 12px; }
      .acciones-renglon .boton { flex: 1 1 auto; }
    }
  `,
})
export class ArranquePagina {
  private readonly api = inject(ApiService);
  private readonly avisos = inject(AvisosService);

  protected readonly estados = ESTADOS;
  protected readonly datos = signal<ArranqueAnual | null>(null);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);

  /** Lo que falta y ya se necesita en la primera quincena (la UMA se publica en enero y vale desde febrero). */
  protected readonly urgentes = computed(() => {
    const d = this.datos();
    return d ? d.valores.filter((v) => v.estado === 'falta' && v.necesita <= `${d.anio}-01-01`).length : 0;
  });
  protected readonly despues = computed(() => {
    const d = this.datos();
    return d ? d.valores.filter((v) => v.estado === 'despues' || (v.estado === 'falta' && v.necesita > `${d.anio}-01-01`)).length : 0;
  });

  /** Falta, pero todavía no se necesita en la primera quincena. */
  protected masTarde(v: ValorArranque): boolean {
    const d = this.datos();
    return !!d && v.estado === 'falta' && v.necesita > `${d.anio}-01-01`;
  }

  constructor() {
    this.cargar();
  }

  protected cargar(anio?: number): void {
    this.cargando.set(true);
    this.api.arranque(anio).subscribe({
      next: (d) => { this.datos.set(d); this.cargando.set(false); },
      error: (e) => { this.cargando.set(false); this.avisos.error(mensajeDeError(e)); },
    });
  }

  protected confirmar(v: ValorArranque, si: boolean): void {
    const d = this.datos();
    if (!d) return;
    this.ocupado.set(true);
    this.api.confirmarSinCambio(d.anio, v.clave, si).subscribe({
      next: (nuevo) => { this.datos.set(nuevo); this.ocupado.set(false); },
      error: (e) => { this.ocupado.set(false); this.avisos.error(mensajeDeError(e)); },
    });
  }

  protected valorEstable(e: { clave: string; valor: number }): string {
    if (e.clave.startsWith('tasa')) return `${+(e.valor * 100).toFixed(4)} %`;
    if (e.clave === 'baseAguinaldoDiputados') return e.valor ? `$${e.valor.toLocaleString('es-MX', { minimumFractionDigits: 2 })}` : 'La dieta';
    if (e.clave === 'isrMensual' || e.clave === 'isrAjusteMensual') return e.valor ? 'Sí' : 'No';
    if (e.clave === 'isrMinimo') return `$${e.valor.toFixed(2)}`;
    if (e.clave === 'redondeoIsr') return e.valor === 1 ? 'Al centavo' : `A ${e.valor} centavos`;
    return `${e.valor} días`;
  }
}
