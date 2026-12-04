'use strict';

/**
 * Parámetro "repartoTimbrado", apagado. Encendido (1), cuando una percepción no se timbra y por eso
 * el XML de alguien saldría negativo, el cálculo saca del XML los descuentos que se cobraron de ese
 * dinero (pensión alimenticia en proporción, luego préstamos y cuotas de terceros). No cambia lo que
 * se deposita. Apagado, Verificación lo marca como error y no deja cerrar la quincena.
 */
const CLAVE = 'repartoTimbrado';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(
      `INSERT INTO parametros (clave, vigencia, valor, descripcion, created_at, updated_at)
       VALUES (:clave, '2000-01-01', '0',
         'Si el XML saldría negativo por una percepción que no se timbra, sacar del XML los descuentos cobrados de ese dinero: 1 sí, 0 no.',
         now(), now())
       ON CONFLICT (clave, vigencia) DO NOTHING`,
      { replacements: { clave: CLAVE } },
    );
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query("DELETE FROM parametros WHERE clave = :clave AND vigencia = '2000-01-01'", { replacements: { clave: CLAVE } });
  },
};
