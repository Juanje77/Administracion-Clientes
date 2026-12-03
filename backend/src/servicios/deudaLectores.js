// Lectores de las pantallas de ARCA y Rentas La Pampa (JSON/HTML copiados del sitio) que llenan las tablas del informe
// de deuda. Sin red ni navegador: reciben el texto y devuelven filas listas para cargar. Si algo no se entiende
// lanzan ErrorLectura (nunca se inventan importes).
const { parse } = require('node-html-parser');
const { redondear } = require('./honorarios');

class ErrorLectura extends Error {}

const sinTildes = (t) => String(t || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const limpio = (t) => String(t ?? '').replace(/[\s ]+/g, ' ').trim();
const f2 = (n) => redondear(Number(n) || 0);

// '1.081.815,84', '781216,43', '$ 0,00', '-' o '' -> número
function numero(texto) {
  const t = String(texto ?? '').replace(/\./g, '').replace(/[^0-9,\-]/g, '');
  if (!/\d/.test(t)) return 0;
  const n = Number(t.replace(',', '.'));
  if (Number.isNaN(n)) throw new ErrorLectura(`importe que no se entiende: «${texto}»`);
  return n;
}

const aIso = (dmy) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(dmy || '').trim());
  if (!m) throw new ErrorLectura(`fecha que no se entiende: «${dmy}»`);
  return `${m[3]}-${m[2]}-${m[1]}`;
};
const sumarDias = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

const json = (texto, que) => {
  try { return JSON.parse(texto); } catch { throw new ErrorLectura(`No se pudo leer ${que}: el texto pegado no es JSON válido. Copiá la respuesta completa.`); }
};

// ---------------- ARCA - Cuentas Tributarias (JSON) ----------------
const SOBRE = 'afip.dit.sct.restaccessCommon.model.Respuesta';

// periodoFiscal de SCT -> [año, mes]; mes 0 = anual. Formatos AAAAMM00 / AAAA0000, AAAAMM y AAAA.
function anioMes(periodo) {
  const p = Number(periodo) || 0;
  if (p >= 10_000_000 && p <= 99_999_999) return [Math.floor(p / 10000), Math.floor(p / 100) % 100];
  if (p >= 100_000 && p <= 999_999) return [Math.floor(p / 100), p % 100];
  if (p >= 1900 && p <= 9999) return [p, 0];
  return null;
}
function periodoTexto(periodo, cuota = 0) {
  const par = anioMes(periodo);
  if (!par) return String(Number(periodo) || 0);
  const [anio, mes] = par;
  if (mes) return `${String(mes).padStart(2, '0')}/${anio}`;
  return cuota ? `${anio} - anticipo ${cuota}` : String(anio);
}
const lista = (v) => (!v ? [] : Array.isArray(v) ? v : [v]);
const fechaCorta = (v) => (v ? String(v).slice(0, 10) : '');

// Respuesta de Cuentas Tributarias -> { arca: [...], proximos: [...] }. Sirve la de deuda con vencimiento, la de deuda sin
// vencimiento y la de vencimientos próximos (se puede pegar una por vez).
function sct(texto, hoy) {
  const cuerpo = json(texto, 'la respuesta de Cuentas Tributarias')[SOBRE];
  if (!cuerpo) throw new ErrorLectura('No parece la respuesta de Cuentas Tributarias de ARCA (falta el sobre "restaccessCommon").');
  if ((cuerpo.status || {}).tipoEstado !== 'SUCCESS') throw new ErrorLectura('Cuentas Tributarias respondió con error.');
  const data = cuerpo.data || {};
  const vistos = new Set();
  const arca = [];
  for (const r of lista(data.deuda)) {
    if (r.id !== undefined) { if (vistos.has(r.id)) continue; vistos.add(r.id); }
    const nombre = [r.impuestoView, r.conceptoView].filter(Boolean).join(' - ');
    arca.push({
      impuesto: nombre.slice(0, 120), periodo: periodoTexto(r.periodoFiscal, Number(r.anticipocuota) || 0), vencimiento: fechaCorta(r.fechaVencimiento),
      capital: f2(r.importe), intereses: f2(Number(r.importeInteresesResarcitorios || 0) + Number(r.importeInteresesPunitorios || 0)),
    });
  }
  const hasta = sumarDias(hoy, 30);
  const proximos = [];
  for (const r of lista(data.vencimiento)) {
    const fecha = fechaCorta(r.fechaVencimiento);
    if (!fecha || fecha < hoy || fecha > hasta) continue;
    const periodo = periodoTexto(r.periodoFiscal, Number(r.anticipoCuota) || 0);
    let detalle = `${r.impuestoView || ''} - ${r.conceptoView || ''}`;
    if (anioMes(r.periodoFiscal)) detalle += ` (${periodo})`;
    proximos.push({ fecha, detalle: detalle.slice(0, 160), importe: '' });
  }
  if (!arca.length && !proximos.length && !data.deuda && !data.vencimiento) throw new ErrorLectura('La respuesta no trae deuda ni vencimientos (viene vacía).');
  return { arca, proximos };
}

// ---------------- Rentas La Pampa (JSON de los listados) ----------------
// Columnas de cada listado, según el sitio: [objeto, descripción, columnas que suman el importe, vencimiento propio]
const COLUMNAS = {
  VEHICULOS: [0, 1, [4], null], INMUEBLES: [0, 1, [4], null], INGRESOS_BRUTOS: [0, 1, [4], null], FINANCIACION: [0, 1, [4], null],
  BOLETAS_DEUDA: [0, 1, [4], null], NEGAT_PAGO_VEHICULOS: [0, 3, [4], null], CONTRATOS_VARIOS: [0, 1, [4], null], TASAS_JUDICIALES: [0, 1, [2], null],
  SELLOS_AGENTES: [1, 2, [7, 8], [6, 3, null]], CREDITOS_FISCALES: [1, 2, [5, 6], [7, 3, 4]],
};
const RUBROS = {
  VEHICULOS: 'Impuesto a los vehículos', INMUEBLES: 'Impuesto inmobiliario', INGRESOS_BRUTOS: 'Ingresos brutos', FINANCIACION: 'Financiación',
  BOLETAS_DEUDA: 'Boletas de deuda', NEGAT_PAGO_VEHICULOS: 'Negativa de pago de vehículos', CONTRATOS_VARIOS: 'Contratos varios',
  TASAS_JUDICIALES: 'Tasas judiciales', SELLOS_AGENTES: 'Sellos de agentes', CREDITOS_FISCALES: 'Créditos fiscales',
};
const celda = (f, i) => {
  if (!Array.isArray(f) || f.length <= i) throw new ErrorLectura(`fila con ${Array.isArray(f) ? f.length : 0} columnas`);
  return f[i];
};
const celdaTexto = (c) => limpio(String(c ?? '').replace(/<[^>]*>/g, ' '));

// Listado de un rubro (un renglón por patente, partida o cuenta, con su deuda exigible) -> filas de rentas.
// En los listados que traen su propio vencimiento (sellos de agentes, créditos fiscales) cada fila es una cuota.
function rentasListado(texto, codigo) {
  if (!COLUMNAS[codigo]) throw new ErrorLectura('Rubro de Rentas desconocido.');
  const [obj, desc, montos, venc] = COLUMNAS[codigo];
  const j = json(texto, 'el listado de Rentas');
  if (!Array.isArray(j.aaData)) throw new ErrorLectura('No parece un listado de Rentas (falta "aaData").');
  return j.aaData.map((f) => {
    const partes = montos.map((i) => f2(numero(celdaTexto(celda(f, i)))));
    const total = f2(partes.reduce((t, x) => t + x, 0));
    const objeto = `${celdaTexto(celda(f, obj))}${celdaTexto(celda(f, desc)) && !venc ? ` - ${celdaTexto(celda(f, desc))}` : ''}`.slice(0, 60);
    if (venc) {
      const [cv, ca, cc] = venc;
      return { rubro: RUBROS[codigo], objeto, cuota: `${celdaTexto(celda(f, ca))}${cc === null ? '' : `/${celdaTexto(celda(f, cc))}`}`, vencimiento: aIso(celdaTexto(celda(f, cv))), total };
    }
    // sin detalle por cuota: se cuenta como deuda vencida (sin fecha)
    return { rubro: RUBROS[codigo], objeto, cuota: 'sin detalle por cuota', vencimiento: '', total };
  });
}

// Cuotas de un objeto (LISTADO_CUOTAS: Año, Cuota, Fecha Vto., Importe, Importe1, Interés, Subtotal, Selec) -> filas de rentas
function rentasCuotas(texto, rubro, objeto) {
  const j = json(texto, 'el detalle de cuotas de Rentas');
  if (!Array.isArray(j.aaData)) throw new ErrorLectura('No parece el detalle de cuotas de Rentas (falta "aaData").');
  return j.aaData.map((f) => ({
    rubro: String(rubro || '').slice(0, 120), objeto: String(objeto || '').slice(0, 60),
    cuota: `${celdaTexto(celda(f, 0))}/${celdaTexto(celda(f, 1))}`, vencimiento: aIso(celdaTexto(celda(f, 2))), total: f2(numero(celdaTexto(celda(f, 6)))),
  }));
}

// ---------------- ARCA - Mis Facilidades (HTML) ----------------
const celdas = (tr) => tr.querySelectorAll('td').map((td) => limpio(td.text));
const FECHA = /^\d{2}\/\d{2}\/\d{4}$/;

// Pantalla con la lista de planes -> planes vigentes [{plan, tipo, saldo:0}]
function planesLista(html) {
  const root = parse(String(html || ''));
  const tablas = root.querySelectorAll('table');
  const tabla = tablas.find((t) => (t.getAttribute('class') || '').includes('searchTable') || t.querySelectorAll('th').some((th) => sinTildes(th.text).includes('consolidado')));
  if (!tabla) throw new ErrorLectura('No se encontró la tabla de planes de Mis Facilidades en el texto pegado.');
  const planes = [];
  for (const tr of tabla.querySelectorAll('tr')) {
    const c = celdas(tr);
    if (c.length < 7) continue;
    if (sinTildes(c[6]) === 'vigente') planes.push({ plan: c[1], tipo: c[3], saldo: 0 });
  }
  return planes;
}

const esPie = (c) => c[0].toLowerCase().startsWith('total') || c.some((x) => /^\d+\s*[°º]?\s*vencimiento$/i.test(x));
function monto(texto, fila) {
  const t = texto.trim();
  if (t === '' || t === '-') return 0;
  if (!/^\$?\s*-?[\d.]+(,\d+)?$/.test(t)) throw new ErrorLectura(`no se pudo leer el importe «${texto}» de la fila «${fila.join(' | ')}»`);
  return numero(t);
}

// Cuotas del plan: dos filas por cuota (1.º y 2.º vencimiento); se saltean los pies de tabla
function cuotasPlan(root) {
  const tabla = root.querySelector('#tableDetallePlanPago');
  if (!tabla) return null;
  const cuotas = [];
  for (const tr of tabla.querySelectorAll('tr')) {
    let c = celdas(tr);
    if (!c.length || esPie(c)) continue;
    if (c.length === 4 && FECHA.test(c[3]) && cuotas.length) c = ['', '', ...c];
    if (c.length < 6 || !FECHA.test(c[5])) {
      if (c.some((x) => /\d{2}\/\d{2}\/\d{4}/.test(x)) || /^\d+$/.test(c[0])) throw new ErrorLectura(`no se pudo leer la fila «${c.join(' | ')}» del plan de pago`);
      continue;
    }
    const v = { fecha: aIso(c[5]), total: monto(c[4], c) };
    if (/^\d+$/.test(c[0])) cuotas.push({ cuota: Number(c[0]), capital: monto(c[1], c), vencimientos: [v] });
    else if (c[0] === '' && cuotas.length) cuotas[cuotas.length - 1].vencimientos.push(v);
    else throw new ErrorLectura(`no se pudo leer la fila «${c.join(' | ')}» del plan de pago`);
  }
  return cuotas;
}
function cuotasPagas(root) {
  const pagas = new Set();
  const tabla = root.querySelector('#tableDetallePagos');
  if (!tabla) return pagas;
  for (const tr of tabla.querySelectorAll('tr')) {
    const c = celdas(tr);
    if (c.length >= 8 && /^\d+$/.test(c[0]) && sinTildes(c[7]).includes('cancelada')) pagas.add(Number(c[0]));
  }
  return pagas;
}

// ¿La pantalla es la del plan `nro`? Por la cabecera del plan o por «Nro de plan: …»; null si la pantalla no lo dice
const NRO_PLAN_ID = 'ContentPlaceHolder1_CabeceraPlanesEnviados_cab_nroPlan';
function esElPlan(root, nro) {
  const span = root.querySelector(`#${NRO_PLAN_ID}`);
  if (span && limpio(span.text)) return limpio(span.text).toLowerCase() === nro.toLowerCase();
  const m = /nro\.?\s*de\s*plan\s*:?\s*([A-Za-z0-9]+)/i.exec(limpio(root.text));
  return m ? m[1].toLowerCase() === nro.toLowerCase() : null;
}

// Pantalla del detalle de UN plan -> { planes: [{plan, tipo, saldo}], planCuotas: cuotas vencidas impagas, proximos: cuotas de los próximos 30 días }
function plan(html, { numero: nroPlan, tipo = '' }, hoy) {
  const nro = String(nroPlan || '').trim();
  if (!nro) throw new ErrorLectura('Indicá el número del plan.');
  const root = parse(String(html || ''));
  if (esElPlan(root, nro) === false) throw new ErrorLectura(`La pantalla pegada es de otro plan, no del ${nro}. No se leyó para no mezclar datos.`);
  const cuotas = cuotasPlan(root);
  if (cuotas === null) throw new ErrorLectura('No se encontró la tabla del plan de pago (tableDetallePlanPago) en el texto pegado.');
  const pagas = cuotasPagas(root);
  const hasta = sumarDias(hoy, 30);
  const planCuotas = [];
  const proximos = [];
  let saldo = 0;
  for (const c of cuotas) {
    if (pagas.has(c.cuota) || !c.vencimientos.length) continue;
    saldo += c.capital;
    const primero = c.vencimientos[0];
    if (primero.fecha < hoy) {
      const ultimo = c.vencimientos.filter((v) => v.fecha < hoy).at(-1);
      planCuotas.push({ plan: nro, tipo, cuota: String(c.cuota), vencimiento: ultimo.fecha, importe: f2(ultimo.total) });
    } else if (primero.fecha <= hasta) {
      proximos.push({ fecha: primero.fecha, detalle: `Plan ${nro} - Cuota ${c.cuota}`, importe: f2(primero.total) });
    }
  }
  return { planes: [{ plan: nro, tipo, saldo: f2(saldo) }], planCuotas, proximos };
}

module.exports = { ErrorLectura, numero, anioMes, periodoTexto, sct, rentasListado, rentasCuotas, planesLista, plan, RUBROS };
