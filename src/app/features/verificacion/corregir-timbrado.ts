import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { concat, type Observable } from 'rxjs';
import { ApiService, mensajeDeError } from '../../core/services/api.service';
import { AvisosService } from '../../core/services/avisos.service';
import type { QuincenaEmpleado } from '../../core/services/modelos';
import { FORMATO } from '../../shared/formato';

type Linea = QuincenaEmpleado['lineas'][number];

/**
 * Corrige a una persona cuyo XML no cuadra con el depósito, sin salir de Verificación: muestra lo
 * que no se le timbra y lo vuelve a timbrar con un clic. Lo que viene del catálogo o de un ajuste de
 * toda la quincena no es de esta persona y se indica dónde se cambia.
 */
@Component({
  selector: 'app-corregir-timbrado',
  imports: [RouterLink, ...FORMATO],
  template: `
    @if (cargando() && !quincena()) {
      <div class="esqueleto" style="height: 120px"></div>
    } @else if (quincena(); as q) {
      <div class="cifras" style="margin-bottom: 12px">
        <div class="cifra-bloque"><span class="antetitulo">Se le deposita</span><span class="valor">{{ q.neto | moneda }}</span></div>
        <div class="cifra-bloque"><span class="antetitulo">Diría el XML</span><span class="valor" [class.negativo]="xml() !== q.neto">{{ xml() | moneda }}</span></div>
        <div class="cifra-bloque"><span class="antetitulo">Diferencia</span><span class="valor">{{ q.neto - xml() | moneda }}</span></div>
      </div>

      @if (!fuera().length) {
        <p class="nota chico"><span><strong>Ya cuadra.</strong> Todo lo que cobra se timbra: el XML es igual al depósito. Vuelve a calcular para que el error desaparezca de la lista.</span></p>
      } @else {
        <h3 class="titulo-chico">Lo que no se le timbra</h3>
        <table class="tabla" style="margin: 8px 0 12px">
          <thead><tr><th class="min">Clave</th><th>Concepto</th><th class="der">Importe</th><th class="min"></th></tr></thead>
          <tbody>
            @for (l of fuera(); track $index) {
              <tr>
                <td class="min mono">{{ clave(l.clave) }}</td>
                <td>
                  {{ l.descripcion }}
                  <br /><span class="tenue chico">{{ l.naturaleza === 'P' ? 'Percepción' : 'Deducción' }} · {{ origen(l) }}</span>
                </td>
                <td class="der cifra">{{ l.importe | moneda }}</td>
                <td class="min der">
                  @if (corregible(l) && puede()) {
                    <button type="button" class="boton chico" [disabled]="ocupado()" (click)="timbrar([l])">Timbrar</button>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>

        @if (puede() && corregibles().length > 1) {
          <button type="button" class="boton primario" [disabled]="ocupado()" (click)="timbrar(corregibles())">Timbrar las {{ corregibles().length }}</button>
        }
        @if (ajenas().length) {
          <p class="nota ambar chico" style="margin-top: 12px"><span>
            {{ ajenas().length === 1 ? 'Una clave no se timbra' : ajenas().length + ' claves no se timbran' }} por el catálogo o por un ajuste de toda la quincena, no por esta persona.
            Se cambia en <a routerLink="/calculo">Cálculo → Ajustes de claves para esta quincena</a> o en <a routerLink="/catalogos/conceptos">Catálogos → Conceptos</a>.
          </span></p>
        }
        <p class="tenue chico" style="margin-top: 12px">
          Timbrar no cobra ISR por sí solo: si la clave no grava, va en el XML como exenta. Lo que se deposita no cambia.
        </p>
        @if (xml() < 0) {
          <p class="nota rojo chico" style="margin-top: 12px"><span>
            <strong>Su XML sale negativo y el SAT lo rechazaría.</strong> Tiene dos salidas: timbrar estas claves (lo recomendado),
            o, si se decide no timbrarlas, encender el parámetro <span class="mono">repartoTimbrado</span> en Catálogos → Parámetros,
            para que sus descuentos salgan del XML junto con ese dinero.
          </span></p>
        }
      }
      <p class="chico" style="margin-top: 12px"><a [routerLink]="['/empleados', empleadoId()]">Abrir su ficha completa</a></p>
    } @else {
      <p class="tenue">No se pudo cargar su quincena.</p>
    }
  `,
})
export class CorregirTimbrado {
  readonly empleadoId = input.required<number>();
  readonly puede = input(false);
  /** Se guardó algo que el último cálculo todavía no refleja. */
  readonly cambio = output<void>();
  private readonly api = inject(ApiService);
  private readonly avisos = inject(AvisosService);
  protected readonly quincena = signal<QuincenaEmpleado | null>(null);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);

  protected readonly fuera = computed(() => (this.quincena()?.lineas ?? []).filter((l) => !l.timbra));
  protected readonly xml = computed(() => {
    const q = this.quincena();
    if (!q) return 0;
    const centavos = this.fuera().reduce((s, l) => s + (l.naturaleza === 'P' ? 1 : -1) * Math.round(l.importe * 100), 0);
    return Math.round(q.neto * 100 - centavos) / 100;
  });
  protected readonly corregibles = computed(() => this.fuera().filter((l) => this.corregible(l)));
  protected readonly ajenas = computed(() => this.fuera().filter((l) => !this.corregible(l)));

  constructor() {
    effect(() => this.cargar(this.empleadoId()));
  }

  protected clave = (c: number) => String(c).padStart(3, '0');

  /** Tiene una marca propia de "no se timbra": en una captura de la quincena o en su clave fija. */
  protected corregible(l: Linea): boolean {
    return l.fija?.timbra === false || l.capturas.some((c) => c.timbra === false);
  }

  protected origen(l: Linea): string {
    if (l.capturas.some((c) => c.timbra === false)) return 'marcada en la captura de esta quincena';
    if (l.fija?.timbra === false) return 'marcada en su clave fija';
    return 'por el catálogo o un ajuste de la quincena';
  }

  private cargar(id: number): void {
    this.cargando.set(true);
    this.api.quincenaEmpleado(id).subscribe({
      next: (q) => {
        this.quincena.set(q);
        this.cargando.set(false);
      },
      error: () => {
        this.quincena.set(null);
        this.cargando.set(false);
      },
    });
  }

  /** Quita la marca de "no se timbra" de esas líneas: quedan como dice el catálogo. */
  protected timbrar(lineas: Linea[]): void {
    const id = this.empleadoId();
    const pasos: Observable<unknown>[] = [];
    for (const l of lineas) {
      for (const c of l.capturas.filter((x) => x.timbra === false)) {
        pasos.push(this.api.marcarCaptura(c.id, { importe: c.importe, gravaIsr: c.gravaIsr, timbra: null }));
      }
      if (l.fija?.timbra === false) {
        pasos.push(this.api.fijarConcepto(id, l.conceptoId, { importe: l.fija.importe, gravaIsr: l.fija.gravaIsr, timbra: null }));
      }
    }
    if (!pasos.length) return;
    this.ocupado.set(true);
    concat(...pasos).subscribe({
      complete: () => {
        this.ocupado.set(false);
        this.avisos.exito('Listo: ya se timbra.');
        this.cambio.emit();
        this.cargar(id);
      },
      error: (e) => {
        this.ocupado.set(false);
        this.avisos.error(mensajeDeError(e));
        this.cargar(id);
      },
    });
  }
}
