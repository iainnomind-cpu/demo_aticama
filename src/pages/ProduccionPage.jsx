import { useState, useEffect } from 'react'
import { api } from '../services/apiClient'
import { useAuth } from '../contexts/AuthContext'
import { capacidadReceta } from '../utils/produccion'

const num = n => Number(n ?? 0).toLocaleString('es-MX', { maximumFractionDigits: 2 })
const fechaHora = f => new Date(f).toLocaleString('es-MX', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
const fecha = f => f ? new Date(`${f}T12:00:00`).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'

// Qué produce una receta, orden o producción: un producto o un intermedio
const nombreProducto = p => [p?.nombre, p?.presentacion].filter(Boolean).join(' ')
const resultado = x => x?.productos ? nombreProducto(x.productos) : (x?.intermedio ?? x?.insumos)?.nombre ?? ''
const unidadDe = x => x?.productos ? 'piezas' : (x?.intermedio ?? x?.insumos)?.unidad_medida ?? ''
const pct = (real, esperada) => esperada ? Math.round(Number(real) / Number(esperada) * 100) : null

function Rendimiento({ real, esperada }) {
  const p = pct(real, esperada)
  if (p === null) return null
  return <span className={`text-xs font-semibold ${p < 95 ? 'text-amber-600' : 'text-emerald-600'}`}>{p} %</span>
}

export default function ProduccionPage() {
  const { tieneRol } = useAuth()
  const esDueno = tieneRol('dueno')
  const esPlanta = tieneRol('produccion')
  const verCostos = tieneRol('dueno', 'administracion')

  const [recetas, setRecetas] = useState([])
  const [producciones, setProducciones] = useState([])
  const [ordenes, setOrdenes] = useState([])
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)
  const [success, setSuccess] = useState(null)
  const [panel, setPanel] = useState(false)
  const [form, setForm] = useState({ receta_id: '', multiplicador: 1, notas: '', modo: 'planta', cantidad_real: '' })
  const [cierre, setCierre] = useState(null) // { id, cantidad_real, notas }

  const recetaSeleccionada = recetas.find(r => r.id === form.receta_id)
  const capacidad = capacidadReceta(recetaSeleccionada)
  const esperada = recetaSeleccionada ? Number(recetaSeleccionada.rendimiento) * form.multiplicador : 0

  function abrirCon(receta_id, multiplicador = 1) {
    setForm(f => ({ ...f, receta_id, multiplicador, cantidad_real: '' }))
    setPanel(true)
  }

  useEffect(() => { fetchData() }, [])

  async function fetchData() {
    setLoading(true); setError(null)
    try {
      const [r, p, o] = await Promise.all([esDueno ? api.get('/recetas') : [], api.get('/produccion'), api.get('/produccion/ordenes')])
      setRecetas(r); setProducciones(p); setOrdenes(o)
      if (r.length > 0) setForm(f => ({ ...f, receta_id: f.receta_id || r[0].id }))
    } catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setSubmitting(true); setError(null); setSuccess(null)
    try {
      const base = { receta_id: form.receta_id, multiplicador: form.multiplicador, notas: form.notas }
      if (form.modo === 'planta') {
        const o = await api.post('/produccion/ordenes', base)
        setSuccess(`Orden #${o.folio} enviada a planta: ${num(o.cantidad_esperada)} ${unidadDe(recetaSeleccionada)} de ${resultado(recetaSeleccionada)}.` +
          (o.faltantes?.length ? ` Ojo: hoy no alcanza (${o.faltantes.join('; ')}).` : ''))
      } else {
        const p = await api.post('/produccion', { ...base, cantidad_real: form.cantidad_real })
        setSuccess(`Producción registrada: ${num(p.cantidad_producida)} ${unidadDe(recetaSeleccionada)} de ${resultado(recetaSeleccionada)} · lote ${p.lote?.codigo}${p.lote?.caduca_en ? `, caduca ${fecha(p.lote.caduca_en)}` : ''}.`)
      }
      setForm(f => ({ ...f, multiplicador: 1, notas: '', cantidad_real: '' }))
      setPanel(false)
      fetchData()
    } catch (e) { setError(e.message) }
    finally { setSubmitting(false) }
  }

  async function cerrarOrden(e) {
    e.preventDefault()
    setSubmitting(true); setError(null); setSuccess(null)
    try {
      const r = await api.post(`/produccion/ordenes/${cierre.id}/cerrar`, { cantidad_real: cierre.cantidad_real, notas: cierre.notas })
      setSuccess(`Orden cerrada. Lote ${r.lote?.codigo}${r.lote?.caduca_en ? `, caduca ${fecha(r.lote.caduca_en)}` : ''}.`)
      setCierre(null)
      fetchData()
    } catch (err) { setError(err.message) }
    finally { setSubmitting(false) }
  }

  async function cancelarOrden(o) {
    if (!confirm(`¿Cancelar la orden #${o.folio}? No se descuenta nada.`)) return
    setError(null)
    try { await api.post(`/produccion/ordenes/${o.id}/cancelar`, {}); fetchData() }
    catch (e) { setError(e.message) }
  }

  const pendientes = ordenes.filter(o => o.estado === 'pendiente')

  // Rendimiento real contra el esperado, por receta (últimas producciones)
  const porReceta = Object.values(producciones.filter(p => p.cantidad_esperada).reduce((acc, p) => {
    const k = p.receta_id
    acc[k] ??= { nombre: p.recetas?.nombre ?? 'Receta', resultado: resultado(p), unidad: unidadDe(p), real: 0, esperada: 0, veces: 0 }
    acc[k].real += Number(p.cantidad_producida); acc[k].esperada += Number(p.cantidad_esperada); acc[k].veces++
    return acc
  }, {}))

  return (
    <div className="flex flex-col h-full bg-[#f7f8fc]">
      <div className="page-header">
        <div>
          <h1 className="page-title">Producción</h1>
          <p className="page-subtitle">
            {pendientes.length > 0 ? `${pendientes.length} ${pendientes.length === 1 ? 'orden pendiente' : 'órdenes pendientes'} · ` : ''}{producciones.length} lotes registrados
          </p>
        </div>
        {esDueno && (
          <button onClick={() => setPanel(true)} className="btn-primary flex items-center gap-2">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4"/></svg>
            Nueva producción
          </button>
        )}
      </div>

      {error && (
        <div className="alert-error">
          <svg className="w-4 h-4 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
          {error}
          <button onClick={() => setError(null)} className="ml-auto text-red-400" aria-label="Cerrar mensaje">✕</button>
        </div>
      )}

      {success && (
        <div role="status" className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm px-4 py-3 rounded-lg mx-4 sm:mx-8 mt-4">
          {success}
          <button onClick={() => setSuccess(null)} className="ml-auto text-emerald-400" aria-label="Cerrar mensaje">✕</button>
        </div>
      )}

      <div className="flex flex-1 overflow-hidden">
        <div className="flex-1 overflow-auto p-4 sm:p-8 space-y-6">
          {/* Órdenes para planta */}
          {!loading && (pendientes.length > 0 || esPlanta) && (
            <section aria-labelledby="titulo-ordenes">
              <h2 id="titulo-ordenes" className="text-sm font-semibold text-gray-900 mb-3">Órdenes para planta</h2>
              {pendientes.length === 0 ? (
                <div className="card p-6 text-center text-sm text-gray-400">No hay órdenes pendientes.</div>
              ) : (
                <div className="grid gap-4 lg:grid-cols-2">
                  {pendientes.map(o => {
                    const falta = o.orden_insumos.some(oi => Number(oi.insumos?.stock_actual ?? 0) < Number(oi.cantidad))
                    return (
                      <article key={o.id} className="card p-4 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="text-xs text-gray-400">Orden #{o.folio} · {fechaHora(o.created_at)}{o.creador?.nombre ? ` · ${o.creador.nombre}` : ''}</p>
                            <p className="font-semibold text-gray-900">{resultado(o)}</p>
                            <p className="text-sm text-gray-600">Deben salir <strong>{num(o.cantidad_esperada)}</strong> {unidadDe(o)} ({num(o.multiplicador)} {Number(o.multiplicador) === 1 ? 'lote' : 'lotes'})</p>
                            {o.notas && <p className="text-xs text-gray-500 mt-1">{o.notas}</p>}
                          </div>
                          {esDueno && <button type="button" onClick={() => cancelarOrden(o)} className="text-xs text-red-500 hover:underline">Cancelar</button>}
                        </div>
                        <div>
                          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">Surtir</p>
                          <ul className="text-sm divide-y divide-gray-50 border border-gray-100 rounded-lg">
                            {o.orden_insumos.map(oi => {
                              const insuf = Number(oi.insumos?.stock_actual ?? 0) < Number(oi.cantidad)
                              return (
                                <li key={oi.id} className={`px-3 py-1.5 flex justify-between gap-3 ${insuf ? 'bg-red-50' : ''}`}>
                                  <span className={insuf ? 'text-red-700' : 'text-gray-700'}>{oi.insumos?.nombre}</span>
                                  <span className="whitespace-nowrap">
                                    <strong className={insuf ? 'text-red-700' : 'text-gray-900'}>{num(oi.cantidad)} {oi.insumos?.unidad_medida}</strong>
                                    <span className="text-xs text-gray-400"> · hay {num(oi.insumos?.stock_actual)}</span>
                                  </span>
                                </li>
                              )
                            })}
                          </ul>
                        </div>
                        {(esDueno || esPlanta) && (cierre?.id === o.id ? (
                          <form onSubmit={cerrarOrden} className="bg-gray-50 rounded-lg p-3 space-y-2">
                            <label className="label" htmlFor={`real-${o.id}`}>¿Cuánto salió? ({unidadDe(o)})</label>
                            <input id={`real-${o.id}`} type="number" step="any" min="0.01" required className="input" value={cierre.cantidad_real}
                              onChange={e => setCierre({ ...cierre, cantidad_real: e.target.value })} />
                            <input className="input" placeholder="Notas (merma, incidencias…)" aria-label="Notas del cierre" value={cierre.notas}
                              onChange={e => setCierre({ ...cierre, notas: e.target.value })} />
                            <div className="flex gap-2">
                              <button type="button" onClick={() => setCierre(null)} className="btn-secondary flex-1">Cancelar</button>
                              <button type="submit" disabled={submitting} className="btn-primary flex-1">{submitting ? 'Cerrando…' : 'Cerrar y crear lote'}</button>
                            </div>
                          </form>
                        ) : (
                          <button type="button" disabled={falta} onClick={() => setCierre({ id: o.id, cantidad_real: o.cantidad_esperada, notas: '' })}
                            className="btn-primary w-full disabled:opacity-50">
                            {falta ? 'Faltan insumos para terminarla' : 'Terminar orden'}
                          </button>
                        ))}
                      </article>
                    )
                  })}
                </div>
              )}
            </section>
          )}

          {/* Cuánto alcanza con lo que hay en almacén */}
          {esDueno && !loading && recetas.length > 0 && (
            <div className="card overflow-x-auto">
              <div className="px-5 py-4 border-b border-gray-100">
                <p className="text-sm font-semibold text-gray-900">¿Qué puedo producir hoy?</p>
                <p className="text-xs text-gray-400">Con las existencias actuales. Manda el insumo que alcanza para menos.</p>
              </div>
              <table className="min-w-full">
                <thead>
                  <tr>
                    <th className="th">Receta</th>
                    <th className="th">Alcanza para</th>
                    <th className="th">Insumo que limita</th>
                    <th className="th"><span className="sr-only">Acciones</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {recetas.map(r => {
                    const c = capacidadReceta(r)
                    const nada = !c || c.lotes <= 0
                    return (
                      <tr key={r.id} className="tr-hover">
                        <td className="td">
                          <p className="font-medium text-gray-900">{r.nombre}</p>
                          <p className="text-xs text-gray-400">{resultado(r)}{r.intermedio ? ' (intermedio)' : ''} · rinde {num(r.rendimiento)} {unidadDe(r)} por lote</p>
                        </td>
                        <td className="td">
                          {!c ? <span className="text-xs text-gray-400">Receta sin insumos</span>
                            : nada ? <span className="text-sm font-semibold text-red-600">Nada</span>
                            : <>
                                <span className="font-semibold text-emerald-600">{num(c.piezas)} {unidadDe(r)}</span>
                                <span className="text-xs text-gray-400 ml-1">({num(c.lotes)} {c.lotes === 1 ? 'lote' : 'lotes'})</span>
                              </>}
                        </td>
                        <td className="td text-sm">
                          {c?.limitante && (
                            <span className={nada ? 'text-red-600' : 'text-gray-600'}>
                              {c.limitante.nombre}
                              <span className="text-xs text-gray-400 ml-1">(hay {num(Math.max(0, c.limitante.stock_actual))} {c.limitante.unidad_medida})</span>
                            </span>
                          )}
                        </td>
                        <td className="td text-right">
                          <button type="button" disabled={nada} onClick={() => abrirCon(r.id, c.lotes >= 1 ? 1 : c.lotes)}
                            className="text-xs font-medium text-teal-600 hover:text-teal-700 disabled:text-gray-300 disabled:cursor-not-allowed">
                            Producir
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Rendimiento real (cuánto rinde, por ejemplo, el chile en pasta) */}
          {verCostos && porReceta.length > 0 && (
            <div className="card p-5">
              <p className="text-sm font-semibold text-gray-900">Rendimiento real</p>
              <p className="text-xs text-gray-400 mb-3">Lo que salió contra lo que debía salir, en las últimas producciones</p>
              <ul className="divide-y divide-gray-50">
                {porReceta.map(r => (
                  <li key={r.nombre} className="py-2 flex items-center justify-between gap-3 text-sm">
                    <span className="min-w-0">
                      <span className="block text-gray-800">{r.nombre}</span>
                      <span className="block text-xs text-gray-400">{r.veces} {r.veces === 1 ? 'vez' : 'veces'} · salieron {num(r.real)} de {num(r.esperada)} {r.unidad}</span>
                    </span>
                    <Rendimiento real={r.real} esperada={r.esperada} />
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="card overflow-x-auto">
            {loading ? (
              <div className="empty-state"><div className="w-6 h-6 border-2 border-teal-500 border-t-transparent rounded-full animate-spin"/></div>
            ) : (
              <table className="min-w-full">
                <thead>
                  <tr>
                    <th className="th">Fecha</th>
                    <th className="th">Lote</th>
                    <th className="th">Qué se produjo</th>
                    <th className="th">Salió</th>
                    {verCostos && <th className="th">Costo total</th>}
                    <th className="th">Registró</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {producciones.map(prod => {
                    const lote = prod.lotes?.[0]
                    return (
                      <tr key={prod.id} className="tr-hover">
                        <td className="td text-gray-400 text-xs whitespace-nowrap">{fechaHora(prod.created_at)}</td>
                        <td className="td whitespace-nowrap">
                          {lote ? <>
                            <p className="font-mono text-xs text-gray-800">{lote.codigo}</p>
                            <p className="text-[11px] text-gray-400">caduca {fecha(lote.caduca_en)}</p>
                          </> : <span className="text-xs text-gray-300">—</span>}
                        </td>
                        <td className="td">
                          <p className="font-medium text-gray-900">{resultado(prod)}</p>
                          <p className="text-xs text-gray-400">{prod.recetas?.nombre}{prod.ordenes_produccion?.folio ? ` · orden #${prod.ordenes_produccion.folio}` : ''}</p>
                        </td>
                        <td className="td whitespace-nowrap">
                          <span className="text-emerald-600 font-semibold">+{num(prod.cantidad_producida)}</span>
                          {prod.cantidad_esperada && <span className="text-xs text-gray-400"> de {num(prod.cantidad_esperada)} </span>}
                          <Rendimiento real={prod.cantidad_producida} esperada={prod.cantidad_esperada} />
                        </td>
                        {verCostos && <td className="td font-semibold text-gray-900">${Number(prod.costo_total || 0).toFixed(2)}</td>}
                        <td className="td text-gray-400">{prod.perfiles?.nombre}</td>
                      </tr>
                    )
                  })}
                  {producciones.length === 0 && (
                    <tr><td colSpan={6} className="py-16 text-center text-gray-400 text-sm">No hay producciones registradas aún.</td></tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Panel del dueño */}
        {panel && esDueno && (
          <form onSubmit={handleSubmit} className="panel">
            <div className="panel-header">
              <div>
                <p className="panel-title">Nueva producción</p>
                <p className="text-xs text-gray-400">Cada producción crea su lote con caducidad</p>
              </div>
              <button type="button" onClick={() => setPanel(false)} className="btn-icon" aria-label="Cerrar">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div className="flex rounded-lg border border-gray-200 overflow-hidden text-sm" role="group" aria-label="Cómo se registra">
                {[['planta', 'Mandar orden a planta'], ['ya', 'Ya se produjo']].map(([k, t]) => (
                  <button key={k} type="button" aria-pressed={form.modo === k} onClick={() => setForm({ ...form, modo: k })}
                    className={`flex-1 px-3 py-2 ${form.modo === k ? 'bg-gray-900 text-white' : 'text-gray-600'}`}>{t}</button>
                ))}
              </div>
              <p className="text-xs text-gray-400 -mt-2">
                {form.modo === 'planta'
                  ? 'Planta ve solo lo que debe surtir, no la receta. Al terminar captura cuánto salió.'
                  : 'Se descuentan los insumos y se crea el lote ahora mismo.'}
              </p>

              <div>
                <label className="label" htmlFor="prod-receta">Receta *</label>
                {recetas.length === 0
                  ? <p className="text-xs text-amber-600 bg-amber-50 rounded p-2">Primero crea una receta en el módulo de Recetas.</p>
                  : <select id="prod-receta" className="input" value={form.receta_id} onChange={e => setForm({ ...form, receta_id: e.target.value, cantidad_real: '' })}>
                      {recetas.map(r => <option key={r.id} value={r.id}>{r.nombre} → {resultado(r)}</option>)}
                    </select>}
              </div>

              <div>
                <label className="label" htmlFor="prod-mult">Cuántos lotes *</label>
                <input id="prod-mult" className="input" type="number" step="any" min="0.01" required value={form.multiplicador}
                  onChange={e => setForm({ ...form, multiplicador: parseFloat(e.target.value) || 1 })} />
                <p className="text-xs text-gray-400 mt-1">Cuántas veces se hace la receta completa (0.25 = un cuarto de tanque).</p>
                {capacidad && (
                  <div className={`mt-2 flex items-center justify-between gap-2 text-xs rounded-lg px-3 py-2 ${capacidad.lotes > 0 ? 'bg-teal-50 text-teal-800' : 'bg-red-50 text-red-700'}`}>
                    <span>
                      {capacidad.lotes > 0
                        ? <>Con lo que hay alcanza para <strong>{num(capacidad.lotes)} {capacidad.lotes === 1 ? 'lote' : 'lotes'}</strong> ({num(capacidad.piezas)} {unidadDe(recetaSeleccionada)}). Limita: {capacidad.limitante.nombre}.</>
                        : <>No alcanza para producir: falta {capacidad.limitante.nombre}.</>}
                    </span>
                    {capacidad.lotes > 0 && capacidad.lotes !== form.multiplicador && (
                      <button type="button" onClick={() => setForm(f => ({ ...f, multiplicador: capacidad.lotes }))}
                        className="font-semibold underline whitespace-nowrap">Usar máximo</button>
                    )}
                  </div>
                )}
              </div>

              {form.modo === 'ya' && (
                <div>
                  <label className="label" htmlFor="prod-real">¿Cuánto salió? ({unidadDe(recetaSeleccionada)})</label>
                  <input id="prod-real" className="input" type="number" step="any" min="0.01" placeholder={num(esperada)} value={form.cantidad_real}
                    onChange={e => setForm({ ...form, cantidad_real: e.target.value })} />
                  <p className="text-xs text-gray-400 mt-1">Vacío = lo que dice la receta ({num(esperada)}).</p>
                </div>
              )}

              <div>
                <label className="label" htmlFor="prod-notas">Notas</label>
                <textarea id="prod-notas" className="input" rows={2} value={form.notas} placeholder="Observaciones opcionales…" onChange={e => setForm({ ...form, notas: e.target.value })} />
              </div>

              {recetaSeleccionada && (
                <div className="bg-gray-50 rounded-xl p-4 border border-gray-100">
                  <p className="text-xs text-gray-400">Deben salir</p>
                  <p className="font-bold text-emerald-600 mb-3">{num(esperada)} {unidadDe(recetaSeleccionada)} de {resultado(recetaSeleccionada)}</p>
                  <p className="text-xs text-gray-400 mb-2">Insumos a descontar</p>
                  <div className="space-y-2">
                    {recetaSeleccionada.receta_insumos?.map(ri => {
                      const requerido = ri.cantidad_requerida * form.multiplicador
                      const stock = ri.insumos?.stock_actual ?? 0
                      const insuf = stock < requerido
                      return (
                        <div key={ri.id} className={`flex justify-between items-center text-sm px-3 py-2 rounded-lg border ${insuf ? 'border-red-200 bg-red-50' : 'border-gray-100 bg-white'}`}>
                          <span className={insuf ? 'text-red-700' : 'text-gray-700'}>{ri.insumos?.nombre}</span>
                          <div className="text-right">
                            <p className={`font-semibold ${insuf ? 'text-red-600' : 'text-gray-800'}`}>−{num(requerido)} {ri.insumos?.unidad_medida}</p>
                            <p className="text-xs text-gray-400">Hay {num(stock)}</p>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-4 border-t border-gray-100 flex gap-2">
              <button type="button" onClick={() => setPanel(false)} className="btn-secondary flex-1">Cancelar</button>
              <button type="submit" disabled={submitting || recetas.length === 0} className="btn-primary flex-1">
                {submitting ? 'Procesando…' : form.modo === 'planta' ? 'Mandar a planta' : 'Registrar producción'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
