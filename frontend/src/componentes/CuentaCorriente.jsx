import { useEffect, useState } from 'react';
import { api, ErrorApi } from '../api';
import { useAuth } from '../auth';
import { hoyISO } from '../formato';
import Alerta from './Alerta';

const CAMPOS = [['titular', 'Titular de la cuenta'], ['banco', 'Banco'], ['cbu', 'CBU (22 dígitos)'], ['alias', 'Alias'], ['cuit', 'CUIT del titular']];

// Datos de pago del estudio: salen al pie del PDF. Los edita un administrador.
function DatosPago({ alCambiar }) {
  const { usuario } = useAuth();
  const [d, setD] = useState(null);
  const [editando, setEditando] = useState(false);
  const [f, setF] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api('/honorarios/datos-pago').then((x) => { setD(x); alCambiar(x); }).catch(() => {}); }, []);
  if (!d) return null;
  const cargado = CAMPOS.some(([k]) => d[k]) || d.nota;
  async function guardar(e) {
    e.preventDefault(); setError('');
    try { const x = await api('/honorarios/datos-pago', { metodo: 'PUT', cuerpo: f }); setD(x); alCambiar(x); setEditando(false); } catch (ex) { setError(Object.values(ex.detalles || {}).flat()[0] || ex.message); }
  }
  return (
    <div className="text-xs">
      {cargado
        ? <p className="text-machine">Datos de pago en el PDF: <strong className="text-figure">{[d.alias && `alias ${d.alias}`, d.cbu && `CBU ${d.cbu}`].filter(Boolean).join(' · ') || d.titular || 'cargados'}</strong></p>
        : <p className="text-figure">El PDF todavía no lleva datos de pago.{usuario.rol !== 'ADMIN' && ' Pedile al administrador que los cargue.'}</p>}
      {usuario.rol === 'ADMIN' && !editando && <button className="py-1 enlace" onClick={() => { setF({ ...d }); setEditando(true); }}>{cargado ? 'Cambiar los datos de pago' : 'Cargar los datos de pago'}</button>}
      {editando && (
        <form onSubmit={guardar} className="mt-2 space-y-3 border border-regla bg-white p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {CAMPOS.map(([k, t]) => (
              <label key={k} className="block"><span className="etiqueta-label">{t}</span>
                <input className="campo" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} autoComplete="off" inputMode={k === 'cbu' ? 'numeric' : undefined} /></label>
            ))}
          </div>
          <label className="block"><span className="etiqueta-label">Nota (opcional)</span>
            <textarea rows={2} className="campo" value={f.nota} onChange={(e) => setF({ ...f, nota: e.target.value })} placeholder="Ej. Enviar el comprobante por WhatsApp" /></label>
          {error && <Alerta tipo="error">{error}</Alerta>}
          <div className="flex gap-2"><button className="btn-primario btn-sm">Guardar</button><button type="button" className="btn-sec btn-sm" onClick={() => setEditando(false)}>Cancelar</button></div>
        </form>
      )}
    </div>
  );
}

// Interés por mora (% por mes de atraso sobre los honorarios de meses anteriores sin cobrar). Lo cambia un administrador.
function InteresMora() {
  const { usuario } = useAuth();
  const [m, setM] = useState(null);
  const [editando, setEditando] = useState(false);
  const [f, setF] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api('/honorarios/mora').then(setM).catch(() => {}); }, []);
  if (!m) return null;
  async function guardar(e) {
    e.preventDefault(); setError('');
    try { setM(await api('/honorarios/mora', { metodo: 'PUT', cuerpo: { activo: f.activo, tasa: Number(f.tasa) || 0 } })); setEditando(false); } catch (ex) { setError(Object.values(ex.detalles || {}).flat()[0] || ex.message); }
  }
  const tasa = String(m.tasa).replace('.', ',');
  return (
    <div className="text-xs">
      <p className="text-machine">Interés por mora: <strong className="text-figure">{m.activo && m.tasa > 0 ? `${tasa}% por cada mes de atraso (se suma al saldo del PDF)` : 'desactivado'}</strong></p>
      {usuario.rol === 'ADMIN' && !editando && <button className="py-1 enlace" onClick={() => { setF({ activo: m.activo, tasa: m.tasa }); setEditando(true); }}>Cambiar el interés</button>}
      {editando && (
        <form onSubmit={guardar} className="mt-2 space-y-3 border border-regla bg-white p-3">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.activo} onChange={(e) => setF({ ...f, activo: e.target.checked })} /> Cobrar interés por mora</label>
          <label className="block"><span className="etiqueta-label">Tasa (% por cada mes de atraso)</span>
            <input type="number" step="0.1" min="0" max="100" className="campo !w-32" value={f.tasa} onChange={(e) => setF({ ...f, tasa: e.target.value })} /></label>
          <p className="text-machine">Interés simple sobre el saldo impago de cada honorario de meses anteriores. Se calcula solo y deja de crecer cuando el cliente paga. Para exceptuar a un cliente, tildalo en su ficha.</p>
          {error && <Alerta tipo="error">{error}</Alerta>}
          <div className="flex gap-2"><button className="btn-primario btn-sm">Guardar</button><button type="button" className="btn-sec btn-sm" onClick={() => setEditando(false)}>Cancelar</button></div>
        </form>
      )}
    </div>
  );
}

// Cuenta corriente del cliente en PDF: descargar o mandar por WhatsApp (en el celular se abre el menú de compartir
// y se elige WhatsApp y el contacto; en la computadora se descarga el PDF y se abre WhatsApp Web para adjuntarlo).
export default function CuentaCorriente({ clienteId, clienteNombre, clienteEmail, paga = [] }) {
  const [conjunta, setConjunta] = useState(true); // si paga por otros, incluirlos
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState(''); // cuenta al cierre de esta fecha (vacío = hasta hoy)
  const [estado, setEstado] = useState(''); // '' | 'trabajando'
  const [aviso, setAviso] = useState(null);
  const [listo, setListo] = useState(null); // archivo ya generado, para compartir con un toque más

  async function generar() {
    const q = [desde && `desde=${desde}-01`, hasta && `hasta=${hasta}`, paga.length > 0 && !conjunta && 'individual=1'].filter(Boolean).join('&');
    const r = await fetch(`/api/exportar/cuenta-corriente/${clienteId}.pdf${q ? `?${q}` : ''}`, { credentials: 'same-origin' });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `No se pudo generar el PDF (código ${r.status})`);
    const nombre = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '')?.[1] || 'cuenta-corriente.pdf';
    return new File([await r.blob()], nombre, { type: 'application/pdf' });
  }
  const descargarArchivo = (file) => {
    const url = URL.createObjectURL(file);
    const a = Object.assign(document.createElement('a'), { href: url, download: file.name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
  const texto = `Hola, te paso la cuenta corriente de ${clienteNombre}.`;

  async function descargar() {
    setAviso(null); setEstado('trabajando');
    try { descargarArchivo(await generar()); } catch (e) { setAviso({ ok: false, t: e.message }); } finally { setEstado(''); }
  }

  async function compartir(file) {
    await navigator.share({ files: [file], text: texto, title: file.name });
    setListo(null);
  }
  async function porEmail() {
    let para = '';
    if (!clienteEmail) {
      para = (prompt(`${clienteNombre} no tiene un email cargado. ¿A qué dirección enviamos la cuenta corriente?`) || '').trim();
      if (!para) return;
    } else if (!confirm(`¿Enviar la cuenta corriente en PDF a ${clienteEmail}?`)) return;
    setAviso(null); setEstado('trabajando');
    try {
      const r = await api(`/exportar/cuenta-corriente/${clienteId}/enviar`, { metodo: 'POST', cuerpo: { desde: desde ? `${desde}-01` : undefined, hasta: hasta || undefined, para: para || undefined, individual: paga.length > 0 && !conjunta ? true : undefined } });
      setAviso({ ok: true, t: `Listo: se envió la cuenta corriente a ${r.a}.` });
    } catch (e) {
      setAviso({ ok: false, t: Object.values((e instanceof ErrorApi && e.detalles) || {}).flat()[0] || e.message });
    } finally { setEstado(''); }
  }

  async function whatsapp() {
    setAviso(null); setListo(null); setEstado('trabajando');
    try {
      const file = await generar();
      if (navigator.canShare?.({ files: [file] })) {
        try { await compartir(file); } catch (e) {
          if (e.name === 'AbortError') return; // cerró el menú de compartir
          setListo(file); // el navegador exige un toque nuevo: queda el botón "Compartir ahora"
          setAviso({ ok: true, t: 'El PDF está listo: tocá "Compartir ahora" y elegí WhatsApp.' });
        }
      } else {
        descargarArchivo(file);
        window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, '_blank', 'noopener');
        setAviso({ ok: true, t: 'Se descargó el PDF y se abrió WhatsApp: elegí el contacto y adjuntá el archivo descargado.' });
      }
    } catch (e) { setAviso({ ok: false, t: e.message }); } finally { setEstado(''); }
  }

  return (
    <div className="mb-4 space-y-2 border border-regla bg-fondo p-3">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <p className="text-sm font-medium">Cuenta corriente en PDF</p>
          <p className="text-xs text-machine">Facturado, cobrado y saldo, para mandarle al cliente.</p>
        </div>
        <label className="ml-auto text-xs text-machine">Desde (opcional)
          <input type="month" className="campo !w-40" value={desde} onChange={(e) => setDesde(e.target.value)} aria-label="Mostrar movimientos desde" />
        </label>
        <label className="text-xs text-machine">Hasta (opcional)
          <input type="date" className="campo !w-40" value={hasta} max={hoyISO()} onChange={(e) => setHasta(e.target.value)} aria-label="Cuenta corriente hasta esta fecha" />
        </label>
        <button className="btn-sec btn-sm" onClick={descargar} disabled={estado === 'trabajando'}>Descargar PDF</button>
        <button className="btn-primario btn-sm" onClick={whatsapp} disabled={estado === 'trabajando'}>{estado === 'trabajando' ? 'Preparando…' : 'Enviar por WhatsApp'}</button>
        <button className="btn-sec btn-sm" onClick={porEmail} disabled={estado === 'trabajando'}>Enviar por email</button>
        {listo && <button className="btn-primario btn-sm" onClick={() => compartir(listo).catch(() => {})}>Compartir ahora</button>}
      </div>
      {paga.length > 0 && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={conjunta} onChange={(e) => setConjunta(e.target.checked)} />
          <span>Cuenta conjunta: incluir a los clientes que paga <span className="text-machine">({paga.map((x) => x.razonSocial).join(', ')})</span></span>
        </label>
      )}
      {aviso && <Alerta tipo={aviso.ok ? 'ok' : 'error'}>{aviso.t}</Alerta>}
      <DatosPago alCambiar={() => {}} />
      <InteresMora />
    </div>
  );
}
