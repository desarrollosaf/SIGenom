import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService, mensajeDeError } from '../../core/services/api.service';
import { AvisosService } from '../../core/services/avisos.service';
import type { ConceptoAnual, RenglonAnual, VersionAnual } from '../../core/services/modelos';
import { Cajon } from '../../shared/cajon/cajon';
import { FORMATO } from '../../shared/formato';
import { Icono } from '../../shared/icono/icono';

/**
 * Lo que se publica cada año (salario mínimo, UMA, tope ISSEMYM, ISR, subsidio y tabulador): el valor
 * vigente a la vista, un botón para agregar el nuevo con su fecha y lo anterior en el historial.
 */
@Component({
  selector: 'app-cambios-anuales',
  imports: [FormsModule, RouterLink, Cajon, Icono, ...FORMATO],
  template: `
    <section class="anuales">
      <div class="cabeza-seccion">
        <div>
          <h2 class="titulo-medio">Lo que cambia cada año</h2>
          <p class="apagado chico">Agrega aquí el valor nuevo con la fecha desde la que vale. Lo anterior no se borra: queda en el historial y las quincenas pasadas siguen usando el de su año.</p>
        </div>
      </div>
      <div class="rejilla-anual">
        @for (c of conceptos(); track c.clave) {
          <article class="tarjeta con-relleno anual">
            <div class="cabeza-tarjeta">
              <h3 class="titulo-chico">{{ c.titulo }}</h3>
              @if (c.futuro.length) {<span class="insignia azul">Ya hay uno nuevo desde {{ c.futuro[c.futuro.length - 1].desde | fecha }}</span>}
              @else if (desactualizado(c)) {<span class="insignia ambar">Revisa si ya hay uno de {{ anioHoy(c) }}</span>}
            </div>
            @if (c.vigente; as v) {
              <p class="valor">
                @if (c.tipo === 'parametro') { {{ v.valor | moneda }} <span class="unidad">{{ c.unidad }}</span>}
                @else {<span class="valor-texto">{{ v.resumen }}</span>}
              </p>
              <p class="chico apagado">Vigente desde el {{ v.desde | fecha }}</p>
            } @else {
              <p class="valor tenue">Sin capturar</p>
            }
            <p class="chico">{{ c.uso }}</p>
            <p class="chico tenue">{{ c.quien }}</p>
            <div class="acciones-tarjeta">
              @if (c.tipo === 'tabulador') {
                <a class="boton chico primario" routerLink="/catalogos/tabulador">Cargar tabla nueva</a>
              } @else {
                <button type="button" class="boton chico primario" (click)="nuevo(c)"><app-icono nombre="mas" [tamano]="14" />Agregar el nuevo</button>
              }
              @if (c.historial.length > 1 || c.futuro.length) {
                <button type="button" class="boton chico fantasma" (click)="alternar(c.clave)">{{ abiertos().has(c.clave) ? 'Ocultar' : 'Historial' }} ({{ c.historial.length }})</button>
              }
            </div>
            @if (abiertos().has(c.clave)) {
              <ul class="historial">
                @for (h of c.historial; track h.desde) {
                  <li [class.actual]="h === c.vigente || h.desde === c.vigente?.desde">
                    <span class="mono chico">{{ h.desde | fecha }}</span>
                    <span class="chico">
                      @if (c.tipo === 'parametro') { {{ h.valor | moneda }} } @else { {{ h.resumen }} }
                      @if (h.desde === c.vigente?.desde) {<span class="insignia verde sin-punto">vigente</span>}
                      @else if (h.desde > c.hoy) {<span class="insignia azul sin-punto">próximo</span>}
                    </span>
                    @if (h.renglones) {<button type="button" class="boton chico fantasma" (click)="ver(c, h)">Ver</button>}
                  </li>
                }
              </ul>
            }
          </article>
        }
      </div>
    </section>

    <app-cajon [abierto]="!!editando()" [ancho]="editando()?.tipo !== 'parametro'" [titulo]="soloVer() ? 'Tabla del ' + fechaVer() : 'Agregar el nuevo'" [antetitulo]="editando()?.titulo ?? ''" (cerrar)="cerrar()">
      @if (editando(); as c) {
        @if (!soloVer()) {
          <div class="formulario uno">
            <div>
              <label class="etiqueta" for="anual-vigencia">Vale desde</label>
              <input id="anual-vigencia" class="campo" type="date" [(ngModel)]="vigencia" />
              <p class="ayuda">Las quincenas que empiecen en esta fecha o después usan el valor nuevo.</p>
            </div>
            @if (c.tipo === 'parametro') {
              <div>
                <label class="etiqueta" for="anual-valor">Valor nuevo ({{ c.unidad }})</label>
                <input id="anual-valor" class="campo cifra" type="number" step="0.01" min="0" [(ngModel)]="valor" />
                @if (c.vigente?.valor && valor) {<p class="ayuda">Cambio contra el vigente: {{ cambio(c.vigente!.valor!, valor) }}</p>}
              </div>
            } @else {
              <p class="nota chico"><span>Empieza con una copia de la tabla vigente. Cambia los valores o súbelos todos por un porcentaje (el SAT actualiza la tarifa con un solo factor).</span></p>
              <div class="barra-filtros" style="margin: 0; align-items: flex-end">
                <div>
                  <label class="etiqueta" for="anual-factor">Subir montos</label>
                  <input id="anual-factor" class="campo cifra" type="number" step="0.01" style="width: 110px" placeholder="%" [(ngModel)]="factor" />
                </div>
                <button type="button" class="boton chico" [disabled]="!factor" (click)="aplicarFactor(c)">Aplicar a todos</button>
              </div>
            }
          </div>
        }
        @if (c.tipo !== 'parametro') {
          <div class="tabla-marco" style="margin-top: 12px">
            <table class="tabla">
              <thead>
                @if (c.tipo === 'isr') {<tr><th class="der">Límite inferior</th><th class="der">Cuota fija</th><th class="der">% sobre excedente</th>@if (!soloVer()) {<th class="min"></th>}</tr>}
                @else {<tr><th class="der">Ingreso mensual desde</th><th class="der">Subsidio mensual</th>@if (!soloVer()) {<th class="min"></th>}</tr>}
              </thead>
              <tbody>
                @for (r of renglones(); track $index) {
                  <tr>
                    @if (c.tipo === 'isr') {
                      <td class="der">@if (soloVer()) { {{ r.limite | moneda }} } @else {<input class="campo cifra chico-campo" type="number" step="0.01" [(ngModel)]="r.limite" aria-label="Límite inferior" />}</td>
                      <td class="der">@if (soloVer()) { {{ r.cuota | moneda }} } @else {<input class="campo cifra chico-campo" type="number" step="0.01" [(ngModel)]="r.cuota" aria-label="Cuota fija" />}</td>
                      <td class="der">@if (soloVer()) { {{ r.porcentaje }} %} @else {<input class="campo cifra chico-campo" type="number" step="0.01" [(ngModel)]="r.porcentaje" aria-label="Porcentaje" />}</td>
                    } @else {
                      <td class="der">@if (soloVer()) { {{ r.desde | moneda }} } @else {<input class="campo cifra chico-campo" type="number" step="0.01" [(ngModel)]="r.desde" aria-label="Ingreso desde" />}</td>
                      <td class="der">@if (soloVer()) { {{ r.subsidio | moneda }} } @else {<input class="campo cifra chico-campo" type="number" step="0.01" [(ngModel)]="r.subsidio" aria-label="Subsidio" />}</td>
                    }
                    @if (!soloVer()) {<td><button type="button" class="boton-icono" aria-label="Quitar renglón" (click)="quitar($index)"><app-icono nombre="basura" [tamano]="14" /></button></td>}
                  </tr>
                }
              </tbody>
            </table>
          </div>
          @if (!soloVer()) {<button type="button" class="boton chico fantasma" style="margin-top: 8px" (click)="agregarRenglon()"><app-icono nombre="mas" [tamano]="14" />Renglón</button>}
        }
      }
      <ng-container pie>
        <button type="button" class="boton" (click)="cerrar()">{{ soloVer() ? 'Cerrar' : 'Cancelar' }}</button>
        @if (!soloVer()) {<button type="button" class="boton primario" [disabled]="guardando() || !vigencia" (click)="guardar()">Guardar</button>}
      </ng-container>
    </app-cajon>
  `,
  styles: `
    .anuales { margin-bottom: 28px; }
    .rejilla-anual { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); gap: 12px; margin-top: 12px; }
    .anual { display: flex; flex-direction: column; gap: 4px; }
    .cabeza-tarjeta { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; flex-wrap: wrap; }
    .valor { font-size: 1.45rem; font-weight: 650; margin: 4px 0 0; font-variant-numeric: tabular-nums; }
    .valor-texto { font-size: 0.95rem; font-weight: 600; }
    .unidad { font-size: 0.85rem; font-weight: 400; color: var(--apagado); }
    .acciones-tarjeta { display: flex; gap: 8px; flex-wrap: wrap; margin-top: auto; padding-top: 8px; }
    .historial { list-style: none; margin: 8px 0 0; padding: 8px 0 0; border-top: 1px solid var(--borde); display: grid; gap: 6px; }
    .historial li { display: grid; grid-template-columns: 92px 1fr auto; gap: 8px; align-items: baseline; }
    .historial li.actual { font-weight: 600; }
    .chico-campo { width: 100%; min-width: 90px; }
  `,
})
export class CambiosAnuales {
  private readonly api = inject(ApiService);
  private readonly avisos = inject(AvisosService);

  protected readonly conceptos = signal<ConceptoAnual[]>([]);
  protected readonly abiertos = signal(new Set<string>());
  protected readonly editando = signal<ConceptoAnual | null>(null);
  protected readonly soloVer = signal(false);
  protected readonly fechaVer = signal('');
  protected readonly renglones = signal<RenglonAnual[]>([]);
  protected readonly guardando = signal(false);
  protected vigencia = '';
  protected valor: number | null = null;
  protected factor: number | null = null;

  constructor() {
    this.cargar();
  }

  private cargar(): void {
    this.api.anuales().subscribe((c) => this.conceptos.set(c));
  }

  protected anioHoy(c: ConceptoAnual): number {
    return Number(c.hoy.slice(0, 4));
  }

  /** El vigente es de un año anterior al actual (la tarifa de ISR puede durar varios años: no se marca). */
  protected desactualizado(c: ConceptoAnual): boolean {
    if (c.tipo === 'isr' || !c.vigente) return false;
    return Number(c.vigente.desde.slice(0, 4)) < this.anioHoy(c);
  }

  protected alternar(clave: string): void {
    const s = new Set(this.abiertos());
    if (s.has(clave)) s.delete(clave);
    else s.add(clave);
    this.abiertos.set(s);
  }

  protected nuevo(c: ConceptoAnual): void {
    this.soloVer.set(false);
    this.vigencia = `${this.anioHoy(c) + 1}-${c.clave === 'umaDiaria' ? '02' : '01'}-01`;
    this.valor = null;
    this.factor = null;
    this.renglones.set((c.vigente?.renglones ?? []).map((r) => ({ ...r })));
    this.editando.set(c);
  }

  protected ver(c: ConceptoAnual, h: VersionAnual): void {
    this.soloVer.set(true);
    this.fechaVer.set(h.desde.split('-').reverse().join('/'));
    this.renglones.set(h.renglones ?? []);
    this.editando.set(c);
  }

  protected cerrar(): void {
    this.editando.set(null);
  }

  protected cambio(antes: number, despues: number): string {
    const p = ((despues - antes) / antes) * 100;
    return `${p >= 0 ? '+' : ''}${p.toFixed(2)} %`;
  }

  /** Sube límites, cuotas y subsidios por el porcentaje; los porcentajes de la tarifa no cambian. */
  protected aplicarFactor(c: ConceptoAnual): void {
    const f = 1 + Number(this.factor) / 100;
    const r2 = (n: number | undefined) => (n === undefined ? n : Math.round(n * f * 100) / 100);
    this.renglones.set(this.renglones().map((r) =>
      c.tipo === 'isr'
        ? { ...r, limite: r.limite === 0.01 ? 0.01 : r2(r.limite), cuota: r2(r.cuota) }
        : { ...r, desde: r.desde === 0 ? 0 : r2(r.desde), subsidio: r2(r.subsidio) },
    ));
    this.avisos.exito('Montos actualizados. Compáralos con la publicación oficial antes de guardar.');
  }

  protected agregarRenglon(): void {
    this.renglones.set([...this.renglones(), {}]);
  }

  protected quitar(i: number): void {
    this.renglones.set(this.renglones().filter((_, k) => k !== i));
  }

  protected guardar(): void {
    const c = this.editando()!;
    const datos = c.tipo === 'parametro'
      ? { vigencia: this.vigencia, valor: Number(this.valor) }
      : { vigencia: this.vigencia, renglones: this.renglones() };
    this.guardando.set(true);
    this.api.agregarAnual(c.clave, datos).subscribe({
      next: () => {
        this.guardando.set(false);
        this.editando.set(null);
        this.avisos.exito(`${c.titulo}: guardado. Lo anterior queda en el historial.`);
        this.cargar();
      },
      error: (e) => {
        this.guardando.set(false);
        this.avisos.error(mensajeDeError(e));
      },
    });
  }
}
