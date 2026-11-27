import { useState } from 'react';
import Alerta from './Alerta';

// Cuenta corriente del cliente en PDF: descargar o mandar por WhatsApp (en el celular se abre el menú de compartir
// y se elige WhatsApp y el contacto; en la computadora se descarga el PDF y se abre WhatsApp Web para adjuntarlo).
export default function CuentaCorriente({ clienteId, clienteNombre }) {
  const [desde, setDesde] = useState('');
  const [estado, setEstado] = useState(''); // '' | 'trabajando'
  const [aviso, setAviso] = useState(null);
  const [listo, setListo] = useState(null); // archivo ya generado, para compartir con un toque más

  async function generar() {
    const q = desde ? `?desde=${desde}-01` : '';
    const r = await fetch(`/api/exportar/cuenta-corriente/${clienteId}.pdf${q}`, { credentials: 'same-origin' });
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
        <button className="btn-sec btn-sm" onClick={descargar} disabled={estado === 'trabajando'}>Descargar PDF</button>
        <button className="btn-primario btn-sm" onClick={whatsapp} disabled={estado === 'trabajando'}>{estado === 'trabajando' ? 'Preparando…' : 'Enviar por WhatsApp'}</button>
        {listo && <button className="btn-primario btn-sm" onClick={() => compartir(listo).catch(() => {})}>Compartir ahora</button>}
      </div>
      {aviso && <Alerta tipo={aviso.ok ? 'ok' : 'error'}>{aviso.t}</Alerta>}
    </div>
  );
}
