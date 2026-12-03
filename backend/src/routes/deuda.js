// Deuda del contribuyente: datos de ARCA y Rentas de un cliente, y el informe en PDF (para el cliente) y Excel (interno).
const router = require('express').Router();
const { clientesVisibles } = require('../servicios/acceso');
const deuda = require('../servicios/deuda');
const { aPdf, aXlsx } = require('../exportar/deudaInforme');
const correo = require('../correo/transporte');
const { deudaSchema, importarDeudaSchema } = require('../validacion');
const lectores = require('../servicios/deudaLectores');
const { hoy } = require('../util');

const sinCache = (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); };
router.use(sinCache);

// El cliente tiene que ser uno de los que la persona puede ver
router.param('clienteId', async (req, res, next, id) => {
  req.cliente = (await clientesVisibles(req.usuario)).find((c) => c.id === id);
  if (!req.cliente) return res.status(404).json({ error: 'Cliente no encontrado' });
  next();
});

router.get('/:clienteId', async (req, res) => {
  const datos = (await deuda.leer(req.cliente.id)) || deuda.VACIA(hoy());
  res.json({ datos, resumen: deuda.armar(req.cliente, datos).totales, actualizadoEn: datos.actualizadoEn?.toDate?.() ?? null });
});

router.put('/:clienteId', async (req, res) => {
  const r = deudaSchema.safeParse(req.body);
  if (!r.success) return res.status(400).json({ error: 'Datos inválidos', detalles: r.error.flatten().fieldErrors });
  const datos = await deuda.guardar(req.cliente.id, r.data, req.usuario.id);
  res.json({ datos, resumen: deuda.armar(req.cliente, datos).totales });
});

// Lee lo copiado de ARCA / Rentas y devuelve las filas para sumar a las tablas (no guarda: se revisa y se guarda aparte)
router.post('/:clienteId/importar', async (req, res) => {
  const r = importarDeudaSchema.safeParse(req.body);
  if (!r.success) return res.status(400).json({ error: 'Datos inválidos', detalles: r.error.flatten().fieldErrors });
  const { tipo, texto, fecha, codigo, rubro, objeto, plan, tipoPlan } = r.data;
  const vacio = { arca: [], planCuotas: [], planes: [], rentas: [], proximos: [] };
  try {
    const filas = {
      sct: () => lectores.sct(texto, fecha),
      'rentas-listado': () => ({ rentas: lectores.rentasListado(texto, codigo) }),
      'rentas-cuotas': () => ({ rentas: lectores.rentasCuotas(texto, rubro, objeto) }),
      'planes-lista': () => ({ planes: lectores.planesLista(texto) }),
      plan: () => lectores.plan(texto, { numero: plan, tipo: tipoPlan }, fecha),
    }[tipo]();
    res.json({ ...vacio, ...filas });
  } catch (e) {
    if (e instanceof lectores.ErrorLectura) return res.status(400).json({ error: e.message });
    throw e;
  }
});

async function resumenDe(req, res) {
  const datos = await deuda.leer(req.cliente.id);
  if (!datos) { res.status(404).json({ error: 'Todavía no hay datos de deuda cargados para este cliente.' }); return null; }
  return deuda.armar(req.cliente, datos);
}

router.get('/:clienteId/informe.pdf', async (req, res) => {
  const resumen = await resumenDe(req, res);
  if (!resumen) return;
  const pdf = await aPdf({ estudio: correo.estudio(), resumen });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${deuda.nombreArchivo(resumen, 'pdf')}"`);
  res.send(pdf);
});

router.get('/:clienteId/informe.xlsx', async (req, res) => {
  const resumen = await resumenDe(req, res);
  if (!resumen) return;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${deuda.nombreArchivo(resumen, 'xlsx')}"`);
  res.send(await aXlsx({ resumen }));
});

module.exports = router;
