'use strict';

/**
 * Foto del empleado. El archivo vive en disco (FOTOS_DIR), fuera del repositorio y de la base; aquí
 * solo se anota cuándo se bajó. Sin fecha = sin foto, y es lo que "Bajar fotos faltantes" busca.
 */

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('empleados', 'foto_el', { type: Sequelize.DATE, allowNull: true });
  },
  async down(queryInterface) {
    await queryInterface.removeColumn('empleados', 'foto_el');
  },
};
