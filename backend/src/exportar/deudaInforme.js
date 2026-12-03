// Informe de deuda del contribuyente: PDF para el cliente (resumen en la primera hoja y el detalle a continuación) y
// Excel interno. Recibe el resumen que arma `servicios/deuda.armar`.
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const writeXlsxFile = require('write-excel-file/node').default;

const AZUL = '#0c284b';
const TENUE = '#5b6d84';
const LINEA = '#cfd6e0';
const ROJO = '#a33a2f';
const VERDE = '#2f6b4f';
const ZEBRA = '#f4f5f7';
const LOGO = path.join(__dirname, '../correo/logo-estudio.png');
const dinero = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 2 });
const pesos = (v) => dinero.format(v || 0);
const fecha = (f) => (f ? f.split('-').reverse().join('/') : '');
const cuitFmt = (c) => { const d = String(c || '').replace(/\D/g, ''); return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : String(c || ''); };
const PARCIAL = 'El total solo incluye lo que se pudo consultar: lo que figura como "No consultado" no está sumado.';

function ajustar(doc, texto, ancho) {
  let t = String(texto ?? '');
  if (doc.widthOfString(t) <= ancho) return t;
  while (t.length > 1 && doc.widthOfString(`${t}…`) > ancho) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

// columnas: [{ t, w (fracción), a }]; filas: arrays de texto, { grupo } o { total: [...] }
function tabla(doc, ancho, columnas, filas, y) {
  const anchos = columnas.map((c) => ancho * c.w);
  const fila = (vals, yy, { negrita = false, fondo = null, color = '#14202e' } = {}) => {
    if (fondo) doc.rect(40, yy - 4, ancho, 20).fill(fondo);
    doc.fillColor(color).font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
    let x = 40;
    vals.forEach((v, i) => { doc.text(ajustar(doc, v, anchos[i] - 8), x + 4, yy, { width: anchos[i] - 8, align: columnas[i].a, lineBreak: false }); x += anchos[i]; });
  };
  const cab = () => { fila(columnas.map((c) => c.t.toUpperCase()), y, { negrita: true, color: '#ffffff', fondo: AZUL }); y += 22; };
  if (y > doc.page.height - 110) { doc.addPage(); y = 50; }
  cab();
  let n = 0;
  for (const f of filas) {
    if (y > doc.page.height - 70) { doc.addPage(); y = 50; cab(); }
    if (f.grupo) { fila([f.grupo, ...columnas.slice(1).map(() => '')], y, { negrita: true, fondo: '#e9efee' }); n = 0; }
    else if (f.total) { doc.moveTo(40, y - 3).lineTo(40 + ancho, y - 3).strokeColor(AZUL).lineWidth(0.8).stroke(); fila(f.total, y, { negrita: true }); }
    else fila(f, y, { fondo: n++ % 2 ? ZEBRA : null });
    y += 18;
  }
  return y + 8;
}

function titulo(doc, texto, y, color = AZUL) {
  if (y > doc.page.height - 110) { doc.addPage(); y = 50; }
  doc.fillColor(color).font('Helvetica-Bold').fontSize(11).text(texto, 40, y, { lineBreak: false });
  return y + 18;
}

function caja(doc, x, y, w, alto, { titulo: t, valor, color, filas }) {
  doc.rect(x, y, w, alto).lineWidth(0.8).strokeColor(LINEA).stroke();
  doc.fillColor(TENUE).font('Helvetica').fontSize(7.5).text(t.toUpperCase(), x + 6, y + 6, { width: w - 12, lineBreak: false });
  doc.fillColor(color).font('Helvetica-Bold').fontSize(12.5).text(ajustar(doc, valor, w - 12), x + 6, y + 18, { width: w - 12, lineBreak: false });
  let yy = y + 38;
  doc.font('Helvetica').fontSize(8);
  for (const [e, m] of filas.slice(0, 4)) {
    doc.fillColor(TENUE).text(ajustar(doc, e, w - 12 - (m ? 66 : 0)), x + 6, yy, { width: w - 12, lineBreak: false });
    if (m) doc.fillColor('#14202e').text(m, x + 6, yy, { width: w - 12, align: 'right', lineBreak: false });
    yy += 11;
  }
}

function conMayor(items, max = 3) {
  const orden = items.filter((i) => i[1] > 0.005).sort((a, b) => b[1] - a[1]);
  const vis = orden.length > max ? [...orden.slice(0, max - 1), ['Otros', orden.slice(max - 1).reduce((t, i) => t + i[1], 0)]] : orden;
  return vis.map(([e, v]) => [e, pesos(v)]);
}

function aPdf({ estudio, resumen }) {
  return new Promise((resolve, reject) => {
    const c = resumen.cliente;
    const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: { Title: `Estado de deuda - ${c.razon_social}`, Author: estudio } });
    const partes = [];
    doc.on('data', (d) => partes.push(d));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);
    const ancho = doc.page.width - 80;
    const t = resumen.totales;

    doc.rect(0, 0, doc.page.width, 78).fill(AZUL);
    if (fs.existsSync(LOGO)) doc.image(LOGO, 40, 16, { width: 46, height: 46 });
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(16).text(String(estudio).toUpperCase(), 98, 30, { width: ancho - 58, lineBreak: false, ellipsis: true });

    doc.fillColor(AZUL).font('Helvetica-Bold').fontSize(18).text('ESTADO DE DEUDA FISCAL', 40, 98, { lineBreak: false });
    doc.fillColor(TENUE).font('Helvetica').fontSize(10).text(`al ${fecha(resumen.fecha)}`, 40, 100, { width: ancho, align: 'right', lineBreak: false });
    doc.fillColor('#14202e').font('Helvetica-Bold').fontSize(12).text(c.razon_social, 40, 124, { width: ancho });
    doc.fillColor(TENUE).font('Helvetica').fontSize(9.5);
    if (c.cuit) doc.text(`CUIT ${cuitFmt(c.cuit)}`, 40, doc.y + 2);

    // Deuda vencida total
    let y = doc.y + 14;
    const sinDeuda = !resumen.parcial && t.general < 0.005;
    const colorTotal = sinDeuda ? VERDE : ROJO;
    const lineaParcial = resumen.parcial ? `No consultado: ${resumen.noConsultado.map((n) => n.fuente).join(', ')}` : '';
    const alto = lineaParcial ? 64 : 52;
    doc.rect(40, y, ancho, alto).lineWidth(1).strokeColor(colorTotal).stroke();
    doc.fillColor(colorTotal).font('Helvetica-Bold').fontSize(9).text(`DEUDA VENCIDA HOY${resumen.parcial ? ' (parcial)' : ''}`, 52, y + 9, { lineBreak: false });
    doc.fillColor(TENUE).font('Helvetica').fontSize(8.5).text('capital + intereses calculados a hoy', 52, y + 22, { lineBreak: false });
    doc.fillColor(colorTotal).font('Helvetica-Bold').fontSize(sinDeuda ? 16 : 22).text(sinDeuda ? 'Sin deuda vencida' : pesos(t.general), 52, y + 14, { width: ancho - 24, align: 'right', lineBreak: false });
    if (lineaParcial) doc.fillColor(ROJO).font('Helvetica').fontSize(8.5).text(ajustar(doc, lineaParcial, ancho - 24), 52, y + 48, { width: ancho - 24, lineBreak: false });
    y += alto + 12;

    // Un recuadro por organismo
    const noCons = (txt) => resumen.noConsultado.some((n) => n.fuente.toLowerCase().includes(txt));
    const gruposArca = {};
    for (const f of resumen.arca.deuda) gruposArca[f.impuesto || 'Otros'] = (gruposArca[f.impuesto || 'Otros'] || 0) + f.total;
    const cuotasPlan = resumen.arca.planes.reduce((n, p) => n + p.vencidas.length, 0);
    const planesVencido = resumen.arca.planes.reduce((n, p) => n + p.deuda_vencida, 0);
    if (planesVencido) gruposArca['Cuotas de planes'] = planesVencido;
    const w = (ancho - 12) / 3;
    caja(doc, 40, y, w, 84, { titulo: 'ARCA · vencido', valor: noCons('arca') && t.arca === 0 ? 'No consultado' : pesos(t.arca), color: t.arca > 0 ? ROJO : noCons('arca') ? TENUE : VERDE, filas: conMayor(Object.entries(gruposArca)) });
    const gruposRentas = resumen.rentas.rubros.map((r) => [r.rubro || 'Otros', r.total]);
    caja(doc, 40 + w + 6, y, w, 84, { titulo: 'Rentas La Pampa · vencido', valor: noCons('rentas') && t.rentas === 0 ? 'No consultado' : pesos(t.rentas), color: t.rentas > 0 ? ROJO : noCons('rentas') ? TENUE : VERDE, filas: conMayor(gruposRentas) });
    const hayPlanes = resumen.arca.planes.length > 0;
    caja(doc, 40 + 2 * (w + 6), y, w, 84, {
      titulo: 'Planes de pago ARCA',
      valor: !hayPlanes ? 'Sin planes' : cuotasPlan ? `${cuotasPlan} cuota${cuotasPlan > 1 ? 's' : ''} vencida${cuotasPlan > 1 ? 's' : ''}` : 'Al día',
      color: !hayPlanes ? TENUE : cuotasPlan ? ROJO : VERDE,
      filas: hayPlanes ? [['Planes vigentes', String(resumen.arca.planes.length)], ['Saldo en cuotas', pesos(t.saldo_planes)], ['(informativo)', '']] : [],
    });
    y += 98;

    // Lo que viene
    y = titulo(doc, 'Lo que viene (próximos vencimientos, no incluidos en la deuda vencida)', y, AZUL);
    if (!resumen.proximos.length) { doc.fillColor(TENUE).font('Helvetica-Oblique').fontSize(9).text('Sin vencimientos próximos.', 44, y); y += 18; }
    else {
      const filas = resumen.proximos.map((p) => [fecha(p.fecha), p.detalle, p.origen, p.importe === null ? 'a confirmar' : pesos(p.importe)]);
      filas.push({ total: ['', 'TOTAL (sin los "a confirmar")', '', pesos(t.por_vencer)] });
      y = tabla(doc, ancho, [{ t: 'Fecha', w: 0.13, a: 'left' }, { t: 'Concepto', w: 0.5, a: 'left' }, { t: 'Organismo', w: 0.17, a: 'left' }, { t: 'Importe', w: 0.2, a: 'right' }], filas, y);
    }

    // Detalle ARCA
    doc.addPage();
    y = 50;
    doc.fillColor(AZUL).font('Helvetica-Bold').fontSize(13).text('Detalle de la deuda', 40, y, { lineBreak: false });
    doc.fillColor(TENUE).font('Helvetica').fontSize(9).text(`${c.razon_social} · al ${fecha(resumen.fecha)}`, 40, y + 2, { width: ancho, align: 'right', lineBreak: false });
    y += 28;
    y = titulo(doc, `ARCA - Deuda vencida por impuesto · ${pesos(resumen.arca.deuda.reduce((s, f) => s + f.total, 0))}`, y);
    if (!resumen.arca.deuda.length) { doc.fillColor(TENUE).font('Helvetica-Oblique').fontSize(9).text(noCons('arca') ? 'No consultado (ver aclaraciones).' : 'Sin deuda registrada.', 44, y); y += 20; }
    else {
      const filas = [];
      const porImp = new Map();
      for (const f of resumen.arca.deuda) porImp.set(f.impuesto || 'Otros', [...(porImp.get(f.impuesto || 'Otros') || []), f]);
      for (const [imp, fs] of porImp) {
        filas.push({ grupo: imp });
        fs.forEach((f) => filas.push([f.periodo, fecha(f.vencimiento), pesos(f.capital), pesos(f.intereses), pesos(f.total)]));
        if (porImp.size > 1) filas.push({ total: [`Subtotal ${imp}`.slice(0, 40), '', pesos(fs.reduce((s, f) => s + f.capital, 0)), pesos(fs.reduce((s, f) => s + f.intereses, 0)), pesos(fs.reduce((s, f) => s + f.total, 0))] });
      }
      y = tabla(doc, ancho, [{ t: 'Período', w: 0.24, a: 'left' }, { t: 'Vencimiento', w: 0.16, a: 'left' }, { t: 'Capital', w: 0.2, a: 'right' }, { t: 'Intereses', w: 0.2, a: 'right' }, { t: 'Total', w: 0.2, a: 'right' }], filas, y);
    }

    y = titulo(doc, `ARCA - Planes de pago (Mis Facilidades)${hayPlanes ? '' : ' · sin planes'}`, y);
    if (hayPlanes) {
      const filas = [];
      for (const p of resumen.arca.planes) {
        filas.push({ grupo: `Plan N° ${p.numero}${p.tipo ? ` - ${p.tipo}` : ''}` });
        p.vencidas.forEach((v) => filas.push([`Cuota ${v.cuota}`, fecha(v.vencimiento), pesos(v.importe)]));
        filas.push({ total: [`Vencido del plan · saldo informativo ${pesos(p.saldo)}`, '', pesos(p.deuda_vencida)] });
      }
      y = tabla(doc, ancho, [{ t: 'Cuota', w: 0.5, a: 'left' }, { t: 'Vencimiento', w: 0.25, a: 'left' }, { t: 'Importe', w: 0.25, a: 'right' }], filas, y);
    }

    y = titulo(doc, `Rentas La Pampa - por rubro, objeto y cuota · ${pesos(t.rentas)}`, y);
    if (!resumen.rentas.rubros.length) { doc.fillColor(TENUE).font('Helvetica-Oblique').fontSize(9).text(noCons('rentas') ? 'No consultado (ver aclaraciones).' : 'Sin deuda registrada.', 44, y); y += 20; }
    else {
      const filas = [];
      for (const r of resumen.rentas.rubros) {
        filas.push({ grupo: r.rubro || 'Otros' });
        r.filas.forEach((f) => filas.push([f.objeto, f.cuota, fecha(f.vencimiento), pesos(f.total)]));
        filas.push({ total: [`Subtotal ${r.rubro}`.slice(0, 40), '', '', pesos(r.total)] });
      }
      filas.push({ total: ['TOTAL VENCIDO', '', '', pesos(t.rentas)] });
      y = tabla(doc, ancho, [{ t: 'Objeto', w: 0.34, a: 'left' }, { t: 'Cuota', w: 0.22, a: 'left' }, { t: 'Vencimiento', w: 0.2, a: 'left' }, { t: 'Total', w: 0.24, a: 'right' }], filas, y);
    }

    // Aclaraciones
    y = titulo(doc, 'Aclaraciones', y);
    const notas = ['Los intereses están calculados a la fecha indicada y pueden cambiar si el pago se hace después.'];
    if (resumen.proximos.length) notas.push('Lo que viene no está incluido en la deuda vencida.');
    if (hayPlanes) notas.push('El saldo de los planes de pago es informativo: no se suma a la deuda vencida.');
    if (resumen.parcial) notas.push(PARCIAL);
    resumen.noConsultado.forEach((n) => notas.push(`No consultado - ${n.fuente}: ${n.motivo || 'sin motivo'}.`));
    doc.fillColor('#14202e').font('Helvetica').fontSize(9);
    doc.x = 40; doc.y = y;
    for (const n of notas) { if (doc.y > doc.page.height - 70) doc.addPage(); doc.text(`- ${n}`, 44, doc.y + 2, { width: ancho - 8 }); }

    const pag = doc.bufferedPageRange();
    for (let i = 0; i < pag.count; i++) {
      doc.switchToPage(i);
      doc.page.margins.bottom = 0; // el pie va dentro del margen: sin esto pdfkit agrega una página en blanco
      doc.font('Helvetica').fontSize(8).fillColor(TENUE).text(`${estudio} · Página ${i + 1} de ${pag.count}`, 40, doc.page.height - 30, { width: ancho, align: 'right', lineBreak: false });
    }
    doc.end();
  });
}

// ---------- Excel interno ----------
const num = (v) => (v === null || v === undefined || v === '' ? { value: '', type: String } : { value: v, type: Number, format: '#,##0.00' });
const txt = (v) => ({ value: v === null || v === undefined ? '' : String(v), type: String });
const cab = (cols) => cols.map((c) => ({ value: c, fontWeight: 'bold' }));
const anchos = (xs) => xs.map((width) => ({ width }));

async function aXlsx({ resumen }) {
  const t = resumen.totales;
  const c = resumen.cliente;
  const hojas = [];
  const resumenFilas = [
    [txt('Cliente'), txt(c.razon_social)], [txt('CUIT'), txt(cuitFmt(c.cuit))], [txt('Fecha'), txt(fecha(resumen.fecha))],
    [txt('Deuda vencida ARCA'), num(t.arca)], [txt('Deuda vencida Rentas'), num(t.rentas)],
    [{ value: `Total general${resumen.parcial ? ' (parcial)' : ''}`, type: String, fontWeight: 'bold' }, { ...num(t.general), fontWeight: 'bold' }],
    [txt('Próximos vencimientos (informativo)'), num(t.por_vencer)], [txt('Saldo de planes (informativo)'), num(t.saldo_planes)],
    ...(resumen.parcial ? [[txt('Aclaración'), txt(PARCIAL)]] : []),
    ...resumen.noConsultado.map((n) => [txt(`No consultado - ${n.fuente}`), txt(n.motivo)]),
  ];
  hojas.push({ sheet: 'Resumen', data: [cab(['Concepto', 'Importe']), ...resumenFilas], columns: anchos([40, 40]) });
  hojas.push({ sheet: 'ARCA deuda', columns: anchos([36, 16, 16, 16, 16, 16]),
    data: [cab(['Impuesto', 'Período', 'Vencimiento', 'Capital', 'Intereses', 'Total']),
      ...resumen.arca.deuda.map((f) => [txt(f.impuesto), txt(f.periodo), txt(fecha(f.vencimiento)), num(f.capital), num(f.intereses), num(f.total)])] });
  const planes = [];
  for (const p of resumen.arca.planes) {
    p.vencidas.forEach((v) => planes.push([txt(p.numero), txt(p.tipo), txt('Cuota vencida'), txt(v.cuota), txt(fecha(v.vencimiento)), num(v.importe)]));
    planes.push([txt(p.numero), txt(p.tipo), txt('Saldo del plan (informativo)'), txt(''), txt(''), num(p.saldo)]);
  }
  hojas.push({ sheet: 'Planes', columns: anchos([14, 30, 30, 10, 16, 16]), data: [cab(['Plan', 'Tipo', 'Concepto', 'Cuota', 'Vencimiento', 'Importe']), ...planes] });
  hojas.push({ sheet: 'Rentas', columns: anchos([30, 22, 18, 16, 18]),
    data: [cab(['Rubro', 'Objeto', 'Cuota', 'Vencimiento', 'Total']),
      ...resumen.rentas.vencidas.map((f) => [txt(f.rubro), txt(f.objeto), txt(f.cuota), txt(fecha(f.vencimiento)), num(f.total)])] });
  hojas.push({ sheet: 'Próximos vencimientos', columns: anchos([16, 20, 60, 18]),
    data: [cab(['Fecha', 'Origen', 'Detalle', 'Importe']), ...resumen.proximos.map((p) => [txt(fecha(p.fecha)), txt(p.origen), txt(p.detalle), num(p.importe)])] });
  const archivo = writeXlsxFile(hojas);
  return Buffer.from(await archivo.toBuffer());
}

module.exports = { aPdf, aXlsx };
