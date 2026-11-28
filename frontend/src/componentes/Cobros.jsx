import { useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { hoyISO, pesos } from '../formato';
import { verFecha } from '../fechas';
import Alerta from './Alerta';

const MEDIOS = { TRANSFERENCIA: 'Transferencia', EFECTIVO: 'Efectivo', CHEQUE: 'Cheque', TARJETA: 'Tarjeta', OTRO: 'Otro' };
const ESTILO = { PENDIENTE: 'insignia-linea', PARCIAL: 'insignia-linea', PAGADO: 'insignia-ok' };
const NOMBRE = { PENDIENTE: 'Pendiente', PARCIAL: 'Parcial', PAGADO: 'Pagado' };

// Qué pasó con el recibo por email (el servidor lo informa en `recibo`).
export const textoRecibo = (estado) => ({
  enviado: 'Cobro registrado. Se envió el recibo por email al cliente.',
  'ya-enviado': 'Cobro registrado. Ese recibo ya se había enviado.',
  'sin-email': 'Cobro registrado. No se envió el recibo porque el cliente no tiene email cargado.',
  desactivado: 'Cobro registrado. El cliente pidió no recibir avisos por email, así que no se le envió el recibo.',
  'sin-correo': 'Cobro registrado. El correo no está configurado, así que no se envió el recibo.',
  error: 'Cobro registrado, pero no se pudo enviar el recibo por email. Podés reenviarlo desde “Ver cobros”.',
}[estado] || (estado === null ? 'Cobro registrado.' : ''));

export function EstadoCobro({ honorario }) {
  return (
    <span className="whitespace-nowrap">
      <span className={ESTILO[honorario.estado]}>{NOMBRE[honorario.estado]}</span>
      {honorario.vencido && <span className="insignia-negra ml-1">Vencido</span>}
    </span>
  );
}

// Formulario para registrar un cobro (parcial o total) de un honorario.
export function CobroForm({ honorario, alGuardar, alCancelar }) {
  const [f, setF] = useState({ monto: String(honorario.saldo), fecha: hoyISO(), medio: 'TRANSFERENCIA', nota: '', enviarRecibo: true });
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);

  async function guardar(e) {
    e.preventDefault();
    setError(''); setGuardando(true);
    try {
      const r = await api(`/honorarios/${honorario.id}/pagos`, { metodo: 'POST', cuerpo: { ...f, monto: Number(f.monto) } });
      alGuardar(r);
    } catch (ex) {
      setError(Object.values(ex.detalles || {}).flat()[0] || ex.message);
      setGuardando(false);
    }
  }
  return (
    <form onSubmit={guardar} className="space-y-3 rounded-panel border p-4">
      <p className="text-sm font-medium">Registrar cobro · saldo {pesos(honorario.saldo)}</p>
      <div className="grid gap-2 sm:grid-cols-4">
        <input className="campo" type="number" step="0.01" min="0.01" required value={f.monto} onChange={(e) => setF({ ...f, monto: e.target.value })} aria-label="Monto cobrado" />
        <input className="campo" type="date" required value={f.fecha} onChange={(e) => setF({ ...f, fecha: e.target.value })} aria-label="Fecha del cobro" />
        <select className="campo" value={f.medio} onChange={(e) => setF({ ...f, medio: e.target.value })} aria-label="Medio de pago">
          {Object.entries(MEDIOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <input className="campo" placeholder="Nota (opcional)" value={f.nota} onChange={(e) => setF({ ...f, nota: e.target.value })} aria-label="Nota" />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={f.enviarRecibo} onChange={(e) => setF({ ...f, enviarRecibo: e.target.checked })} />
        Enviar el recibo por email al cliente <span className="text-machine">(si tiene email cargado)</span>
      </label>
      {error && <Alerta tipo="error">{error}</Alerta>}
      <div className="flex flex-wrap gap-2">
        <button className="btn-primario" disabled={guardando}>Guardar cobro</button>
        <button type="button" className="btn-sec" onClick={alCancelar}>Cancelar</button>
        <button type="button" className="text-xs enlace" onClick={() => setF({ ...f, monto: String(honorario.saldo) })}>Cobrar el saldo completo</button>
      </div>
    </form>
  );
}

// Cambiar el descuento de un honorario (en % o en pesos): el cliente lo ve en su cuenta corriente.
export function DescuentoForm({ honorario, alGuardar, alCancelar }) {
  const lista = honorario.montoLista ?? honorario.monto + (honorario.descuento || 0);
  const [tipo, setTipo] = useState(honorario.descuentoPorc && honorario.descuentoTipo !== 'monto' ? 'porc' : 'pesos');
  const [valor, setValor] = useState(String(tipo === 'porc' ? honorario.descuentoPorc : honorario.descuento || ''));
  const [motivo, setMotivo] = useState(honorario.descuentoMotivo || '');
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);
  const n = Number(valor) || 0;
  const neto = Math.max(0, lista - (tipo === 'porc' ? (lista * n) / 100 : n));
  async function guardar(e) {
    e.preventDefault();
    setError(''); setGuardando(true);
    try {
      await api(`/honorarios/${honorario.id}`, { metodo: 'PATCH', cuerpo: { ...(tipo === 'porc' ? { descuentoPorc: n } : { descuento: n }), descuentoMotivo: motivo } });
      alGuardar();
    } catch (ex) {
      setError(Object.values(ex.detalles || {}).flat()[0] || ex.message);
      setGuardando(false);
    }
  }
  return (
    <form onSubmit={guardar} className="space-y-3 rounded-panel border p-4">
      <p className="text-sm font-medium">Descuento · precio de lista {pesos(lista)} · cobrado hasta ahora {pesos(honorario.pagado)}</p>
      <div className="grid gap-2 sm:grid-cols-[8rem_8rem_1fr]">
        <select className="campo" value={tipo} onChange={(e) => setTipo(e.target.value)} aria-label="Tipo de descuento"><option value="porc">En %</option><option value="pesos">En $</option></select>
        <input className="campo" type="number" step="0.01" min="0" value={valor} onChange={(e) => setValor(e.target.value)} aria-label="Valor del descuento" />
        <input className="campo" maxLength={120} placeholder="Motivo (lo ve el cliente)" value={motivo} onChange={(e) => setMotivo(e.target.value)} aria-label="Motivo del descuento" />
      </div>
      <p className="text-xs text-machine">Queda a cobrar: <strong className="text-figure">{pesos(neto)}</strong>. Poné 0 para sacar el descuento.</p>
      {error && <Alerta tipo="error">{error}</Alerta>}
      <div className="flex flex-wrap gap-2">
        <button className="btn-primario" disabled={guardando}>Guardar descuento</button>
        <button type="button" className="btn-sec" onClick={alCancelar}>Cancelar</button>
      </div>
    </form>
  );
}

// Historial de cobros de un honorario (el administrador puede anular uno cargado por error).
export function ListaCobros({ honorario, alCambiar, aviso }) {
  const { usuario } = useAuth();
  const [pagos, setPagos] = useState(null);
  const cargar = () => api(`/honorarios/${honorario.id}/pagos`).then(setPagos).catch(() => setPagos([]));
  useEffect(() => { cargar(); }, [honorario.id, honorario.pagado]);

  async function anular(p) {
    if (!confirm(`¿Anular el cobro de ${pesos(p.monto)}? El saldo volverá a quedar pendiente.`)) return;
    await api(`/honorarios/${honorario.id}/pagos/${p.id}`, { metodo: 'DELETE' });
    alCambiar();
  }
  const [resultado, setResultado] = useState('');
  async function reenviar(p) {
    setResultado('');
    try {
      const r = await api(`/honorarios/${honorario.id}/pagos/${p.id}/recibo`, { metodo: 'POST' });
      setResultado(r.recibo === 'enviado' ? 'Recibo reenviado por email.' : textoRecibo(r.recibo).replace('Cobro registrado. ', ''));
      cargar();
    } catch (ex) {
      setResultado(ex.message);
    }
  }
  if (!pagos) return <p className="py-2 text-xs text-machine">Cargando…</p>;
  if (pagos.length === 0) return <p className="py-2 text-xs text-machine">Sin cobros registrados.</p>;
  return (
    <>
    {(aviso || resultado) && <Alerta tipo="ok">{resultado || aviso}</Alerta>}
    <ul className="divide-y rounded-panel border bg-white text-sm">
      {pagos.map((p) => (
        <li key={p.id} className="flex flex-wrap items-center gap-x-3 px-3 py-1.5">
          <span className="w-24 text-machine">{verFecha(p.fecha)}</span>
          <span className="font-medium">{pesos(p.monto)}</span>
          <span className="text-xs text-machine">{MEDIOS[p.medio]}{p.nota ? ` · ${p.nota}` : ''}</span>
          {p.numero && <span className="text-xs text-machine">Recibo R-{String(p.numero).padStart(8, '0')}{p.reciboEnviadoEn ? ' · enviado' : ''}</span>}
          <span className="ml-auto flex gap-3">
            <button className="py-1 text-xs enlace" onClick={() => reenviar(p)}>{p.reciboEnviadoEn ? 'Reenviar recibo' : 'Enviar recibo'}</button>
            {usuario.rol === 'ADMIN' && <button className="py-1 text-xs enlace-tenue" onClick={() => anular(p)}>Anular</button>}
          </span>
        </li>
      ))}
    </ul>
    </>
  );
}
