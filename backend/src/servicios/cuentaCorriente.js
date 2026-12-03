// Cuenta corriente: lo facturado (debe) y lo cobrado (haber) en orden cronológico, con saldo acumulado.
// Un honorario se devenga el primer día de su período; un cobro cuenta en la fecha en que se registró. Saldo > 0 = se debe.
// Puede ser de un solo cliente o conjunta (un cliente que paga por varios): en ese caso cada fila indica de qué cliente es y
// se agrega un resumen por cliente.
const { db, aObjeto } = require('../db');
const { redondear } = require('./honorarios');
const { interesDe } = require('./mora');

const sumarMeses = (periodo, n) => { const t = Number(periodo.slice(0, 4)) * 12 + Number(periodo.slice(5, 7)) - 1 + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
const MEDIOS = { EFECTIVO: 'efectivo', TRANSFERENCIA: 'transferencia', CHEQUE: 'cheque', TARJETA: 'tarjeta', OTRO: 'otro medio' };

// clientes: un id, o una lista de { id, razonSocial }.  desde: 'AAAA-MM-DD' (opcional): lo anterior se resume en "Saldo anterior".
// hasta: 'AAAA-MM-DD' (opcional): la cuenta al cierre de esa fecha (sin honorarios ni cobros posteriores, y los intereses a ese mes).
async function cuentaCorriente(clientes, { desde = null, hasta = null, mora = null } = {}) {
  const lista = (Array.isArray(clientes) ? clientes : [{ id: clientes }]).map((c) => (typeof c === 'string' ? { id: c } : c));
  const todos = [];
  const porCliente = [];
  const itemsInteres = []; // honorarios de meses anteriores sin cobrar, con su interés por mora
  for (const cli of lista) {
    const [honSnap, pagoSnap] = await Promise.all([
      db.collection('honorarios').where('clienteId', '==', cli.id).get(),
      db.collection('pagos').where('clienteId', '==', cli.id).get(),
    ]);
    const pagosTodos = pagoSnap.docs.map(aObjeto);
    const honorarios = honSnap.docs.map(aObjeto).filter((h) => !hasta || `${h.periodo}-01` <= hasta);
    const pagos = pagosTodos.filter((p) => !hasta || p.fecha <= hasta);
    let interesCli = 0;
    const movsInteres = [];
    if (mora && !cli.sinInteres) {
      for (const h of honorarios) {
        // al cierre de `hasta` el saldo es lo facturado menos lo cobrado hasta esa fecha (no el saldo de hoy)
        const saldoAl = hasta ? Math.max(0, redondear(h.monto - pagos.filter((p) => p.honorarioId === h.id).reduce((t, p) => t + p.monto, 0))) : h.saldo;
        const { meses, interes } = hasta ? interesDe({ ...h, saldo: saldoAl }, mora, hasta.slice(0, 7)) : interesDe(h, mora);
        if (interes <= 0) continue;
        itemsInteres.push({ cliente: cli.razonSocial, concepto: h.concepto, periodo: h.periodo, saldo: hasta ? saldoAl : h.saldo, meses, interes });
        interesCli += interes;
        // Una fila por cada mes de atraso, en la fecha en que se devenga: el interés queda sumado a la cuenta, mes a mes
        const porMes = redondear((h.saldo * mora.tasa) / 100);
        let acumulado = 0;
        for (let k = 1; k <= meses; k++) {
          const monto = k === meses ? redondear(interes - acumulado) : porMes;
          acumulado = redondear(acumulado + monto);
          movsInteres.push({ cliente: cli.razonSocial, fecha: `${sumarMeses(h.periodo, k)}-01`, orden: 0.8, debe: monto, haber: 0, esInteres: true, concepto: `Interés por mora ${String(mora.tasa).replace('.', ',')}% · ${h.concepto} ${h.periodo} · mes ${k} de ${meses}` });
        }
      }
    }
    const conceptoDe = new Map(honorarios.map((h) => [h.id, `${h.concepto} (${h.periodo})`]));
    const movs = [
      ...movsInteres,
      // A precio de lista, y el descuento en una fila aparte: así el cliente ve cuánto se le descontó y por qué.
      ...honorarios.map((h) => ({ cliente: cli.razonSocial, fecha: `${h.periodo}-01`, orden: 0, concepto: `${h.concepto} · ${h.periodo}`, debe: h.montoLista ?? h.monto, haber: 0 })),
      ...honorarios.filter((h) => h.descuento > 0).map((h) => ({
        cliente: cli.razonSocial, fecha: `${h.periodo}-01`, orden: 0.5, debe: 0, haber: h.descuento, esDescuento: true,
        concepto: `Descuento${h.descuentoPorc && h.descuentoTipo !== 'monto' ? ` ${String(h.descuentoPorc).replace('.', ',')}%` : ''}${h.descuentoMotivo ? ` · ${h.descuentoMotivo}` : ''} · ${h.periodo}`,
      })),
      ...pagos.map((p) => ({
        cliente: cli.razonSocial, fecha: p.fecha, orden: 1, debe: 0, haber: p.monto,
        concepto: `Pago (${MEDIOS[p.medio] || p.medio})${conceptoDe.has(p.honorarioId) ? ` · ${conceptoDe.get(p.honorarioId)}` : ''}${p.nota ? ` · ${p.nota}` : ''}`,
      })),
    ];
    todos.push(...movs);
    const debe = redondear(movs.reduce((t, m) => t + m.debe, 0));
    const haber = redondear(movs.reduce((t, m) => t + m.haber, 0));
    porCliente.push({ id: cli.id, razonSocial: cli.razonSocial, debe, haber, saldo: redondear(debe - haber), interes: redondear(interesCli) }); // el saldo ya incluye el interés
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
  itemsInteres.sort((a, b) => a.periodo.localeCompare(b.periodo) || String(a.cliente).localeCompare(String(b.cliente), 'es'));
  const intereses = { tasa: mora?.tasa ?? 0, items: itemsInteres, total: redondear(itemsInteres.reduce((t, i) => t + i.interes, 0)) };
  // El saldo ya incluye los intereses por mora (filas mensuales); `intereses` solo informa cuánto hay incluido
  return { filas, saldo, totales, porCliente, intereses, saldoTotal: saldo };
}

module.exports = { cuentaCorriente };
