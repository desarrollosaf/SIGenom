import { Component, computed, inject, input, output, signal } from '@angular/core';
import { ApiService, mensajeDeError } from '../../core/services/api.service';
import { AvisosService } from '../../core/services/avisos.service';
import type { ArchivoCapturas, ConceptoOpcion } from '../../core/services/modelos';
import { BuscarClave } from '../../shared/buscar-clave/buscar-clave';
import { FORMATO } from '../../shared/formato';

const ESTADO = { ok: 'Entra', aviso: 'Entra, con aviso', repetida: 'No se repite', error: 'No entra' } as const;

/**
 * Carga movimientos de la quincena desde un CSV o TXT: persona (CURP, RFC o nombre), importe y clave.
 * Con la clave el sistema sabe si es percepción o deducción. Primero se revisa y luego se carga.
 */
@Component({
  selector: 'app-captura-archivo',
  imports: [BuscarClave, ...FORMATO],
  template: `
    <div class="pasos">
      <div>
        <label class="etiqueta" for="archivo-capturas">Archivo CSV o TXT</label>
        <input id="archivo-capturas" class="campo archivo" type="file" accept=".csv,.txt,text/csv,text/plain" (change)="elegir($event)" />
        <p class="ayuda">
          Un renglón por movimiento, con la <strong>persona</strong> (CURP, RFC o nombre), el <strong>importe</strong> y la <strong>clave</strong> del concepto, en cualquier orden.
          Separado por comas, punto y coma, tabulador o espacios; con o sin encabezado. Ejemplo: <span class="mono">034;PELJ800101HMCRPN09;609.50</span>
        </p>
      </div>
      <div class="dos">
        <div>
          <label class="etiqueta" for="archivo-clave">Clave para todo el archivo <span class="tenue">(opcional)</span></label>
          <app-buscar-clave idCampo="archivo-clave" marcador="Solo si el archivo no trae la clave" [conceptos]="conceptos()" [(valor)]="conceptoId" />
          <p class="ayuda">Si el archivo solo trae persona e importe, todos se cargan con esta clave.</p>
        </div>
        <div>
          <label class="etiqueta" for="archivo-origen">De dónde viene</label>
          <select id="archivo-origen" class="campo" [value]="origen()" (change)="origen.set($any($event.target).value); resultado.set(null)">
            @for (o of origenes(); track o.clave) {<option [value]="o.clave">{{ o.nombre }}</option>}
          </select>
        </div>
      </div>
      <div class="barra-filtros">
        <button type="button" class="boton" [disabled]="!archivo() || ocupado()" (click)="enviar(false)">Revisar archivo</button>
        @if (resultado(); as r) {
          @if (!r.aplicado && r.resumen.entran > 0) {
            <button type="button" class="boton primario" [disabled]="ocupado()" (click)="enviar(true)">Cargar {{ r.resumen.entran }} {{ r.resumen.entran === 1 ? 'movimiento' : 'movimientos' }}</button>
          }
        }
      </div>
    </div>

    @if (resultado(); as r) {
      <p class="nota chico" [class.ambar]="!r.aplicado" style="margin-top: 12px"><span>
        @if (r.aplicado) {<strong>Cargado.</strong> Entraron {{ r.resumen.entran }} movimientos a {{ r.resumen.personas }} personas. Vuelve a calcular para verlos en la nómina.}
        @else {<strong>Todavía no se guarda nada.</strong> Revisa el resumen y pulsa Cargar.}
      </span></p>
      <div class="cifras" style="margin: 12px 0">
        <div class="cifra-bloque"><span class="antetitulo">{{ r.aplicado ? 'Entraron' : 'Entran' }}</span><span class="valor">{{ r.resumen.entran }}</span><p class="nota">de {{ r.resumen.renglones }} renglones · {{ r.resumen.personas }} personas</p></div>
        <div class="cifra-bloque"><span class="antetitulo">Percepciones</span><span class="valor positivo">{{ r.resumen.percepciones | moneda }}</span><p class="nota">suman al neto</p></div>
        <div class="cifra-bloque"><span class="antetitulo">Deducciones</span><span class="valor" [class.negativo]="r.resumen.deducciones">{{ r.resumen.deducciones | moneda }}</span><p class="nota">restan al neto</p></div>
        <div class="cifra-bloque"><span class="antetitulo">No entran</span><span class="valor" [class.negativo]="r.resumen.errores">{{ r.resumen.errores }}</span><p class="nota">{{ r.resumen.repetidas ? 'y ' + r.resumen.repetidas + ' que ya estaban' : 'con error' }}</p></div>
      </div>

      <div class="tabla-marco">
        <table class="tabla">
          <thead><tr><th class="min">Renglón</th><th>Persona</th><th>Clave</th><th class="der">Importe</th><th>Resultado</th></tr></thead>
          <tbody>
            @for (f of r.filas; track f.renglon) {
              <tr>
                <td class="min mono tenue">{{ f.renglon }}</td>
                <td>
                  {{ f.nombre || '—' }}
                  @if (f.empleadoId && f.curp) {<br /><span class="mono tenue chico">{{ f.curp }}</span>}
                  @else if (!f.empleadoId) {<br /><span class="mono tenue chico">{{ f.texto }}</span>}
                </td>
                <td>
                  @if (f.clave) {
                    <span class="insignia sin-punto" [class.verde]="f.naturaleza === 'P'" [class.rojo]="f.naturaleza === 'D'">{{ clave(f.clave) }}</span>
                    <span class="chico"> {{ f.concepto ?? '' }}</span>
                    @if (f.naturaleza) {<br /><span class="tenue chico">{{ f.naturaleza === 'P' ? 'Percepción' : 'Deducción' }}</span>}
                  } @else {<span class="tenue">Sin clave</span>}
                </td>
                <td class="der cifra" [class.negativo]="f.naturaleza === 'D'">{{ f.importe === null ? '—' : (f.importe | moneda) }}</td>
                <td>
                  <span class="insignia" [class.verde]="f.estado === 'ok'" [class.ambar]="f.estado === 'aviso' || f.estado === 'repetida'" [class.rojo]="f.estado === 'error'">{{ estado(f.estado) }}</span>
                  @if (f.mensaje) {<br /><span class="chico apagado">{{ f.mensaje }}</span>}
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      @if (r.resumen.renglones > r.filas.length) {<p class="tenue chico" style="margin-top: 8px">Se muestran {{ r.filas.length }} de {{ r.resumen.renglones }} renglones: primero los que no entran.</p>}
    }
  `,
  styles: `
    .pasos {
      display: grid;
      gap: 16px;
      max-width: 780px;
      margin-top: 12px;
    }
    .dos {
      display: grid;
      gap: 14px 16px;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
    }
  `,
})
export class CapturaArchivoPanel {
  readonly periodoId = input.required<number>();
  readonly conceptos = input<ConceptoOpcion[]>([]);
  readonly origenes = input<{ clave: string; nombre: string }[]>([]);
  /** Se cargaron movimientos. */
  readonly cambiada = output<void>();
  private readonly api = inject(ApiService);
  private readonly avisos = inject(AvisosService);
  protected readonly archivo = signal<File | null>(null);
  protected readonly origen = signal('otro');
  protected readonly ocupado = signal(false);
  protected readonly resultado = signal<ArchivoCapturas | null>(null);
  protected readonly conceptoId = signal<number | null>(null);
  private readonly claveElegida = computed(() => this.conceptos().find((c) => c.id === this.conceptoId())?.clave ?? null);

  protected clave = (c: number) => String(c).padStart(3, '0');
  protected estado = (e: keyof typeof ESTADO) => ESTADO[e];

  protected elegir(evento: Event): void {
    this.archivo.set((evento.target as HTMLInputElement).files?.[0] ?? null);
    this.resultado.set(null);
  }

  protected enviar(aplicar: boolean): void {
    const archivo = this.archivo();
    if (!archivo || this.ocupado()) return;
    this.ocupado.set(true);
    this.api.importarCapturas(this.periodoId(), archivo, { aplicar, origen: this.origen(), clave: this.claveElegida() }).subscribe({
      next: (r) => {
        this.ocupado.set(false);
        this.resultado.set(r);
        if (r.aplicado) {
          this.avisos.exito(`Se cargaron ${r.resumen.entran} movimientos.`);
          this.cambiada.emit();
        } else if (!r.resumen.entran) {
          this.avisos.error('Ningún renglón se puede cargar. Revisa la lista.');
        }
      },
      error: (e) => {
        this.ocupado.set(false);
        this.avisos.error(mensajeDeError(e));
      },
    });
  }
}
