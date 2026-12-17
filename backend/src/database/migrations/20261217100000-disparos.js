'use strict';

/**
 * Cómo se paga cada quincena en dos disparos (motor/disparos.ts): desde qué nivel es mando y, por
 * clave, en qué disparo va, si grava, si va en el XML y si cotiza. Sin renglón, la quincena se paga
 * en uno, como siempre.
 */
/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('disparos', {
      periodo_id: { type: Sequelize.INTEGER, primaryKey: true, references: { model: 'periodos', key: 'id' }, onDelete: 'CASCADE' },
      config: { type: Sequelize.JSONB, allowNull: false },
      /** Oficio o criterio que respalda dejar algo sin gravar o fuera del XML. */
      sustento: { type: Sequelize.STRING(300), allowNull: true },
      usuario: { type: Sequelize.STRING(40), allowNull: false },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('disparos');
  },
};
