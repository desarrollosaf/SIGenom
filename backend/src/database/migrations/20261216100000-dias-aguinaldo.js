'use strict';

/**
 * Los días de aguinaldo y prima que se pagan de verdad (1CAL-A-P.W y pagos de 2025 y 2026): 60 y 25
 * al año, con un adelanto de 20 y 12.5 en abril. Sustituyen a los valores de ejemplo con que se creó
 * el catálogo (40 días, y 10 de vacaciones al 25 %).
 */
const NUEVOS = [
  ['diasAguinaldoAnual', '60', 'Días de sueldo base que se pagan de aguinaldo en el año, entre los dos pagos.'],
  ['diasAguinaldoAbril', '20', 'Días de aguinaldo que se adelantan en abril.'],
  ['diasPrimaAnual', '25', 'Días de sueldo base que se pagan de prima vacacional en el año, entre los dos pagos.'],
  ['diasPrimaAbril', '12.5', 'Días de prima vacacional que se adelantan en abril.'],
  ['baseAguinaldoDiputados', '73816.80', 'Diputados: quincena con que se ha calculado su aguinaldo (2025 y 2026), distinta de la dieta. 0 usa la dieta.'],
];
const DE_EJEMPLO = [
  ['diasAguinaldo', '40', 'Días de sueldo que se pagan de aguinaldo.'],
  ['diasPrimaVacacional', '10', 'Días de vacaciones por periodo, base de la prima vacacional.'],
  ['porcentajePrimaVacacional', '25', 'Porcentaje de prima vacacional.'],
];

const insertar = (queryInterface, filas, transaction) =>
  queryInterface.bulkInsert(
    'parametros',
    filas.map(([clave, valor, descripcion]) => ({ clave, valor, descripcion, vigencia: '2000-01-01', created_at: new Date(), updated_at: new Date() })),
    { transaction, ignoreDuplicates: true },
  );
const quitar = (queryInterface, filas, transaction) =>
  queryInterface.bulkDelete('parametros', { clave: filas.map(([clave]) => clave) }, { transaction });

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await quitar(queryInterface, DE_EJEMPLO, transaction);
      await insertar(queryInterface, NUEVOS, transaction);
    });
  },
  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await quitar(queryInterface, NUEVOS, transaction);
      await insertar(queryInterface, DE_EJEMPLO, transaction);
    });
  },
};
