// Interés por mora: los honorarios de meses anteriores que siguen sin cobrar suman una tasa por cada mes de atraso
// (interés simple sobre el saldo impago). Se calcula al momento —no se guarda ni modifica los honorarios—, así que si el
// cliente paga, el interés deja de crecer. La tasa se configura en `config/mora`; un cliente puede quedar exceptuado.
const { db } = require('../db');
const { redondear, mesActual } = require('./honorarios');

const POR_DEFECTO = { activo: true, tasa: 3 }; // % por mes de atraso

async function leer() {
  const d = await db.collection('config').doc('mora').get();
  return { ...POR_DEFECTO, ...(d.exists ? d.data() : {}) };
}
async function guardar(c) {
  const limpio = { activo: Boolean(c.activo), tasa: Number(c.tasa) };
  await db.collection('config').doc('mora').set(limpio);
  return limpio;
}

const mesesEntre = (desde, hasta) => (Number(hasta.slice(0, 4)) - Number(desde.slice(0, 4))) * 12 + Number(hasta.slice(5, 7)) - Number(desde.slice(5, 7));

// Meses de atraso de un honorario (0 si es del mes en curso o futuro)
const mesesDeAtraso = (periodo, actual = mesActual()) => Math.max(0, mesesEntre(periodo, actual));

// Interés de un honorario impago
function interesDe(h, mora, actual = mesActual()) {
  const meses = mesesDeAtraso(h.periodo, actual);
  if (!mora.activo || !(mora.tasa > 0) || !(h.saldo > 0) || meses < 1) return { meses, interes: 0 };
  return { meses, interes: redondear((h.saldo * mora.tasa * meses) / 100) };
}

module.exports = { POR_DEFECTO, leer, guardar, mesesDeAtraso, interesDe };
