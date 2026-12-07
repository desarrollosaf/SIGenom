import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { ApiService, mensajeDeError } from '../../core/services/api.service';
import { AvisosService } from '../../core/services/avisos.service';
import type { AnalisisTimbrado, CasoTimbrado, DecisionTimbrado } from '../../core/services/modelos';
import { FORMATO } from '../../shared/formato';

const NOMBRE: Record<DecisionTimbrado, string> = {
  timbrar: 'Timbrar todo',
  repartir: 'Sacar descuentos del XML',
  dos_pagos: 'Dividir en dos pagos',
};

/**
 * A quién le saldría negativo el XML y qué hacer con cada quien. El administrador elige, persona por
 * persona o para todas de una vez, entre timbrar todo, sacar del XML los descuentos cobrados de lo no
 * timbrado, o además dividir el depósito en dos pagos. La decisión vale desde el siguiente cálculo.
 */
@Component({
  selector: 'app-decidir-timbrado',
  imports: [...FORMATO],
  template: `
    @if (datos(); as d) {
      @if (pendientes().length || d.decisiones.length) {
        <section class="seccion">
          <div class="cabeza-seccion">
            <div>
              <h2 class="titulo-chico">XML negativo: qué hacer con cada persona</h2>
              <p class="apagado chico">
                Lo que se le deposita no cambia con ninguna opción; cambia lo que dice su XML y, si eliges dos pagos, en cuántos depósitos le llega.
                La decisión se aplica al volver a calcular.
              </p>
            </div>
          </div>

          @if (pendientes().length > 1 && puede()) {
            <div class="tarjeta con-relleno todos">
              <span class="chico"><strong>Aplicar a las {{ pendientes().length }} personas sin decisión:</strong></span>
              <div class="acciones">
                @for (o of opciones; track o) {
                  <button type="button" class="boton chico" [disabled]="ocupado()" (click)="decidir('negativos', o)">{{ nombre(o) }}</button>
                }
              </div>
            </div>
          }

          <ul class="personas">
            @for (c of d.casos; track c.empleadoId) {
              <li class="tarjeta persona">
                <div class="quien">
                  <strong>{{ c.nombre }}</strong>
                  <span class="chico apagado">
                    Se le depositan <span class="cifra">{{ c.deposito | moneda }}</span> · su XML diría
                    <span class="cifra negativo">{{ c.xmlAntes | moneda }}</span> · no se le timbra: {{ claves(c) }}
                  </span>
                </div>
                <div class="opciones">
                  <button type="button" class="opcion" [class.elegida]="c.decision === 'timbrar'" [disabled]="!puede() || ocupado()" (click)="decidir([c.empleadoId], 'timbrar')">
                    <strong>Timbrar todo</strong>
                    <span>El XML queda igual al depósito: <span class="cifra">{{ c.deposito | moneda }}</span>. Un solo pago.</span>
                    <small>Lo recomendado. No cobra ISR de más: lo que no grava va como exento.</small>
                  </button>
                  <button type="button" class="opcion" [class.elegida]="c.decision === 'repartir'" [disabled]="!puede() || ocupado() || !c.resuelto" (click)="decidir([c.empleadoId], 'repartir')">
                    <strong>Sacar descuentos del XML</strong>
                    @if (c.resuelto) {
                      <span>El XML queda en <span class="cifra">{{ c.xmlDespues | moneda }}</span>. Un solo pago de <span class="cifra">{{ c.deposito | moneda }}</span>.</span>
                      <small>Salen del XML: {{ movidos(c) }}.</small>
                    } @else {
                      <span>No alcanza: aun así el XML quedaría en <span class="cifra">{{ c.xmlDespues | moneda }}</span>.</span>
                      <small>Lo que se timbra no cubre ni el ISR y las cuotas. Hay que timbrar.</small>
                    }
                  </button>
                  <button type="button" class="opcion" [class.elegida]="c.decision === 'dos_pagos'" [disabled]="!puede() || ocupado() || !dosPagos(c)" (click)="decidir([c.empleadoId], 'dos_pagos')">
                    <strong>Dividir en dos pagos</strong>
                    @if (dosPagos(c)) {
                      <span>Pago 1, lo que ampara el XML: <span class="cifra">{{ c.pagoTimbrado | moneda }}</span>. Pago 2, lo no timbrado: <span class="cifra">{{ c.pagoNoTimbrado | moneda }}</span>.</span>
                      <small>Cada depósito cuadra con lo que se timbra. Salen del XML: {{ movidos(c) }}.</small>
                    } @else {
                      <span>No aplica a esta persona.</span>
                      <small>{{ c.resuelto ? 'Su XML quedaría en cero: todo lo que cobra iría en el pago no timbrado.' : 'Ni sacando descuentos alcanza. Hay que timbrar.' }}</small>
                    }
                  </button>
                </div>
                @if (c.decision) {
                  <p class="estado chico">
                    <span class="insignia ambar">Decidido: {{ nombre(c.decision) }}</span>
                    <span class="apagado">Falta volver a calcular para que se aplique.</span>
                    @if (puede()) {<button type="button" class="boton chico fantasma" [disabled]="ocupado()" (click)="decidir([c.empleadoId], null)">Quitar decisión</button>}
                  </p>
                }
              </li>
            }
          </ul>

          @if (yaAplicadas().length) {
            <h3 class="titulo-chico" style="margin: 20px 0 8px">Decisiones de esta quincena</h3>
            <div class="tabla-marco">
              <table class="tabla">
                <thead><tr><th>Persona</th><th>Decisión</th><th class="der">Depósito</th><th class="der">XML</th><th>Decidió</th><th class="min"></th></tr></thead>
                <tbody>
                  @for (x of yaAplicadas(); track x.empleadoId) {
                    <tr>
                      <td class="principal">{{ x.nombre }}</td>
                      <td>
                        @if (puede()) {
                          <select class="campo cambiar" [attr.aria-label]="'Decisión para ' + x.nombre" [disabled]="ocupado()" (change)="decidir([x.empleadoId], $any($event.target).value)">
                            @for (o of opciones; track o) {<option [value]="o" [selected]="o === x.decision">{{ nombre(o) }}</option>}
                          </select>
                        } @else {
                          <span class="insignia sin-punto">{{ nombre(x.decision) }}</span>
                        }
                        <br /><span class="insignia" [class.verde]="x.aplicada" [class.ambar]="!x.aplicada" style="margin-top: 6px">{{ x.aplicada ? 'Aplicada' : 'Falta volver a calcular' }}</span>
                      </td>
                      <td class="der cifra">{{ x.deposito === null ? '—' : (x.deposito | moneda) }}</td>
                      <td class="der cifra" [class.negativo]="(x.xml ?? 0) < 0">{{ x.xml === null ? '—' : (x.xml | moneda) }}</td>
                      <td class="chico apagado">{{ x.usuario }}</td>
                      <td class="min der">@if (puede()) {<button type="button" class="boton chico" [disabled]="ocupado()" (click)="decidir([x.empleadoId], null)">Quitar</button>}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
          @if (!puede()) {<p class="tenue chico" style="margin-top: 10px">Solo el administrador puede decidir, y solo con la quincena abierta.</p>}
        </section>
      }
    }
  `,
  styles: `
    .todos {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px 16px;
      margin-bottom: 12px;
    }
    .personas {
      display: grid;
      gap: 12px;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .persona {
      display: grid;
      gap: 12px;
      padding: clamp(14px, 2.4vw, 20px);
    }
    .quien strong,
    .quien span {
      display: block;
    }
    .quien .cifra {
      display: inline;
    }
    .opciones {
      display: grid;
      gap: 10px;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr));
    }
    .opcion {
      display: grid;
      align-content: start;
      gap: 4px;
      padding: 12px 14px;
      border: 1px solid var(--linea-fuerte);
      border-radius: var(--radio-chico);
      background: var(--superficie);
      color: var(--tinta);
      font: inherit;
      font-size: 0.8125rem;
      text-align: left;
      cursor: pointer;
      transition:
        border-color 0.15s ease,
        box-shadow 0.15s ease;
    }
    .opcion strong {
      font-size: 0.875rem;
    }
    .opcion small {
      color: var(--apagado);
      font-size: 0.75rem;
    }
    .opcion .cifra {
      display: inline;
      font-weight: 500;
    }
    .opcion:hover:not(:disabled) {
      border-color: var(--dorado);
      box-shadow: var(--sombra);
    }
    .opcion:disabled {
      background: var(--superficie-2);
      color: var(--apagado);
      cursor: not-allowed;
    }
    .opcion.elegida,
    .opcion.elegida:disabled {
      border-color: var(--primario);
      background: var(--superficie);
      color: var(--tinta);
      box-shadow: 0 0 0 1px var(--primario);
    }
    .cambiar {
      width: auto;
      min-width: 0;
      max-width: 100%;
    }
    .estado {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px 12px;
    }
  `,
})
export class DecidirTimbrado {
  readonly periodoId = input.required<number>();
  /** Es administrador y la quincena está abierta. */
  readonly puede = input(false);
  /** Cambia cuando hay un cálculo nuevo, para volver a leer. */
  readonly version = input(0);
  /** Se guardó una decisión que el último cálculo todavía no refleja. */
  readonly cambio = output<void>();
  private readonly api = inject(ApiService);
  private readonly avisos = inject(AvisosService);
  protected readonly datos = signal<AnalisisTimbrado | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly opciones: DecisionTimbrado[] = ['timbrar', 'repartir', 'dos_pagos'];

  protected readonly pendientes = computed(() => (this.datos()?.casos ?? []).filter((c) => !c.decision));
  /** Las decisiones de quienes ya no aparecen como caso (su XML ya no sale negativo) o siguen pendientes de cálculo. */
  protected readonly yaAplicadas = computed(() => {
    const enCasos = new Set((this.datos()?.casos ?? []).map((c) => c.empleadoId));
    return (this.datos()?.decisiones ?? []).filter((d) => !enCasos.has(d.empleadoId));
  });

  constructor() {
    effect(() => {
      this.version();
      this.cargar(this.periodoId());
    });
  }

  protected nombre = (d: DecisionTimbrado) => NOMBRE[d];
  protected clave = (c: number) => String(c).padStart(3, '0');
  protected claves = (c: CasoTimbrado) => c.noTimbrado.map((x) => `${this.clave(x.clave)} ${x.descripcion}`).join(', ');
  protected movidos = (c: CasoTimbrado) => c.movidos.map((m) => `${this.clave(m.clave)} $${m.importe.toLocaleString('es-MX', { minimumFractionDigits: 2 })}`).join(', ');
  /** Tiene sentido dividir: el XML queda arriba de cero y queda algo para el segundo pago. */
  protected dosPagos = (c: CasoTimbrado) => c.resuelto && c.pagoTimbrado > 0 && c.pagoNoTimbrado > 0;

  private cargar(periodoId: number): void {
    this.api.timbrado(periodoId).subscribe({
      next: (r) => this.datos.set(r),
      error: () => this.datos.set(null),
    });
  }

  protected decidir(quienes: number[] | 'negativos', decision: DecisionTimbrado | null): void {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    this.api.decidirTimbrado(this.periodoId(), quienes, decision).subscribe({
      next: (r) => {
        this.ocupado.set(false);
        this.avisos.exito(decision ? `Decidido para ${r.cambiados} ${r.cambiados === 1 ? 'persona' : 'personas'}. Vuelve a calcular para aplicarlo.` : 'Se quitó la decisión.');
        this.cambio.emit();
        this.cargar(this.periodoId());
      },
      error: (e) => {
        this.ocupado.set(false);
        this.avisos.error(mensajeDeError(e));
      },
    });
  }
}
