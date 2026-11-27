// Datos de pago del estudio (a dónde transferirle): titular, banco, CBU, alias y CUIT, más una nota libre.
// Salen en la cuenta corriente en PDF y en los recordatorios de deuda. Se guardan en `config/pago`.
const { db } = require('../db');

const VACIO = { titular: '', banco: '', cbu: '', alias: '', cuit: '', nota: '' };
const ETIQUETAS = [['titular', 'Titular'], ['banco', 'Banco'], ['cbu', 'CBU'], ['alias', 'Alias'], ['cuit', 'CUIT']];

async function leer() {
  const [pago, avisos] = await Promise.all([db.collection('config').doc('pago').get(), db.collection('config').doc('avisos').get()]);
  const datos = { ...VACIO, ...(pago.exists ? pago.data() : {}) };
  // Antes el "cómo pagar" era un texto libre dentro de Avisos: sigue valiendo si todavía no se cargaron los datos nuevos.
  if (!pago.exists && avisos.exists && avisos.data().textoPago) datos.nota = avisos.data().textoPago;
  return datos;
}

async function guardar(datos) {
  const limpio = { ...VACIO, ...datos };
  await db.collection('config').doc('pago').set(limpio);
  return limpio;
}

// [['Titular', 'Estudio Pérez'], ['Alias', 'ESTUDIO.PEREZ'], ...] (solo lo cargado)
const lineas = (d) => ETIQUETAS.filter(([k]) => d[k]).map(([k, etiqueta]) => [etiqueta, d[k]]);
const hayDatos = (d) => lineas(d).length > 0 || Boolean(d.nota);

// Texto plano para los mails
const texto = (d) => [...lineas(d).map(([e, v]) => `${e}: ${v}`), d.nota].filter(Boolean).join('\n');

module.exports = { leer, guardar, lineas, hayDatos, texto, VACIO };
