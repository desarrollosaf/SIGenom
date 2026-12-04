import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { etiquetarTablasEnTarjetas } from './core/tablas-en-tarjetas';
import { Avisos } from './shared/avisos/avisos';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, Avisos],
  template: `<router-outlet /><app-avisos />`,
})
export class App {
  constructor() {
    etiquetarTablasEnTarjetas();
  }
}
