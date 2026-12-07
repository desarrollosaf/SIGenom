import { Component, computed, DestroyRef, effect, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService, mensajeDeError } from '../../core/services/api.service';
import { AuthService } from '../../core/services/auth.service';
import { AvisosService } from '../../core/services/avisos.service';
import { ContextoService } from '../../core/services/contexto.service';
import type { Diagnostico } from '../../core/services/modelos';
import { Cajon } from '../../shared/cajon/cajon';
import { Icono } from '../../shared/icono/icono';
import { AjusteNetoPanel } from './ajuste-neto';
import { CorregirTimbrado } from './corregir-timbrado';
import { DecidirTimbrado } from './decidir-timbrado';
import { SimuladorTimbrado } from './simulador-timbrado';

/** Diagnósticos antes de pagar: 1DIAG-CA, 1Diag-ap, 1VERI-CA, 1VER-NOM y 1RE-E-CB en una sola vista. */
@Component({
  selector: 'app-verificacion',
  imports: [RouterLink, Icono, Cajon, AjusteNetoPanel, CorregirTimbrado, DecidirTimbrado, SimuladorTimbrado],
  template: `
    <div [class.pagina]="!incrustado()">
      @if (!incrustado()) {
      <header class="encabezado">
        <div>
          <p class="antetitulo">Quincena · {{ contexto.nombreNomina() }}</p>
          <h1 class="titulo">Verificación</h1>
          <p class="apagado">Revisiones de la quincena en curso. Los errores conviene corregirlos antes de calcular la nómina definitiva.</p>
        </div>
        <button type="button" class="boton" (click)="cargar()" [disabled]="cargando()">Volver a revisar</button>
      </header>
      }

      @if (!contexto.periodo()) {
        <div class="tarjeta vacio"><p class="titulo-chico">No hay quincena abierta</p></div>
      } @else if (cargando() && !lista().length) {
        <div class="esqueleto" style="height: 80px"></div>
        <div class="esqueleto" style="height: 80px"></div>
      } @else {
        <div class="cifras" style="margin-bottom: 16px">
          <div class="cifra-bloque"><span class="antetitulo">Errores</span><span class="valor" [class.negativo]="resumen().errores">{{ resumen().errores }}</span><p class="nota">Revisiones con casos que impiden pagar bien</p></div>
          <div class="cifra-bloque"><span class="antetitulo">Avisos</span><span class="valor" [style.color]="resumen().avisos ? 'var(--ambar)' : ''">{{ resumen().avisos }}</span><p class="nota">Conviene revisarlos</p></div>
          <div class="cifra-bloque"><span class="antetitulo">Sin observaciones</span><span class="valor" style="color: var(--verde)">{{ resumen().limpias }}</span><p class="nota">de {{ lista().length }} revisiones</p></div>
        </div>
        @if (!calculoId()) {
          <p class="nota" style="margin-bottom: 16px"><app-icono nombre="info" [tamano]="16" />Algunas revisiones necesitan un cálculo: corre la prenómina para verlas todas.</p>
        }

        @if (pendientes() || calculando()) {
          <div class="tarjeta con-relleno recalcular" role="status">
            <span>{{ calculando() ? 'Calculando la ' + nombreCalculo() + '…' : 'Guardaste ajustes que el último cálculo todavía no refleja.' }}</span>
            <button type="button" class="boton primario" [disabled]="calculando() || !puedeCalcular()" (click)="recalcular()">Volver a calcular la {{ nombreCalculo() }}</button>
          </div>
        }

        <div class="lista">
          @for (d of lista(); track d.clave) {
            <details class="tarjeta diag" [class.error]="d.severidad === 'error' && d.total" [class.aviso]="d.severidad === 'aviso' && d.total" [open]="d.total > 0 && d.severidad === 'error'">
              <summary>
                <span class="marca">
                  @if (d.total === 0) {<app-icono nombre="listo" [tamano]="16" [grosor]="2.2" />}
                  @else {<app-icono nombre="alerta" [tamano]="16" />}
                </span>
                <span class="texto">
                  <strong>{{ d.titulo }}</strong>
                  <small>{{ d.descripcion }}</small>
                  <small class="origen mono">{{ d.legado }}</small>
                </span>
                <span class="cuenta mono">{{ d.total }}</span>
              </summary>
              @if (d.total) {
                <ul class="casos">
                  @for (m of d.muestras; track $index) {
                    <li class="caso" [class.abre]="seCorrigeAqui(d.clave, m)" (click)="abrir(d.clave, m)">
                      <div class="quien">
                        @if (seCorrigeAqui(d.clave, m)) {<strong>{{ m.nombre }}</strong>}
                        @else if (m.empleadoId) {<a [routerLink]="['/empleados', m.empleadoId]">{{ m.nombre }}</a>}
                        @else {<a routerLink="/catalogos/conceptos">{{ m.nombre }}</a>}
                        <div class="partes">
                          @for (parte of partes(m.detalle); track $index) {<span [class.mal]="$first && d.severidad === 'error'">{{ parte }}</span>}
                        </div>
                      </div>
                      @if (seCorrigeAqui(d.clave, m)) {
                        <button type="button" class="boton chico corregir" (click)="$event.stopPropagation(); abrir(d.clave, m)">
                          <app-icono nombre="editar" [tamano]="14" />{{ puedeCapturar() ? 'Corregir' : 'Ver' }}
                        </button>
                      }
                    </li>
                  }
                </ul>
                @if (d.total > d.muestras.length) {<p class="tenue chico" style="padding: 8px 16px">y {{ d.total - d.muestras.length }} más…</p>}
              }
            </details>
          }
        </div>
        @if (!incrustado()) {
          @if (contexto.periodo(); as p) {
            <app-decidir-timbrado [periodoId]="p.id" [puede]="esAdministrador()" [version]="versionTimbrado()" (cambio)="pendientes.set(true)" />
            <app-simulador-timbrado [periodoId]="p.id" />
          }
        }
      }
    </div>

    <app-cajon [abierto]="!!corrigiendo()" [ancho]="true" titulo="Corregir neto" [antetitulo]="corrigiendo()?.nombre ?? ''" (cerrar)="corrigiendo.set(null)">
      @if (corrigiendo(); as c) {
        @if (contexto.periodo(); as p) {
          <app-ajuste-neto [periodoId]="p.id" [empleadoId]="c.id" [puede]="puedeCapturar()" (cambio)="pendientes.set(true)" />
        }
      }
      <ng-container pie>
        <button type="button" class="boton" (click)="corrigiendo.set(null)">Cerrar</button>
        @if (pendientes()) {<button type="button" class="boton primario" [disabled]="calculando() || !puedeCalcular()" (click)="recalcular()">Volver a calcular la {{ nombreCalculo() }}</button>}
      </ng-container>
    </app-cajon>

    <app-cajon [abierto]="!!timbrando()" [ancho]="true" titulo="Corregir timbrado" [antetitulo]="timbrando()?.nombre ?? ''" (cerrar)="timbrando.set(null)">
      @if (timbrando(); as t) {
        <app-corregir-timbrado [empleadoId]="t.id" [puede]="puedeCapturar()" (cambio)="pendientes.set(true)" />
      }
      <ng-container pie>
        <button type="button" class="boton" (click)="timbrando.set(null)">Regresar a la lista</button>
        @if (pendientes()) {<button type="button" class="boton primario" [disabled]="calculando() || !puedeCalcular()" (click)="recalcular()">Volver a calcular la {{ nombreCalculo() }}</button>}
      </ng-container>
    </app-cajon>
  `,
  styles: `
    .lista {
      display: grid;
      gap: 8px;
    }
    .diag summary {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 14px 16px;
      list-style: none;
      cursor: pointer;
    }
    .diag summary::-webkit-details-marker {
      display: none;
    }
    .recalcular {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 12px;
    }
    .marca {
      display: grid;
      flex: none;
      place-items: center;
      width: 28px;
      height: 28px;
      border-radius: 50%;
      background: var(--verde-suave);
      color: var(--verde);
    }
    .error .marca {
      background: var(--rojo-suave);
      color: var(--rojo);
    }
    .aviso .marca {
      background: var(--ambar-suave);
      color: var(--ambar);
    }
    .texto {
      flex: 1;
    }
    .texto strong,
    .texto small {
      display: block;
    }
    .texto small {
      color: var(--apagado);
      font-size: 0.8125rem;
    }
    .cuenta {
      min-width: 32px;
      font-size: 1.125rem;
      text-align: right;
    }
    .error .cuenta {
      color: var(--rojo);
    }
    .aviso .cuenta {
      color: var(--ambar);
    }
    .texto .origen {
      margin-top: 2px;
      color: var(--tenue);
      font-size: 0.6875rem;
    }
    .casos {
      margin: 0;
      padding: 0;
      border-top: 1px solid var(--linea);
      list-style: none;
    }
    .caso {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding: 12px 16px 12px 56px;
    }
    .caso + .caso {
      border-top: 1px solid var(--linea);
    }
    .caso.abre {
      cursor: pointer;
    }
    .caso.abre:hover {
      background: var(--superficie-2);
    }
    .quien {
      min-width: 0;
    }
    .quien strong,
    .quien a {
      color: var(--tinta);
      font-size: 0.9375rem;
      font-weight: 600;
      text-decoration: none;
    }
    .quien a:hover {
      color: var(--acento);
    }
    .partes {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 6px;
    }
    .partes span {
      padding: 2px 8px;
      border-radius: 6px;
      background: var(--fondo-2);
      color: var(--apagado);
      font-size: 0.8125rem;
    }
    .partes .mal {
      background: var(--rojo-suave);
      color: var(--rojo);
      font-weight: 500;
    }
    .corregir {
      flex: none;
      gap: 6px;
      color: var(--acento);
    }
    @media (max-width: 640px) {
      .caso {
        align-items: flex-start;
        flex-direction: column;
        padding-left: 16px;
      }
    }
  `,
})
export class Verificacion {
  /** Dentro del asistente de Proceso de nómina: sin encabezado de página. */
  readonly incrustado = input(false);
  /** Terminó un recálculo pedido desde aquí (para que el asistente se actualice). */
  readonly recalculado = output<void>();
  private readonly api = inject(ApiService);
  private readonly avisos = inject(AvisosService);
  private readonly auth = inject(AuthService);
  protected readonly contexto = inject(ContextoService);
  protected readonly lista = signal<Diagnostico[]>([]);
  protected readonly calculoId = signal<number | null>(null);
  protected readonly cargando = signal(false);

  protected readonly resumen = computed(() => {
    const l = this.lista();
    return {
      errores: l.filter((d) => d.severidad === 'error' && d.total).length,
      avisos: l.filter((d) => d.severidad === 'aviso' && d.total).length,
      limpias: l.filter((d) => !d.total).length,
    };
  });

  protected readonly corrigiendo = signal<{ id: number; nombre: string } | null>(null);
  /** Persona cuyo timbrado se corrige en el cajón, sin salir de la lista. */
  protected readonly timbrando = signal<{ id: number; nombre: string; detalle: string } | null>(null);
  protected esDeTimbrado = (clave: string) => clave === 'xml_negativo' || clave === 'timbrado_distinto';
  /** Revisiones que se corrigen en un cajón, sin salir de la lista. */
  protected seCorrigeAqui = (clave: string, m: { empleadoId: number | null }) => !!m.empleadoId && (this.esDeTimbrado(clave) || clave === 'neto_negativo');
  /** El detalle viene en una sola línea separada por puntos medios: cada dato va en su etiqueta. */
  protected partes = (detalle: string) => detalle.split(' · ').filter(Boolean);

  protected abrir(clave: string, m: { empleadoId: number | null; nombre: string; detalle: string }): void {
    if (!m.empleadoId || !this.seCorrigeAqui(clave, m)) return;
    if (clave === 'neto_negativo') this.corrigiendo.set({ id: m.empleadoId, nombre: m.nombre });
    else this.timbrando.set({ id: m.empleadoId, nombre: m.nombre, detalle: m.detalle });
  }
  protected readonly pendientes = signal(false);
  protected readonly calculando = signal(false);
  /** Cambia cada vez que se recargan las revisiones, para que el panel de decisiones se refresque. */
  protected readonly versionTimbrado = signal(0);
  protected readonly esAdministrador = computed(() => this.auth.currentUser()?.rol === 'administrador' && this.contexto.abierto());
  protected readonly puedeCapturar = computed(() => !!this.auth.currentUser()?.capacidades.capturar && this.contexto.abierto());
  protected readonly puedeCalcular = computed(() => !!this.auth.currentUser()?.capacidades.calcular && this.contexto.abierto());
  /** Si ya se calculó la definitiva, el ajuste se refleja volviendo a calcularla. */
  protected readonly tipoCalculo = computed<'prenomina' | 'nomina'>(() => (this.contexto.periodo()?.estado === 'nomina' ? 'nomina' : 'prenomina'));
  protected readonly nombreCalculo = computed(() => (this.tipoCalculo() === 'nomina' ? 'nómina' : 'prenómina'));
  private temporizador: ReturnType<typeof setInterval> | null = null;

  constructor() {
    let anterior: number | undefined;
    effect(() => {
      const p = this.contexto.periodo();
      if (p?.id !== anterior) {
        anterior = p?.id;
        this.pendientes.set(false);
        this.corrigiendo.set(null);
      }
      if (p) this.cargar();
    });
    inject(DestroyRef).onDestroy(() => this.detener());
  }

  protected recalcular(): void {
    const p = this.contexto.periodo();
    if (!p || this.calculando()) return;
    this.calculando.set(true);
    this.corrigiendo.set(null);
    this.timbrando.set(null);
    this.api.calcular(p.id, this.tipoCalculo()).subscribe({
      next: (c) => this.esperar(c.id),
      error: (e) => {
        this.calculando.set(false);
        this.avisos.error(mensajeDeError(e));
      },
    });
  }

  private esperar(calculoId: number): void {
    this.detener();
    this.temporizador = setInterval(() => {
      this.api.calculo(calculoId).subscribe({
        next: (c) => {
          if (c.estado !== 'terminado' && c.estado !== 'error' && c.estado !== 'reemplazado') return;
          if (!this.temporizador) return;
          this.detener();
          this.calculando.set(false);
          if (c.estado === 'error') return this.avisos.error(`El cálculo falló: ${c.error}`);
          this.pendientes.set(false);
          this.avisos.exito(`Cálculo terminado: ${c.totalEmpleados} recibos.`);
          this.cargar();
          this.recalculado.emit();
        },
        error: (e) => {
          this.detener();
          this.calculando.set(false);
          this.avisos.error(mensajeDeError(e));
        },
      });
    }, 1500);
  }

  private detener(): void {
    if (this.temporizador) clearInterval(this.temporizador);
    this.temporizador = null;
  }

  protected cargar(): void {
    const p = this.contexto.periodo();
    if (!p) return;
    this.cargando.set(true);
    this.versionTimbrado.set(Date.now());
    this.api.diagnosticos(p.id).subscribe({
      next: (r) => {
        // Primero lo que tiene casos, errores antes que avisos.
        this.lista.set([...r.diagnosticos].sort((a, b) => Number(!a.total) - Number(!b.total) || b.severidad.localeCompare(a.severidad)));
        this.calculoId.set(r.calculoId);
        this.cargando.set(false);
      },
      error: () => this.cargando.set(false),
    });
  }
}
