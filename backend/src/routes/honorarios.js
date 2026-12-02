// Honorarios del estudio: un honorario por cliente y período (abono mensual o trabajos puntuales),
// con cobros parciales o totales. `saldo` (= monto - pagado) se guarda en el documento para poder
// consultar "lo que se debe" con una sola consulta, sin leer el historial de pagos.
const router = require('express').Router();
const { db, aObjeto } = require('../db');
const { todosLosClientes } = require('../cache');
const { requiereAdmin } = require('../middleware/auth');
const { idsVisibles, puedeVerCliente, exigirCliente, clientesVisibles } = require('../servicios/acceso');
const { invalidar } = require('../cache');
const pagoDatos = require('../servicios/pago');
const mora = require('../servicios/mora');
const { abonosSchema, honorarioSchema, honorarioCambiosSchema, pagoSchema, datosPagoSchema, moraSchema } = require('../validacion');
const { hoy, mapaClientes } = require('../util');
const { conDescuento, honorarios, consultar, deudores, conEstado, redondear, mesActual } = require('../servicios/honorarios');
const { enviarRecibo } = require('../servicios/recibos');
const { sumarFacturado, sumarCobrado, borrarHonorarios } = require('../servicios/resumenes');

// Los cobros son una colección propia (no una subcolección) para poder sumarlos por fecha
// en todo el estudio sin leerlos uno por uno (dashboard).
const pagos = () => db.collection('pagos');
const salida = (h, clientes) => conEstado(h, clientes);

function errorValidacion(res, error) {
  return res.status(400).json({ error: 'Datos inválidos', detalles: error.flatten().fieldErrors });
}

// Datos de pago del estudio (a dónde transferirle): se ven en la cuenta corriente en PDF. Solo un administrador los cambia.
router.get('/datos-pago', async (_req, res) => res.json(await pagoDatos.leer()));
router.put('/datos-pago', requiereAdmin, async (req, res) => {
  const r = datosPagoSchema.safeParse(req.body);
  if (!r.success) return res.status(400).json({ error: 'Datos inválidos', detalles: r.error.flatten().fieldErrors });
  res.json(await pagoDatos.guardar(r.data));
});

// Interés por mora (% por mes de atraso): lo ve quien tiene acceso a los montos; solo un administrador lo cambia.
router.get('/mora', async (_req, res) => res.json(await mora.leer()));
router.put('/mora', requiereAdmin, async (req, res) => {
  const r = moraSchema.safeParse(req.body);
  if (!r.success) return res.status(400).json({ error: 'Datos inválidos', detalles: r.error.flatten().fieldErrors });
  res.json(await mora.guardar(r.data));
});

// ---- Abonos mensuales: ver y cambiar el abono de muchos clientes de una vez ----
router.get('/abonos', async (req, res) => {
  const lista = (await clientesVisibles(req.usuario)).filter((c) => c.estado === 'ACTIVO')
    .map((c) => ({ id: c.id, razonSocial: c.razonSocial, abonoMensual: c.abonoMensual ?? null, descuentoPorc: c.descuentoPorc ?? 0, pagadorId: c.pagadorId ?? null }))
    .sort((a, b) => a.razonSocial.localeCompare(b.razonSocial, 'es'));
  res.json(lista);
});

// Guarda los abonos nuevos (solo de clientes que la persona puede ver). Si se indica `aplicarAlMes`, también corrige el honorario
// mensual de ese período —el generado con "Generar abonos del mes"— siempre que todavía no tenga cobros; conserva el descuento del cliente.
router.put('/abonos', async (req, res) => {
  const r = abonosSchema.safeParse(req.body);
  if (!r.success) return res.status(400).json({ error: 'Datos inválidos', detalles: r.error.flatten().fieldErrors });
  if (r.data.aplicarAlMes && r.data.aplicarAlMes < mesActual()) return res.status(400).json({ error: 'No se pueden corregir honorarios de meses anteriores: quedan como estaban.' });
  const visibles = new Map((await clientesVisibles(req.usuario)).map((c) => [c.id, c]));
  const invalidos = r.data.cambios.filter((c) => !visibles.has(c.clienteId));
  if (invalidos.length) return res.status(400).json({ error: 'Hay clientes que no existen o no podés ver' });
  const cambios = r.data.cambios.filter((c) => (visibles.get(c.clienteId).abonoMensual ?? null) !== c.abonoMensual);

  for (let i = 0; i < cambios.length; i += 200) {
    const lote = db.batch();
    for (const c of cambios.slice(i, i + 200)) {
      lote.update(db.collection('clientes').doc(c.clienteId), { abonoMensual: c.abonoMensual, actualizadoEn: new Date() });
      lote.create(db.collection('abonoCambios').doc(), { clienteId: c.clienteId, anterior: visibles.get(c.clienteId).abonoMensual ?? null, nuevo: c.abonoMensual, usuarioId: req.usuario.id, fecha: new Date() });
    }
    await lote.commit();
  }
  if (cambios.length) await invalidar();

  const resultado = { clientes: cambios.length, honorarios: 0, omitidos: [] };
  if (r.data.aplicarAlMes && cambios.length) {
    for (const c of cambios) {
      const cli = visibles.get(c.clienteId);
      const ref = honorarios().doc(`${c.clienteId}_abono_${r.data.aplicarAlMes}`);
      const doc = await ref.get();
      if (!doc.exists) continue; // ese mes todavía no se generó: se generará con el abono nuevo
      const h = doc.data();
      if (h.pagado > 0) { resultado.omitidos.push({ cliente: cli.razonSocial, motivo: 'ya tiene cobros en ese mes' }); continue; }
      if (c.abonoMensual === null || c.abonoMensual <= 0) { resultado.omitidos.push({ cliente: cli.razonSocial, motivo: 'se quitó el abono: borrá el honorario a mano si no corresponde' }); continue; }
      const d = conDescuento(c.abonoMensual, { descuentoPorc: cli.descuentoPorc || 0 });
      const lote = db.batch();
      lote.update(ref, { ...d, descuentoMotivo: d.descuento ? cli.descuentoMotivo ?? null : null, saldo: d.monto });
      sumarFacturado(lote, h.periodo, d.monto - h.monto);
      await lote.commit();
      resultado.honorarios += 1;
    }
  }
  res.json(resultado);
});

// ?periodo=AAAA-MM | ?clienteId=... | (nada = todo lo adeudado). Filtros extra: estado, q.
router.get('/', async (req, res) => {
  if (req.query.clienteId && !(await exigirCliente(req, res, String(req.query.clienteId)))) return;
  res.json(await consultar(req.query, await idsVisibles(req.usuario)));
});
router.get('/deudores', async (req, res) => res.json(await deudores(await idsVisibles(req.usuario))));

// Un honorario de un cliente que no puede ver es, para esta persona, un honorario inexistente.
router.param('id', async (req, res, next, id) => {
  if (req.usuario.todosLosClientes) return next();
  const doc = await honorarios().doc(id).get();
  if (doc.exists && !(await puedeVerCliente(req.usuario, doc.data().clienteId))) return res.status(404).json({ error: 'Honorario no encontrado' });
  next();
});

router.post('/', async (req, res) => {
  const r = honorarioSchema.safeParse(req.body);
  if (!r.success) return errorValidacion(res, r.error);
  if (!(await db.collection('clientes').doc(r.data.clienteId).get()).exists || !(await puedeVerCliente(req.usuario, r.data.clienteId))) {
    return res.status(400).json({ error: 'Datos inválidos', detalles: { clienteId: ['El cliente no existe'] } });
  }
  const { descuentoPorc, descuento, descuentoMotivo, ...resto } = r.data;
  const d = conDescuento(r.data.monto, { descuento, descuentoPorc });
  const nuevo = { ...resto, ...d, descuentoMotivo: d.descuento ? descuentoMotivo ?? null : null, pagado: 0, saldo: d.monto, origen: 'manual', creadoPor: req.usuario.id, creadoEn: new Date() };
  const ref = honorarios().doc();
  const lote = db.batch();
  lote.create(ref, nuevo);
  sumarFacturado(lote, nuevo.periodo, nuevo.monto);
  await lote.commit();
  res.status(201).json(salida({ id: ref.id, ...nuevo }, await mapaClientes()));
});

// Crea el honorario del mes para cada cliente ACTIVO con abono mensual. No duplica si ya existe.
router.post('/generar', async (req, res) => {
  if (!req.usuario.todosLosClientes) return res.status(403).json({ error: 'Solo quien ve todos los clientes puede generar los honorarios del mes' });
  const periodo = String(req.body.periodo || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodo)) return res.status(400).json({ error: 'Período inválido (AAAA-MM)' });
  const activos = (await todosLosClientes()).filter((c) => c.estado === 'ACTIVO');
  const conAbono = activos.filter((c) => c.abonoMensual > 0);
  const refs = conAbono.map((c) => honorarios().doc(`${c.id}_abono_${periodo}`));
  const existentes = refs.length ? await db.getAll(...refs) : [];
  const nuevos = conAbono.filter((_, i) => !existentes[i].exists);
  for (let i = 0; i < nuevos.length; i += 400) {
    const lote = db.batch();
    const tanda = nuevos.slice(i, i + 400).map((c) => ({ c, d: conDescuento(c.abonoMensual, { descuento: c.descuentoMonto > 0 ? c.descuentoMonto : undefined, descuentoPorc: c.descuentoPorc || 0 }) })); // el descuento fijo del cliente (monto o %)
    sumarFacturado(lote, periodo, redondear(tanda.reduce((t, x) => t + x.d.monto, 0)));
    for (const { c, d } of tanda) {
      lote.create(honorarios().doc(`${c.id}_abono_${periodo}`), {
        clienteId: c.id, periodo, concepto: 'Honorarios mensuales', ...d, descuentoMotivo: d.descuento ? c.descuentoMotivo ?? null : null, pagado: 0, saldo: d.monto,
        origen: 'abono', creadoPor: req.usuario.id, creadoEn: new Date(),
      });
    }
    await lote.commit();
  }
  res.status(201).json({ creados: nuevos.length, yaExistian: conAbono.length - nuevos.length, sinAbono: activos.length - conAbono.length });
});

router.patch('/:id', async (req, res) => {
  const r = honorarioCambiosSchema.safeParse(req.body);
  if (!r.success) return errorValidacion(res, r.error);
  const ref = honorarios().doc(req.params.id);
  const resultado = await db.runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (!doc.exists) return { status: 404, error: 'Honorario no encontrado' };
    const h = doc.data();
    const { descuentoPorc, descuento, descuentoMotivo, montoLista, ...otros } = r.data;
    let precios = {};
    let monto;
    if (montoLista !== undefined || descuento !== undefined || descuentoPorc !== undefined) {
      // se cambia el precio de lista y/o el descuento: el monto neto se recalcula
      const lista = montoLista ?? h.montoLista ?? redondear(h.monto + (h.descuento || 0));
      const sinCambioDeDescuento = descuento === undefined && descuentoPorc === undefined;
      const d = sinCambioDeDescuento && h.descuentoPorc ? conDescuento(lista, { descuentoPorc: h.descuentoPorc }) // si el precio de lista cambia, el % se mantiene
        : conDescuento(lista, { descuento: descuento ?? (sinCambioDeDescuento ? h.descuento || 0 : undefined), descuentoPorc });
      precios = { ...d, descuentoMotivo: d.descuento ? (descuentoMotivo !== undefined ? descuentoMotivo : h.descuentoMotivo ?? null) : null };
      monto = d.monto;
    } else {
      monto = otros.monto ?? h.monto; // monto neto a cobrar
      if (otros.monto !== undefined) precios = { montoLista: redondear(monto + (h.descuento || 0)) };
    }
    if (monto < h.pagado) return { status: 400, error: `El monto no puede ser menor a lo ya cobrado (${h.pagado})` };
    const { monto: _m, ...sinMonto } = otros;
    const cambios = { ...sinMonto, ...precios, monto, saldo: redondear(monto - h.pagado) };
    tx.update(ref, cambios);
    sumarFacturado(tx, h.periodo, monto - h.monto);
    return { ok: { id: doc.id, ...h, ...cambios } };
  });
  if (!resultado.ok) return res.status(resultado.status).json({ error: resultado.error });
  res.json(salida(resultado.ok, await mapaClientes()));
});

router.delete('/:id', requiereAdmin, async (req, res) => {
  const doc = await honorarios().doc(req.params.id).get();
  if (!doc.exists) return res.status(404).json({ error: 'Honorario no encontrado' });
  await borrarHonorarios([doc]); // también descuenta sus montos de los totales del Inicio
  res.status(204).end();
});

// ---- Cobros ----
router.get('/:id/pagos', async (req, res) => {
  const snap = await pagos().where('honorarioId', '==', req.params.id).get();
  res.json(snap.docs.map(aObjeto).sort((a, b) => b.fecha.localeCompare(a.fecha) || b.creadoEn - a.creadoEn));
});

router.post('/:id/pagos', async (req, res) => {
  const r = pagoSchema.safeParse(req.body);
  if (!r.success) return errorValidacion(res, r.error);
  const ref = honorarios().doc(req.params.id);
  const pagoRef = pagos().doc();
  const contadorRecibos = db.collection('contadores').doc('recibos');
  const { enviarRecibo: quiereRecibo, ...datosPago } = r.data;
  const pago = { ...datosPago, honorarioId: req.params.id, fecha: r.data.fecha ?? hoy(), registradoPor: req.usuario.id, creadoEn: new Date() };
  const resultado = await db.runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (!doc.exists) return { status: 404, error: 'Honorario no encontrado' };
    const h = doc.data();
    const contador = await tx.get(contadorRecibos);
    if (pago.monto > h.saldo + 0.001) return { status: 400, error: `El cobro (${pago.monto}) supera el saldo pendiente (${h.saldo})` };
    pago.clienteId = h.clienteId;
    pago.numero = (contador.exists ? contador.data().ultimo : 0) + 1; // numeración correlativa de recibos
    tx.set(contadorRecibos, { ultimo: pago.numero });
    const pagado = redondear(h.pagado + pago.monto);
    const cambios = { pagado, saldo: redondear(h.monto - pagado) };
    tx.set(pagoRef, pago);
    tx.update(ref, cambios);
    sumarCobrado(tx, pago.fecha, pago.monto);
    return { ok: { id: doc.id, ...h, ...cambios } };
  });
  if (!resultado.ok) return res.status(resultado.status).json({ error: resultado.error });
  // El recibo no puede hacer fallar el cobro: ya quedó registrado.
  const cliente = (await todosLosClientes()).find((c) => c.id === resultado.ok.clienteId);
  const recibo = quiereRecibo === false ? null : await enviarRecibo({ pago: { id: pagoRef.id, ...pago }, honorario: resultado.ok, cliente });
  res.status(201).json({ pago: { id: pagoRef.id, ...pago }, honorario: salida(resultado.ok, await mapaClientes()), recibo });
});

// Reenviar el recibo de un cobro (por ejemplo, si el cliente cambió de email o no le llegó).
router.post('/:id/pagos/:pid/recibo', async (req, res) => {
  const [hDoc, pDoc] = await Promise.all([honorarios().doc(req.params.id).get(), pagos().doc(req.params.pid).get()]);
  if (!hDoc.exists || !pDoc.exists || pDoc.data().honorarioId !== req.params.id) return res.status(404).json({ error: 'Cobro no encontrado' });
  const cliente = (await todosLosClientes()).find((c) => c.id === hDoc.data().clienteId);
  res.json({ recibo: await enviarRecibo({ pago: { id: pDoc.id, ...pDoc.data() }, honorario: { id: hDoc.id, ...hDoc.data() }, cliente, reenviar: true }) });
});

// Anular un cobro (por error de carga): solo administradores. Devuelve el saldo.
router.delete('/:id/pagos/:pid', requiereAdmin, async (req, res) => {
  const ref = honorarios().doc(req.params.id);
  const pagoRef = pagos().doc(req.params.pid);
  const resultado = await db.runTransaction(async (tx) => {
    const [doc, pagoDoc] = await Promise.all([tx.get(ref), tx.get(pagoRef)]);
    if (!doc.exists || !pagoDoc.exists || pagoDoc.data().honorarioId !== req.params.id) return { status: 404, error: 'Cobro no encontrado' };
    const h = doc.data();
    const pagado = Math.max(0, redondear(h.pagado - pagoDoc.data().monto));
    tx.delete(pagoRef);
    tx.update(ref, { pagado, saldo: redondear(h.monto - pagado) });
    sumarCobrado(tx, pagoDoc.data().fecha, -pagoDoc.data().monto);
    return { ok: true };
  });
  if (!resultado.ok) return res.status(resultado.status).json({ error: resultado.error });
  res.status(204).end();
});

module.exports = router;
