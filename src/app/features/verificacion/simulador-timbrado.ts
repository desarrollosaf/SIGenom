import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService, mensajeDeError } from '../../core/services/api.service';
import { AvisosService } from '../../core/services/avisos.service';
import type { AnalisisTimbrado } from '../../core/services/modelos';
import { FORMATO } from '../../shared/formato';

const TIPO: Record<string, string> = { prenomina: 'la prenómina', nomina: 'la nómina', legado: 'lo que pagó el sistema anterior' };
const CLASE: Record<string, string> = { pension: 'pensión', tercero: 'préstamo o cuota', reduccion: 'descuento de sueldo', legal: '' };

/**
 * "¿Qué pasa si no se timbra…?": sobre el último cálculo de la quincena, marca percepciones como no
 * timbradas y muestra a quién le saldría negativo el XML y cómo quedaría con el reparto. No guarda nada.
 */
@Component({
  selector: 'app-simulador-timbrado',
  imports: [RouterLink, FORMATO],
  template: `
    <section class="tarjeta con-relleno" style="margin-top: 16px">
      <h2 class="titulo-chico">¿Qué pasa si una clave no se timbra?</h2>
      <p class="apagado chico">
        Marca las percepciones que no irían en el XML y pulsa Simular. Se prueba sobre {{ sobre() }}, persona por persona.
        Es solo una prueba: no cambia nada.
      </p>

      @if (!datos()) {
        <div class="esqueleto" style="height: 60px; margin-top: 12px"></div>
      } @else if (!datos()!.calculo) {
        <p class="tenue chico" style="margin-top: 8px">Esta quincena todavía no tiene un cálculo para probar.</p>
      } @else {
        <div class="claves">
          @for (c of datos()!.claves; track c.clave) {
            <label class="casilla" [class.fuera]="!c.timbra" [title]="c.recibos + ' personas · ' + (c.total | moneda)">
              <input type="checkbox" [checked]="elegidas().has(c.clave) || !c.timbra" [disabled]="!c.timbra" (change)="alternar(c.clave)" />
              <span><span class="mono">{{ clave(c.clave) }}</span> {{ c.descripcion }}
                @if (!c.grava) {<span class="tenue"> · no grava</span>}
                @if (!c.timbra) {<span class="peligro-texto"> · ya no se timbra</span>}
              </span>
            </label>
          }
        </div>
        <div class="acciones" style="margin-top: 12px">
          <button type="button" class="boton primario" [disabled]="cargando() || !elegidas().size" (click)="simular()">Simular</button>
          <button type="button" class="boton" [disabled]="cargando()" (click)="elegirNoGravan()">Marcar las que no gravan</button>
          @if (elegidas().size) {<button type="button" class="boton fantasma" [disabled]="cargando()" (click)="limpiar()">Limpiar</button>}
        </div>

        @if (resultado(); as r) {
          <div class="cifras" style="margin: 16px 0 12px">
            <div class="cifra-bloque"><span class="antetitulo">Sin timbrar</span><span class="valor">{{ r.resumen.totalNoTimbrado | moneda }}</span><p class="nota">a {{ r.resumen.conNoTimbrado }} de {{ r.resumen.recibos }} personas: su XML ya no cuadra con el depósito</p></div>
            <div class="cifra-bloque"><span class="antetitulo">XML negativo</span><span class="valor" [class.negativo]="r.resumen.negativos">{{ r.resumen.negativos }}</span><p class="nota">el SAT los rechazaría</p></div>
            <div class="cifra-bloque"><span class="antetitulo">Se arreglan con el reparto</span><span class="valor" style="color: var(--verde)">{{ r.resumen.resueltos }}</span><p class="nota">sacando del XML sus descuentos</p></div>
            <div class="cifra-bloque"><span class="antetitulo">Sin salida</span><span class="valor" [class.negativo]="r.resumen.sinSalida">{{ r.resumen.sinSalida }}</span><p class="nota">solo timbrando la clave</p></div>
          </div>

          @if (r.casos.length) {
            <div class="tabla-marco">
              <table class="tabla">
                <thead>
                  <tr><th>Persona</th><th class="der">Depósito</th><th class="der">XML</th><th>Propuesta: sale del XML</th><th class="der">XML con el reparto</th></tr>
                </thead>
                <tbody>
                  @for (c of r.casos; track c.empleadoId) {
                    <tr>
                      <td><a [routerLink]="['/empleados', c.empleadoId]">{{ c.nombre }}</a></td>
                      <td class="der cifra">{{ c.deposito | moneda }}</td>
                      <td class="der cifra peligro-texto">{{ c.xmlAntes | moneda }}</td>
                      <td class="chico">
                        @for (m of c.movidos; track $index) {
                          <span class="mono">{{ clave(m.clave) }}</span> {{ m.descripcion }} {{ m.importe | moneda }} <span class="tenue">({{ clase(m.clase) }})</span>{{ $last ? '' : ' · ' }}
                        } @empty {<span class="tenue">Nada que mover</span>}
                      </td>
                      <td class="der cifra" [class.peligro-texto]="!c.resuelto">{{ c.xmlDespues | moneda }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            @if (r.resumen.negativos > r.casos.length) {<p class="tenue chico" style="margin-top: 8px">y {{ r.resumen.negativos - r.casos.length }} más…</p>}
          } @else {
            <p class="nota chico"><span>Con esas claves sin timbrar, a nadie le sale negativo el XML en esta quincena. Aun así, a {{ r.resumen.conNoTimbrado }} personas el XML les diría menos de lo que se les deposita.</span></p>
          }
          <p class="tenue chico" style="margin-top: 8px">
            El reparto no cambia lo que se deposita: solo saca del XML los descuentos que se cobraron del dinero no timbrado (primero la pensión alimenticia en proporción, luego préstamos y cuotas; nunca ISR ni ISSEMYM).
            Se enciende en Catálogos → Parámetros → <span class="mono">repartoTimbrado</span> = 1.
          </p>
        }
      }
    </section>
  `,
  styles: `
    .claves {
      display: grid;
      gap: 6px 16px;
      grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr));
      margin-top: 12px;
    }
    .claves .casilla {
      align-items: flex-start;
    }
    .claves .casilla input {
      flex: none;
      margin-top: 2px;
    }
    a {
      color: var(--tinta);
      font-weight: 500;
      text-decoration: none;
    }
    a:hover {
      color: var(--acento);
    }
  `,
})
export class SimuladorTimbrado {
  readonly periodoId = input.required<number>();
  private readonly api = inject(ApiService);
  private readonly avisos = inject(AvisosService);
  protected readonly datos = signal<AnalisisTimbrado | null>(null);
  protected readonly resultado = signal<AnalisisTimbrado | null>(null);
  protected readonly elegidas = signal<ReadonlySet<number>>(new Set());
  protected readonly cargando = signal(false);
  protected readonly sobre = computed(() => TIPO[this.datos()?.calculo?.tipo ?? ''] ?? 'el último cálculo');

  constructor() {
    effect(() => {
      const id = this.periodoId();
      this.datos.set(null);
      this.resultado.set(null);
      this.elegidas.set(new Set());
      this.api.timbrado(id).subscribe({ next: (r) => this.datos.set(r), error: (e) => this.avisos.error(mensajeDeError(e)) });
    });
  }

  protected clave = (c: number) => String(c).padStart(3, '0');
  protected clase = (c: string) => CLASE[c] ?? c;

  protected alternar(clave: number): void {
    const s = new Set(this.elegidas());
    if (!s.delete(clave)) s.add(clave);
    this.elegidas.set(s);
  }

  protected elegirNoGravan(): void {
    this.elegidas.set(new Set((this.datos()?.claves ?? []).filter((c) => !c.grava && c.timbra).map((c) => c.clave)));
  }

  protected limpiar(): void {
    this.elegidas.set(new Set());
    this.resultado.set(null);
  }

  protected simular(): void {
    this.cargando.set(true);
    this.api.timbrado(this.periodoId(), [...this.elegidas()]).subscribe({
      next: (r) => {
        this.resultado.set(r);
        this.cargando.set(false);
      },
      error: (e) => {
        this.cargando.set(false);
        this.avisos.error(mensajeDeError(e));
      },
    });
  }
}
