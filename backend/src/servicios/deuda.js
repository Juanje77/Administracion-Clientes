// Deuda del contribuyente: lo que debe un cliente a hoy en ARCA y en Rentas La Pampa, con el detalle por impuesto/cuota.
// Los datos de cada cliente se guardan en `deudas/{clienteId}` (cargados a mano o por el bot de consulta) y de ahí
// se arma el resumen para el PDF del cliente y el Excel interno. `armar` es una función pura.
const { db } = require('../db');
const { redondear } = require('./honorarios');

const VACIA = (fecha) => ({ fecha, arca: [], planCuotas: [], planes: [], rentas: [], proximos: [], noConsultado: [] });

async function leer(clienteId) {
  const d = await db.collection('deudas').doc(clienteId).get();
  return d.exists ? d.data() : null;
}

async function guardar(clienteId, datos, usuarioId) {
  const doc = { ...datos, clienteId, actualizadoPor: usuarioId, actualizadoEn: new Date() };
  await db.collection('deudas').doc(clienteId).set(doc);
  return doc;
}

const suma = (xs) => redondear(xs.reduce((t, x) => t + (x || 0), 0));

// datos: lo guardado ({fecha, arca, planCuotas, planes, rentas, proximos, noConsultado}); cliente: {razonSocial, cuit}
function armar(cliente, datos) {
  const hoy = datos.fecha;
  const arca = (datos.arca || []).filter((f) => f.capital || f.intereses).map((f) => ({ ...f, total: redondear(f.capital + f.intereses) }));
  arca.sort((a, b) => (a.vencimiento || '9999').localeCompare(b.vencimiento || '9999') || a.impuesto.localeCompare(b.impuesto, 'es'));

  // planes: las cuotas vencidas se agrupan por plan; el saldo es informativo
  const planes = new Map();
  for (const p of datos.planes || []) planes.set(p.plan, { numero: p.plan, tipo: p.tipo, saldo: p.saldo, vencidas: [] });
  for (const c of datos.planCuotas || []) {
    if (!planes.has(c.plan)) planes.set(c.plan, { numero: c.plan, tipo: c.tipo, saldo: 0, vencidas: [] });
    planes.get(c.plan).vencidas.push({ cuota: c.cuota, vencimiento: c.vencimiento, importe: c.importe });
  }
  const listaPlanes = [...planes.values()].map((p) => ({ ...p, deuda_vencida: suma(p.vencidas.map((v) => v.importe)) }));

  // Rentas: vencida si el vencimiento es anterior a la fecha del informe (vence hoy = por vencer); sin fecha = vencida
  const venc = (r) => !r.vencimiento || r.vencimiento < hoy;
  const rentasVencidas = (datos.rentas || []).filter(venc);
  const rentasPorVencer = (datos.rentas || []).filter((r) => !venc(r));
  const rubros = new Map();
  for (const r of rentasVencidas) {
    const k = r.rubro || 'Otros';
    rubros.set(k, [...(rubros.get(k) || []), r]);
  }

  const proximos = [
    ...(datos.proximos || []).map((p) => ({ fecha: p.fecha, origen: 'ARCA', detalle: p.detalle, importe: p.importe ?? null })),
    ...rentasPorVencer.map((r) => ({ fecha: r.vencimiento, origen: 'Rentas La Pampa', detalle: `${r.rubro} ${r.objeto} - cuota ${r.cuota}`.replace(/\s+/g, ' ').trim(), importe: r.total })),
  ].sort((a, b) => a.fecha.localeCompare(b.fecha));

  const arcaTotal = redondear(suma(arca.map((f) => f.total)) + suma(listaPlanes.map((p) => p.deuda_vencida)));
  const rentasTotal = suma(rentasVencidas.map((r) => r.total));
  const noConsultado = datos.noConsultado || [];
  return {
    cliente: { razon_social: cliente.razonSocial, cuit: cliente.cuit || '' },
    fecha: hoy,
    arca: { deuda: arca, planes: listaPlanes },
    rentas: { vencidas: rentasVencidas, rubros: [...rubros].map(([rubro, filas]) => ({ rubro, filas, total: suma(filas.map((f) => f.total)) })) },
    proximos,
    totales: {
      arca: arcaTotal, rentas: rentasTotal, general: redondear(arcaTotal + rentasTotal),
      por_vencer: suma(proximos.map((p) => p.importe)), saldo_planes: suma(listaPlanes.map((p) => p.saldo)),
    },
    noConsultado,
    parcial: noConsultado.length > 0,
  };
}

const nombreArchivo = (resumen, ext) => `Deuda ${String(resumen.cliente.razon_social).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()} ${resumen.fecha}.${ext}`;

module.exports = { VACIA, leer, guardar, armar, nombreArchivo };
