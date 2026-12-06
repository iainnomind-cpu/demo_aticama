import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { api } from '../services/apiClient'
import { useAuth } from '../contexts/AuthContext'
import { useCola, useEnLinea, sincronizar, descartar, reintentar } from '../services/colaOffline'
import { nombreProducto } from '../utils/productos'
import VentaRuta from '../components/entrega/VentaRuta'
import CobroRuta from '../components/entrega/CobroRuta'
import IncidenciaRuta from '../components/entrega/IncidenciaRuta'
import CorteRuta from '../components/entrega/CorteRuta'
import { dinero, inventarioLocal, nombreEmpresa, clientesDeRuta } from '../components/entrega/comun'
import { useVisitas, VisitaActual, ListaVisitas } from '../components/entrega/VisitasRuta'

const CACHE = id => `entrega_cache_${id}`

export default function EntregaDetallePage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { perfil, tieneRol } = useAuth()
  const puedeVender = tieneRol('vendedor', 'dueno', 'operacion')
  const esOficina = tieneRol('dueno', 'administracion', 'operacion')
  const esVendedor = tieneRol('vendedor')

  const cola = useCola()
  const enLinea = useEnLinea()
  const [entrega, setEntrega] = useState(null)
  const [guardadaEn, setGuardadaEn] = useState(null) // datos del celular (sin señal)
  const [error, setError] = useState(null)
  const [pestana, setPestana] = useState(esVendedor ? 'vender' : 'resumen')

  const cargar = useCallback(async () => {
    try {
      const data = await api.get(`/entregas/${id}`)
      data.entrega_detalle?.sort((a, b) => nombreProducto(a.productos).localeCompare(nombreProducto(b.productos)))
      setEntrega(data); setGuardadaEn(null); setError(null)
      try { localStorage.setItem(CACHE(id), JSON.stringify({ data, en: new Date().toISOString() })) } catch { /* lleno */ }
    } catch (e) {
      const guardada = JSON.parse(localStorage.getItem(CACHE(id)) ?? 'null')
      if (e.sinConexion && guardada) { setEntrega(guardada.data); setGuardadaEn(guardada.en) }
      else setError(e.message)
    }
  }, [id])

  useEffect(() => { cargar() }, [cargar])
  // Al volver la señal: enviar lo pendiente y refrescar
  useEffect(() => { if (enLinea) sincronizar().then(cargar) }, [enLinea, cargar])

  // Visitas automáticas: solo en el celular del vendedor de esta entrega
  const esPropia = !!entrega && entrega.distribuidor_id === perfil?.id
  const clientesRuta = useMemo(() => (entrega ? clientesDeRuta(entrega) : []), [entrega])
  const visitas = useVisitas({ entregaId: id, clientes: clientesRuta, activo: esPropia && entrega?.estado === 'EN_RUTA', cerrada: esPropia && entrega?.estado === 'CERRADA', onEvento: cargar })

  if (error) return <div className="p-6 text-red-600">{error}</div>
  if (!entrega) return <div className="p-6 text-gray-400">Cargando…</div>

  // Líneas de productos de otra empresa que este usuario no ve
  const hayAjenas = (entrega.entrega_detalle ?? []).some(d => !d.productos)
  const visible = { ...entrega, entrega_detalle: (entrega.entrega_detalle ?? []).filter(d => d.productos) }
  const activa = entrega.estado === 'EN_RUTA'
  const disponibles = inventarioLocal(visible, cola)
  const misPendientes = cola.filter(c => c.entregaId === entrega.id)
  const corte = entrega.cortes_ruta

  const pestanas = [
    ...(activa && puedeVender ? [['vender', 'Vender'], ['cobrar', 'Cobrar'], ['incidencia', 'Incidencia']] : []),
    ['resumen', 'Resumen'],
    ...(activa && esOficina ? [['corte', 'Corte']] : []),
  ]
  const actual = pestanas.some(([k]) => k === pestana) ? pestana : pestanas[0][0]

  const ventasPorPedido = Object.values((entrega.ventas ?? []).reduce((acc, v) => {
    const k = v.pedido_id ?? v.id
    acc[k] ??= { id: k, cliente: v.clientes?.nombre ?? 'Cliente', forma_pago: v.forma_pago, fecha: v.registrada_en ?? v.created_at, excepcion: v.credito_excepcion, total: 0, lineas: [] }
    acc[k].total += Number(v.total)
    acc[k].lineas.push(v)
    return acc
  }, {})).sort((a, b) => new Date(b.fecha) - new Date(a.fecha))

  return (
    <div className="max-w-3xl mx-auto p-4 sm:p-6 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <button onClick={() => navigate('/entregas')} className="text-xs text-teal-600 font-medium mb-1">← Entregas</button>
          <h1 className="text-xl font-bold text-gray-900 truncate">{entrega.rutas?.nombre}</h1>
          <p className="text-sm text-gray-400">{entrega.perfiles?.nombre} · {activa ? 'En ruta' : 'Cerrada'}</p>
        </div>
        <span className={`text-xs px-2.5 py-1 rounded-full font-medium ${enLinea ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
          {enLinea ? 'Con señal' : 'Sin señal'}
        </span>
      </div>

      {guardadaEn && (
        <div className="text-sm bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-4 py-3">
          Sin señal: trabajas con los datos guardados a las {new Date(guardadaEn).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}. Lo que registres se enviará solo.
        </div>
      )}

      {misPendientes.length > 0 && (
        <div className="card p-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-semibold text-gray-900">{misPendientes.length} por enviar</p>
            <button type="button" onClick={() => sincronizar().then(cargar)} disabled={!enLinea} className="text-xs font-medium text-teal-600 disabled:text-gray-300">Enviar ahora</button>
          </div>
          <ul className="mt-2 space-y-1">
            {misPendientes.map(p => (
              <li key={p.id} className="text-xs flex items-start justify-between gap-2">
                <span className={p.error ? 'text-red-600' : 'text-gray-600'}>
                  {p.descripcion}{p.error ? ` — rechazado: ${p.error}` : ''}
                </span>
                {p.error && (
                  <span className="flex gap-2 whitespace-nowrap">
                    <button type="button" onClick={() => reintentar(p.id).then(cargar)} disabled={!enLinea} className="text-teal-600 font-medium disabled:text-gray-300">Reintentar</button>
                    <button type="button" onClick={() => { if (window.confirm(`¿Descartar "${p.descripcion}"? No quedará registrado en ningún lado: avisa a la oficina si ya entregaste o cobraste.`)) descartar(p.id) }} className="text-gray-400 hover:text-red-600">Descartar</button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {activa && esPropia && <VisitaActual visitas={visitas} clientes={clientesRuta} />}

      <nav className="flex gap-1 bg-gray-100 rounded-lg p-1" aria-label="Secciones de la entrega">
        {pestanas.map(([k, t]) => (
          <button key={k} type="button" onClick={() => setPestana(k)} aria-current={actual === k ? 'page' : undefined}
            className={`flex-1 py-2 rounded-md text-sm font-medium ${actual === k ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500'}`}>{t}</button>
        ))}
      </nav>

      {actual === 'vender' && <VentaRuta entrega={visible} disponibles={disponibles} onListo={cargar} />}
      {actual === 'cobrar' && <CobroRuta entrega={visible} onListo={cargar} />}
      {actual === 'incidencia' && <IncidenciaRuta entrega={visible} disponibles={disponibles} onListo={cargar} />}
      {actual === 'corte' && <CorteRuta entrega={visible} hayAjenas={hayAjenas} onCerrada={() => { cargar(); setPestana('resumen') }} />}

      {actual === 'resumen' && (
        <div className="space-y-4">
          {corte && (
            <div className="card p-4">
              <p className="text-sm font-semibold text-gray-900 mb-3">Corte · {new Date(entrega.cerrada_en).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })}</p>
              <div className="grid sm:grid-cols-2 gap-3">
                {(corte.detalle_empresas?.length ? corte.detalle_empresas : [{ empresa_id: 'total', empresa: 'Total', esperado: corte.total_ventas_esperado, efectivo: corte.efectivo_entregado, diferencia: corte.diferencia }]).map(b => (
                  <div key={b.empresa_id} className="border border-gray-100 rounded-lg p-3 text-sm">
                    <p className="font-semibold text-gray-900 mb-1">{b.empresa || nombreEmpresa(perfil, b.empresa_id)}</p>
                    {b.ventas_contado !== undefined && <p className="flex justify-between text-gray-600"><span>Contado</span><span>{dinero(b.ventas_contado)}</span></p>}
                    {b.abonos > 0 && <p className="flex justify-between text-gray-600"><span>Cobros de saldo</span><span>{dinero(b.abonos)}</span></p>}
                    {b.ventas_credito > 0 && <p className="flex justify-between text-gray-600"><span>A crédito</span><span>{dinero(b.ventas_credito)}</span></p>}
                    <p className="flex justify-between text-gray-600"><span>Debía entregar</span><span>{dinero(b.esperado)}</span></p>
                    <p className="flex justify-between text-gray-600"><span>Entregó</span><span>{dinero(b.efectivo)}</span></p>
                    <p className={`flex justify-between font-semibold mt-1 ${Number(b.diferencia) < 0 ? 'text-red-600' : 'text-emerald-600'}`}><span>Diferencia</span><span>{dinero(b.diferencia)}</span></p>
                    {(b.producto_no_devuelto > 0 || b.merma_rechazada > 0) && (
                      <p className="text-xs text-red-600 mt-1">Producto a cargo del vendedor: {dinero((b.producto_no_devuelto || 0) + (b.merma_rechazada || 0))}</p>
                    )}
                    {b.merma_aceptada > 0 && <p className="text-xs text-gray-400 mt-1">Merma aceptada: {dinero(b.merma_aceptada)}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="card p-4">
            <p className="text-sm font-semibold text-gray-900 mb-2">Inventario de la camioneta</p>
            <ul className="divide-y divide-gray-50">
              {visible.entrega_detalle.map(d => (
                <li key={d.id} className="py-2 flex items-center justify-between gap-3 text-sm">
                  <span className="min-w-0">
                    <span className="block text-gray-800">{nombreProducto(d.productos)}</span>
                    {(visible.entrega_lotes ?? []).some(l => l.producto_id === d.productos.id && l.lotes) && (
                      <span className="block text-[11px] text-gray-400 font-mono">
                        {(visible.entrega_lotes ?? []).filter(l => l.producto_id === d.productos.id)
                          .sort((x, y) => x.orden - y.orden)
                          .map(l => `${l.lotes?.codigo ?? 'sin lote'} (${l.cantidad})`).join(' · ')}
                      </span>
                    )}
                  </span>
                  <span className="text-xs text-gray-500">
                    cargó {d.cantidad_asignada} · vendió {d.cantidad_vendida}{Number(d.cantidad_merma) > 0 ? ` · merma ${d.cantidad_merma}` : ''}{Number(d.cantidad_devuelta) > 0 ? ` · regresó ${d.cantidad_devuelta}` : ''}
                    {activa && <strong className="ml-2 text-gray-900">quedan {Math.max(0, disponibles[d.productos.id] ?? 0)}</strong>}
                  </span>
                </li>
              ))}
            </ul>
            {hayAjenas && <p className="text-xs text-gray-400 mt-2">También lleva producto de otra empresa.</p>}
          </div>

          <ListaVisitas visitas={entrega.visitas} ventas={entrega.ventas} />

          <div className="card p-4">
            <p className="text-sm font-semibold text-gray-900 mb-2">Ventas ({ventasPorPedido.length})</p>
            {ventasPorPedido.length === 0 ? <p className="text-sm text-gray-400">Sin ventas aún.</p> : (
              <ul className="divide-y divide-gray-50">
                {ventasPorPedido.map(p => (
                  <li key={p.id} className="py-2.5 text-sm">
                    <div className="flex justify-between gap-3">
                      <span className="font-medium text-gray-900">{p.cliente}</span>
                      <span className="font-semibold text-gray-900">{dinero(p.total)}</span>
                    </div>
                    <p className="text-xs text-gray-400">
                      {new Date(p.fecha).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}
                      {p.forma_pago === 'credito' && <span className="ml-1 text-sky-700">· crédito</span>}
                      {' · '}{p.lineas.map(l => `${l.cantidad} ${nombreProducto(l.productos)}${l.tipo_precio !== 'menudeo' ? ` (${l.tipo_precio})` : ''}`).join(', ')}
                    </p>
                    {p.excepcion && <p className="text-xs text-amber-700 mt-0.5">⚠ {p.excepcion}</p>}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {(entrega.incidencias?.length > 0 || entrega.abonos?.length > 0) && (
            <div className="card p-4 space-y-3">
              {entrega.abonos?.length > 0 && (
                <div>
                  <p className="text-sm font-semibold text-gray-900 mb-1">Cobros de saldo</p>
                  <ul className="text-sm text-gray-600">{entrega.abonos.map(a => <li key={a.id} className="flex justify-between"><span>{a.clientes?.nombre}</span><span>{dinero(a.monto)}</span></li>)}</ul>
                </div>
              )}
              {entrega.incidencias?.length > 0 && (
                <div>
                  <p className="text-sm font-semibold text-gray-900 mb-1">Incidencias</p>
                  <ul className="text-sm text-gray-600 space-y-1">
                    {entrega.incidencias.map(i => (
                      <li key={i.id} className="flex justify-between gap-3">
                        <span>{i.tipo === 'caducado' ? 'Caducado' : 'Dañado'}: {i.cantidad} × {nombreProducto(i.productos)}{i.origen === 'tienda' ? ` (de ${i.clientes?.nombre ?? 'tienda'})` : ''}{!i.foto_path ? ' · sin foto' : ''}</span>
                        <span className={i.estado === 'aceptada' ? 'text-emerald-600' : i.estado === 'rechazada' ? 'text-red-600' : 'text-gray-400'}>{i.estado}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
