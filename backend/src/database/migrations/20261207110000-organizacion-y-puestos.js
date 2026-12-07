'use strict';

const { adscripciones, puestos } = require('../datos/organizacion-saf');

/**
 * Nombres reales de adscripciones y puestos (antes decían "ADSCRIPCIÓN 45001" y "PUESTO A011120"), y a
 * qué dirección y dependencia pertenece cada adscripción.
 *
 * Se guarda también el id que cada área tiene en la base de producción (saf), porque los movimientos
 * de SIModpersonal identifican el área con esos ids.
 *
 * Carga el catálogo completo, no solo lo que hoy tiene empleados: así un movimiento que traiga un
 * puesto o un área nuevos no se rechaza por desconocido. Un nombre capturado a mano se respeta.
 */

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const columnas = {
        direccion: Sequelize.STRING(160),
        dependencia: Sequelize.STRING(160),
        saf_departamento_id: Sequelize.INTEGER,
        saf_direccion_id: Sequelize.INTEGER,
        saf_dependencia_id: Sequelize.INTEGER,
      };
      for (const [nombre, type] of Object.entries(columnas)) {
        await queryInterface.addColumn('adscripciones', nombre, { type, allowNull: true }, { transaction });
      }

      for (const [id, descripcion, direccion, dependencia, departamentoId, direccionId, dependenciaId] of adscripciones) {
        await queryInterface.sequelize.query(
          `INSERT INTO adscripciones (id, descripcion, direccion, dependencia, saf_departamento_id, saf_direccion_id, saf_dependencia_id, activo, created_at, updated_at)
           VALUES (:id, :descripcion, :direccion, :dependencia, :departamentoId, :direccionId, :dependenciaId, true, now(), now())
           ON CONFLICT (id) DO UPDATE SET
             descripcion = CASE WHEN adscripciones.descripcion LIKE 'ADSCRIPCIÓN %' THEN EXCLUDED.descripcion ELSE adscripciones.descripcion END,
             direccion = EXCLUDED.direccion,
             dependencia = EXCLUDED.dependencia,
             saf_departamento_id = EXCLUDED.saf_departamento_id,
             saf_direccion_id = EXCLUDED.saf_direccion_id,
             saf_dependencia_id = EXCLUDED.saf_dependencia_id,
             updated_at = now()`,
          { replacements: { id, descripcion, direccion, dependencia, departamentoId, direccionId, dependenciaId }, transaction },
        );
      }

      for (const [clave, descripcion] of puestos) {
        await queryInterface.sequelize.query(
          `INSERT INTO puestos (clave, descripcion, activo, created_at, updated_at)
           VALUES (:clave, :descripcion, true, now(), now())
           ON CONFLICT (clave) DO UPDATE SET descripcion = EXCLUDED.descripcion, updated_at = now()
           WHERE puestos.descripcion LIKE 'PUESTO %'`,
          { replacements: { clave, descripcion }, transaction },
        );
      }
    });
  },

  /** Quita las columnas. Los nombres cargados se quedan: no hay un valor anterior útil al cual volver. */
  async down(queryInterface) {
    for (const nombre of ['direccion', 'dependencia', 'saf_departamento_id', 'saf_direccion_id', 'saf_dependencia_id']) {
      await queryInterface.removeColumn('adscripciones', nombre);
    }
  },
};
