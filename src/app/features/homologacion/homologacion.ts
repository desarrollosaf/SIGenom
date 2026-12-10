import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService, mensajeDeError } from '../../core/services/api.service';
import { AvisosService } from '../../core/services/avisos.service';
import { ContextoService } from '../../core/services/contexto.service';
import { guardarArchivo } from '../../core/services/descarga';
import type { ConceptoOpcion, Homologacion, NivelHomologado, Periodo } from '../../core/services/modelos';
import { BuscarClave } from '../../shared/buscar-clave/buscar-clave';
import { FORMATO } from '../../shared/formato';
import { Icono } from '../../shared/icono/icono';

/** La gratificación extraordinaria: la clave que hoy cada quien cobra distinto. */
const CLAVE_INICIAL = 17;
const QUINCENAS_AL_ANIO = 24;
/** Los rangos que admite un nivel en el tabulador. */
const RANGOS_FIJOS = 4;
const NOMINA_DIPUTADOS = 'D';

/**
 * Homologar rangos: qué pasaría si una clave que cada quien cobra distinto desapareciera y su importe
 * pasara al tabulador, con los rangos necesarios para que todos los de un nivel y rango ganen igual.
 * Es una simulación: no cambia el tabulador ni a nadie.
 */
@Component({
  selector: 'app-homologacion',
  imports: [FormsModule, RouterLink, BuscarClave, Icono, ...FORMATO],
  template: `
    <div class="pagina">
      <header class="encabezado">
        <div>
          <p class="antetitulo">Configuración · {{ contexto.nombreNomina() }}</p>
          <h1 class="titulo">Homologar rangos</h1>
          <p class="apagado">Simula quitar una clave que cada quien cobra distinto y pasarla al tabulador, para que todos los de un mismo nivel y rango ganen igual. Aquí solo se ensaya: no cambia nada.</p>
        </div>
      </header>

      <div class="tarjeta con-relleno">
        <div class="estructura">
          <span class="etiqueta" id="homologar-estructura">Qué se le agrega al tabulador</span>
          <div class="selector" role="group" aria-labelledby="homologar-estructura">
            <button type="button" [class.activo]="!porNiveles()" [attr.aria-pressed]="!porNiveles()" (click)="estructura.set('rangos')">Más rangos en cada nivel</button>
            <button type="button" [class.activo]="porNiveles()" [attr.aria-pressed]="porNiveles()" (click)="usarNiveles()">Más niveles, de {{ fijos }} rangos</button>
          </div>
          <small class="ayuda">
            @if (porNiveles()) { Cada nivel tiene solo {{ fijos }} rangos. Se junta a toda la nómina, se ordena por lo que cobra y se reparte en los niveles que pidas: el nivel lo decide el importe, no el nivel de hoy. }
            @else { Cada quien se queda en su nivel de hoy y lo que crece es el número de rangos. }
          </small>
        </div>
        <div class="controles">
          <label class="grande">
            <span class="etiqueta">Clave que desaparecería</span>
            <app-buscar-clave idCampo="clave-homologar" marcador="Agregar otra clave…" [conceptos]="disponibles()" #buscador (valorChange)="elegida($event, buscador)" />
          </label>
          <label>
            <span class="etiqueta">Quincena de referencia</span>
            <select class="campo" [ngModel]="periodoId()" (ngModelChange)="periodoId.set($event)">
              @for (p of periodos(); track p.id) {<option [ngValue]="p.id">Q{{ p.quincena.toString().padStart(2, '0') }}/{{ p.anio }} · {{ p.nombre }}</option>}
            </select>
          </label>
          @if (porNiveles()) {
            <label>
              <span class="etiqueta">Niveles en total</span>
              <input class="campo cifra" type="number" min="1" max="200" step="1" [ngModel]="nivelesNuevos()" (ngModelChange)="cambiarNiveles($event)" />
              <small class="ayuda">{{ nivelesNuevos() * fijos }} casillas de nivel y rango.</small>
            </label>
          } @else {
            <label>
              <span class="etiqueta">Rangos por nivel</span>
              <input class="campo cifra" type="number" min="1" max="60" step="1" [disabled]="exacto()" [ngModel]="rangos()" (ngModelChange)="cambiarRangos($event)" />
              @if (exacto()) {<small class="ayuda">Los que hagan falta en cada nivel.</small>}
            </label>
          }
        </div>

        @if (hayDiputados()) {
          <label class="casilla">
            <input type="checkbox" [ngModel]="conDiputados()" (ngModelChange)="conDiputados.set($event)" />
            <span>Incluir a los diputados, aparte<small class="tenue"> · {{ porNiveles() ? 'quedan en un nivel propio después del último, con su dieta de hoy; no se homologan con los demás' : 'se quedan en su nivel de hoy, con su dieta' }}</small></span>
          </label>
        }

        <div class="corridas">
          <span class="etiqueta">Corridas listas, sin que nadie baje</span>
          @if (porNiveles()) {
            @for (n of corridasNiveles; track n) {
              <button type="button" class="boton chico" [class.fantasma]="!enCorridaNiveles(n)" [attr.aria-pressed]="enCorridaNiveles(n)" (click)="correrNiveles(n)">{{ n }} niveles</button>
            }
          } @else {
            @for (n of corridas; track n) {
              <button type="button" class="boton chico" [class.fantasma]="!enCorrida(n)" [attr.aria-pressed]="enCorrida(n)" (click)="correr(n)">{{ n }} rangos por nivel</button>
            }
          }
        </div>

        @if (elegidas().length) {
          <ul class="elegidas" aria-label="Claves elegidas">
            @for (c of elegidas(); track c.id) {
              <li class="clave">
                <span class="num">{{ c.clave.toString().padStart(3, '0') }}</span>
                <strong>{{ c.nombre }}</strong>
                <button type="button" class="quitar" [attr.aria-label]="'Quitar ' + c.nombre" (click)="quitar(c.id)"><app-icono nombre="cerrar" [tamano]="14" /></button>
              </li>
            }
          </ul>
        }

        <fieldset class="reglas">
          <legend class="etiqueta">Cómo se fija lo que gana cada rango nuevo</legend>
          <label class="regla" [class.activa]="regla() === 'nadie-baja'">
            <input type="radio" name="regla" value="nadie-baja" [ngModel]="regla()" (ngModelChange)="regla.set($event)" />
            <span><strong>Nadie baja</strong><small>Todos suben al que más gana de su rango. Cuesta más.</small></span>
          </label>
          <label class="regla" [class.activa]="regla() === 'mismo-costo'">
            <input type="radio" name="regla" value="mismo-costo" [ngModel]="regla()" (ngModelChange)="regla.set($event)" />
            <span><strong>Mismo costo</strong><small>Todos van al promedio de su rango. Unos suben y otros bajan.</small></span>
          </label>
          @if (!porNiveles()) {
            <label class="regla" [class.activa]="regla() === 'nadie-cambia'">
              <input type="radio" name="regla" value="nadie-cambia" [ngModel]="regla()" (ngModelChange)="regla.set($event)" />
              <span><strong>Nadie cambia</strong><small>Se crean los rangos que hagan falta y cada quien se acomoda en el suyo. Nadie sube ni baja.</small></span>
            </label>
          }
        </fieldset>
      </div>

      @if (datos(); as d) {
        <div class="cifras">
          <div class="cifra-bloque">
            <span class="antetitulo">Hoy se paga de la clave</span>
            <span class="valor">{{ d.resumen.costoClave | moneda }}</span>
            <small class="tenue">por quincena, a {{ d.resumen.conClave | numero }} de {{ d.resumen.personas | numero }} personas</small>
          </div>
          <div class="cifra-bloque">
            <span class="antetitulo">{{ d.estructura === 'niveles' ? 'Niveles' : 'Rangos' }}</span>
            @if (d.estructura === 'niveles') {
              <span class="valor">{{ d.resumen.nivelesHoy | numero }} → {{ d.resumen.niveles | numero }}</span>
              <small class="tenue">{{ d.resumen.rangos | numero }} casillas de nivel y rango (hoy se usan {{ d.resumen.rangosHoy | numero }}) · {{ d.resumen.deUno | numero }} con una sola persona</small>
            } @else {
              <span class="valor">{{ d.resumen.rangosHoy | numero }} → {{ d.resumen.rangos | numero }}</span>
            }
            @if (d.estructura === 'niveles') {} @else if (exacto()) {
              <small class="tenue">{{ deUno(d) | numero }} de esos rangos tendrían a una sola persona</small>
            } @else {
              <small class="tenue">para que nadie cambie ni un centavo harían falta {{ d.resumen.importesDistintos | numero }}</small>
            }
          </div>
          <div class="cifra-bloque">
            <span class="antetitulo">Costo extra por quincena</span>
            <span class="valor" [class.sube]="d.resumen.diferencia > 1">{{ d.resumen.diferencia | moneda }}</span>
            <small class="tenue">{{ porcentaje(d) }} % sobre lo que hoy se paga · {{ d.resumen.diferencia * anual | moneda }} al año</small>
          </div>
          <div class="cifra-bloque">
            <span class="antetitulo">Personas</span>
            <span class="valor">{{ d.resumen.suben | numero }} suben</span>
            <small class="tenue">{{ d.resumen.bajan | numero }} bajan · {{ d.resumen.personas - d.resumen.suben - d.resumen.bajan | numero }} quedan igual</small>
          </div>
        </div>

        <div class="cabeza-seccion resultado">
          <div>
            <strong>{{ d.estructura === 'niveles' ? 'Por nivel nuevo' : 'Por nivel' }} · {{ d.quincena }}</strong>
            <span class="tenue chico cuenta">Importes por quincena: tabulador más la clave.{{ exacto() || d.estructura === 'niveles' ? '' : ' Ajusta los rangos de un nivel con − y +.' }}</span>
          </div>
          <div class="acciones">
            @if (ajustados() && !exacto() && d.estructura !== 'niveles') {<button type="button" class="boton chico" (click)="porNivel.set({})">Quitar ajustes por nivel</button>}
            <button type="button" class="boton chico" (click)="excel()"><app-icono nombre="excel" [tamano]="15" />Excel con cada persona</button>
          </div>
        </div>

        <div class="tabla-marco">
          <table class="tabla">
            <thead>
              <tr><th>{{ d.estructura === 'niveles' ? 'Nivel nuevo' : 'Nivel' }}</th><th class="der">Personas</th>
                @if (d.estructura === 'niveles') {<th class="der">Vienen de los niveles</th><th class="der">Cobrarían entre</th><th class="centro">Rangos</th>}
                @else {<th class="der">Rangos hoy</th><th class="der">Importes distintos</th><th class="centro">Rangos propuestos</th>}<th class="der">Costo extra</th><th class="der">Suben</th><th class="der">Bajan</th><th></th></tr>
            </thead>
            <tbody>
              @for (n of d.niveles; track n.nivel) {
                <tr [class.abierto]="abierto() === n.nivel">
                  <td data-et="Nivel"><strong class="mono">{{ n.nivel }}</strong></td>
                  <td class="der cifra" data-et="Personas">{{ n.personas | numero }}</td>
                  @if (d.estructura === 'niveles') {
                    <td class="der cifra" data-et="Vienen de los niveles">{{ n.deNivel === n.aNivel ? n.deNivel : n.deNivel + ' a ' + n.aNivel }}{{ n.aparte ? ' · ' + n.aparte : '' }}</td>
                    <td class="der cifra" data-et="Cobrarían entre">{{ n.grupos[0].importe | moneda }} – {{ n.grupos[n.grupos.length - 1].importe | moneda }}</td>
                    <td class="centro cifra" data-et="Rangos">{{ n.rangos }}</td>
                  } @else {
                    <td class="der cifra" data-et="Rangos hoy">{{ n.rangosHoy }}</td>
                    <td class="der cifra" data-et="Importes distintos">{{ n.importesDistintos }}</td>
                    <td class="centro" data-et="Rangos propuestos">
                      <span class="paso" [class.propio]="!exacto() && porNivel()[n.nivel]">
                        <button type="button" [disabled]="exacto() || n.rangos <= 1" (click)="ajustar(n, -1)" [attr.aria-label]="'Un rango menos en el nivel ' + n.nivel">−</button>
                        <span class="mono">{{ n.rangos }}</span>
                        <button type="button" [disabled]="exacto() || n.rangos >= n.importesDistintos" (click)="ajustar(n, 1)" [attr.aria-label]="'Un rango más en el nivel ' + n.nivel">+</button>
                      </span>
                    </td>
                  }
                  <td class="der cifra" data-et="Costo extra" [class.sube]="n.diferencia > 1">{{ n.diferencia | moneda }}</td>
                  <td class="der cifra" data-et="Suben">{{ n.suben | numero }}</td>
                  <td class="der cifra" data-et="Bajan" [class.baja]="n.bajan > 0">{{ n.bajan | numero }}</td>
                  <td class="der"><button type="button" class="boton chico fantasma" (click)="abrir(n.nivel)">{{ abierto() === n.nivel ? 'Cerrar' : 'Ver rangos' }}</button></td>
                </tr>
                @if (abierto() === n.nivel) {
                  <tr class="detalle">
                    <td colspan="9">
                      <table class="tabla sin-tarjetas interna">
                        <thead><tr><th>Rango nuevo</th><th class="der">Personas</th><th class="der">Cobrarían</th><th class="der">Hoy cobran entre</th><th class="der">Costo extra</th><th class="der">Suben</th><th class="der">Bajan</th><th></th></tr></thead>
                        <tbody>
                          @for (g of n.grupos; track g.rango) {
                            <tr>
                              <td class="mono">{{ n.nivel }}-{{ g.rango }}</td>
                              <td class="der cifra">{{ g.personas | numero }}</td>
                              <td class="der cifra principal">{{ g.importe | moneda }}</td>
                              <td class="der cifra tenue">{{ g.minimoHoy | moneda }} – {{ g.maximoHoy | moneda }}</td>
                              <td class="der cifra">{{ g.diferencia | moneda }}</td>
                              <td class="der cifra">{{ g.suben | numero }}</td>
                              <td class="der cifra" [class.baja]="g.bajan > 0">{{ g.bajan | numero }}</td>
                              <td class="der"><button type="button" class="boton chico fantasma" (click)="grupo.set(grupo() === g.rango ? null : g.rango)">{{ grupo() === g.rango ? 'Ocultar' : 'Quiénes' }}</button></td>
                            </tr>
                            @if (grupo() === g.rango) {
                              <tr class="gente">
                                <td colspan="8">
                                  <ul>
                                    @for (p of personasDe(n.nivel, g.rango); track p.empleadoId) {
                                      <li>
                                        <a [routerLink]="['/empleados', p.empleadoId]">{{ p.nombre }}</a>
                                        <small class="tenue">{{ p.nomina ? p.nomina + ' · ' : '' }}{{ p.adscripcion }} · hoy {{ p.nivel }}-{{ p.rango }} · tabulador {{ p.tabulador | moneda }} + clave {{ p.clave | moneda }}</small>
                                        <span class="cifra">{{ p.hoy | moneda }} → {{ p.propuesto | moneda }}</span>
                                        <span class="cifra dif" [class.sube]="p.diferencia > 0" [class.baja]="p.diferencia < 0">{{ p.diferencia > 0 ? '+' : '' }}{{ p.diferencia | moneda }}</span>
                                      </li>
                                    }
                                  </ul>
                                </td>
                              </tr>
                            }
                          }
                        </tbody>
                      </table>
                    </td>
                  </tr>
                }
              }
            </tbody>
          </table>
        </div>
        <p class="nota"><app-icono nombre="info" [tamano]="16" />Se toma a quienes están activos y lo que cobraron de la clave en la quincena elegida. Si alguien cobró la quincena incompleta (alta, licencia), su importe sale más bajo de lo normal: conviene elegir una quincena sin movimientos raros.</p>
      } @else if (cargando()) {
        <p class="tenue cargando"><span class="giro"></span> Calculando…</p>
      } @else if (!elegidas().length) {
        <div class="vacio"><p class="titulo-chico">Elige la clave que desaparecería</p><p>Por ejemplo, la 017 Gratificación extraordinaria.</p></div>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .controles { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1.4fr) minmax(0, 0.8fr); gap: 14px; }
    .controles label { display: block; min-width: 0; }
    .controles .campo { width: 100%; }
    .elegidas { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0 0; padding: 0; list-style: none; }
    .clave { display: flex; align-items: center; gap: 10px; padding: 6px 6px 6px 10px; border: 1px solid var(--linea-fuerte); border-radius: var(--radio-chico); background: var(--superficie-2); font-size: 0.875rem; }
    .clave strong { font-weight: 500; }
    .num { padding: 1px 6px; border-radius: 6px; background: var(--verde-suave); color: var(--verde); font-family: var(--mono); font-size: 0.75rem; }
    .quitar { display: grid; place-items: center; width: 28px; height: 28px; border: 0; border-radius: 8px; background: none; color: var(--tenue); cursor: pointer; }
    .quitar:hover { background: var(--fondo-2); color: var(--acento); }
    .estructura { margin-bottom: 16px; }
    .estructura .etiqueta { display: block; }
    .estructura .ayuda { display: block; margin-top: 6px; }
    .selector { display: inline-flex; flex-wrap: wrap; overflow: hidden; border: 1px solid var(--linea-fuerte); border-radius: var(--radio); }
    .selector button { flex: 1 1 auto; padding: 8px 14px; border: 0; background: var(--superficie); color: var(--tinta); font: inherit; font-size: 0.875rem; cursor: pointer; }
    .selector button.activo { background: var(--acento-suave); color: var(--acento); font-weight: 600; }
    .casilla { display: flex; align-items: center; gap: 8px; margin-top: 14px; font-size: 0.875rem; cursor: pointer; }
    .casilla input { accent-color: var(--acento); }
    .corridas { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 14px; }
    .corridas .etiqueta { margin: 0 4px 0 0; }
    .reglas { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 16px 0 0; padding: 0; border: 0; }
    .reglas legend { margin-bottom: 6px; padding: 0; }
    .regla { display: flex; align-items: flex-start; gap: 10px; padding: 12px 14px; border: 1px solid var(--linea-fuerte); border-radius: var(--radio-chico); cursor: pointer; }
    .regla.activa { border-color: var(--acento); background: var(--acento-suave); }
    .regla input { margin-top: 3px; accent-color: var(--acento); }
    .regla strong { display: block; font-weight: 600; }
    .regla small { display: block; color: var(--apagado); }
    .cifras { margin-top: 16px; }
    .cifra-bloque small { display: block; margin-top: 4px; font-size: 0.75rem; }
    .cifra-bloque .valor { font-size: 1.25rem; }
    .sube { color: var(--ambar); }
    .baja { color: var(--rojo); }
    .resultado { flex-wrap: wrap; gap: 10px; margin: 18px 0 10px; }
    .cuenta { display: block; }
    .paso { display: inline-flex; align-items: center; gap: 2px; border: 1px solid var(--linea-fuerte); border-radius: 8px; }
    .paso.propio { border-color: var(--acento); }
    .paso span { min-width: 34px; text-align: center; }
    .paso button { width: 32px; height: 32px; border: 0; background: none; color: var(--tinta); font-size: 1rem; cursor: pointer; }
    .paso button:disabled { color: var(--tenue); cursor: default; }
    .paso button:not(:disabled):hover { color: var(--acento); }
    tr.abierto > td { background: var(--superficie-2); }
    tr.detalle > td { padding: 0 0 12px 24px; background: var(--superficie-2); }
    .interna { width: 100%; }
    tr.gente > td { padding: 0 12px 12px; }
    .gente ul { max-height: 320px; margin: 0; padding: 0; overflow: auto; list-style: none; border: 1px solid var(--linea); border-radius: var(--radio-chico); background: var(--superficie); }
    .gente li { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1.4fr) auto 110px; align-items: center; gap: 12px; padding: 7px 12px; border-bottom: 1px solid var(--linea); font-size: 0.8125rem; }
    .gente li:last-child { border-bottom: 0; }
    .gente a { color: var(--tinta); font-weight: 500; text-decoration: none; }
    .gente a:hover { color: var(--acento); text-decoration: underline; }
    .gente small { overflow-wrap: anywhere; }
    .dif { text-align: right; }
    .nota { margin-top: 12px; }
    .cargando { display: flex; align-items: center; gap: 8px; margin-top: 18px; }
    @media (max-width: 900px) {
      .controles { grid-template-columns: 1fr 1fr; }
      .reglas { grid-template-columns: 1fr; }
      .controles .grande { grid-column: 1 / -1; }
      tr.detalle > td { padding-left: 0; }
      .interna { display: block; overflow-x: auto; }
    }
    @media (max-width: 640px) {
      .controles, .reglas { grid-template-columns: 1fr; }
      .gente li { grid-template-columns: 1fr auto; }
      .gente small { grid-column: 1 / -1; grid-row: 2; }
    }
  `,
})
export class HomologacionPagina {
  private readonly api = inject(ApiService);
  private readonly avisos = inject(AvisosService);
  protected readonly contexto = inject(ContextoService);

  protected readonly anual = QUINCENAS_AL_ANIO;
  protected readonly periodos = signal<Periodo[]>([]);
  protected readonly periodoId = signal<number | null>(null);
  protected readonly ids = signal<number[]>([]);
  protected readonly regla = signal<Homologacion['regla']>('nadie-baja');
  /** Con "nadie cambia" los rangos no se eligen: salen los que hagan falta. */
  protected readonly exacto = computed(() => this.regla() === 'nadie-cambia');
  protected readonly rangos = signal(5);
  /** Otra estructura: los rangos por nivel son fijos y lo que crece es el número de niveles. */
  protected readonly estructura = signal<Homologacion['estructura']>('rangos');
  protected readonly porNiveles = computed(() => this.estructura() === 'niveles');
  protected readonly fijos = RANGOS_FIJOS;
  protected readonly nivelesNuevos = signal(50);
  /** Los diputados van en otra nómina; se pueden sumar a la misma corrida. */
  protected readonly conDiputados = signal(true);
  protected readonly hayDiputados = computed(
    () => this.contexto.tipoNomina() !== NOMINA_DIPUTADOS && (this.contexto.opciones()?.tiposNomina ?? []).some((t) => t.clave === NOMINA_DIPUTADOS),
  );
  protected readonly corridasNiveles = [32, 40, 50, 60];
  /** Rangos pedidos para un nivel en particular. */
  protected readonly porNivel = signal<Record<number, number>>({});
  protected readonly datos = signal<Homologacion | null>(null);
  protected readonly cargando = signal(false);
  protected readonly abierto = signal<number | null>(null);
  protected readonly grupo = signal<number | null>(null);
  private pedido = 0;
  private espera: ReturnType<typeof setTimeout> | null = null;

  protected readonly elegidas = computed(() =>
    this.ids().map((id) => this.contexto.conceptos().find((c) => c.id === id)).filter((c): c is ConceptoOpcion => !!c),
  );
  protected readonly disponibles = computed(() => this.contexto.conceptos().filter((c) => c.naturaleza === 'P' && !this.ids().includes(c.id)));
  protected readonly ajustados = computed(() => Object.keys(this.porNivel()).length > 0);

  constructor() {
    // Al cambiar de nómina cambian las quincenas y las claves: se empieza de nuevo.
    effect(() => {
      const tipo = this.contexto.tipoNomina();
      untracked(() => {
        this.datos.set(null);
        this.porNivel.set({});
        this.periodoId.set(null);
        this.api.periodos(tipo).subscribe((lista) => {
          this.periodos.set(lista);
          // La más reciente: es la que mejor refleja lo que hoy cobra cada quien.
          const reciente = [...lista].sort((x, y) => y.anio - x.anio || y.quincena - x.quincena)[0];
          this.periodoId.set(reciente?.id ?? null);
        });
      });
    });
    effect(() => {
      const conceptos = this.contexto.conceptos();
      untracked(() => {
        if (this.ids().some((id) => conceptos.some((c) => c.id === id))) return;
        const inicial = conceptos.find((c) => c.clave === CLAVE_INICIAL && c.naturaleza === 'P');
        this.ids.set(inicial ? [inicial.id] : []);
      });
    });
    effect(() => {
      const filtro = this.filtro();
      untracked(() => {
        if (this.espera) clearTimeout(this.espera);
        this.espera = setTimeout(() => this.simular(filtro), 200);
      });
    });
  }

  private filtro() {
    return {
      periodoId: this.periodoId() ?? undefined,
      conceptos: this.ids().join(','),
      regla: this.regla(),
      rangos: this.porNiveles() ? RANGOS_FIJOS : this.rangos(),
      niveles: this.porNiveles() ? '' : Object.entries(this.porNivel()).map(([n, r]) => `${n}:${r}`).join(','),
      estructura: this.estructura(),
      tambien: this.conDiputados() && this.hayDiputados() ? NOMINA_DIPUTADOS : undefined,
      nivelesNuevos: this.porNiveles() ? this.nivelesNuevos() : undefined,
    };
  }

  protected readonly corridas = [5, 10, 20];

  /** Corrida lista: tantos rangos en todos los niveles, subiendo a cada quien al tope de su rango. */
  protected correr(n: number): void {
    this.regla.set('nadie-baja');
    this.rangos.set(n);
    this.porNivel.set({});
  }

  protected enCorrida(n: number): boolean {
    return this.regla() === 'nadie-baja' && this.rangos() === n && !this.ajustados();
  }

  protected usarNiveles(): void {
    // "Nadie cambia" no aplica aquí: harían falta cientos de niveles.
    if (this.regla() === 'nadie-cambia') this.regla.set('nadie-baja');
    this.estructura.set('niveles');
  }

  protected correrNiveles(n: number): void {
    this.regla.set('nadie-baja');
    this.nivelesNuevos.set(n);
  }

  protected enCorridaNiveles(n: number): boolean {
    return this.regla() === 'nadie-baja' && this.nivelesNuevos() === n;
  }

  protected cambiarNiveles(valor: number | null): void {
    const n = Math.floor(Number(valor));
    if (n >= 1 && n <= 200) this.nivelesNuevos.set(n);
  }

  protected cambiarRangos(valor: number | null): void {
    const n = Math.floor(Number(valor));
    if (n >= 1 && n <= 60) {
      this.rangos.set(n);
      this.porNivel.set({});
    }
  }

  protected ajustar(nivel: NivelHomologado, paso: number): void {
    const nuevo = Math.max(1, Math.min(nivel.importesDistintos, nivel.rangos + paso));
    this.porNivel.update((m) => ({ ...m, [nivel.nivel]: nuevo }));
  }

  protected abrir(nivel: number): void {
    this.abierto.set(this.abierto() === nivel ? null : nivel);
    this.grupo.set(null);
  }

  protected personasDe(nivel: number, rango: number) {
    return (this.datos()?.personas ?? []).filter((p) => p.nivelNuevo === nivel && p.rangoNuevo === rango).sort((a, b) => a.hoy - b.hoy);
  }

  protected deUno(d: Homologacion): number {
    return d.niveles.reduce((s, n) => s + n.grupos.filter((g) => g.personas === 1).length, 0);
  }

  protected porcentaje(d: Homologacion): string {
    return d.resumen.costoHoy ? ((d.resumen.diferencia / d.resumen.costoHoy) * 100).toFixed(1) : '0.0';
  }

  protected elegida(id: number | null, buscador: BuscarClave): void {
    if (id === null) return;
    if (!this.ids().includes(id)) this.ids.update((l) => [...l, id]);
    buscador.valor.set(null);
  }

  protected quitar(id: number): void {
    this.ids.update((l) => l.filter((x) => x !== id));
  }

  protected excel(): void {
    this.api.archivo('homologacion/excel', this.filtro()).subscribe({
      next: (b) => guardarArchivo(b, 'homologacion-de-rangos.xlsx'),
      error: (e) => this.avisos.error(mensajeDeError(e)),
    });
  }

  private simular(filtro: ReturnType<HomologacionPagina['filtro']>): void {
    const pedido = ++this.pedido;
    if (!filtro.periodoId || !filtro.conceptos) {
      this.datos.set(null);
      this.cargando.set(false);
      return;
    }
    this.cargando.set(true);
    this.api.homologacion(filtro).subscribe({
      next: (d) => {
        if (pedido !== this.pedido) return;
        this.datos.set(d);
        this.cargando.set(false);
      },
      error: (e) => {
        if (pedido !== this.pedido) return;
        this.cargando.set(false);
        this.avisos.error(mensajeDeError(e));
      },
    });
  }
}
