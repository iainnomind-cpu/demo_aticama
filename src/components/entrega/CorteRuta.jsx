import { useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { api } from '../../services/apiClient'
import { nombreProducto } from '../../utils/productos'
import { dinero, disponibleDe, nombreEmpresa } from './comun'

const redondear = n => Math.round(n * 100) / 100

// Corte al regreso del vendedor: devoluciones, revisión de incidencias y
// efectivo por empresa. Lo que no cuadra queda como faltante del vendedor.
export default function CorteRuta({ entrega, hayAjenas, onCerrada }) {
  const { perfil } = useAuth()
  const detalles = entrega.entrega_detalle ?? []
  const [devoluciones, setDevoluciones] = useState(() => Object.fromEntries(detalles.map(d => [d.productos.id, Math.max(0, disponibleDe(d))])))
  const pendientes = (entrega.incidencias ?? []).filter(i => i.estado === 'pendiente')
  const [decision, setDecision] = useState(() => Object.fromEntries(pendientes.map(i => [i.id, i.foto_path ? 'aceptada' : 'rechazada'])))
  const [efectivo, setEfectivo] = useState({})
  const [notas, setNotas] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)

  // Empresas que lleva la camioneta
  const empresas = [...new Set(detalles.map(d => d.productos.empresa_id))]
  const mias = new Set((perfil?.empresas ?? []).map(e => e.id))
  const ajenas = empresas.filter(e => !mias.has(e))

  // Ventas a crédito que llegaron sin señal y el cliente ya no tenía crédito
  const excepciones = Object.values((entrega.ventas ?? []).filter(v => v.credito_excepcion).reduce((acc, v) => {
    const k = v.pedido_id ?? v.id
    acc[k] ??= { pedido: k, cliente: v.clientes?.nombre ?? 'Cliente', motivo: v.credito_excepcion.replace(/^Vendida sin señal: /, ''), total: 0 }
    acc[k].total += Number(v.total)
    return acc
  }, {}))

  const bloques = empresas.map(e => {
    const ventas = (entrega.ventas ?? []).filter(v => v.empresa_id === e)
    const contado = redondear(ventas.filter(v => v.forma_pago !== 'credito').reduce((s, v) => s + Number(v.total), 0))
    const credito = redondear(ventas.filter(v => v.forma_pago === 'credito').reduce((s, v) => s + Number(v.total), 0))
    const abonos = redondear((entrega.abonos ?? []).filter(a => a.empresa_id === e).reduce((s, a) => s + Number(a.monto), 0))
    const esperado = redondear(contado + abonos)
    const entregado = Number(efectivo[e] ?? '') || 0
    return { empresa_id: e, contado, credito, abonos, esperado, entregado, diferencia: redondear(entregado - esperado) }
  })

  const cargos = [
    ...detalles.map(d => {
      const faltan = disponibleDe(d) - (Number(devoluciones[d.productos.id]) || 0)
      return faltan > 0 ? { texto: `No devolvió ${faltan} × ${nombreProducto(d.productos)}`, monto: faltan * Number(d.productos.precio_venta) } : null
    }),
    ...pendientes.map(i => decision[i.id] === 'rechazada' && i.origen === 'camioneta'
      ? { texto: `${i.tipo === 'caducado' ? 'Caducado' : 'Dañado'} sin aceptar: ${i.cantidad} × ${nombreProducto(i.productos)}`, monto: Number(i.cantidad) * Number(detalles.find(d => d.productos.id === i.producto_id)?.productos.precio_venta ?? 0) }
      : null),
    ...bloques.map(b => efectivo[b.empresa_id] !== undefined && b.diferencia < 0 ? { texto: `Faltante de efectivo ${nombreEmpresa(perfil, b.empresa_id)}`, monto: -b.diferencia } : null),
  ].filter(Boolean)

  const efectivoCompleto = bloques.every(b => efectivo[b.empresa_id] !== undefined && efectivo[b.empresa_id] !== '')

  async function cerrar() {
    if (!confirm('¿Cerrar la ruta? Ya no se podrán registrar ventas en esta entrega.')) return
    setEnviando(true); setError(null)
    try {
      await api.post(`/entregas/${entrega.id}/cerrar`, {
        devoluciones: detalles.map(d => ({ producto_id: d.productos.id, cantidad_devuelta: Number(devoluciones[d.productos.id]) || 0 })),
        incidencias: pendientes.map(i => ({ id: i.id, estado: decision[i.id] })),
        efectivo_por_empresa: Object.fromEntries(bloques.map(b => [b.empresa_id, b.entregado])),
        notas_cierre: notas,
      })
      onCerrada?.()
    } catch (e) {
      setError(e.message)
    } finally {
      setEnviando(false)
    }
  }

  if (hayAjenas || ajenas.length > 0) {
    return (
      <div className="card p-5 text-sm text-gray-600">
        Esta ruta lleva producto de otra empresa. El corte lo hace Operación, que ve las dos.
      </div>
    )
  }

  return (
    <div className="card p-5 space-y-6">
      <div>
        <h2 className="text-base font-semibold text-gray-900">Corte de ruta</h2>
        <p className="text-xs text-gray-400">Al cerrar, lo devuelto regresa al almacén y lo que no cuadre queda como faltante del vendedor.</p>
      </div>
      {error && <div className="alert-error mx-0">{error}</div>}
      <p className="text-xs bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-3 py-2">
        Antes de cerrar, pide al vendedor que abra su entrega con señal: si su celular dice "por enviar", espera a que se mande. Lo que llegue después del cierre se rechaza.
      </p>
      {excepciones.length > 0 && (
        <div className="text-xs bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-3 py-2">
          <p className="font-semibold mb-1">Crédito dado sin señal, por revisar</p>
          <ul className="space-y-0.5">
            {excepciones.map(v => <li key={v.pedido}>{v.cliente}: {dinero(v.total)} · {v.motivo}</li>)}
          </ul>
        </div>
      )}

      <section>
        <h3 className="text-sm font-semibold text-gray-800 mb-2">1. Producto que regresa</h3>
        <ul className="divide-y divide-gray-50">
          {detalles.map(d => {
            const disp = Math.max(0, disponibleDe(d))
            return (
              <li key={d.id} className="py-2 flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0">
                  <span className="block text-gray-800 truncate">{nombreProducto(d.productos)}</span>
                  <span className="block text-xs text-gray-400">Cargó {d.cantidad_asignada} · vendió {d.cantidad_vendida}{Number(d.cantidad_merma) > 0 ? ` · merma ${d.cantidad_merma}` : ''} · debe traer {disp}</span>
                </span>
                <input type="number" min="0" max={disp} className="input-sm w-20 text-right"
                  aria-label={`Devolución de ${nombreProducto(d.productos)}`}
                  value={devoluciones[d.productos.id] ?? 0}
                  onChange={e => setDevoluciones({ ...devoluciones, [d.productos.id]: Math.min(disp, Math.max(0, Number(e.target.value) || 0)) })} />
              </li>
            )
          })}
        </ul>
      </section>

      {pendientes.length > 0 && (
        <section>
          <h3 className="text-sm font-semibold text-gray-800 mb-2">2. Incidencias por revisar</h3>
          <ul className="space-y-2">
            {pendientes.map(i => (
              <li key={i.id} className="flex flex-wrap items-center gap-3 border border-gray-100 rounded-lg p-2">
                {i.foto_url
                  ? <a href={i.foto_url} target="_blank" rel="noreferrer"><img src={i.foto_url} alt="Evidencia" className="w-14 h-14 object-cover rounded" /></a>
                  : <div className="w-14 h-14 rounded bg-gray-50 text-[10px] text-gray-400 flex items-center justify-center text-center">Sin foto</div>}
                <div className="min-w-[10rem] flex-1 text-sm">
                  <p className="text-gray-800">{i.tipo === 'caducado' ? 'Caducado' : 'Dañado'}: {i.cantidad} × {nombreProducto(i.productos)}</p>
                  <p className="text-xs text-gray-400">{i.origen === 'tienda' ? `Recogido en ${i.clientes?.nombre ?? 'tienda'}` : 'En la camioneta'}{i.notas ? ` · ${i.notas}` : ''}</p>
                </div>
                <div className="ml-auto flex rounded-lg border border-gray-200 overflow-hidden text-xs">
                  {[['aceptada', 'Aceptar'], ['rechazada', 'Rechazar']].map(([v, t]) => (
                    <button key={v} type="button" aria-pressed={decision[i.id] === v} onClick={() => setDecision({ ...decision, [i.id]: v })}
                      className={`px-2.5 py-1.5 ${decision[i.id] === v ? (v === 'aceptada' ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white') : 'text-gray-600'}`}>{t}</button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h3 className="text-sm font-semibold text-gray-800 mb-2">{pendientes.length > 0 ? '3' : '2'}. Efectivo por empresa</h3>
        <div className="space-y-3">
          {bloques.map(b => (
            <div key={b.empresa_id} className="border border-gray-100 rounded-lg p-3">
              <div className="flex items-center justify-between gap-3">
                <div className="text-sm">
                  <p className="font-semibold text-gray-900">{nombreEmpresa(perfil, b.empresa_id)}</p>
                  <p className="text-xs text-gray-400">Contado {dinero(b.contado)}{b.abonos > 0 ? ` + cobros ${dinero(b.abonos)}` : ''}{b.credito > 0 ? ` · a crédito ${dinero(b.credito)}` : ''}</p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-gray-400">Debe entregar</p>
                  <p className="font-bold text-gray-900">{dinero(b.esperado)}</p>
                </div>
              </div>
              <div className="mt-2 flex items-center justify-between gap-3">
                <label className="text-sm text-gray-600" htmlFor={`efectivo-${b.empresa_id}`}>Entregó</label>
                <input id={`efectivo-${b.empresa_id}`} type="number" inputMode="decimal" step="0.01" min="0" className="input-sm w-32 text-right font-semibold"
                  value={efectivo[b.empresa_id] ?? ''} placeholder="0.00"
                  onChange={e => setEfectivo({ ...efectivo, [b.empresa_id]: e.target.value })} />
              </div>
              {efectivo[b.empresa_id] !== undefined && efectivo[b.empresa_id] !== '' && (
                <p className={`text-right text-sm font-semibold mt-1 ${b.diferencia < 0 ? 'text-red-600' : b.diferencia > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
                  {b.diferencia === 0 ? 'Cuadra' : b.diferencia < 0 ? `Faltan ${dinero(-b.diferencia)}` : `Sobran ${dinero(b.diferencia)}`}
                </p>
              )}
            </div>
          ))}
        </div>
      </section>

      {cargos.length > 0 && (
        <section className="bg-red-50 border border-red-100 rounded-lg p-3">
          <p className="text-sm font-semibold text-red-800 mb-1">Quedará a cargo del vendedor</p>
          <ul className="text-sm text-red-700 space-y-0.5">
            {cargos.map((c, i) => <li key={i} className="flex justify-between gap-3"><span>{c.texto}</span><span className="font-semibold">{dinero(c.monto)}</span></li>)}
          </ul>
        </section>
      )}

      <div>
        <label className="label" htmlFor="notas-corte">Notas del corte</label>
        <input id="notas-corte" className="input" value={notas} onChange={e => setNotas(e.target.value)} />
      </div>

      <button type="button" onClick={cerrar} disabled={enviando || !efectivoCompleto} className="btn-primary w-full py-3">
        {enviando ? 'Cerrando…' : efectivoCompleto ? 'Cerrar ruta y guardar corte' : 'Captura el efectivo de cada empresa'}
      </button>
    </div>
  )
}
