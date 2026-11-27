// Cuenta corriente de un cliente: lo facturado (debe) y lo cobrado (haber) en orden cronológico, con saldo acumulado.
// Un honorario se devenga el primer día de su período; un cobro cuenta en la fecha en que se registró. Saldo > 0 = el cliente debe.
const { db, aObjeto } = require('../db');
const { redondear } = require('./honorarios');

const MEDIOS = { EFECTIVO: 'efectivo', TRANSFERENCIA: 'transferencia', CHEQUE: 'cheque', TARJETA: 'tarjeta', OTRO: 'otro medio' };

// desde: 'AAAA-MM-DD' (opcional). Lo anterior se resume en una fila de "Saldo anterior".
async function cuentaCorriente(clienteId, { desde = null } = {}) {
  const [honSnap, pagoSnap] = await Promise.all([
    db.collection('honorarios').where('clienteId', '==', clienteId).get(),
    db.collection('pagos').where('clienteId', '==', clienteId).get(),
  ]);
  const honorarios = honSnap.docs.map(aObjeto);
  const conceptoDe = new Map(honorarios.map((h) => [h.id, `${h.concepto} (${h.periodo})`]));

  const todos = [
    ...honorarios.map((h) => ({ fecha: `${h.periodo}-01`, orden: 0, concepto: `${h.concepto} · ${h.periodo}`, debe: h.monto, haber: 0 })),
    ...pagoSnap.docs.map(aObjeto).map((p) => ({
      fecha: p.fecha, orden: 1, debe: 0, haber: p.monto,
      concepto: `Pago en ${MEDIOS[p.medio] || p.medio}${conceptoDe.has(p.honorarioId) ? ` · ${conceptoDe.get(p.honorarioId)}` : ''}${p.nota ? ` · ${p.nota}` : ''}`,
    })),
  ].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.orden - b.orden);

  let saldo = 0;
  const filas = [];
  let anterior = 0;
  for (const m of todos) {
    saldo = redondear(saldo + m.debe - m.haber);
    if (desde && m.fecha < desde) { anterior = saldo; continue; }
    filas.push({ ...m, saldo });
  }
  if (desde && filas.length < todos.length) filas.unshift({ fecha: desde, concepto: 'Saldo anterior', debe: 0, haber: 0, saldo: anterior, anterior: true });
  const totales = {
    debe: redondear(filas.reduce((t, f) => t + f.debe, 0)),
    haber: redondear(filas.reduce((t, f) => t + f.haber, 0)),
  };
  return { filas, saldo, totales };
}

module.exports = { cuentaCorriente };
