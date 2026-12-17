import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { concatMap, from, map } from 'rxjs';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService, mensajeDeError } from '../../core/services/api.service';
import { AuthService } from '../../core/services/auth.service';
import { AvisosService } from '../../core/services/avisos.service';
import { ContextoService } from '../../core/services/contexto.service';
import { guardarArchivo } from '../../core/services/descarga';
import type { ConfigDisparos, Disparos, DondeDescuento, LineaDisparo, MarcaDisparo, PruebaDisparos } from '../../core/services/modelos';
import { FORMATO } from '../../shared/formato';
import { Icono } from '../../shared/icono/icono';

const POR_PAGINA = 50;

/**
 * La quincena en dos disparos: por clave se elige en cuál va y, por separado, si grava ISR, si va en
 * el XML y si cotiza al ISSEMYM. Se prueba con toda la nómina antes de guardarlo. Probar no guarda nada.
 */
@Component({
  selector: 'app-disparos',
  imports: [FormsModule, RouterLink, Icono, ...FORMATO],
  template: `
    <div class="pagina">
      <header class="encabezado">
        <div>
          <p class="antetitulo">Quincena · {{ contexto.nombreNomina() }}</p>
          <h1 class="titulo">Dos disparos</h1>
          <p class="apagado">Elige qué claves se pagan aparte y cómo se tratan. Probar no guarda nada.</p>
        </div>
      </header>

      @if (datos(); as d) {
        <div class="tarjeta con-relleno controles">
          <label>
            <span class="etiqueta">Quincena</span>
            <select class="campo" [ngModel]="d.periodoId" (ngModelChange)="cargar($event)">
              @for (p of d.periodos; track p.id) {<option [ngValue]="p.id" [disabled]="!p.conCapturas">Q{{ p.quincena }} de {{ p.anio }}{{ p.estado === 'cerrado' ? ' · cerrada' : '' }}{{ p.conCapturas ? '' : ' · sin capturas' }}</option>}
            </select>
          </label>
          <label>
            <span class="etiqueta">Es mando desde el nivel</span>
            <input class="campo cifra" type="number" min="1" max="999" [ngModel]="nivelMando()" (ngModelChange)="nivelMando.set(+$event); cambio()" />
          </label>
          <label class="casilla"><input type="checkbox" [ngModel]="mandosTodo()" (ngModelChange)="mandosTodo.set($event); cambio()" />A los mandos todo se les timbra y todo grava</label>
        </div>
        <p class="nota">
          <app-icono nombre="info" [tamano]="16" />
          <span>En el primero van las claves del tabulador (001, 011, 012 y 017) y en el segundo lo demás. A los mandos se les paga todo en uno. El disparo no cambia los impuestos: eso lo deciden las otras tres casillas.
          @if (d.guardado; as g) {<strong> Guardado por {{ g.usuario }} el {{ g.fecha | fecha: true }}.</strong>}
          @else if (d.copiadoDe) { Propuesta con lo de la Q{{ d.copiadoDe }}; aún no está guardada en esta.}</span>
        </p>

        <div class="barra-filtros">
          <input class="campo buscar" type="search" placeholder="Buscar clave" aria-label="Buscar clave" [ngModel]="q()" (ngModelChange)="q.set($event)" />
          <label class="casilla"><input type="checkbox" [ngModel]="todas()" (ngModelChange)="todas.set($event)" />Ver también las que nadie cobró</label>
          <span class="hueco"></span>
          @if (cambiadas().length || hayDescuentos()) {<button type="button" class="boton chico fantasma" (click)="limpiar()">Volver a lo normal</button>}
        </div>
        <div class="tabla-marco">
          <table class="tabla">
            <thead><tr><th>Clave</th><th class="der">Personas</th><th class="der">Importe</th><th>Disparo</th><th class="cen">Causa ISR</th><th class="cen">Va en el XML</th><th class="cen">Cotiza ISSEMYM</th></tr></thead>
            <tbody>
              @for (c of claves(); track c.clave) {
                @let m = marca(c.clave);
                <tr [class.cambiada]="marcas()[c.clave]">
                  <td data-et="Clave"><span class="principal">{{ c.clave.toString().padStart(3, '0') }} {{ c.descripcion }}</span></td>
                  <td class="der cifra" data-et="Personas">{{ c.personas | numero }}</td>
                  <td class="der cifra" data-et="Importe">{{ c.total | moneda }}</td>
                  <td data-et="Disparo">
                    <div class="selector" role="group" [attr.aria-label]="'Disparo de la clave ' + c.clave">
                      <button type="button" [class.activo]="!m.segundo" [attr.aria-pressed]="!m.segundo" (click)="poner(c.clave, { segundo: false })">1º</button>
                      <button type="button" [class.activo]="m.segundo" [attr.aria-pressed]="m.segundo" (click)="poner(c.clave, { segundo: true })">2º</button>
                    </div>
                  </td>
                  <td class="cen" data-et="Causa ISR"><input type="checkbox" [attr.aria-label]="'La ' + c.clave + ' causa ISR'" [ngModel]="m.grava" (ngModelChange)="poner(c.clave, { grava: $event })" /></td>
                  <td class="cen" data-et="Va en el XML"><input type="checkbox" [attr.aria-label]="'La ' + c.clave + ' va en el XML'" [ngModel]="m.timbra" (ngModelChange)="poner(c.clave, { timbra: $event })" /></td>
                  <td class="cen" data-et="Cotiza ISSEMYM"><input type="checkbox" [attr.aria-label]="'La ' + c.clave + ' cotiza al ISSEMYM'" [ngModel]="m.cotiza" (ngModelChange)="poner(c.clave, { cotiza: $event })" /></td>
                </tr>
              } @empty {<tr><td colspan="7" class="tenue">Ninguna clave con esa búsqueda.</td></tr>}
            </tbody>
          </table>
        </div>

        <h2 class="titulo-chico sub-titulo">Descuentos</h2>
        <p class="apagado chico">Aquí eliges de cuál de los dos depósitos sale cada descuento. <strong>Parte en cada uno</strong> quiere decir que el descuento no cambia, pero se cobra un pedazo en el primero y otro en el segundo: las cuotas, según lo que cotiza en cada uno; la pensión, según lo que queda en cada uno después de ISR y cuotas. En la ficha de cada empleado, en Percepciones y deducciones, se ve con sus números.</p>
        <label class="otros">
          <span class="etiqueta">Número de la clave "Otros"</span>
          <input class="campo cifra" type="number" min="500" max="999" [disabled]="!esAdmin()" [ngModel]="claveOtros()" (ngModelChange)="claveOtros.set(+$event); cambio()" />
          <small class="tenue">{{ esAdmin() ? 'Con ese número salen juntas en el comprobante y en el XML. No puede ser una clave que ya exista.' : 'Lo cambia un administrador.' }}</small>
        </label>
        <div class="tabla-marco">
          <table class="tabla">
            <thead><tr><th>Clave</th><th class="der">Personas</th><th class="der">Importe</th><th>Se cobra en</th><th class="cen">Juntar en "Otros"</th></tr></thead>
            <tbody>
              @for (c of descuentos(); track c.clave) {
                <tr [class.cambiada]="deducciones()[c.clave]">
                  <td data-et="Clave"><span class="principal">{{ c.clave.toString().padStart(3, '0') }} {{ c.descripcion }}</span></td>
                  <td class="der cifra" data-et="Personas">{{ c.personas | numero }}</td>
                  <td class="der cifra" data-et="Importe">{{ c.total | moneda }}</td>
                  <td data-et="Se cobra en">
                    <div class="selector" role="group" [attr.aria-label]="'Dónde se cobra la clave ' + c.clave">
                      @for (o of opciones; track o.valor) {<button type="button" [class.activo]="donde(c) === o.valor" [attr.aria-pressed]="donde(c) === o.valor" (click)="ponerDescuento(c, o.valor)">{{ o.titulo }}</button>}
                    </div>
                  </td>
                  <td class="cen" data-et="Juntar en Otros"><input type="checkbox" [attr.aria-label]="'Juntar la ' + c.clave + ' en Otros'" [ngModel]="agrupar().includes(c.clave)" (ngModelChange)="juntar(c.clave, $event)" /></td>
                </tr>
              } @empty {<tr><td colspan="5" class="tenue">Ningún descuento con esa búsqueda.</td></tr>}
            </tbody>
          </table>
        </div>

        @if (sinRespaldo().length) {
          <p class="nota ambar"><app-icono nombre="alerta" [tamano]="16" />
            <span><strong>{{ lista(sinRespaldo()) }}</strong> {{ sinRespaldo().length === 1 ? 'quedaría' : 'quedarían' }} sin ISR aunque el catálogo dice que grava, o fuera del XML. Es sueldo pagado: si no hay una exención que lo respalde, el ISR no retenido lo responde la institución. El área fiscal debe autorizarlo por escrito.</span></p>
        }
        <div class="acciones principales">
          <button type="button" class="boton primario" [disabled]="probando() || !puede()" (click)="probar()">{{ probando() ? 'Calculando…' : 'Probar con toda la nómina' }}</button>
          @if (siguiente(); as s) {<label class="casilla"><input type="checkbox" [ngModel]="comoSiguiente()" (ngModelChange)="comoSiguiente.set($event); cambio()" />Como si fuera la Q{{ s.quincena }}</label>}
          <button type="button" class="boton" [disabled]="comparando() || !puede()" (click)="compararAnio()">{{ comparando() ? 'Comparando… ' + anio().length + ' de ' + delAnio().length : 'Comparar todo ' + anioElegido() + ' con lo pagado' }}</button>
        </div>

        @if (anio().length) {
          <h2 class="titulo-chico sub-titulo">Todo {{ anioElegido() }} en dos disparos</h2>
          <p class="apagado chico">Cada quincena calculada aquí con estos dos disparos, junto a lo que pagó el sistema anterior. No guarda nada.</p>
          <div class="tabla-marco">
            <table class="tabla">
              <thead><tr><th>Quincena</th><th class="der">Pagó el sistema anterior</th><th class="der">Primer disparo</th><th class="der">Segundo disparo</th><th class="der">Total aquí</th><th class="der">Diferencia</th><th class="der">Cobran igual</th><th class="der">Cobran distinto</th></tr></thead>
              <tbody>
                @for (f of anio(); track f.periodoId) {
                  <tr>
                    <td data-et="Quincena"><button type="button" class="persona" (click)="verQuincena(f.periodoId)">Q{{ f.quincena }}</button></td>
                    <td class="der cifra" data-et="Pagó el sistema anterior">{{ f.pagado | moneda }}</td>
                    <td class="der cifra" data-et="Primer disparo">{{ f.primero | moneda }}</td><td class="der cifra" data-et="Segundo disparo">{{ f.segundo | moneda }}</td>
                    <td class="der cifra principal" data-et="Total aquí">{{ f.neto | moneda }}</td>
                    <td class="der cifra" data-et="Diferencia" [class.negativo]="f.diferencia !== 0">{{ f.diferencia | moneda }}</td>
                    <td class="der cifra" data-et="Cobran igual">{{ f.iguales | numero }}</td><td class="der cifra" data-et="Cobran distinto">{{ f.distintas | numero }}</td>
                  </tr>
                }
                @if (!comparando()) {
                  @let t = totalAnio();
                  <tr class="suma">
                    <td data-et="Quincena">Total</td><td class="der cifra" data-et="Pagó el sistema anterior">{{ t.pagado | moneda }}</td>
                    <td class="der cifra" data-et="Primer disparo">{{ t.primero | moneda }}</td><td class="der cifra" data-et="Segundo disparo">{{ t.segundo | moneda }}</td>
                    <td class="der cifra" data-et="Total aquí">{{ t.neto | moneda }}</td><td class="der cifra" data-et="Diferencia">{{ t.diferencia | moneda }}</td>
                    <td class="der cifra" data-et="Cobran igual">{{ t.iguales | numero }}</td><td class="der cifra" data-et="Cobran distinto">{{ t.distintas | numero }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <p class="apagado chico seguir">Da clic en una quincena para ver, persona por persona, quién cobra distinto y por qué.</p>
        }

        @if (prueba(); as r) {
          <div class="cifras">
            <div class="cifra-bloque"><span class="antetitulo">Primer disparo</span><span class="valor">{{ r.pagos.primero | moneda }}</span><small class="tenue">{{ r.con.personas | numero }} personas</small></div>
            <div class="cifra-bloque"><span class="antetitulo">Segundo disparo</span><span class="valor">{{ r.pagos.segundo | moneda }}</span><small class="tenue">{{ r.pagos.conSegundo | numero }} personas</small></div>
            <div class="cifra-bloque"><span class="antetitulo">Neto total</span><span class="valor total">{{ r.con.neto | moneda }}</span><small class="tenue">{{ r.pagos.mandos | numero }} mandos · {{ r.pagos.operativos | numero }} operativos</small></div>
            @if (r.anterior.hay) {<div class="cifra-bloque"><span class="antetitulo">Pagó el sistema anterior</span><span class="valor">{{ r.anterior.total | moneda }}</span><small class="tenue">{{ r.anterior.iguales | numero }} cobran igual · {{ r.anterior.distintas | numero }} distinto</small></div>}
          </div>
          <div class="tabla-marco comparar">
            <table class="tabla">
              <thead><tr><th>Q{{ r.quincena.quincena }}{{ r.capturasDe.quincena !== r.quincena.quincena ? ' con lo capturado en la Q' + r.capturasDe.quincena : '' }}</th><th class="der">Como hoy</th><th class="der">Con esto</th><th class="der">Cambia</th></tr></thead>
              <tbody>
                @for (f of filas; track f.campo) {
                  <tr><td data-et="Concepto">{{ f.titulo }}</td><td class="der cifra" data-et="Como hoy">{{ r.hoy[f.campo] | moneda }}</td><td class="der cifra" data-et="Con esto">{{ r.con[f.campo] | moneda }}</td><td class="der cifra principal" data-et="Cambia">{{ r.con[f.campo] - r.hoy[f.campo] | moneda }}</td></tr>
                }
                <tr><td data-et="Concepto">Depositado que no ampara el XML</td><td class="der cifra" data-et="Como hoy">{{ r.hoy.neto - r.hoy.xml | moneda }}</td><td class="der cifra" data-et="Con esto">{{ r.con.neto - r.con.xml | moneda }}</td><td class="der cifra principal" data-et="Cambia">{{ r.con.neto - r.con.xml - r.hoy.neto + r.hoy.xml | moneda }}</td></tr>
              </tbody>
            </table>
          </div>
          @if (r.pagos.enUno || r.pagos.movidos || r.pagos.negativos) {
            <p class="nota ambar"><app-icono nombre="alerta" [tamano]="16" /><span>
              @if (r.pagos.movidos) {A {{ r.pagos.movidos | numero }} personas les cambian descuentos de disparo porque en uno no alcanza. }
              @if (r.pagos.enUno) {A {{ r.pagos.enUno | numero }} se les paga en uno porque no alcanza para dos. }
              @if (r.pagos.negativos) {{{ r.pagos.negativos | numero }} quedan con neto negativo o en cero.}
            </span></p>
          }

          <section class="tarjeta con-relleno guardar">
            @if (!d.disponible) {
              <div><strong>Todavía no se puede guardar</strong><p class="apagado">Falta aplicar la actualización de la base. Mientras tanto puedes probar.</p></div>
            } @else if (!d.abierta) {
              <div><strong>La Q{{ r.capturasDe.quincena }} ya está cerrada</strong><p class="apagado">Solo se puede probar con ella. Para usarlo, elige arriba una quincena abierta.</p></div>
            } @else if (!esAdmin()) {
              <div><strong>Lo guarda un administrador</strong></div>
            } @else {
              <div>
                <strong>Usar en la Q{{ r.capturasDe.quincena }}</strong>
                <p class="apagado">Vale desde el siguiente cálculo de esa quincena. Queda en la bitácora quién lo guardó.</p>
                @if (sinRespaldo().length) {<input class="campo" maxlength="300" placeholder="Oficio o criterio fiscal que lo respalda (obligatorio)" aria-label="Oficio o criterio fiscal" [ngModel]="sustento()" (ngModelChange)="sustento.set($event)" />}
              </div>
              <div class="acciones">
                @if (d.guardado) {<button type="button" class="boton fantasma" [disabled]="guardando()" (click)="guardar(true)">Quitar y pagar en uno</button>}
                <button type="button" class="boton primario" [disabled]="guardando() || (sinRespaldo().length > 0 && !sustento().trim())" (click)="guardar()">Guardar en la quincena</button>
              </div>
            }
          </section>
          @if (d.guardado && d.abierta) {<p class="apagado chico seguir">Ya guardado, calcula la nómina en <a routerLink="/proceso">Proceso de nómina</a>; en el paso Pago bajas un archivo por disparo.</p>}

          <div class="barra-filtros">
            <input class="campo buscar" type="search" placeholder="Buscar persona" aria-label="Buscar persona" [ngModel]="persona()" (ngModelChange)="persona.set($event); pagina.set(0)" />
            <label class="casilla"><input type="checkbox" [ngModel]="conAvisos()" (ngModelChange)="conAvisos.set($event); pagina.set(0)" />Solo con avisos</label>
            <span class="hueco"></span>
            <button type="button" class="boton chico" [disabled]="bajando()" (click)="excel()"><app-icono nombre="excel" [tamano]="15" />Excel</button>
          </div>
          <div class="tabla-marco">
            <table class="tabla">
              <thead><tr><th>Servidor público</th><th class="der">Primer disparo</th><th class="der">Segundo disparo</th><th class="der">Neto</th><th class="der">Pagó el sistema anterior</th><th class="der">Neto como hoy</th><th class="der">ISR</th><th class="der">ISR como hoy</th></tr></thead>
              <tbody>
                @for (p of visibles(); track p.empleadoId) {
                  <tr>
                    <td data-et="Servidor público"><button type="button" class="persona" [attr.aria-expanded]="abierta() === p.empleadoId" (click)="abrir(p.empleadoId)">{{ p.nombre }}</button><span class="sub">{{ p.nivel }}-{{ p.rango }} · {{ p.mando ? 'mando' : 'operativo' }}</span>@for (a of p.avisos; track a) {<span class="aviso">{{ a }}</span>}</td>
                    <td class="der cifra" data-et="Primer disparo">{{ p.primero | moneda }}</td><td class="der cifra" data-et="Segundo disparo">{{ p.segundo | moneda }}</td>
                    <td class="der cifra principal" data-et="Neto">{{ p.neto | moneda }}</td><td class="der cifra" data-et="Pagó el sistema anterior">@if (p.pagado !== null) {{{ p.pagado | moneda }}} @else {<span class="tenue">—</span>}</td><td class="der cifra" data-et="Neto como hoy">{{ p.netoHoy | moneda }}</td>
                    <td class="der cifra" data-et="ISR">{{ p.isr | moneda }}</td><td class="der cifra" data-et="ISR como hoy">{{ p.isrHoy | moneda }}</td>
                  </tr>
                  @if (abierta() === p.empleadoId) {
                    <tr class="detalle"><td colspan="8">
                      @if (comprobantes(); as x) {
                        <div class="recibos">
                          @for (lineas of x; track $index) {
                            @if (lineas.length) {
                              <section>
                                <h3>{{ $first ? 'Primer disparo' : 'Segundo disparo' }}</h3>
                                @for (l of lineas; track $index) {
                                  <div class="renglon" [class.corte]="l.naturaleza === 'D' && lineas[$index - 1]?.naturaleza === 'P'"><span class="mono tenue">{{ l.clave.toString().padStart(3, '0') }}</span><span>{{ l.descripcion }}{{ l.incluye ? ' (' + lista(l.incluye) + ')' : '' }}</span><span class="cifra" [class.negativo]="l.naturaleza === 'D'">{{ l.naturaleza === 'D' ? '-' : '' }}{{ l.importe | moneda }}</span></div>
                                }
                                <div class="renglon neto"><span></span><span>Neto a pagar</span><span class="cifra">{{ netoDe(lineas) | moneda }}</span></div>
                              </section>
                            }
                          }
                        </div>
                      } @else {<span class="tenue">Calculando…</span>}
                    </td></tr>
                  }
                } @empty {<tr><td colspan="8" class="tenue">Nadie con estos filtros.</td></tr>}
              </tbody>
            </table>
          </div>
          @if (paginas() > 1) {
            <div class="paginacion"><span>{{ filtradas().length | numero }} personas · página {{ pagina() + 1 }} de {{ paginas() }}</span>
              <div class="acciones"><button type="button" class="boton chico" [disabled]="!pagina()" (click)="pagina.set(pagina() - 1)">Anterior</button><button type="button" class="boton chico" [disabled]="pagina() + 1 >= paginas()" (click)="pagina.set(pagina() + 1)">Siguiente</button></div></div>
          }
        }
      } @else if (error()) {
        <div class="tarjeta vacio"><p class="titulo-chico">No se pudo abrir</p><p>{{ error() }}</p></div>
      } @else {<p class="tenue">Cargando…</p>}
    </div>
  `,
  styles: `
    :host { display: block; }
    .controles { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 16px; }
    .controles .etiqueta { display: block; margin-bottom: 6px; }
    .controles .casilla { padding-bottom: 10px; }
    .nota { margin-top: 14px; }
    .barra-filtros { margin-top: 18px; }
    .hueco { flex: 1; }
    .cen { text-align: center; }
    .cambiada td { background: var(--fondo-2); }
    .selector { display: inline-flex; padding: 3px; border: 1px solid var(--linea-fuerte); border-radius: var(--radio-chico); background: var(--fondo-2); }
    .selector button { padding: 4px 12px; border: 0; border-radius: calc(var(--radio-chico) - 2px); background: transparent; color: var(--apagado); font: inherit; font-size: .8125rem; cursor: pointer; }
    .selector button.activo { background: var(--superficie); color: var(--tinta); font-weight: 600; box-shadow: 0 0 0 1px var(--linea); }
    .acciones { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
    .sub-titulo { margin: 24px 0 2px; }
    .sub-titulo + p { margin-bottom: 10px; }
    .otros { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 12px; }
    .otros .campo { width: 96px; }
    .otros small { flex: 1 1 240px; font-size: .75rem; }
    .suma td { border-top: 1px solid var(--linea-fuerte); font-weight: 600; }
    .persona { padding: 0; border: 0; background: none; color: var(--tinta); font: inherit; font-weight: 600; text-align: left; cursor: pointer; }
    .persona:hover { color: var(--acento); text-decoration: underline; }
    .recibos { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr)); gap: 20px; padding: 6px 0; }
    .recibos h3 { margin: 0 0 8px; font-size: .875rem; }
    .renglon { display: grid; grid-template-columns: 34px 1fr auto; gap: 8px; padding: 3px 0; font-size: .8125rem; white-space: normal; }
    .renglon.corte { margin-top: 6px; padding-top: 8px; border-top: 1px solid var(--linea); }
    .renglon.neto { margin-top: 6px; padding-top: 8px; border-top: 1px solid var(--linea-fuerte); font-weight: 600; }
    .renglon.neto .cifra { color: var(--verde); }
    .principales { margin: 18px 0; }
    .cifra-bloque .valor { font-size: 1.25rem; }
    .cifra-bloque .total { color: var(--verde); }
    .cifra-bloque small { display: block; margin-top: 4px; font-size: .75rem; }
    .comparar { margin-top: 16px; }
    .guardar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 14px; margin-top: 16px; }
    .guardar > div:first-child { flex: 1 1 320px; }
    .guardar p { margin: 4px 0 0; font-size: .875rem; }
    .guardar .campo { margin-top: 10px; }
    .seguir { margin-top: 10px; }
    .aviso { display: block; max-width: 46ch; margin-top: 3px; color: var(--ambar); font-size: .75rem; white-space: normal; }
    @media (max-width: 760px) { .cen { text-align: inherit; } }
  `,
})
export class DisparosPagina {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly avisos = inject(AvisosService);
  protected readonly contexto = inject(ContextoService);

  protected readonly filas: { campo: 'percepciones' | 'isr' | 'issemym' | 'descuentos' | 'neto' | 'xml'; titulo: string }[] = [
    { campo: 'percepciones', titulo: 'Percepciones' },
    { campo: 'isr', titulo: 'ISR retenido' },
    { campo: 'issemym', titulo: 'ISSEMYM y SCI' },
    { campo: 'descuentos', titulo: 'Otros descuentos' },
    { campo: 'neto', titulo: 'Neto que se deposita' },
    { campo: 'xml', titulo: 'Neto que dice el XML' },
  ];

  protected readonly datos = signal<Disparos | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly nivelMando = signal(24);
  protected readonly mandosTodo = signal(true);
  /** Solo las claves que cambian respecto al catálogo. */
  protected readonly marcas = signal<Record<string, MarcaDisparo>>({});
  protected readonly deducciones = signal<Record<string, DondeDescuento>>({});
  protected readonly agrupar = signal<number[]>([]);
  protected readonly claveOtros = signal(600);
  /** Una fila por quincena del año, contra lo que pagó el sistema anterior. */
  protected readonly anio = signal<FilaAnio[]>([]);
  protected readonly comparando = signal(false);
  protected readonly opciones: { valor: DondeDescuento; titulo: string }[] = [{ valor: 1, titulo: '1º' }, { valor: 2, titulo: '2º' }, { valor: 'repartir', titulo: 'Parte en cada uno' }];
  /** La persona con sus dos comprobantes a la vista. */
  protected readonly abierta = signal<number | null>(null);
  protected readonly comprobantes = signal<[LineaDisparo[], LineaDisparo[]] | null>(null);
  protected readonly prueba = signal<PruebaDisparos | null>(null);
  protected readonly comoSiguiente = signal(false);
  protected readonly sustento = signal('');
  protected readonly probando = signal(false);
  protected readonly guardando = signal(false);
  protected readonly bajando = signal(false);
  protected readonly q = signal('');
  protected readonly todas = signal(false);
  protected readonly persona = signal('');
  protected readonly conAvisos = signal(false);
  protected readonly pagina = signal(0);
  private turno = 0;

  protected readonly puede = computed(() => !!this.auth.currentUser()?.capacidades.calcular);
  protected readonly esAdmin = computed(() => !!this.auth.currentUser()?.capacidades.administrar);
  private readonly catalogo = computed(() => new Map((this.datos()?.claves ?? []).map((c) => [c.clave, c])));
  protected readonly cambiadas = computed(() => Object.keys(this.marcas()));
  protected readonly claves = computed(() => {
    const q = sinAcentos(this.q().trim());
    return (this.datos()?.claves ?? []).filter(
      (c) => (this.todas() || q || c.personas > 0 || this.marcas()[c.clave]) && (!q || sinAcentos(`${String(c.clave).padStart(3, '0')} ${c.descripcion}`).includes(q)),
    );
  });
  protected readonly descuentos = computed(() => {
    const q = sinAcentos(this.q().trim());
    return (this.datos()?.descuentos ?? []).filter(
      (c) => (this.todas() || q || c.personas > 0 || this.deducciones()[c.clave]) && (!q || sinAcentos(`${String(c.clave).padStart(3, '0')} ${c.descripcion}`).includes(q)),
    );
  });
  protected readonly anioElegido = computed(() => {
    const d = this.datos();
    return d?.periodos.find((p) => p.id === d.periodoId)?.anio ?? 0;
  });
  protected readonly delAnio = computed(() =>
    (this.datos()?.periodos ?? []).filter((p) => p.anio === this.anioElegido() && p.conCapturas).sort((a, b) => a.quincena - b.quincena),
  );
  protected readonly totalAnio = computed(() => {
    const t = { pagado: 0, primero: 0, segundo: 0, neto: 0, diferencia: 0, iguales: 0, distintas: 0 };
    for (const f of this.anio()) for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] = Math.round((t[k] + f[k]) * 100) / 100;
    return t;
  });
  protected readonly hayDescuentos = computed(() => Object.keys(this.deducciones()).length > 0);
  /** Las que dejarían de gravar (y el catálogo dice que gravan) o de ir en el XML. */
  protected readonly sinRespaldo = computed(() =>
    Object.entries(this.marcas()).filter(([c, m]) => (this.catalogo().get(Number(c))?.catalogo.grava && !m.grava) || !m.timbra).map(([c]) => Number(c)),
  );
  /** La quincena que sigue a la elegida, si todavía no existe: se puede probar con estas capturas. */
  protected readonly siguiente = computed(() => {
    const d = this.datos();
    const p = d?.periodos.find((x) => x.id === d.periodoId);
    if (!d || !p) return null;
    const s = p.quincena === 24 ? { anio: p.anio + 1, quincena: 1 } : { anio: p.anio, quincena: p.quincena + 1 };
    return d.periodos.some((x) => x.anio === s.anio && x.quincena === s.quincena) ? null : s;
  });
  protected readonly filtradas = computed(() => {
    const q = sinAcentos(this.persona().trim());
    return (this.prueba()?.personas ?? []).filter((p) => (!q || sinAcentos(p.nombre).includes(q)) && (!this.conAvisos() || p.avisos.length > 0));
  });
  protected readonly paginas = computed(() => Math.max(1, Math.ceil(this.filtradas().length / POR_PAGINA)));
  protected readonly visibles = computed(() => this.filtradas().slice(this.pagina() * POR_PAGINA, (this.pagina() + 1) * POR_PAGINA));

  constructor() {
    effect(() => {
      this.contexto.tipoNomina();
      untracked(() => this.cargar());
    });
  }

  protected cargar(periodoId?: number): void {
    const turno = ++this.turno;
    if (!periodoId) this.datos.set(null);
    this.error.set(null);
    this.api.disparos(this.contexto.tipoNomina(), periodoId).subscribe({
      next: (d) => turno === this.turno && this.recibir(d),
      error: (e) => turno === this.turno && this.error.set(mensajeDeError(e)),
    });
  }

  private recibir(d: Disparos): void {
    this.datos.set(d);
    this.nivelMando.set(d.config.nivelMando);
    this.mandosTodo.set(d.config.mandosTodo);
    this.marcas.set({ ...d.config.claves });
    this.deducciones.set({ ...d.config.deducciones });
    this.agrupar.set([...d.agrupadas]);
    this.claveOtros.set(d.claveOtros);
    this.anio.set([]);
    this.sustento.set(d.guardado?.sustento ?? '');
    this.comoSiguiente.set(false);
    this.prueba.set(null);
  }

  protected marca(clave: number): MarcaDisparo {
    return this.marcas()[clave] ?? this.catalogo().get(clave)!.catalogo;
  }

  protected poner(clave: number, cambio: Partial<MarcaDisparo>): void {
    const nueva = { ...this.marca(clave), ...cambio };
    const base = this.catalogo().get(clave)!.catalogo;
    const { [clave]: _, ...resto } = this.marcas();
    const igual = (['segundo', 'grava', 'timbra', 'cotiza'] as const).every((k) => nueva[k] === base[k]);
    this.marcas.set(igual ? resto : { ...resto, [clave]: nueva });
    this.cambio();
  }

  protected donde(c: Disparos['descuentos'][number]): DondeDescuento {
    return this.deducciones()[c.clave] ?? c.omision;
  }

  protected ponerDescuento(c: Disparos['descuentos'][number], valor: DondeDescuento): void {
    const { [c.clave]: _, ...resto } = this.deducciones();
    this.deducciones.set(valor === c.omision ? resto : { ...resto, [c.clave]: valor });
    this.cambio();
  }

  protected juntar(clave: number, si: boolean): void {
    this.agrupar.set(si ? [...this.agrupar(), clave] : this.agrupar().filter((c) => c !== clave));
    this.cambio();
  }

  protected netoDe(lineas: LineaDisparo[]): number {
    return lineas.reduce((s, l) => s + (l.naturaleza === 'P' ? 1 : -1) * Math.round(l.importe * 100), 0) / 100;
  }

  protected abrir(empleadoId: number): void {
    this.comprobantes.set(null);
    this.abierta.set(this.abierta() === empleadoId ? null : empleadoId);
    if (this.abierta() === null) return;
    this.api.probarDisparos({ ...this.peticion(), empleadoId }).subscribe({
      next: (r) => this.abierta() === empleadoId && this.comprobantes.set(r.personas[0]?.comprobantes ?? null),
      error: (e) => {
        this.abierta.set(null);
        this.avisos.error(mensajeDeError(e));
      },
    });
  }

  /** Corre cada quincena del año, una tras otra, y la compara con lo pagado. */
  protected compararAnio(): void {
    const turno = this.turno;
    const config = this.config();
    this.anio.set([]);
    this.comparando.set(true);
    from(this.delAnio())
      .pipe(concatMap((p) => this.api.probarDisparos({ periodoId: p.id, config, soloDistintas: true }).pipe(map((r) => ({ p, r })))))
      .subscribe({
        next: ({ p, r }) => {
          if (turno !== this.turno) return;
          this.anio.update((a) => [...a, {
            periodoId: p.id, quincena: p.quincena, pagado: r.anterior.total, primero: r.pagos.primero, segundo: r.pagos.segundo, neto: r.con.neto,
            diferencia: r.anterior.hay ? r.anterior.diferencia : 0, iguales: r.anterior.iguales, distintas: r.anterior.distintas,
          }]);
        },
        error: (e) => {
          this.comparando.set(false);
          this.avisos.error(mensajeDeError(e));
        },
        complete: () => this.comparando.set(false),
      });
  }

  /** Abre esa quincena con los mismos dos disparos y enseña primero a quien cobra distinto. */
  protected verQuincena(periodoId: number): void {
    const config = this.config();
    const turno = ++this.turno;
    this.api.disparos(this.contexto.tipoNomina(), periodoId).subscribe({
      next: (d) => {
        if (turno !== this.turno) return;
        const anio = this.anio();
        this.recibir({ ...d, config, agrupadas: config.agrupar ?? d.agrupadas, claveOtros: config.claveOtros ?? d.claveOtros });
        this.anio.set(anio);
        this.conAvisos.set(true);
        this.probar();
      },
      error: (e) => this.avisos.error(mensajeDeError(e)),
    });
  }

  protected limpiar(): void {
    this.marcas.set({});
    this.deducciones.set({});
    this.cambio();
  }

  /** Lo probado ya no corresponde a lo que está marcado. */
  protected cambio(): void {
    this.prueba.set(null);
    this.abierta.set(null);
    this.anio.set([]);
    this.comparando.set(false);
    this.turno++;
    this.probando.set(false);
  }

  protected lista(claves: number[]): string {
    return claves.map((c) => String(c).padStart(3, '0')).join(', ');
  }

  protected probar(): void {
    const turno = ++this.turno;
    this.probando.set(true);
    this.api.probarDisparos(this.peticion()).subscribe({
      next: (r) => {
        if (turno !== this.turno) return;
        this.probando.set(false);
        this.pagina.set(0);
        this.prueba.set(r);
      },
      error: (e) => {
        if (turno !== this.turno) return;
        this.probando.set(false);
        this.avisos.error(mensajeDeError(e));
      },
    });
  }

  protected guardar(quitar = false): void {
    if (quitar && !confirm('¿Quitar los dos disparos de esta quincena? Se pagará en uno desde el siguiente cálculo.')) return;
    this.guardando.set(true);
    const prueba = this.prueba();
    this.api.guardarDisparos(this.datos()!.periodoId, quitar ? null : this.config(), this.sustento()).subscribe({
      next: (d) => {
        this.guardando.set(false);
        this.recibir(d);
        if (!quitar) this.prueba.set(prueba);
        this.avisos.exito(quitar ? 'La quincena se paga en un disparo.' : 'Guardado. Calcula la nómina para aplicarlo.');
      },
      error: (e) => {
        this.guardando.set(false);
        this.avisos.error(mensajeDeError(e));
      },
    });
  }

  protected excel(): void {
    this.bajando.set(true);
    this.api.excelDisparos(this.peticion()).subscribe({
      next: (blob) => {
        this.bajando.set(false);
        guardarArchivo(blob, 'dos-disparos.xlsx');
      },
      error: () => {
        this.bajando.set(false);
        this.avisos.error('No se pudo generar el Excel.');
      },
    });
  }

  private config(): ConfigDisparos {
    return { nivelMando: this.nivelMando(), mandosTodo: this.mandosTodo(), claves: this.marcas(), deducciones: this.deducciones(), agrupar: this.agrupar(), claveOtros: this.claveOtros() };
  }

  private peticion() {
    const s = this.comoSiguiente() ? this.siguiente() : null;
    return { periodoId: this.datos()!.periodoId, config: this.config(), ...(s ?? {}) };
  }
}

const sinAcentos = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

interface FilaAnio {
  periodoId: number;
  quincena: number;
  pagado: number;
  primero: number;
  segundo: number;
  neto: number;
  diferencia: number;
  iguales: number;
  distintas: number;
}
