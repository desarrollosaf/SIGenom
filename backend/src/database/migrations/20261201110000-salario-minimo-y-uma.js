'use strict';

/**
 * Valores anuales que faltaban en Parámetros:
 * - Salario mínimo general diario: 278.80 (2025) y 315.04 (2026). El de 2026 coincide con el sueldo
 *   de los niveles 1 a 5 desde la primera quincena de 2026 (315.04 × 15).
 * - UMA diaria: 113.14 desde febrero de 2025 y 117.31 desde febrero de 2026 (INEGI).
 */
const VALORES = [
  ['salarioMinimo', '2025-01-01', '278.80', 'Salario mínimo general diario.'],
  ['salarioMinimo', '2026-01-01', '315.04', 'Salario mínimo general diario.'],
  ['umaDiaria', '2025-02-01', '113.14', 'Valor diario de la UMA vigente.'],
  ['umaDiaria', '2026-02-01', '117.31', 'Valor diario de la UMA vigente.'],
];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    for (const [clave, vigencia, valor, descripcion] of VALORES) {
      await queryInterface.sequelize.query(
        `INSERT INTO parametros (clave, vigencia, valor, descripcion, created_at, updated_at)
         VALUES (:clave, :vigencia, :valor, :descripcion, now(), now()) ON CONFLICT (clave, vigencia) DO NOTHING`,
        { replacements: { clave, vigencia, valor, descripcion } },
      );
    }
  },

  async down(queryInterface) {
    for (const [clave, vigencia] of VALORES) {
      await queryInterface.sequelize.query('DELETE FROM parametros WHERE clave = :clave AND vigencia = :vigencia', { replacements: { clave, vigencia } });
    }
  },
};
