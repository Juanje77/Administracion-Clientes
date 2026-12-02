// PDF de la cuenta corriente de un cliente, pensado para mandárselo por WhatsApp: legible en el celular, con la marca
// del estudio, el saldo bien visible y (si está cargado) cómo pagar.
const fs = require('fs');
const { lineas: pagoLineas } = require('../servicios/pago');
const path = require('path');
const PDFDocument = require('pdfkit');

const AZUL = '#0c284b';
const TENUE = '#5b6d84';
const LINEA = '#cfd6e0';
const ROJO = '#a33a2f';
const VERDE = '#2f6b4f';
const LOGO = path.join(__dirname, '../correo/logo-estudio.png');
const dinero = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 2 });
const fecha = (f) => f.split('-').reverse().join('/');

// Corta el texto con "…" para que entre en una celda (así nunca se pisa con la fila siguiente)
function ajustar(doc, texto, ancho) {
  if (doc.widthOfString(texto) <= ancho) return texto;
  let t = texto;
  while (t.length > 1 && doc.widthOfString(`${t}…`) > ancho) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

// { estudio, cliente: { razonSocial, cuit }, emitida: 'AAAA-MM-DD', desde, filas, saldo, totales, pago: datos de pago del estudio }
function aPdf({ estudio, cliente, emitida, desde, filas, saldo, totales, pago, porCliente = [], conjunta = false, intereses = null, saldoTotal = null }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: { Title: `Cuenta corriente - ${cliente.razonSocial}`, Author: estudio } });
    const partes = [];
    doc.on('data', (d) => partes.push(d));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);

    const ancho = doc.page.width - 80;
    // Cabecera de marca
    doc.rect(0, 0, doc.page.width, 78).fill(AZUL);
    if (fs.existsSync(LOGO)) doc.image(LOGO, 40, 16, { width: 46, height: 46 });
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(16).text(String(estudio).toUpperCase(), 98, 30, { width: ancho - 58, lineBreak: false, ellipsis: true });

    doc.fillColor(AZUL).font('Helvetica-Bold').fontSize(20).text(conjunta ? 'CUENTA CORRIENTE CONJUNTA' : 'CUENTA CORRIENTE', 40, 100);
    doc.fillColor('#14202e').font('Helvetica-Bold').fontSize(12).text(cliente.razonSocial, 40, doc.y + 6, { width: ancho });
    doc.font('Helvetica').fontSize(9.5).fillColor(TENUE);
    if (cliente.cuit) doc.text(`CUIT ${cliente.cuit}`, 40, doc.y + 2);
    if (conjunta) doc.text(`Incluye a: ${porCliente.map((c) => c.razonSocial).join(', ')}`, 40, doc.y + 2, { width: ancho });
    doc.text(`Emitida el ${fecha(emitida)}${desde ? ` · movimientos desde el ${fecha(desde)}` : ''}`, 40, doc.y + 2);

    const aPagar = saldoTotal ?? saldo;
    const conInteres = Boolean(intereses && intereses.total > 0);
    // Saldo destacado
    const yCaja = doc.y + 14;
    const debe = aPagar > 0;
    doc.rect(40, yCaja, ancho, 52).lineWidth(1).strokeColor(LINEA).stroke();
    doc.fillColor(TENUE).font('Helvetica').fontSize(9).text(debe ? 'SALDO A PAGAR' : aPagar < 0 ? 'SALDO A FAVOR' : 'SALDO', 52, yCaja + 9, { lineBreak: false });
    doc.fillColor(debe ? ROJO : aPagar < 0 ? VERDE : AZUL).font('Helvetica-Bold').fontSize(22).text(dinero.format(Math.abs(aPagar)), 52, yCaja + 22, { lineBreak: false });
    if (conInteres) doc.fillColor(TENUE).font('Helvetica').fontSize(9).text(`Incluye ${dinero.format(intereses.total)} de intereses por mora`, 0, yCaja + 28, { width: ancho + 28, align: 'right', lineBreak: false });
    if (!debe && aPagar === 0) doc.fillColor(VERDE).font('Helvetica-Bold').fontSize(11).text('Sin deuda al día de hoy', 0, yCaja + 24, { width: ancho + 28, align: 'right', lineBreak: false });

    // Tabla
    const cols = conjunta
      ? [{ t: 'Fecha', w: 0.10, a: 'left' }, { t: 'Cliente', w: 0.18, a: 'left' }, { t: 'Concepto', w: 0.31, a: 'left' }, { t: 'Debe', w: 0.13, a: 'right' }, { t: 'Haber', w: 0.13, a: 'right' }, { t: 'Saldo', w: 0.15, a: 'right' }]
      : [{ t: 'Fecha', w: 0.13, a: 'left' }, { t: 'Concepto', w: 0.39, a: 'left' }, { t: 'Debe', w: 0.16, a: 'right' }, { t: 'Haber', w: 0.16, a: 'right' }, { t: 'Saldo', w: 0.16, a: 'right' }];
    const anchos = cols.map((c) => ancho * c.w);
    const celdas = (vals, y, { negrita = false, fondo = null, color = '#14202e', alto = 18 } = {}) => {
      if (fondo) doc.rect(40, y - 4, ancho, alto + 2).fill(fondo);
      doc.fillColor(color).font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
      let x = 40;
      vals.forEach((v, i) => { doc.text(ajustar(doc, String(v), anchos[i] - 8), x + 4, y, { width: anchos[i] - 8, align: cols[i].a, lineBreak: false }); x += anchos[i]; });
    };
    let y = yCaja + 76;
    const cabecera = () => { celdas(cols.map((c) => c.t.toUpperCase()), y, { negrita: true, color: '#ffffff', fondo: AZUL }); y += 22; };
    cabecera();
    filas.forEach((f, i) => {
      if (y > doc.page.height - 120) { doc.addPage(); y = 50; cabecera(); }
      celdas([fecha(f.fecha), ...(conjunta ? [f.cliente || ''] : []), f.concepto, f.debe ? dinero.format(f.debe) : '', f.haber ? dinero.format(f.haber) : '', dinero.format(f.saldo)], y, { fondo: i % 2 ? '#f4f5f7' : null, negrita: Boolean(f.anterior), color: f.esDescuento ? VERDE : '#14202e' });
      y += 18;
    });
    if (filas.length === 0) { doc.fillColor(TENUE).font('Helvetica').fontSize(9).text('Todavía no hay movimientos.', 44, y); y += 18; }
    // Totales
    doc.moveTo(40, y).lineTo(40 + ancho, y).strokeColor(AZUL).lineWidth(1).stroke();
    y += 6;
    celdas(['', ...(conjunta ? [''] : []), 'TOTALES', dinero.format(totales.debe), dinero.format(totales.haber), dinero.format(saldo)], y, { negrita: true });
    if (totales.descuentos > 0) {
      y += 18;
      doc.fillColor(VERDE).font('Helvetica-Bold').fontSize(9.5).text(`Descuentos otorgados: ${dinero.format(totales.descuentos)} (ya incluidos en la columna Haber).`, 40, y, { width: ancho, lineBreak: false });
    }
    y += 30;

    // Intereses por mora: honorarios de meses anteriores sin cobrar
    if (conInteres) {
      const alto = 40 + intereses.items.length * 15;
      if (y > doc.page.height - alto - 50) { doc.addPage(); y = 50; }
      doc.fillColor(ROJO).font('Helvetica-Bold').fontSize(10).text(`INTERESES POR MORA (${String(intereses.tasa).replace('.', ',')}% mensual sobre saldos impagos)`, 40, y, { lineBreak: false });
      y += 18;
      intereses.items.forEach((it) => {
        if (y > doc.page.height - 70) { doc.addPage(); y = 50; }
        const det = `${conjunta ? `${it.cliente} · ` : ''}${it.concepto} ${it.periodo} · saldo ${dinero.format(it.saldo)} · ${it.meses} ${it.meses === 1 ? 'mes' : 'meses'}`;
        doc.fillColor('#14202e').font('Helvetica').fontSize(8.5).text(ajustar(doc, det, ancho - 100), 44, y, { width: ancho - 100, lineBreak: false });
        doc.font('Helvetica-Bold').text(dinero.format(it.interes), 40 + ancho - 96, y, { width: 92, align: 'right', lineBreak: false });
        y += 15;
      });
      doc.moveTo(40, y).lineTo(40 + ancho, y).strokeColor(LINEA).lineWidth(0.5).stroke();
      y += 5;
      doc.fillColor('#14202e').font('Helvetica-Bold').fontSize(9.5).text('Total intereses', 44, y, { lineBreak: false });
      doc.text(dinero.format(intereses.total), 40 + ancho - 96, y, { width: 92, align: 'right', lineBreak: false });
      y += 16;
      doc.fillColor(ROJO).fontSize(10.5).text('SALDO A PAGAR (con intereses)', 44, y, { lineBreak: false });
      doc.text(dinero.format(aPagar), 40 + ancho - 130, y, { width: 126, align: 'right', lineBreak: false });
      y += 30;
    }

    // Resumen por cliente (cuenta conjunta)
    if (conjunta) {
      if (y > doc.page.height - 60 - porCliente.length * 16) { doc.addPage(); y = 50; }
      doc.fillColor(AZUL).font('Helvetica-Bold').fontSize(10).text('SALDO POR CLIENTE', 40, y);
      y += 18;
      porCliente.forEach((c) => {
        doc.fillColor('#14202e').font('Helvetica').fontSize(9.5).text(c.razonSocial, 44, y, { width: ancho - 160, lineBreak: false, ellipsis: true });
        doc.fillColor(c.saldo + (c.interes || 0) > 0 ? ROJO : c.saldo < 0 ? VERDE : '#14202e').font('Helvetica-Bold').text(dinero.format(c.saldo + (c.interes || 0)), 40 + ancho - 150, y, { width: 146, align: 'right', lineBreak: false });
        y += 16;
      });
      y += 14;
    }

    // Datos de pago del estudio (si están cargados)
    const lineasPago = pagoLineas(pago || {});
    if (lineasPago.length || (pago && pago.nota)) {
      const altoCaja = 34 + lineasPago.length * 15 + (pago.nota ? 14 + Math.ceil(pago.nota.length / 95) * 12 : 0);
      if (y > doc.page.height - altoCaja - 50) { doc.addPage(); y = 50; }
      doc.rect(40, y, ancho, altoCaja).lineWidth(1).strokeColor(LINEA).stroke();
      doc.rect(40, y, 4, altoCaja).fill(AZUL);
      doc.fillColor(AZUL).font('Helvetica-Bold').fontSize(10).text('DATOS PARA PAGAR', 56, y + 10, { lineBreak: false });
      let yy = y + 28;
      lineasPago.forEach(([etiqueta, valor]) => {
        doc.fillColor(TENUE).font('Helvetica').fontSize(9).text(etiqueta, 56, yy, { width: 60, lineBreak: false });
        doc.fillColor('#14202e').font('Helvetica-Bold').fontSize(10).text(valor, 120, yy - 1, { width: ancho - 90, lineBreak: false, ellipsis: true });
        yy += 15;
      });
      if (pago.nota) doc.fillColor('#14202e').font('Helvetica').fontSize(9).text(pago.nota, 56, yy + 2, { width: ancho - 32 });
    }

    const paginas = doc.bufferedPageRange();
    for (let i = 0; i < paginas.count; i++) {
      doc.switchToPage(i);
      doc.font('Helvetica').fontSize(8).fillColor(TENUE)
        .text(`${estudio} · Página ${i + 1} de ${paginas.count}`, 40, doc.page.height - 30, { width: ancho, align: 'right', lineBreak: false });
    }
    doc.end();
  });
}

module.exports = { aPdf };
