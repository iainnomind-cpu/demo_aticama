import { useMemo, useState } from 'react'
import { cotizarPedido } from '../../utils/precios'
import { nombreProducto } from '../../utils/productos'
import { enviarOGuardar, useCola } from '../../services/colaOffline'
import { dinero, clientesDeRuta, ubicacionRapida } from './comun'

// Venta en tienda: elegir cliente, tocar cantidades y cobrar.
// El total (con mayoreo) se calcula en el celular, aunque no haya señal.
export default function VentaRuta({ entrega, disponibles, onListo }) {
  const clientes = clientesDeRuta(entrega)
  const [clienteId, setClienteId] = useState('')
  const [busqueda, setBusqueda] = useState('')
  const [cantidades, setCantidades] = useState({})
  const [formaPago, setFormaPago] = useState('contado')
  const [enviando, setEnviando] = useState(false)
  const [mensaje, setMensaje] = useState(null)
  const cola = useCola()

  const cliente = clientes.find(c => c.id === clienteId)
  const productos = (entrega.entrega_detalle ?? []).map(d => d.productos)
  const filtrados = busqueda
    ? clientes.filter(c => c.nombre.toLowerCase().includes(busqueda.toLowerCase()))
    : clientes

  const lineas = productos.filter(p => Number(cantidades[p.id]) > 0).map(p => ({ producto: p, cantidad: Number(cantidades[p.id]) }))
  const cotizado = useMemo(
    () => cotizarPedido({ lineas, tipoCliente: cliente?.tipo_cliente, escalas: entrega.escalas ?? [] }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(cantidades), clienteId, entrega.escalas],
  )
  const precioDe = id => cotizado.lineas.find(l => l.producto.id === id)

  const saldos = entrega.saldos?.[clienteId] ?? {}
  // Lo vendido a crédito sin señal todavía no está en el saldo del servidor: se suma aquí
  const fiadoSinEnviar = cola
    .filter(c => !c.error && c.cuerpo?.forma_pago === 'credito' && c.cuerpo?.cliente_id === clienteId && c.ruta?.endsWith('/pedidos'))
    .reduce((s, c) => s + Number(c.meta?.total ?? 0), 0)
  const saldoTotal = Object.values(saldos).reduce((s, x) => s + x.saldo, 0) + fiadoSinEnviar
  const vencido = Object.values(saldos).reduce((s, x) => s + x.vencido, 0)
  const sinCredito = !cliente || !(cliente.dias_credito > 0)
  const motivoCredito = !cliente ? '' : sinCredito ? 'Sin crédito autorizado'
    : vencido > 0 ? `Tiene ${dinero(vencido)} vencidos`
    : cliente.limite_credito != null && saldoTotal + cotizado.total > Number(cliente.limite_credito) ? `Rebasa su límite de ${dinero(cliente.limite_credito)}`
    : null

  function cambiar(id, valor) {
    const max = Math.max(0, disponibles[id] ?? 0)
    const n = Math.max(0, Math.min(max, Math.floor(Number(valor) || 0)))
    setCantidades(c => ({ ...c, [id]: n }))
  }

  async function registrar() {
    if (!cliente || lineas.length === 0) return
    if (formaPago === 'credito' && motivoCredito) return
    setEnviando(true); setMensaje(null)
    try {
      const ubicacion = await ubicacionRapida()
      const r = await enviarOGuardar({
        ruta: `/entregas/${entrega.id}/pedidos`,
        entregaId: entrega.id,
        descripcion: `Venta a ${cliente.nombre} · ${dinero(cotizado.total)}${formaPago === 'credito' ? ' a crédito' : ''}`,
        meta: { total: cotizado.total },
        cuerpo: {
          pedido_id: crypto.randomUUID(),
          cliente_id: cliente.id,
          forma_pago: formaPago,
          lineas: lineas.map(l => ({ producto_id: l.producto.id, cantidad: l.cantidad })),
          registrada_en: new Date().toISOString(),
          ...(ubicacion ?? {}),
        },
      })
      setMensaje({
        tipo: 'ok',
        texto: r.enviado
          ? `Venta registrada: ${dinero(r.data.total)}${formaPago === 'credito' ? ` a crédito (vence ${r.data.vence_en})` : ''}${r.data.credito_excepcion ? `. Aviso: ${r.data.credito_excepcion}` : ''}`
          : `Sin señal: la venta de ${dinero(cotizado.total)} quedó guardada en el celular y se enviará sola.`,
      })
      setCantidades({}); setFormaPago('contado'); setClienteId(''); setBusqueda('')
      onListo?.()
    } catch (e) {
      setMensaje({ tipo: 'error', texto: e.message })
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div className="space-y-4">
      {mensaje && (
        <div role="status" className={`text-sm rounded-lg px-4 py-3 ${mensaje.tipo === 'ok' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-red-50 text-red-700 border border-red-200'}`}>
          {mensaje.texto}
        </div>
      )}

      {/* 1. Cliente */}
      <div className="card p-4">
        <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">1. Cliente</p>
        {cliente ? (
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-semibold text-gray-900">{cliente.nombre}</p>
              <p className="text-xs text-gray-400 truncate">{cliente.direccion || cliente.telefono || ''}</p>
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                {cliente.tipo_cliente === 'distribuidor' && <span className="text-[11px] bg-violet-50 text-violet-700 px-2 py-0.5 rounded-full">Distribuidor</span>}
                {cliente.dias_credito > 0 && <span className="text-[11px] bg-sky-50 text-sky-700 px-2 py-0.5 rounded-full">Crédito {cliente.dias_credito} días</span>}
                {saldoTotal > 0 && <span className={`text-[11px] px-2 py-0.5 rounded-full ${vencido > 0 ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}>Debe {dinero(saldoTotal)}{vencido > 0 ? ` · ${dinero(vencido)} vencido` : ''}</span>}
              </div>
            </div>
            <button type="button" onClick={() => setClienteId('')} className="text-xs text-teal-600 font-medium whitespace-nowrap">Cambiar</button>
          </div>
        ) : (
          <>
            <input className="input" placeholder="Buscar cliente de la ruta…" value={busqueda} onChange={e => setBusqueda(e.target.value)} aria-label="Buscar cliente" />
            <ul className="mt-2 max-h-56 overflow-y-auto divide-y divide-gray-50 border border-gray-100 rounded-lg">
              {filtrados.map(c => (
                <li key={c.id}>
                  <button type="button" onClick={() => { setClienteId(c.id); setMensaje(null) }} className="w-full text-left px-3 py-2.5 hover:bg-gray-50">
                    <span className="block text-sm text-gray-800">{c.nombre}</span>
                    {c.direccion && <span className="block text-xs text-gray-400 truncate">{c.direccion}</span>}
                  </button>
                </li>
              ))}
              {filtrados.length === 0 && <li className="px-3 py-4 text-sm text-gray-400 text-center">Ningún cliente de esta ruta coincide. Dalo de alta en Clientes.</li>}
            </ul>
          </>
        )}
      </div>

      {/* 2. Productos */}
      <div className="card p-4">
        <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">2. Productos</p>
        <ul className="divide-y divide-gray-50">
          {productos.map(p => {
            const disp = Math.max(0, disponibles[p.id] ?? 0)
            const n = Number(cantidades[p.id]) || 0
            const linea = precioDe(p.id)
            return (
              <li key={p.id} className="py-3 flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-900 truncate">{nombreProducto(p)}</p>
                  <p className="text-xs text-gray-400">
                    {linea ? <>{dinero(linea.precio_unitario)} c/u{linea.tipo_precio !== 'menudeo' && <span className="ml-1 text-emerald-600 font-medium">{linea.tipo_precio === 'mayoreo' ? 'mayoreo' : 'distribuidor'}</span>}</> : dinero(p.precio_venta)}
                    {' · '}<span className={disp === 0 ? 'text-red-500' : ''}>quedan {disp}</span>
                    {p.piezas_por_caja > 1 && <> · caja de {p.piezas_por_caja}</>}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <button type="button" aria-label={`Quitar uno de ${nombreProducto(p)}`} onClick={() => cambiar(p.id, n - 1)} disabled={n === 0}
                    className="w-9 h-9 rounded-lg border border-gray-200 text-lg text-gray-600 disabled:opacity-30">−</button>
                  <input type="number" inputMode="numeric" min="0" max={disp} value={n || ''} placeholder="0"
                    aria-label={`Cantidad de ${nombreProducto(p)}`}
                    onChange={e => cambiar(p.id, e.target.value)}
                    className="w-14 h-9 text-center border border-gray-200 rounded-lg text-sm font-semibold" />
                  <button type="button" aria-label={`Agregar uno de ${nombreProducto(p)}`} onClick={() => cambiar(p.id, n + 1)} disabled={n >= disp}
                    className="w-9 h-9 rounded-lg border border-gray-200 text-lg text-gray-600 disabled:opacity-30">+</button>
                  {p.piezas_por_caja > 1 && (
                    <button type="button" onClick={() => cambiar(p.id, n + p.piezas_por_caja)} disabled={n + p.piezas_por_caja > disp}
                      className="h-9 px-2 rounded-lg bg-gray-50 text-xs text-gray-600 disabled:opacity-30">+caja</button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      </div>

      {/* 3. Cobro */}
      <div className="card p-4 sticky bottom-2 shadow-lg">
        <div className="flex items-center justify-between mb-3">
          <div className="flex rounded-lg border border-gray-200 overflow-hidden text-sm" role="radiogroup" aria-label="Forma de pago">
            {['contado', 'credito'].map(f => (
              <button key={f} type="button" role="radio" aria-checked={formaPago === f}
                disabled={f === 'credito' && sinCredito}
                onClick={() => setFormaPago(f)}
                className={`px-3 py-1.5 ${formaPago === f ? 'bg-teal-600 text-white' : 'text-gray-600'} disabled:opacity-40`}>
                {f === 'contado' ? 'Contado' : 'Crédito'}
              </button>
            ))}
          </div>
          <div className="text-right">
            <p className="text-xs text-gray-400">Total</p>
            <p className="text-xl font-bold text-gray-900">{dinero(cotizado.total)}</p>
          </div>
        </div>
        {formaPago === 'credito' && motivoCredito && <p className="text-xs text-red-600 mb-2">{motivoCredito}</p>}
        {Object.entries(cotizado.cajas).some(([, c]) => c > 0) && (
          <p className="text-xs text-gray-400 mb-2">Cajas en el pedido: {Object.values(cotizado.cajas).reduce((s, c) => s + c, 0)}</p>
        )}
        <button type="button" onClick={registrar}
          disabled={enviando || !cliente || lineas.length === 0 || (formaPago === 'credito' && !!motivoCredito)}
          className="btn-primary w-full py-3 text-base">
          {enviando ? 'Registrando…' : !cliente ? 'Elige el cliente' : lineas.length === 0 ? 'Agrega productos' : `Registrar venta ${dinero(cotizado.total)}`}
        </button>
      </div>
    </div>
  )
}
