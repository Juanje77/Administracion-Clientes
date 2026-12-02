import { Fragment, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { mesActual, pesos } from '../formato';
import Dato from '../componentes/Dato';
import { CobroForm, EstadoCobro, ListaCobros, textoRecibo } from '../componentes/Cobros';
import Alerta from '../componentes/Alerta';

function PorMes() {
  const [periodo, setPeriodo] = useState(mesActual());
  const [estado, setEstado] = useState('');
  const [q, setQ] = useState('');
  const [r, setR] = useState({ datos: [], totales: { monto: 0, pagado: 0, saldo: 0 } });
  const [abierto, setAbierto] = useState(null);
  const [msg, setMsg] = useState(null);

  const cargar = () => {
    const p = new URLSearchParams({ periodo });
    if (estado) p.set('estado', estado);
    if (q) p.set('q', q);
    api(`/honorarios?${p}`).then(setR).catch((e) => setMsg({ ok: false, texto: e.message }));
  };
  useEffect(() => { const t = setTimeout(cargar, 200); return () => clearTimeout(t); }, [periodo, estado, q]);

  async function generar() {
    setMsg(null);
    try {
      const g = await api('/honorarios/generar', { metodo: 'POST', cuerpo: { periodo } });
      setMsg({ ok: true, texto: `Abonos generados: ${g.creados}. Ya existían: ${g.yaExistian}.${g.sinAbono ? ` Clientes activos sin abono mensual cargado: ${g.sinAbono}.` : ''}` });
      cargar();
    } catch (ex) {
      setMsg({ ok: false, texto: ex.message });
    }
  }
  const terminado = (r) => { setAbierto(r && r.pago ? { id: r.honorario.id, modo: 'ver', aviso: textoRecibo(r.recibo) } : null); cargar(); };

  return (
    <div className="space-y-4">
      <div className="grid gap-x-8 sm:grid-cols-3">
        <Dato titulo="Facturado" valor={pesos(r.totales.monto)} destacado />
        <Dato titulo="Cobrado" valor={pesos(r.totales.pagado)} destacado />
        <Dato titulo="Pendiente" valor={pesos(r.totales.saldo)} destacado />
      </div>
      <div className="grid gap-2 sm:grid-cols-[10rem_10rem_1fr_auto]">
        <input type="month" className="campo" value={periodo} onChange={(e) => e.target.value && setPeriodo(e.target.value)} aria-label="Mes" />
        <select className="campo" value={estado} onChange={(e) => setEstado(e.target.value)} aria-label="Estado de cobro">
          <option value="">Todos</option>
          <option value="PENDIENTE">Pendientes</option>
          <option value="PARCIAL">Cobro parcial</option>
          <option value="PAGADO">Pagados</option>
        </select>
        <input className="campo" placeholder="Buscar cliente" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar cliente" />
        <button className="btn-sec" onClick={generar}>Generar abonos del mes</button>
      </div>
      {msg && <Alerta tipo={msg.ok ? 'ok' : 'error'}>{msg.texto}</Alerta>}
      <p className="text-sm text-machine">
        Descargar este mes:{' '}
        <a className="enlace" href={`/api/exportar/honorarios.xlsx?periodo=${periodo}`}>Excel</a> · <a className="enlace" href={`/api/exportar/honorarios.pdf?periodo=${periodo}`}>PDF</a>
      </p>

      <div className="overflow-x-auto panel-plano">
        <table className="w-full text-left text-sm">
          <thead className="encabezado-tabla">
            <tr><th className="px-3 py-2">Cliente</th><th className="px-3 py-2">Concepto</th><th className="px-3 py-2 text-right">Facturado</th><th className="px-3 py-2 text-right">Cobrado</th><th className="px-3 py-2 text-right">Saldo</th><th className="px-3 py-2">Estado</th><th /></tr>
          </thead>
          <tbody className="divide-y">
            {r.datos.map((h) => (
              <Fragment key={h.id}>
                <tr className="align-top">
                  <td className="px-3 py-2 font-medium"><Link className="enlace" to={`/clientes/${h.clienteId}`}>{h.clienteNombre}</Link></td>
                  <td className="px-3 py-2">{h.concepto}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">{pesos(h.monto)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">{pesos(h.pagado)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-medium">{pesos(h.saldo)}</td>
                  <td className="px-3 py-2"><EstadoCobro honorario={h} /></td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    {h.saldo > 0 && <button className="btn-primario btn-sm" onClick={() => setAbierto(abierto?.id === h.id && abierto.modo === 'cobrar' ? null : { id: h.id, modo: 'cobrar' })}>Cobrar</button>}{' '}
                    {h.pagado > 0 && <button className="btn-sec btn-sm" onClick={() => setAbierto(abierto?.id === h.id && abierto.modo === 'ver' ? null : { id: h.id, modo: 'ver' })}>Cobros</button>}
                  </td>
                </tr>
                {abierto?.id === h.id && (
                  <tr><td colSpan={7} className="px-3 py-3">
                    {abierto.modo === 'cobrar' ? <CobroForm honorario={h} alGuardar={terminado} alCancelar={() => setAbierto(null)} /> : <ListaCobros honorario={h} alCambiar={terminado} aviso={abierto.aviso} />}
                  </td></tr>
                )}
              </Fragment>
            ))}
            {r.datos.length === 0 && <tr><td colSpan={7} className="px-3 py-8 text-center text-machine">No hay honorarios en este mes. Usa “Generar abonos del mes” para crearlos desde el abono de cada cliente.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Deudores() {
  const [r, setR] = useState(null);
  useEffect(() => { api('/honorarios/deudores').then(setR); }, []);
  if (!r) return <p className="text-machine">Cargando…</p>;
  return (
    <div className="space-y-4">
      <Dato titulo="Total adeudado por clientes" valor={pesos(r.total)} destacado />
      <p className="text-sm text-machine">
        Descargar:{' '}
        <a className="enlace" href="/api/exportar/deudores.xlsx">Excel</a> · <a className="enlace" href="/api/exportar/deudores.pdf">PDF</a>
      </p>
      <div className="overflow-x-auto panel-plano">
        <table className="w-full text-left text-sm">
          <thead className="encabezado-tabla">
            <tr><th className="px-3 py-2">Cliente</th><th className="px-3 py-2">Períodos adeudados</th><th className="px-3 py-2">Desde</th><th className="px-3 py-2 text-right">Saldo</th></tr>
          </thead>
          <tbody className="divide-y">
            {r.datos.map((d) => (
              <tr key={d.clienteId}>
                <td className="px-3 py-2 font-medium"><Link className="enlace" to={`/clientes/${d.clienteId}`}>{d.clienteNombre}</Link></td>
                <td className="px-3 py-2">{d.cantidad}</td>
                <td className="px-3 py-2">{d.masAntiguo}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right font-medium text-figure">{pesos(d.saldo)}</td>
              </tr>
            ))}
            {r.datos.length === 0 && <tr><td colSpan={4} className="px-3 py-8 text-center text-machine">Nadie debe nada. 🎉</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const mesSiguiente = () => {
  const [a, m] = mesActual().split('-').map(Number);
  const d = new Date(Date.UTC(a, m, 1)); // m ya es el mes siguiente (0-based)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

// Cambiar los abonos mensuales de muchos clientes de una vez: un aumento en % para todos (con redondeo) y/o ajustes uno por uno.
function Abonos() {
  const [lista, setLista] = useState(null);
  const [nuevo, setNuevo] = useState({}); // clienteId -> texto del abono nuevo
  const [q, setQ] = useState('');
  const [pct, setPct] = useState('');
  const [redondeo, setRedondeo] = useState('1000');
  const [aplicar, setAplicar] = useState(true);
  const [mes, setMes] = useState(mesSiguiente()); // los cambios rigen desde el mes siguiente: el del mes en curso no se toca
  const [msg, setMsg] = useState(null);
  const [guardando, setGuardando] = useState(false);

  const cargar = () => api('/honorarios/abonos').then((l) => { setLista(l); setNuevo({}); }).catch((e) => setMsg({ ok: false, texto: e.message }));
  useEffect(() => { cargar(); }, []);

  if (!lista) return msg ? <Alerta tipo="error">{msg.texto}</Alerta> : <p className="text-machine">Cargando…</p>;
  const texto = q.trim().toLowerCase();
  const visibles = lista.filter((c) => !texto || c.razonSocial.toLowerCase().includes(texto));
  const valorNuevo = (c) => (nuevo[c.id] !== undefined ? nuevo[c.id] : c.abonoMensual === null ? '' : String(c.abonoMensual));
  const numero = (c) => { const t = valorNuevo(c); return t === '' ? null : Number(t); };
  const cambios = lista.filter((c) => { const n = numero(c); return n !== (c.abonoMensual ?? null) && (n === null || Number.isFinite(n)); });
  const suma = (f) => lista.reduce((t, c) => t + (f(c) || 0), 0);

  function aumentar() {
    const p = Number(pct);
    if (!Number.isFinite(p) || p === 0) return;
    const paso = Number(redondeo) || 0;
    const x = {};
    for (const c of visibles) {
      if (!(c.abonoMensual > 0)) continue; // sin abono: no se toca
      const bruto = c.abonoMensual * (1 + p / 100);
      x[c.id] = String(paso ? Math.round(bruto / paso) * paso : Math.round(bruto * 100) / 100);
    }
    setNuevo({ ...nuevo, ...x });
    setMsg(null);
  }

  async function guardar() {
    if (cambios.length === 0) return;
    setGuardando(true); setMsg(null);
    try {
      const r = await api('/honorarios/abonos', { metodo: 'PUT', cuerpo: { cambios: cambios.map((c) => ({ clienteId: c.id, abonoMensual: numero(c) })), aplicarAlMes: aplicar ? mes : undefined } });
      const partes = [`Listo: se cambió el abono de ${r.clientes} ${r.clientes === 1 ? 'cliente' : 'clientes'}.`];
      if (aplicar) partes.push(r.honorarios > 0 ? `Se corrigió el honorario de ${mes} en ${r.honorarios}.` : `Los honorarios de ${mes} se generarán con el abono nuevo.`);
      if (r.omitidos?.length) partes.push(`No se tocó el de ${mes} en: ${r.omitidos.map((o) => `${o.cliente} (${o.motivo})`).join('; ')}.`);
      setMsg({ ok: true, texto: partes.join(' ') });
      await cargar();
    } catch (ex) {
      setMsg({ ok: false, texto: ex.message });
    } finally { setGuardando(false); }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-machine">Cambiá el abono mensual de varios clientes juntos. Los honorarios que se generen desde ahora usan el abono nuevo (con el descuento fijo de cada cliente); los ya generados de este mes no cambian, salvo que elijas el mes abajo.</p>

      <div className="space-y-3 border border-regla bg-white p-4">
        <p className="text-sm font-medium">Aumentar todos los abonos del listado</p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs text-machine">Aumento %
            <input className="campo !w-28" type="number" step="0.5" placeholder="Ej. 15" value={pct} onChange={(e) => setPct(e.target.value)} aria-label="Porcentaje de aumento" />
          </label>
          <label className="text-xs text-machine">Redondear a
            <select className="campo !w-40" value={redondeo} onChange={(e) => setRedondeo(e.target.value)} aria-label="Redondeo">
              <option value="0">Sin redondeo</option><option value="100">$ 100</option><option value="500">$ 500</option><option value="1000">$ 1.000</option><option value="5000">$ 5.000</option>
            </select>
          </label>
          <button className="btn-sec" onClick={aumentar} disabled={!pct}>Calcular nuevos abonos</button>
          {cambios.length > 0 && <button className="enlace text-sm" onClick={() => setNuevo({})}>Descartar cambios</button>}
        </div>
        <p className="text-xs text-machine">Solo se calcula sobre los clientes que se ven abajo (si buscás por nombre, solo esos) y que tienen abono. Revisalo antes de guardar: podés corregir cualquier monto a mano.</p>
      </div>

      <input className="campo !w-72" placeholder="Buscar cliente" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar cliente" />

      <div className="overflow-x-auto panel-plano">
        <table className="w-full text-left text-sm">
          <thead className="encabezado-tabla">
            <tr><th className="px-3 py-2">Cliente</th><th className="px-3 py-2 text-right">Abono actual</th><th className="px-3 py-2">Abono nuevo</th><th className="px-3 py-2 text-right">Diferencia</th></tr>
          </thead>
          <tbody className="divide-y">
            {visibles.map((c) => {
              const n = numero(c);
              const cambio = n !== (c.abonoMensual ?? null);
              const dif = n !== null && c.abonoMensual > 0 ? n - c.abonoMensual : null;
              return (
                <tr key={c.id} className={cambio ? 'bg-fondo' : ''}>
                  <td className="px-3 py-2 font-medium"><Link className="enlace" to={`/clientes/${c.id}`}>{c.razonSocial}</Link>{c.descuentoPorc > 0 && <span className="ml-2 text-xs text-machine">desc. {String(c.descuentoPorc).replace('.', ',')}%</span>}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right text-machine">{c.abonoMensual === null ? '—' : pesos(c.abonoMensual)}</td>
                  <td className="px-3 py-2"><input className={`campo !w-36 ${cambio ? 'font-medium' : ''}`} type="number" step="0.01" min="0" placeholder="Sin abono" value={valorNuevo(c)} onChange={(e) => setNuevo({ ...nuevo, [c.id]: e.target.value })} aria-label={`Abono nuevo de ${c.razonSocial}`} /></td>
                  <td className={`whitespace-nowrap px-3 py-2 text-right ${dif > 0 ? 'text-ok' : dif < 0 ? 'text-venc' : 'text-machine'}`}>{dif === null || !cambio ? '' : `${dif > 0 ? '+' : ''}${pesos(dif)} (${String(Math.round((dif / c.abonoMensual) * 1000) / 10).replace('.', ',')}%)`}</td>
                </tr>
              );
            })}
            {visibles.length === 0 && <tr><td colSpan={4} className="px-3 py-8 text-center text-machine">No hay clientes activos para mostrar.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="space-y-3 border border-regla bg-white p-4">
        <p className="text-sm">
          {cambios.length === 0 ? 'Sin cambios todavía.' : <>
            <strong>{cambios.length}</strong> {cambios.length === 1 ? 'cambio' : 'cambios'} · abonos mensuales en total: {pesos(suma((c) => c.abonoMensual))} → <strong>{pesos(suma((c) => numero(c)))}</strong>
          </>}
        </p>
        <label className="flex flex-wrap items-center gap-2 text-sm">
          <input type="checkbox" checked={aplicar} onChange={(e) => setAplicar(e.target.checked)} />
          Si ya está generado, corregir el honorario mensual de
          <input type="month" className="campo !w-40" min={mesActual()} value={mes} onChange={(e) => e.target.value && setMes(e.target.value)} aria-label="Mes a corregir" />
          <span className="text-xs text-machine">(por defecto el mes siguiente; solo si todavía no tiene cobros. Si todavía no se generó, se generará con el abono nuevo)</span>
        </label>
        {msg && <Alerta tipo={msg.ok ? 'ok' : 'error'}>{msg.texto}</Alerta>}
        <button className="btn-primario" onClick={guardar} disabled={guardando || cambios.length === 0}>{guardando ? 'Guardando…' : `Guardar ${cambios.length || ''} ${cambios.length === 1 ? 'cambio' : 'cambios'}`}</button>
      </div>
    </div>
  );
}

export default function Honorarios() {
  const [vista, setVista] = useState('mes');
  const tab = (id, texto) => (
    <button onClick={() => setVista(id)} className={`tecnica border-b-2 py-2 text-[13px] leading-none ${vista === id ? 'border-figure text-figure' : 'border-transparent text-machine hover:text-figure'}`}>{texto}</button>
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="titulo-pagina">Honorarios</h1>
        <div className="flex gap-6">{tab('mes', 'Por mes')}{tab('deudores', 'Deudores')}{tab('abonos', 'Abonos mensuales')}</div>
      </div>
      {vista === 'mes' ? <PorMes /> : vista === 'deudores' ? <Deudores /> : <Abonos />}
    </div>
  );
}
