import { useEffect, useMemo, useState } from 'react'
import { api } from '../services/apiClient'
import { useAuth } from '../contexts/AuthContext'
import { dinero } from '../components/entrega/comun'
import { hoyMX } from '../utils/lotes'
import { enPresentacion, mensajeOrdenCompra, enlaceWhatsApp, sumarDias } from '../utils/compras'

const fecha = f => f ? new Date(f.length === 10 ? `${f}T12:00:00` : f).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
const num = n => Number(n).toLocaleString('es-MX', { maximumFractionDigits: 3 })
const unidad = u => String(u ?? '').toLowerCase()

const ESTADO_ORDEN = {
  abierta:   ['Por llegar', 'bg-amber-50 text-amber-700'],
  parcial:   ['Llegó una parte', 'bg-sky-50 text-sky-700'],
  recibida:  ['Recibida', 'bg-emerald-50 text-emerald-700'],
  cancelada: ['Cancelada', 'bg-gray-100 text-gray-500'],
}

// Texto y enlace de WhatsApp de una orden ya guardada
function whatsappDe(orden) {
  const texto = mensajeOrdenCompra({
    folio: orden.folio,
    empresa: orden.empresas?.nombre ?? '',
    proveedor: orden.proveedores,
    notas: orden.notas,
    lineas: orden.orden_compra_lineas.map(l => ({
      nombre: l.insumos?.nombre, cantidad: l.cantidad, unidad: l.insumos?.unidad_medida,
      presentacion_compra: l.insumos?.presentacion_compra, contenido_compra: l.insumos?.contenido_compra,
    })),
  })
  return enlaceWhatsApp(orden.proveedores?.telefono, texto)
}

export default function ComprasPage() {
  const [pestana, setPestana] = useState('sugerida')
  const [recibirOrden, setRecibirOrden] = useState(null) // orden elegida para recibir
  const [aviso, setAviso] = useState(null)

  function irARecibir(orden) {
    setRecibirOrden(orden)
    setPestana('recibir')
  }

  return (
    <div className="flex flex-col h-full bg-[#f7f8fc]">
      <div className="page-header">
        <div>
          <h1 className="page-title">Compras</h1>
          <p className="page-subtitle">Lo que hay que comprar, órdenes a proveedores y lo que llega</p>
        </div>
      </div>
      <nav className="px-8 pt-4 flex gap-2 flex-wrap" aria-label="Secciones de compras">
        {[['sugerida', 'Por comprar'], ['ordenes', 'Órdenes'], ['recibir', 'Recibir mercancía'], ['recepciones', 'Lo que ha llegado']].map(([k, t]) => (
          <button key={k} type="button" onClick={() => { setPestana(k); setAviso(null); if (k !== 'recibir') setRecibirOrden(null) }} aria-current={pestana === k ? 'page' : undefined}
            className={`px-4 py-2 rounded-lg text-sm font-medium ${pestana === k ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}>{t}</button>
        ))}
      </nav>
      <div className="flex-1 overflow-auto p-8">
        {aviso && (
          <div role="status" className="mb-4 flex items-start gap-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm p-3 rounded-lg">
            <div className="flex-1 min-w-0">{aviso}</div>
            <button type="button" onClick={() => setAviso(null)} className="text-emerald-500 hover:text-emerald-700" aria-label="Cerrar aviso">✕</button>
          </div>
        )}
        {pestana === 'sugerida' && <Sugerida onOrden={orden => { setAviso(<OrdenCreada orden={orden} />); setPestana('ordenes') }} />}
        {pestana === 'ordenes' && <Ordenes onRecibir={irARecibir} />}
        {pestana === 'recibir' && <Recibir orden={recibirOrden} onListo={txt => { setAviso(txt); setRecibirOrden(null); setPestana('recepciones') }} />}
        {pestana === 'recepciones' && <Recepciones />}
      </div>
    </div>
  )
}

function OrdenCreada({ orden }) {
  const wa = whatsappDe(orden)
  return (
    <span>
      Orden #{orden.folio} para {orden.proveedores?.nombre} lista ({dinero(orden.total)} aprox.).{' '}
      {wa
        ? <a href={wa} target="_blank" rel="noreferrer" onClick={() => api.post(`/compras/ordenes/${orden.id}/enviada`).catch(() => {})} className="font-semibold underline">Mandarla por WhatsApp</a>
        : 'El proveedor no tiene teléfono para mandarla por WhatsApp.'}
    </span>
  )
}

// ───────── Por comprar ─────────
function Sugerida({ onOrden }) {
  const [grupos, setGrupos] = useState([])
  const [cantidades, setCantidades] = useState({}) // insumo_id → cantidad editada
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState(null)
  const [creando, setCreando] = useState(null)

  useEffect(() => {
    api.get('/compras/sugerida')
      .then(g => { setGrupos(g); setCantidades(Object.fromEntries(g.flatMap(x => x.lineas.map(l => [l.insumo_id, l.cantidad || ''])))) })
      .catch(e => setError(e.message))
      .finally(() => setCargando(false))
  }, [])

  async function hacerOrden(g) {
    const lineas = g.lineas
      .map(l => ({ insumo_id: l.insumo_id, cantidad: Number(cantidades[l.insumo_id]), precio_unitario: l.precio_unitario }))
      .filter(l => l.cantidad > 0)
    setCreando(g.proveedor.id); setError(null)
    try { onOrden(await api.post('/compras/ordenes', { proveedor_id: g.proveedor.id, lineas })) }
    catch (e) { setError(e.message) }
    finally { setCreando(null) }
  }

  if (cargando) return <p className="text-sm text-gray-400">Revisando existencias…</p>
  return (
    <div className="space-y-5 max-w-5xl">
      <p className="text-sm text-gray-500">Insumos en su mínimo. Se sugiere llegar al doble del mínimo, en bultos completos, descontando lo que ya viene en camino.</p>
      {error && <div className="alert-error mx-0">{error}</div>}
      {grupos.length === 0 && <div className="card p-10 text-center text-sm text-gray-400">Nada está en su mínimo. No hay que comprar por ahora.</div>}
      {grupos.map(g => {
        const total = g.lineas.reduce((s, l) => s + (Number(cantidades[l.insumo_id]) || 0) * l.precio_unitario, 0)
        const algo = g.lineas.some(l => Number(cantidades[l.insumo_id]) > 0)
        return (
          <section key={`${g.empresa_id}-${g.proveedor?.id ?? 'sin'}`} className="card overflow-hidden" aria-label={g.proveedor ? `Comprar a ${g.proveedor.nombre}` : 'Sin proveedor'}>
            <div className="px-5 py-3 border-b border-gray-100 flex items-center gap-3 flex-wrap">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-gray-900">{g.proveedor?.nombre ?? 'Sin proveedor habitual'}</p>
                <p className="text-xs text-gray-400">
                  {g.proveedor ? [g.proveedor.contacto, g.proveedor.telefono].filter(Boolean).join(' · ') || 'Sin teléfono' : 'Asígnales un proveedor en Insumos para pedirlos'}
                  {g.empresa ? ` · ${g.empresa}` : ''}
                </p>
              </div>
              {g.proveedor && (
                <>
                  <span className="text-sm text-gray-500">Aprox. <strong className="text-gray-900">{dinero(total)}</strong></span>
                  <button type="button" disabled={!algo || creando === g.proveedor.id} onClick={() => hacerOrden(g)} className="btn-primary text-sm">
                    {creando === g.proveedor.id ? 'Creando…' : 'Hacer orden de compra'}
                  </button>
                </>
              )}
            </div>
            <table className="min-w-full">
              <thead><tr>
                <th className="th">Insumo</th><th className="th text-right">Hay</th><th className="th text-right">Mínimo</th>
                <th className="th text-right">En camino</th><th className="th text-right">Pedir</th><th className="th text-right">Precio aprox.</th>
              </tr></thead>
              <tbody className="divide-y divide-gray-50">
                {g.lineas.map(l => {
                  const pres = enPresentacion(cantidades[l.insumo_id] || 0, l.contenido_compra, l.presentacion_compra)
                  return (
                    <tr key={l.insumo_id}>
                      <td className="td"><p className="font-medium text-gray-900">{l.nombre}</p>{l.categoria === 'empaque' && <p className="text-xs text-sky-600">Empaque</p>}</td>
                      <td className={`td text-right ${l.stock_actual <= 0 ? 'text-red-600 font-semibold' : 'text-gray-700'}`}>{num(l.stock_actual)} {unidad(l.unidad)}</td>
                      <td className="td text-right text-gray-400">{num(l.stock_minimo)}</td>
                      <td className="td text-right text-gray-500">{l.en_camino > 0 ? `${num(l.en_camino)} ${unidad(l.unidad)}` : '—'}</td>
                      <td className="td text-right">
                        <div className="flex items-center justify-end gap-2">
                          <input type="number" min="0" step="any" aria-label={`Cuánto pedir de ${l.nombre}`} disabled={!g.proveedor}
                            className="input w-24 text-right py-1" value={cantidades[l.insumo_id] ?? ''} onChange={e => setCantidades(c => ({ ...c, [l.insumo_id]: e.target.value }))} />
                          <span className="text-xs text-gray-400 w-8 text-left">{unidad(l.unidad)}</span>
                        </div>
                        {pres && Number(cantidades[l.insumo_id]) > 0 && <p className="text-[11px] text-gray-400 mt-0.5">{pres}</p>}
                        {l.en_camino > 0 && !(Number(cantidades[l.insumo_id]) > 0) && <p className="text-[11px] text-emerald-600 mt-0.5">Ya pedido</p>}
                      </td>
                      <td className="td text-right text-gray-500">{dinero(l.precio_unitario)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>
        )
      })}
    </div>
  )
}

// ───────── Órdenes ─────────
function Ordenes({ onRecibir }) {
  const [filtro, setFiltro] = useState('pendientes')
  const [ordenes, setOrdenes] = useState([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState(null)

  async function cargar() {
    setCargando(true)
    try { setOrdenes(await api.get(`/compras/ordenes${filtro ? `?estado=${filtro}` : ''}`)) }
    catch (e) { setError(e.message) }
    finally { setCargando(false) }
  }
  useEffect(() => { cargar() }, [filtro])

  async function cancelar(o) {
    const pregunta = o.estado === 'parcial'
      ? `¿Cerrar la orden #${o.folio} con lo que ya llegó? Lo que falta ya no se espera.`
      : `¿Cancelar la orden #${o.folio}?`
    if (!confirm(pregunta)) return
    try { await api.post(`/compras/ordenes/${o.id}/cancelar`, {}); cargar() }
    catch (e) { setError(e.message) }
  }

  return (
    <div className="space-y-4 max-w-5xl">
      <div className="flex gap-1 bg-white rounded-lg p-1 w-fit shadow-sm" role="group" aria-label="Qué órdenes ver">
        {[['pendientes', 'Por llegar'], ['', 'Todas']].map(([k, t]) => (
          <button key={k} type="button" aria-pressed={filtro === k} onClick={() => setFiltro(k)}
            className={`px-3 py-1.5 rounded-md text-sm ${filtro === k ? 'bg-gray-900 text-white' : 'text-gray-600'}`}>{t}</button>
        ))}
      </div>
      {error && <div className="alert-error mx-0">{error}</div>}
      {cargando && <p className="text-sm text-gray-400">Cargando…</p>}
      {!cargando && ordenes.length === 0 && <div className="card p-10 text-center text-sm text-gray-400">{filtro ? 'No hay órdenes por llegar.' : 'Todavía no hay órdenes de compra.'}</div>}
      {ordenes.map(o => {
        const [txt, color] = ESTADO_ORDEN[o.estado]
        const pendiente = ['abierta', 'parcial'].includes(o.estado)
        const wa = pendiente && whatsappDe(o)
        return (
          <article key={o.id} className="card p-5" aria-label={`Orden ${o.folio}`}>
            <div className="flex items-start gap-3 flex-wrap">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-gray-900">Orden #{o.folio} · {o.proveedores?.nombre}</p>
                <p className="text-xs text-gray-400">
                  {fecha(o.created_at)}{o.creador?.nombre ? ` · ${o.creador.nombre}` : ''}{o.empresas?.nombre ? ` · ${o.empresas.nombre}` : ''}
                  {o.enviada_en ? ` · enviada ${fecha(o.enviada_en)}` : ''}
                </p>
              </div>
              <span className={`text-xs font-medium px-2 py-1 rounded-md ${color}`}>{txt}</span>
            </div>
            <ul className="mt-3 text-sm divide-y divide-gray-50">
              {o.orden_compra_lineas.map(l => {
                const pres = enPresentacion(l.cantidad, l.insumos?.contenido_compra, l.insumos?.presentacion_compra)
                return (
                  <li key={l.id} className="py-1.5 flex justify-between gap-3">
                    <span className="text-gray-700">{l.insumos?.nombre}{pres ? <span className="text-xs text-gray-400"> · {pres}</span> : null}</span>
                    <span className="text-gray-500 whitespace-nowrap">
                      {Number(l.cantidad_recibida) > 0 && <span className="text-emerald-600">llegó {num(l.cantidad_recibida)} de </span>}
                      {num(l.cantidad)} {unidad(l.insumos?.unidad_medida)}
                    </span>
                  </li>
                )
              })}
            </ul>
            {o.notas && <p className="mt-2 text-xs text-gray-500">{o.notas}</p>}
            <div className="mt-4 flex items-center gap-3 flex-wrap">
              <span className="text-sm text-gray-500 flex-1">Aprox. <strong className="text-gray-900">{dinero(o.total)}</strong></span>
              {pendiente && (
                <>
                  {wa
                    ? <a href={wa} target="_blank" rel="noreferrer" onClick={() => api.post(`/compras/ordenes/${o.id}/enviada`).then(cargar).catch(() => {})} className="btn-secondary text-sm">Mandar por WhatsApp</a>
                    : <span className="text-xs text-gray-400">Sin teléfono para WhatsApp</span>}
                  <button type="button" onClick={() => onRecibir(o)} className="btn-primary text-sm">Recibir</button>
                  <button type="button" onClick={() => cancelar(o)} className="text-sm text-gray-400 hover:text-red-600">{o.estado === 'parcial' ? 'Cerrar' : 'Cancelar'}</button>
                </>
              )}
            </div>
          </article>
        )
      })}
    </div>
  )
}

// ───────── Recibir mercancía ─────────
const lineaVacia = () => ({ clave: crypto.randomUUID(), insumo_id: '', cantidad: '', precio_unitario: '', caduca_en: '' })

function Recibir({ orden, onListo }) {
  const { perfil, empresaActiva } = useAuth()
  const hoy = hoyMX()
  const [proveedores, setProveedores] = useState([])
  const [insumos, setInsumos] = useState([])
  const [ordenes, setOrdenes] = useState([])
  const [form, setForm] = useState({ proveedor_id: orden?.proveedor_id ?? '', orden_id: orden?.id ?? '', fecha: hoy, forma_pago: '', dias_credito: '', factura: '', notas: '' })
  const [lineas, setLineas] = useState([])
  const [error, setError] = useState(null)
  const [guardando, setGuardando] = useState(false)

  useEffect(() => {
    Promise.all([api.get('/compras/proveedores'), api.get('/insumos'), api.get('/compras/ordenes?estado=pendientes')])
      .then(([p, i, o]) => { setProveedores(p); setInsumos(i); setOrdenes(o) })
      .catch(e => setError(e.message))
  }, [])

  const proveedor = proveedores.find(p => p.id === form.proveedor_id)
  const ordenSel = ordenes.find(o => o.id === form.orden_id)
  const suyas = ordenes.filter(o => o.proveedor_id === form.proveedor_id)
  const insumosEmpresa = useMemo(() => {
    const deEmpresa = insumos.filter(i => !proveedor || i.empresa_id === proveedor.empresa_id)
    // Primero los que se le compran a este proveedor
    return [...deEmpresa].sort((a, b) => (b.proveedor_id === form.proveedor_id) - (a.proveedor_id === form.proveedor_id) || a.nombre.localeCompare(b.nombre))
  }, [insumos, proveedor, form.proveedor_id])
  const porId = useMemo(() => new Map(insumos.map(i => [i.id, i])), [insumos])

  // Al elegir proveedor: forma de pago según su crédito; al elegir orden: lo que falta por llegar
  useEffect(() => {
    if (!proveedor) return
    setForm(f => ({ ...f, forma_pago: f.forma_pago || (proveedor.dias_credito > 0 ? 'credito' : 'contado'), dias_credito: f.dias_credito || (proveedor.dias_credito || '') }))
  }, [proveedor?.id])
  useEffect(() => {
    if (ordenSel) {
      setLineas(ordenSel.orden_compra_lineas
        .filter(l => Number(l.cantidad) > Number(l.cantidad_recibida))
        .map(l => ({ ...lineaVacia(), insumo_id: l.insumo_id, orden_linea_id: l.id, cantidad: String(Number(l.cantidad) - Number(l.cantidad_recibida)), precio_unitario: String(l.precio_unitario) })))
    } else if (proveedores.length) {
      setLineas([lineaVacia()])
    }
  }, [form.orden_id, ordenSel?.id, proveedores.length])

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const setLinea = (clave, k, v) => setLineas(ls => ls.map(l => {
    if (l.clave !== clave) return l
    const nueva = { ...l, [k]: v }
    // Precio sugerido: el costo actual del insumo
    if (k === 'insumo_id' && !l.precio_unitario) nueva.precio_unitario = String(porId.get(v)?.costo_unitario ?? '')
    return nueva
  }))

  const total = lineas.reduce((s, l) => s + (Number(l.cantidad) || 0) * (Number(l.precio_unitario) || 0), 0)
  const vence = form.forma_pago === 'credito' && Number(form.dias_credito) > 0 && form.fecha ? sumarDias(form.fecha, Number(form.dias_credito)) : null

  async function guardar(e) {
    e.preventDefault()
    setGuardando(true); setError(null)
    try {
      const r = await api.post('/compras/recepciones', {
        ...form,
        orden_id: form.orden_id || undefined,
        dias_credito: form.forma_pago === 'credito' ? Number(form.dias_credito) : undefined,
        lineas: lineas.filter(l => l.insumo_id && Number(l.cantidad) > 0).map(l => ({
          insumo_id: l.insumo_id, orden_linea_id: l.orden_linea_id, cantidad: Number(l.cantidad),
          precio_unitario: Number(l.precio_unitario), caduca_en: l.caduca_en || undefined,
        })),
      })
      onListo(<ResultadoRecepcion r={r} />)
    } catch (err) { setError(err.message) }
    finally { setGuardando(false) }
  }

  return (
    <form onSubmit={guardar} className="max-w-5xl space-y-5" aria-label="Recibir mercancía">
      <div className="card p-5 grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="lg:col-span-2">
          <label className="label" htmlFor="rec-proveedor">Proveedor *</label>
          <select id="rec-proveedor" required className="input" value={form.proveedor_id}
            onChange={e => { setForm(f => ({ ...f, proveedor_id: e.target.value, orden_id: '', forma_pago: '', dias_credito: '' })) }}>
            <option value="">Elige…</option>
            {proveedores.map(p => <option key={p.id} value={p.id}>{p.nombre}{(perfil?.empresas?.length ?? 0) > 1 && !empresaActiva ? ` (${p.empresas?.nombre})` : ''}</option>)}
          </select>
        </div>
        <div className="lg:col-span-2">
          <label className="label" htmlFor="rec-orden">Contra la orden</label>
          <select id="rec-orden" className="input" value={form.orden_id} disabled={!form.proveedor_id} onChange={e => set('orden_id', e.target.value)}>
            <option value="">Sin orden (llegó directo)</option>
            {suyas.map(o => <option key={o.id} value={o.id}>Orden #{o.folio} · {fecha(o.created_at)}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="rec-fecha">Fecha en que llegó</label>
          <input id="rec-fecha" type="date" max={hoy} required className="input" value={form.fecha} onChange={e => set('fecha', e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="rec-factura">Nota o factura</label>
          <input id="rec-factura" className="input" placeholder="Ej. A-1023" value={form.factura} onChange={e => set('factura', e.target.value)} />
        </div>
        <fieldset>
          <legend className="label">Pago</legend>
          <div className="flex gap-1 bg-gray-100 rounded-lg p-1">
            {[['contado', 'Contado'], ['credito', 'Crédito']].map(([k, t]) => (
              <button key={k} type="button" aria-pressed={form.forma_pago === k} onClick={() => set('forma_pago', k)}
                className={`flex-1 px-2 py-1.5 rounded-md text-sm whitespace-nowrap ${form.forma_pago === k ? 'bg-white shadow-sm text-gray-900 font-medium' : 'text-gray-500'}`}>{t}</button>
            ))}
          </div>
        </fieldset>
        {form.forma_pago === 'credito' && (
          <div>
            <label className="label" htmlFor="rec-dias">Se paga a (días)</label>
            <input id="rec-dias" type="number" min="1" max="180" step="1" required className="input" value={form.dias_credito} onChange={e => set('dias_credito', e.target.value)} />
            {vence && <p className="text-xs text-gray-400 mt-1">Vence el {fecha(vence)}</p>}
          </div>
        )}
      </div>

      <div className="card">
        <div className="overflow-x-auto">
        <table className="min-w-full">
          <thead><tr>
            <th className="th px-3">Insumo</th><th className="th px-3 text-right">Llegó</th><th className="th px-3 text-right">Precio</th>
            <th className="th px-3">Caduca</th><th className="th px-3 text-right">Importe</th><th className="th px-3"></th>
          </tr></thead>
          <tbody className="divide-y divide-gray-50">
            {lineas.map((l, i) => {
              const ins = porId.get(l.insumo_id)
              const pres = ins && Number(l.cantidad) > 0 ? enPresentacion(l.cantidad, ins.contenido_compra, ins.presentacion_compra) : null
              const sinLote = ins?.categoria === 'empaque' && !l.caduca_en
              return (
                <tr key={l.clave}>
                  <td className="td px-3 min-w-[11rem]">
                    {l.orden_linea_id ? (
                      <p className="font-medium text-gray-900">{ins?.nombre}</p>
                    ) : (
                      <select aria-label={`Insumo ${i + 1}`} className="input py-1" value={l.insumo_id} disabled={!form.proveedor_id} onChange={e => setLinea(l.clave, 'insumo_id', e.target.value)}>
                        <option value="">Elige el insumo…</option>
                        {insumosEmpresa.map(x => <option key={x.id} value={x.id}>{x.nombre}</option>)}
                      </select>
                    )}
                    {ins && <p className="text-[11px] text-gray-400 mt-0.5">Hay {num(ins.stock_actual)} {unidad(ins.unidad_medida)} · costo actual {dinero(ins.costo_unitario)}{sinLote ? ' · sin lote' : ''}</p>}
                  </td>
                  <td className="td px-3 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <input type="number" min="0" step="any" aria-label={`Cantidad que llegó${ins ? ` de ${ins.nombre}` : ''}`} className="input w-20 text-right py-1" value={l.cantidad} onChange={e => setLinea(l.clave, 'cantidad', e.target.value)} />
                      <span className="text-xs text-gray-400 w-8 text-left">{unidad(ins?.unidad_medida)}</span>
                    </div>
                    {pres && <p className="text-[11px] text-gray-400 mt-0.5">{pres}</p>}
                  </td>
                  <td className="td px-3 text-right">
                    <input type="number" min="0" step="any" aria-label={`Precio${ins ? ` de ${ins.nombre}` : ''}`} className="input w-20 text-right py-1 ml-auto" value={l.precio_unitario} onChange={e => setLinea(l.clave, 'precio_unitario', e.target.value)} />
                  </td>
                  <td className="td px-3">
                    <input type="date" min={form.fecha} aria-label={`Caducidad${ins ? ` de ${ins.nombre}` : ''}`} className="input py-1 w-36" value={l.caduca_en} onChange={e => setLinea(l.clave, 'caduca_en', e.target.value)} />
                    {ins?.vida_util_dias && !l.caduca_en && <p className="text-[11px] text-gray-400 mt-0.5">Vacío: dura {ins.vida_util_dias} días</p>}
                  </td>
                  <td className="td px-3 text-right text-gray-700">{dinero((Number(l.cantidad) || 0) * (Number(l.precio_unitario) || 0))}</td>
                  <td className="td px-3 text-right">
                    {lineas.length > 1 && <button type="button" onClick={() => setLineas(ls => ls.filter(x => x.clave !== l.clave))} className="btn-icon" aria-label="Quitar renglón">✕</button>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        </div>
        <div className="px-5 py-3 border-t border-gray-100 flex items-center gap-3 flex-wrap">
          <button type="button" disabled={!form.proveedor_id} onClick={() => setLineas(ls => [...ls, lineaVacia()])} className="text-sm font-medium text-teal-600 disabled:text-gray-300">+ Otro insumo</button>
          <span className="flex-1" />
          <span className="text-sm text-gray-500">Total <strong className="text-lg text-gray-900 ml-1">{dinero(total)}</strong></span>
        </div>
      </div>

      <div>
        <label className="label" htmlFor="rec-notas">Notas</label>
        <input id="rec-notas" className="input" placeholder="Ej. llegó húmedo un costal" value={form.notas} onChange={e => set('notas', e.target.value)} />
      </div>
      {error && <div className="alert-error mx-0">{error}</div>}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={guardando || !form.proveedor_id || !form.forma_pago || !lineas.some(l => l.insumo_id && Number(l.cantidad) > 0)} className="btn-primary">
          {guardando ? 'Guardando…' : 'Registrar lo que llegó'}
        </button>
        <p className="text-xs text-gray-400">Sube el inventario, crea el lote y actualiza el costo promedio.{form.forma_pago === 'credito' ? ' Queda en cuentas por pagar.' : ''}</p>
      </div>
      {proveedores.length === 0 && !error && <p className="text-sm text-gray-400">Da de alta a tus proveedores en Proveedores para registrar compras.</p>}
    </form>
  )
}

function ResultadoRecepcion({ r }) {
  return (
    <div>
      <p className="font-semibold">Compra #{r.folio} a {r.proveedor}: {dinero(r.total)}{r.forma_pago === 'credito' ? `, a crédito (vence ${fecha(r.vence_en)})` : ', de contado'}.</p>
      <ul className="mt-1 space-y-0.5">
        {r.lineas.map(l => (
          <li key={l.insumo_id}>
            {l.nombre}: +{num(l.cantidad)} {unidad(l.unidad)}{l.lote ? ` · lote ${l.lote.codigo}${l.lote.caduca_en ? ` (caduca ${fecha(l.lote.caduca_en)})` : ''}` : ''}
            {Math.abs(l.costo_nuevo - l.costo_anterior) >= 0.005 && ` · costo ${dinero(l.costo_anterior)} → ${dinero(l.costo_nuevo)}`}
          </li>
        ))}
      </ul>
      {r.estado_orden && <p className="mt-1">{r.estado_orden === 'recibida' ? 'La orden quedó completa.' : 'De la orden todavía falta una parte.'}</p>}
    </div>
  )
}

// ───────── Lo que ha llegado ─────────
function Recepciones() {
  const [filas, setFilas] = useState([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState(null)
  useEffect(() => {
    api.get('/compras/recepciones').then(setFilas).catch(e => setError(e.message)).finally(() => setCargando(false))
  }, [])

  return (
    <div className="card overflow-hidden max-w-6xl">
      {error && <div className="alert-error m-4">{error}</div>}
      <table className="min-w-full">
        <thead><tr>
          <th className="th">Llegó</th><th className="th">Proveedor</th><th className="th">Qué llegó</th>
          <th className="th">Pago</th><th className="th text-right">Total</th>
        </tr></thead>
        <tbody className="divide-y divide-gray-50">
          {filas.map(r => (
            <tr key={r.id} className="align-top">
              <td className="td whitespace-nowrap"><p className="text-gray-700">{fecha(r.fecha)}</p><p className="text-xs text-gray-400">Compra #{r.folio}{r.ordenes_compra?.folio ? ` · orden #${r.ordenes_compra.folio}` : ''}</p></td>
              <td className="td"><p className="text-gray-900 font-medium">{r.proveedores?.nombre}</p><p className="text-xs text-gray-400">{[r.factura && `Nota ${r.factura}`, r.quien?.nombre && `recibió ${r.quien.nombre}`].filter(Boolean).join(' · ')}</p></td>
              <td className="td">
                <ul className="text-sm space-y-0.5">
                  {r.recepcion_lineas.map((l, i) => (
                    <li key={i} className="text-gray-700">
                      {num(l.cantidad)} {unidad(l.insumos?.unidad_medida)} {l.insumos?.nombre}
                      <span className="text-xs text-gray-400"> · {dinero(l.precio_unitario)}{l.lotes?.codigo ? ` · lote ${l.lotes.codigo}` : ''}</span>
                    </li>
                  ))}
                </ul>
                {r.notas && <p className="text-xs text-gray-400 mt-1">{r.notas}</p>}
              </td>
              <td className="td text-sm">{r.forma_pago === 'credito' ? <span className="text-amber-700">Crédito<span className="block text-xs text-gray-400">vence {fecha(r.vence_en)}</span></span> : <span className="text-gray-500">Contado</span>}</td>
              <td className="td text-right font-semibold text-gray-900">{dinero(r.total)}</td>
            </tr>
          ))}
          {!cargando && filas.length === 0 && <tr><td colSpan={5} className="py-16 text-center text-sm text-gray-400">Todavía no se ha registrado mercancía recibida.</td></tr>}
          {cargando && <tr><td colSpan={5} className="py-16 text-center text-sm text-gray-400">Cargando…</td></tr>}
        </tbody>
      </table>
    </div>
  )
}
