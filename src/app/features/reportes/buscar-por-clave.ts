import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService, mensajeDeError } from '../../core/services/api.service';
import { AvisosService } from '../../core/services/avisos.service';
import { ContextoService } from '../../core/services/contexto.service';
import { guardarArchivo } from '../../core/services/descarga';
import { NOMBRE_CALCULO, type Calculo, type ConceptoOpcion, type Periodo, type TablaPorClave } from '../../core/services/modelos';
import { BuscarClave } from '../../shared/buscar-clave/buscar-clave';
import { FORMATO } from '../../shared/formato';
import { Icono } from '../../shared/icono/icono';

/** Claves que más se preguntan: se ofrecen a un toque mientras no se ha elegido ninguna. */
const FRECUENTES = [502, 522, 526, 559, 561, 555, 34, 45];
const sinAcentos = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Quién tiene una clave en una quincena: pensión alimenticia, FONACOT, una percepción del sindicato…
 * Se eligen una o varias claves y se ve la lista con importes, de dónde viene cada una y el total.
 */
@Component({
  selector: 'app-buscar-por-clave',
  imports: [FormsModule, RouterLink, BuscarClave, Icono, ...FORMATO],
  template: `
    <div class="tarjeta con-relleno">
      <h2 class="titulo-medio">Buscar por clave</h2>
      <p class="apagado chico">Elige una o varias claves y verás qué servidores públicos las tienen en la quincena, con su importe.</p>

      <div class="controles">
        <label class="grande">
          <span class="etiqueta">Clave de percepción o deducción</span>
          <app-buscar-clave idCampo="clave-busqueda" marcador="Escribe el número o el nombre: 502, pensión, fonacot…" [conceptos]="disponibles()" #buscador (valorChange)="elegida($event, buscador)" />
        </label>
        <label>
          <span class="etiqueta">Quincena</span>
          <select class="campo" [ngModel]="periodoId()" (ngModelChange)="cambiarPeriodo($event)">
            @for (p of periodos(); track p.id) {<option [ngValue]="p.id">Q{{ p.quincena.toString().padStart(2, '0') }}/{{ p.anio }} · {{ p.nombre }}</option>}
          </select>
        </label>
        <label>
          <span class="etiqueta">Qué revisar</span>
          <select class="campo" [ngModel]="calculoId()" (ngModelChange)="calculoId.set($event)">
            @for (c of calculos(); track c.id) {<option [ngValue]="c.id">{{ nombres[c.tipo] }}{{ c.tipo === 'legado' && c.error ? ' · pago extraordinario' : '' }}</option>}
            <option [ngValue]="null">Lo cargado, antes de calcular</option>
          </select>
        </label>
      </div>

      @if (elegidas().length) {
        <ul class="elegidas" aria-label="Claves elegidas">
          @for (c of elegidas(); track c.id) {
            <li class="clave" [class.d]="c.naturaleza === 'D'">
              <span class="num">{{ c.clave.toString().padStart(3, '0') }}</span>
              <span class="quien">
                <strong>{{ c.nombre }}</strong>
                @if (resumenDe(c.id); as r) {
                  <small>{{ r.personas | numero }} {{ r.personas === 1 ? 'persona' : 'personas' }} · {{ r.importe | moneda }}</small>
                } @else if (tabla()) {
                  <small>Nadie la tiene</small>
                }
              </span>
              <button type="button" class="quitar" [attr.aria-label]="'Quitar ' + c.nombre" (click)="quitar(c.id)"><app-icono nombre="cerrar" [tamano]="14" /></button>
            </li>
          }
        </ul>
      } @else {
        <p class="etiqueta frecuentes-titulo">Las más consultadas</p>
        <div class="frecuentes">
          @for (c of frecuentes(); track c.id) {
            <button type="button" class="boton chico" (click)="agregar(c.id)">
              <span class="mono">{{ c.clave.toString().padStart(3, '0') }}</span> {{ c.nombre }}
            </button>
          }
        </div>
      }
    </div>

    @if (tabla(); as t) {
      <div class="cabeza-seccion resultado">
        <div>
          <strong>{{ t.subtitulo }}</strong>
          <span class="tenue chico cuenta">{{ personas() | numero }} {{ personas() === 1 ? 'persona' : 'personas' }} · {{ visibles().length | numero }} renglones · {{ totalVisible() | moneda }}</span>
        </div>
        <div class="acciones">
          <input class="campo filtro" type="search" placeholder="Filtrar por nombre o área" aria-label="Filtrar por nombre o área" [ngModel]="texto()" (ngModelChange)="texto.set($event)" />
          <button type="button" class="boton chico" (click)="imprimir()">Imprimir</button>
          <button type="button" class="boton chico" (click)="excel()"><app-icono nombre="excel" [tamano]="15" />Excel</button>
        </div>
      </div>
      @if (!calculoId()) {
        <p class="nota"><app-icono nombre="info" [tamano]="16" />Esto es lo cargado para la quincena (capturas, claves fijas y descuentos a plazo). Lo que calcula el sistema, como sueldo o ISR, aparece al elegir la prenómina o la nómina.</p>
      }
      <div class="tabla-marco alto">
        <table class="tabla">
          <thead>
            <tr><th>Servidor público</th><th>Adscripción</th><th>Clave</th><th class="der">Importe</th><th>Se timbra</th><th>De dónde viene</th></tr>
          </thead>
          <tbody>
            @for (f of visibles(); track $index) {
              <tr>
                <td>
                  <a class="persona" [routerLink]="['/empleados', f.empleadoId]">{{ f.nombre }}</a>
                  <small class="tenue mono curp">{{ f.curp }}</small>
                </td>
                <td>{{ f.adscripcion }}</td>
                <td><span class="num" [class.d]="f.naturaleza === 'D'">{{ f.clave }}</span> {{ f.concepto }}</td>
                <td class="der cifra">{{ f.importe | moneda }}</td>
                <td>{{ f.timbra }}</td>
                <td>{{ f.origen }}@if (f.detalle) {<small class="tenue detalle">{{ f.detalle }}</small>}</td>
              </tr>
            } @empty {
              <tr><td colspan="6"><div class="vacio"><p class="titulo-chico">Nadie con {{ elegidas().length === 1 ? 'esa clave' : 'esas claves' }}</p><p>{{ texto() ? 'Ningún renglón coincide con el filtro.' : 'En esta quincena no hay servidores públicos con lo que elegiste.' }}</p></div></td></tr>
            }
          </tbody>
          @if (visibles().length) {
            <tfoot><tr><td>Total</td><td></td><td></td><td class="der cifra">{{ totalVisible() | moneda }}</td><td></td><td></td></tr></tfoot>
          }
        </table>
      </div>
    } @else if (cargando()) {
      <p class="tenue cargando"><span class="giro"></span> Buscando…</p>
    }
  `,
  styles: `
    :host { display: block; }
    .controles { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr); gap: 14px; margin-top: 16px; }
    .controles label { display: block; min-width: 0; }
    .controles .campo { width: 100%; }
    .elegidas { display: flex; flex-wrap: wrap; gap: 8px; margin: 16px 0 0; padding: 0; list-style: none; }
    .clave { display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 10px; border: 1px solid var(--linea-fuerte); border-radius: var(--radio-chico); background: var(--superficie-2); }
    .quien { min-width: 0; }
    .quien strong { display: block; font-size: 0.875rem; font-weight: 500; }
    .quien small { display: block; color: var(--apagado); font-size: 0.75rem; }
    .num { display: inline-block; min-width: 40px; padding: 1px 6px; border-radius: 6px; background: var(--verde-suave); color: var(--verde); font-family: var(--mono); font-size: 0.75rem; text-align: center; }
    .num.d, .clave.d .num { background: var(--rojo-suave); color: var(--rojo); }
    .quitar { display: grid; place-items: center; flex: none; width: 28px; height: 28px; border: 0; border-radius: 8px; background: none; color: var(--tenue); cursor: pointer; }
    .quitar:hover { background: var(--fondo-2); color: var(--acento); }
    .frecuentes-titulo { margin: 16px 0 6px; }
    .frecuentes { display: flex; flex-wrap: wrap; gap: 8px; }
    .resultado { flex-wrap: wrap; gap: 10px; margin: 18px 0 10px; }
    .cuenta { display: block; }
    .resultado .acciones { flex-wrap: wrap; }
    .filtro { width: 220px; }
    .nota { margin-bottom: 10px; }
    .alto { max-height: 70vh; }
    .persona { color: var(--tinta); font-weight: 500; text-decoration: none; }
    .persona:hover { color: var(--acento); text-decoration: underline; }
    .curp, .detalle { display: block; font-size: 0.75rem; }
    .cargando { display: flex; align-items: center; gap: 8px; margin-top: 18px; }
    @media (max-width: 900px) {
      .controles { grid-template-columns: 1fr 1fr; }
      .controles .grande { grid-column: 1 / -1; }
    }
    @media (max-width: 640px) {
      .controles { grid-template-columns: 1fr; }
      .filtro { width: 100%; }
      .resultado .acciones { width: 100%; }
    }
    @media print {
      .tarjeta, .resultado .acciones, .nota { display: none !important; }
      .alto { max-height: none; }
    }
  `,
})
export class BuscarPorClave {
  private readonly api = inject(ApiService);
  private readonly avisos = inject(AvisosService);
  private readonly contexto = inject(ContextoService);

  readonly periodos = input.required<Periodo[]>();

  protected readonly nombres = NOMBRE_CALCULO;
  protected readonly periodoId = signal<number | null>(null);
  protected readonly calculos = signal<Calculo[]>([]);
  protected readonly calculoId = signal<number | null>(null);
  /** Ya se sabe qué cálculos tiene la quincena: hasta entonces no se busca. */
  private readonly listo = signal(false);
  protected readonly ids = signal<number[]>([]);
  protected readonly tabla = signal<TablaPorClave | null>(null);
  protected readonly cargando = signal(false);
  protected readonly texto = signal('');
  private pedido = 0;

  protected readonly elegidas = computed(() =>
    this.ids().map((id) => this.contexto.conceptos().find((c) => c.id === id)).filter((c): c is ConceptoOpcion => !!c),
  );
  protected readonly disponibles = computed(() => this.contexto.conceptos().filter((c) => !this.ids().includes(c.id)));
  protected readonly frecuentes = computed(() =>
    FRECUENTES.map((n) => this.contexto.conceptos().find((c) => c.clave === n)).filter((c): c is ConceptoOpcion => !!c),
  );
  protected readonly visibles = computed(() => {
    const q = sinAcentos(this.texto().trim());
    const filas = this.tabla()?.filas ?? [];
    return q ? filas.filter((f) => sinAcentos(`${f.nombre} ${f.adscripcion ?? ''} ${f.curp}`).includes(q)) : filas;
  });
  protected readonly personas = computed(() => new Set(this.visibles().map((f) => f.empleadoId)).size);
  protected readonly totalVisible = computed(() => this.visibles().reduce((s, f) => s + Math.round(f.importe * 100), 0) / 100);

  constructor() {
    // Al cambiar de nómina cambian las quincenas y las claves: se empieza de nuevo.
    effect(() => {
      const lista = this.periodos();
      untracked(() => {
        if (lista.some((p) => p.id === this.periodoId())) return;
        this.ids.set([]);
        this.cambiarPeriodo(this.contexto.periodo()?.id ?? lista[0]?.id ?? null);
      });
    });
    effect(() => {
      const periodoId = this.periodoId();
      const calculoId = this.calculoId();
      const ids = this.ids();
      if (!this.listo()) return;
      untracked(() => this.buscar(periodoId, calculoId, ids));
    });
  }

  protected cambiarPeriodo(id: number | null): void {
    this.listo.set(false);
    this.periodoId.set(id);
    if (!id) return;
    this.api.periodo(id).subscribe((p) => {
      if (this.periodoId() !== id) return;
      const terminados = p.calculos.filter((c) => c.estado === 'terminado');
      this.calculos.set(terminados);
      this.calculoId.set((terminados.find((c) => c.tipo === 'nomina') ?? terminados[0])?.id ?? null);
      this.listo.set(true);
    });
  }

  /** El buscador entrega una clave: pasa a la lista y queda libre para la siguiente. */
  protected elegida(id: number | null, buscador: BuscarClave): void {
    if (id === null) return;
    this.agregar(id);
    buscador.valor.set(null);
  }

  protected agregar(id: number): void {
    if (!this.ids().includes(id)) this.ids.update((l) => [...l, id]);
  }

  protected quitar(id: number): void {
    this.ids.update((l) => l.filter((x) => x !== id));
  }

  protected resumenDe(conceptoId: number) {
    return this.tabla()?.resumen.find((r) => r.conceptoId === conceptoId);
  }

  private filtros(periodoId = this.periodoId(), calculoId = this.calculoId(), ids = this.ids()) {
    return { periodoId: periodoId ?? undefined, calculoId: calculoId ?? undefined, conceptos: ids.join(',') };
  }

  private buscar(periodoId: number | null, calculoId: number | null, ids: number[]): void {
    const pedido = ++this.pedido;
    if (!periodoId || !ids.length) {
      this.tabla.set(null);
      this.cargando.set(false);
      return;
    }
    this.cargando.set(true);
    this.api.buscarPorClave(this.filtros(periodoId, calculoId, ids)).subscribe({
      next: (t) => {
        if (pedido !== this.pedido) return;
        this.tabla.set(t);
        this.cargando.set(false);
      },
      error: (e) => {
        if (pedido !== this.pedido) return;
        this.cargando.set(false);
        this.avisos.error(mensajeDeError(e));
      },
    });
  }

  protected excel(): void {
    this.api.archivo('busqueda-claves/excel', this.filtros()).subscribe((blob) => guardarArchivo(blob, 'busqueda-por-clave.xlsx'));
  }

  protected imprimir(): void {
    window.print();
  }
}
