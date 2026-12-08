'use strict';

/**
 * Arranque del año: hay valores que no siempre cambian (la tarifa de ISR, el subsidio). Aquí se
 * anota que alguien revisó y confirmó que para ese año siguen igual, para que la lista de
 * pendientes no se quede en "por confirmar" para siempre.
 */

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('confirmaciones_anuales', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      anio: { type: Sequelize.SMALLINT, allowNull: false },
      clave: { type: Sequelize.STRING(40), allowNull: false },
      confirmado_por: { type: Sequelize.STRING(20), allowNull: false },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
    });
    await queryInterface.addIndex('confirmaciones_anuales', ['anio', 'clave'], { unique: true });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('confirmaciones_anuales');
  },
};
