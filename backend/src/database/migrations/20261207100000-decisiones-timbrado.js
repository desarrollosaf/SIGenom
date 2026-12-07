'use strict';

/**
 * Lo que el administrador decide, persona por persona y quincena por quincena, cuando el XML de
 * alguien saldría negativo por una percepción que no se timbra:
 *   timbrar    todo lo suyo se timbra en esta quincena (el XML es igual al depósito)
 *   repartir   los descuentos cobrados de lo no timbrado salen del XML; un solo depósito
 *   dos_pagos  igual que repartir, y el banco recibe dos pagos: lo timbrado y lo no timbrado
 * El cálculo siguiente la aplica. Sin decisión, Verificación lo marca como error.
 */
/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('decisiones_timbrado', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      periodo_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'periodos', key: 'id' }, onDelete: 'CASCADE' },
      empleado_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'empleados', key: 'id' }, onDelete: 'CASCADE' },
      decision: { type: Sequelize.STRING(12), allowNull: false },
      usuario: { type: Sequelize.STRING(40), allowNull: false },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
    });
    await queryInterface.addConstraint('decisiones_timbrado', {
      type: 'unique',
      fields: ['periodo_id', 'empleado_id'],
      name: 'decisiones_timbrado_periodo_empleado',
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('decisiones_timbrado');
  },
};
