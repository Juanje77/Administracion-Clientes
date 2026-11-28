// Cuenta corriente: lo facturado (debe) y lo cobrado (haber) en orden cronológico, con saldo acumulado.
// Un honorario se devenga el primer día de su período; un cobro cuenta en la fecha en que se registró. Saldo > 0 = se debe.
// Puede ser de un solo cliente o conjunta (un cliente que paga por varios): en ese caso cada fila indica de qué cliente es y
// se agrega un resumen por cliente.
const { db, aObjeto } = require('../db');
const { redondear } = require('./honorarios');

const MEDIOS = { EFECTIVO: 'efectivo', TRANSFERENCIA: 'transferencia', CHEQUE: 'cheque', TARJETA: 'tarjeta', OTRO: 'otro medio' };

// clientes: un id, o una lista de { id, razonSocial }.  desde: 'AAAA-MM-DD' (opcional): lo anterior se resume en "Saldo anterior".
async function cuentaCorriente(clientes, { desde = null } = {}) {
  const lista = (Array.isArray(clientes) ? clientes : [{ id: clientes }]).map((c) => (typeof c === 'string' ? { id: c } : c));
  const todos = [];
  const porCliente = [];
  for (const cli of lista) {
    const [honSnap, pagoSnap] = await Promise.all([
      db.collection('honorarios').where('clienteId', '==', cli.id).get(),
      db.collection('pagos').where('clienteId', '==', cli.id).get(),
    ]);
    const honorarios = honSnap.docs.map(aObjeto);
    const conceptoDe = new Map(honorarios.map((h) => [h.id, `${h.concepto} (${h.periodo})`]));
    const movs = [
      // A precio de lista, y el descuento en una fila aparte: así el cliente ve cuánto se le descontó y por qué.
      ...honorarios.map((h) => ({ cliente: cli.razonSocial, fecha: `${h.periodo}-01`, orden: 0, concepto: `${h.concepto} · ${h.periodo}`, debe: h.montoLista ?? h.monto, haber: 0 })),
      ...honorarios.filter((h) => h.descuento > 0).map((h) => ({
        cliente: cli.razonSocial, fecha: `${h.periodo}-01`, orden: 0.5, debe: 0, haber: h.descuento, esDescuento: true,
        concepto: `Descuento${h.descuentoPorc && h.descuentoTipo !== 'monto' ? ` ${String(h.descuentoPorc).replace('.', ',')}%` : ''}${h.descuentoMotivo ? ` · ${h.descuentoMotivo}` : ''} · ${h.periodo}`,
      })),
      ...pagoSnap.docs.map(aObjeto).map((p) => ({
        cliente: cli.razonSocial, fecha: p.fecha, orden: 1, debe: 0, haber: p.monto,
        concepto: `Pago (${MEDIOS[p.medio] || p.medio})${conceptoDe.has(p.honorarioId) ? ` · ${conceptoDe.get(p.honorarioId)}` : ''}${p.nota ? ` · ${p.nota}` : ''}`,
      })),
    ];
    todos.push(...movs);
    const debe = redondear(movs.reduce((t, m) => t + m.debe, 0));
    const haber = redondear(movs.reduce((t, m) => t + m.haber, 0));
    porCliente.push({ id: cli.id, razonSocial: cli.razonSocial, debe, haber, saldo: redondear(debe - haber) });
  }
  todos.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.orden - b.orden);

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
    descuentos: redondear(filas.filter((f) => f.esDescuento).reduce((t, f) => t + f.haber, 0)), // ya incluidos en el haber
  };
  return { filas, saldo, totales, porCliente };
}

module.exports = { cuentaCorriente };
