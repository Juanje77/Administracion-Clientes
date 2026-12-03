import { useEffect, useState } from 'react';
import { api } from '../api';
import { hoyISO, pesos } from '../formato';
import Alerta from './Alerta';

// Tablas editables: cada sección es una lista de filas con estos campos.
const SECCIONES = [
  { clave: 'arca', titulo: 'ARCA - Deuda por impuesto (Cuentas Tributarias, Monotributo / Autónomos)', campos: [['impuesto', 'Impuesto', 'text', 'IVA'], ['periodo', 'Período', 'text', '09/2026'], ['vencimiento', 'Vencimiento', 'date'], ['capital', 'Capital', 'number'], ['intereses', 'Intereses', 'number']] },
  { clave: 'planCuotas', titulo: 'ARCA - Cuotas vencidas de planes (Mis Facilidades)', campos: [['plan', 'N° de plan', 'text'], ['tipo', 'Tipo', 'text'], ['cuota', 'Cuota', 'text'], ['vencimiento', 'Vencimiento', 'date'], ['importe', 'Importe', 'number']] },
  { clave: 'planes', titulo: 'ARCA - Saldo de cada plan vigente (informativo, no se suma)', campos: [['plan', 'N° de plan', 'text'], ['tipo', 'Tipo', 'text'], ['saldo', 'Saldo', 'number']] },
  { clave: 'rentas', titulo: 'Rentas La Pampa - Una fila por cuota (si ya venció es deuda; si no, "lo que viene")', campos: [['rubro', 'Rubro', 'text', 'Impuesto a los vehículos'], ['objeto', 'Objeto', 'text', 'Dominio / partida'], ['cuota', 'Cuota', 'text', '2026/5'], ['vencimiento', 'Vencimiento', 'date'], ['total', 'Total', 'number']] },
  { clave: 'proximos', titulo: 'Otros vencimientos próximos de ARCA (opcional)', campos: [['fecha', 'Fecha', 'date'], ['detalle', 'Concepto', 'text'], ['importe', 'Importe', 'number']] },
  { clave: 'noConsultado', titulo: 'Fuentes que no se pudieron consultar (se avisan en el informe)', campos: [['fuente', 'Fuente', 'text', 'Rentas La Pampa'], ['motivo', 'Motivo', 'text', 'No tiene clave cargada']] },
];

function Tabla({ seccion, filas, alCambiar }) {
  const vacia = () => Object.fromEntries(seccion.campos.map(([k, , tipo]) => [k, tipo === 'number' ? '' : '']));
  const set = (i, k, v) => alCambiar(filas.map((f, j) => (j === i ? { ...f, [k]: v } : f)));
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-figure">{seccion.titulo}</h3>
      {filas.length === 0 && <p className="text-xs text-machine">Sin filas.</p>}
      {filas.map((f, i) => (
        <div key={i} className="grid gap-2 border border-regla bg-white p-2 sm:grid-cols-[repeat(auto-fit,minmax(130px,1fr))_auto]">
          {seccion.campos.map(([k, etiqueta, tipo, ejemplo]) => (
            <label key={k} className="block">
              <span className="etiqueta-label">{etiqueta}</span>
              <input className="campo" type={tipo} step={tipo === 'number' ? '0.01' : undefined} min={tipo === 'number' ? 0 : undefined} placeholder={ejemplo} value={f[k] ?? ''} onChange={(e) => set(i, k, e.target.value)} />
            </label>
          ))}
          <button type="button" className="btn-sec btn-sm self-end" onClick={() => alCambiar(filas.filter((_, j) => j !== i))}>Quitar</button>
        </div>
      ))}
      <button type="button" className="btn-sec btn-sm" onClick={() => alCambiar([...filas, vacia()])}>+ Agregar fila</button>
    </div>
  );
}

const IMPORTAR = {
  sct: { t: 'ARCA - Cuentas Tributarias (JSON de deuda o de vencimientos)', ayuda: 'Pegá la respuesta completa de Cuentas Tributarias. Se puede pegar una por vez (deuda con vencimiento, deuda sin vencimiento, vencimientos próximos).' },
  'planes-lista': { t: 'ARCA - Mis Facilidades: lista de planes (HTML)', ayuda: 'Pegá el HTML de la pantalla con la lista de planes. Se cargan los planes vigentes.' },
  plan: { t: 'ARCA - Mis Facilidades: detalle de un plan (HTML)', ayuda: 'Pegá el HTML de la pantalla del plan. Se cargan las cuotas vencidas impagas, el saldo y las cuotas que vencen en 30 días.', campos: [['plan', 'N° de plan'], ['tipoPlan', 'Tipo (opcional)']] },
  'rentas-listado': { t: 'Rentas - Listado de un rubro (JSON)', ayuda: 'Pegá el JSON del listado del rubro (patentes, partidas, cuentas). Sin detalle por cuota se cuenta como vencido.', campos: [['codigo', 'Rubro', 'rubro']] },
  'rentas-cuotas': { t: 'Rentas - Cuotas de un objeto (JSON)', ayuda: 'Pegá el JSON de las cuotas de una patente, partida o cuenta.', campos: [['rubro', 'Rubro'], ['objeto', 'Objeto (dominio / partida)']] },
};
const RUBROS = [['VEHICULOS', 'Vehículos'], ['INMUEBLES', 'Inmobiliario'], ['INGRESOS_BRUTOS', 'Ingresos brutos'], ['FINANCIACION', 'Financiación'], ['BOLETAS_DEUDA', 'Boletas de deuda'], ['NEGAT_PAGO_VEHICULOS', 'Negativa de pago de vehículos'], ['CONTRATOS_VARIOS', 'Contratos varios'], ['TASAS_JUDICIALES', 'Tasas judiciales'], ['SELLOS_AGENTES', 'Sellos de agentes'], ['CREDITOS_FISCALES', 'Créditos fiscales']];

// Lee lo copiado de las pantallas de ARCA / Rentas y suma las filas a las tablas para revisarlas antes de guardar
function Importar({ clienteId, fecha, alAgregar }) {
  const [tipo, setTipo] = useState('sct');
  const [texto, setTexto] = useState('');
  const [extra, setExtra] = useState({ codigo: 'VEHICULOS' });
  const [aviso, setAviso] = useState(null);
  const def = IMPORTAR[tipo];
  async function leer() {
    setAviso(null);
    try {
      const r = await api(`/deuda/${clienteId}/importar`, { metodo: 'POST', cuerpo: { tipo, texto, fecha, ...extra } });
      const n = SECCIONES.reduce((t, s) => t + (r[s.clave] || []).length, 0);
      alAgregar(r);
      setTexto('');
      setAviso({ ok: true, t: n ? `Se agregaron ${n} fila${n > 1 ? 's' : ''} a las tablas de abajo. Revisalas y tocá "Guardar datos".` : 'La respuesta se leyó pero no trae filas para agregar.' });
    } catch (ex) { setAviso({ ok: false, t: Object.values(ex.detalles || {}).flat()[0] || ex.message }); }
  }
  return (
    <div className="space-y-2 border border-regla bg-white p-3">
      <h3 className="text-sm font-semibold text-figure">Importar lo copiado de ARCA o Rentas</h3>
      <label className="block"><span className="etiqueta-label">Qué vas a pegar</span>
        <select className="campo" value={tipo} onChange={(e) => { setTipo(e.target.value); setAviso(null); }}>{Object.entries(IMPORTAR).map(([k, v]) => <option key={k} value={k}>{v.t}</option>)}</select></label>
      <p className="text-xs text-machine">{def.ayuda}</p>
      {(def.campos || []).map(([k, etiqueta, modo]) => (
        <label key={k} className="block sm:max-w-sm"><span className="etiqueta-label">{etiqueta}</span>
          {modo === 'rubro'
            ? <select className="campo" value={extra[k] || 'VEHICULOS'} onChange={(e) => setExtra({ ...extra, [k]: e.target.value })}>{RUBROS.map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select>
            : <input className="campo" value={extra[k] || ''} onChange={(e) => setExtra({ ...extra, [k]: e.target.value })} />}
        </label>
      ))}
      <textarea rows={5} className="campo font-mono !text-xs" placeholder="Pegá acá el texto copiado" value={texto} onChange={(e) => setTexto(e.target.value)} />
      <button type="button" className="btn-sec btn-sm" disabled={texto.trim().length < 2} onClick={leer}>Leer y agregar a las tablas</button>
      {aviso && <Alerta tipo={aviso.ok ? 'ok' : 'error'}>{aviso.t}</Alerta>}
    </div>
  );
}

const limpiar = (filas) => filas.map((f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v === undefined || v === null ? '' : v])));

// Deuda del contribuyente: datos de ARCA y Rentas del cliente y el informe (PDF para el cliente, Excel interno).
export default function DeudaFiscal({ clienteId }) {
  const [datos, setDatos] = useState(null);
  const [totales, setTotales] = useState(null);
  const [abierto, setAbierto] = useState(false);
  const [aviso, setAviso] = useState(null);
  const [guardando, setGuardando] = useState(false);

  const aplicar = (r) => {
    const d = r.datos;
    setDatos({ ...d, ...Object.fromEntries(SECCIONES.map((s) => [s.clave, limpiar(d[s.clave] || [])])) });
    setTotales(r.resumen);
  };
  useEffect(() => { api(`/deuda/${clienteId}`).then(aplicar).catch((e) => setAviso({ ok: false, t: e.message })); }, [clienteId]);
  if (!datos) return null;

  async function guardar() {
    setAviso(null); setGuardando(true);
    try {
      const cuerpo = { ...datos };
      for (const s of SECCIONES) cuerpo[s.clave] = datos[s.clave].map((f) => Object.fromEntries(Object.entries(f).filter(([k, v]) => !(s.campos.find((c) => c[0] === k)?.[2] === 'number' && v === '') && !(s.campos.find((c) => c[0] === k)?.[2] === 'date' && v === '' && s.clave !== 'proximos'))));
      aplicar(await api(`/deuda/${clienteId}`, { metodo: 'PUT', cuerpo }));
      setAviso({ ok: true, t: 'Datos guardados.' });
    } catch (ex) {
      setAviso({ ok: false, t: Object.values(ex.detalles || {}).flat()[0] || ex.message });
    } finally { setGuardando(false); }
  }
  async function descargar(ext) {
    setAviso(null);
    const r = await fetch(`/api/deuda/${clienteId}/informe.${ext}`, { credentials: 'same-origin' });
    if (!r.ok) { setAviso({ ok: false, t: (await r.json().catch(() => ({}))).error || 'No se pudo generar el informe. Guardá los datos primero.' }); return; }
    const nombre = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '')?.[1] || `deuda.${ext}`;
    const url = URL.createObjectURL(await r.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: nombre });
    document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  }

  return (
    <section className="panel space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="titulo-seccion">Deuda del contribuyente (ARCA y Rentas)</h2>
        <button className="btn-sec btn-sm" onClick={() => setAbierto(!abierto)}>{abierto ? 'Cerrar' : 'Cargar / editar datos'}</button>
      </div>
      {totales && (
        <p className="text-sm text-machine">
          Vencido en ARCA <strong className="text-figure">{pesos(totales.arca)}</strong> · en Rentas <strong className="text-figure">{pesos(totales.rentas)}</strong> · total <strong className="text-figure">{pesos(totales.general)}</strong> · por vencer {pesos(totales.por_vencer)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button className="btn-primario btn-sm" onClick={() => descargar('pdf')}>Informe PDF (para el cliente)</button>
        <button className="btn-sec btn-sm" onClick={() => descargar('xlsx')}>Excel (interno)</button>
      </div>
      {aviso && <Alerta tipo={aviso.ok ? 'ok' : 'error'}>{aviso.t}</Alerta>}
      {abierto && (
        <div className="space-y-5">
          <label className="block sm:max-w-xs"><span className="etiqueta-label">Deuda calculada al</span>
            <input type="date" className="campo" value={datos.fecha || hoyISO()} onChange={(e) => setDatos({ ...datos, fecha: e.target.value })} /></label>
          <Importar clienteId={clienteId} fecha={datos.fecha || hoyISO()} alAgregar={(r) => setDatos({ ...datos, ...Object.fromEntries(SECCIONES.map((s) => [s.clave, [...datos[s.clave], ...limpiar(r[s.clave] || [])]])) })} />
          {SECCIONES.map((s) => <Tabla key={s.clave} seccion={s} filas={datos[s.clave]} alCambiar={(f) => setDatos({ ...datos, [s.clave]: f })} />)}
          <button className="btn-primario" disabled={guardando} onClick={guardar}>{guardando ? 'Guardando…' : 'Guardar datos'}</button>
        </div>
      )}
    </section>
  );
}
