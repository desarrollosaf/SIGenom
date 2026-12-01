'use strict';

/**
 * Tarifa mensual de ISR y subsidio al empleo de 2026. Comprobados contra los recibos que pagó el
 * sistema anterior en 2026 (TXT de las quincenas 1 a 21): con ellos el ISR de SIGenom sale igual al
 * centavo en Principal y Diputados.
 *
 * - Tarifa: los límites de 2023 actualizados 13.21 % (Anexo 8 de la RMF 2026). Las cuotas fijas son
 *   las que reproducen lo retenido.
 * - Subsidio: 535.65 al mes (15.02 % de la UMA mensual) para ingresos hasta 11,492.66.
 */
const TARIFA_MENSUAL = [
  [0.01, 0, 1.92], [844.6, 16.22, 6.4], [7168.52, 420.95, 10.88], [12598.03, 1011.68, 16], [14644.65, 1339.14, 17.92],
  [17533.65, 1856.84, 21.36], [35362.84, 5665.16, 23.52], [55736.69, 10457.09, 30], [106410.51, 25659.23, 32],
  [141880.67, 37009.69, 34], [425642, 133488.54, 35],
];
const SUBSIDIO_MENSUAL = [[0, 535.65], [11492.67, 0]];
const VIGENCIA = '2026-01-01';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const sql = (q, replacements) => queryInterface.sequelize.query(q, { transaction, replacements });
      for (const [limite, cuota, porcentaje] of TARIFA_MENSUAL) {
        await sql(`INSERT INTO tabla_isr (periodicidad, vigencia, limite_inferior, cuota_fija, porcentaje, created_at, updated_at)
                   VALUES ('M', :vigencia, :limite, :cuota, :porcentaje, now(), now())
                   ON CONFLICT (periodicidad, vigencia, limite_inferior) DO UPDATE SET cuota_fija = EXCLUDED.cuota_fija, porcentaje = EXCLUDED.porcentaje`,
        { vigencia: VIGENCIA, limite, cuota, porcentaje });
      }
      for (const [desde, subsidio] of SUBSIDIO_MENSUAL) {
        await sql(`INSERT INTO tabla_subsidio (periodicidad, vigencia, ingreso_desde, subsidio, created_at, updated_at)
                   VALUES ('M', :vigencia, :desde, :subsidio, now(), now())
                   ON CONFLICT (periodicidad, vigencia, ingreso_desde) DO UPDATE SET subsidio = EXCLUDED.subsidio`,
        { vigencia: VIGENCIA, desde, subsidio });
      }
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const sql = (q) => queryInterface.sequelize.query(q, { transaction });
      await sql(`DELETE FROM tabla_isr WHERE periodicidad = 'M' AND vigencia = '${VIGENCIA}'`);
      await sql(`DELETE FROM tabla_subsidio WHERE periodicidad = 'M' AND vigencia = '${VIGENCIA}'`);
    });
  },
};
