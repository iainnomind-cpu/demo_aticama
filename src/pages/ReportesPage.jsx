import { useEffect, useMemo, useState } from 'react'
import { api } from '../services/apiClient'
import { useAuth } from '../contexts/AuthContext'
import Mapa from '../components/Mapa'
import { dinero } from '../components/entrega/comun'
import { hoyMX } from '../utils/lotes'
import { sumarDias } from '../utils/compras'
import { duracion } from '../utils/visitas'

// Paleta categórica validada (orden fijo; el resto cae en "Otros")
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2']
const OTROS = '#9ca3af'
const AZUL = '#257de0'
const num = n => Number(n || 0).toLocaleString('es-MX', { maximumFractionDigits: 1 })
const plural = (n, una, varias) => `${n} ${n === 1 ? una : varias}`
const fechaCorta = f => new Date(`${f}T12:00:00`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })

function periodo(clave) {
  const hoy = hoyMX()
  if (clave === 'mes') return { desde: `${hoy.slice(0, 8)}01`, hasta: hoy }
  const dias = { '7': 7, '30': 30, '90': 90 }[clave] ?? 30
  return { desde: sumarDias(hoy, -(dias - 1)), hasta: hoy }
}

export default function ReportesPage() {
  const { empresaActiva } = useAuth()
  const [clave, setClave] = useState('30')
  const [rango, setRango] = useState(periodo('30'))
  const [datos, setDatos] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let vivo = true
    setError(null)
    api.get(`/reportes?desde=${rango.desde}&hasta=${rango.hasta}`)
      .then(d => vivo && setDatos(d)).catch(e => vivo && setError(e.message))
    return () => { vivo = false }
  }, [rango.desde, rango.hasta, empresaActiva])

  const elegir = k => { setClave(k); if (k !== 'otro') setRango(periodo(k)) }

  return (
    <div className="flex flex-col h-full bg-[#f7f8fc]">
      <div className="page-header">
        <div>
          <h1 className="page-title">Reportes</h1>
          <p className="page-subtitle">{datos ? `${datos.empresas.join(' y ')} · ` : ''}Ventas, rendimiento de rutas, merma, cartera y efectivo</p>
        </div>
      </div>
      <div className="px-8 pt-4 flex items-center gap-2 flex-wrap">
        {[['7', '7 días'], ['30', '30 días'], ['90', '90 días'], ['mes', 'Este mes'], ['otro', 'Otro periodo']].map(([k, t]) => (
          <button key={k} type="button" onClick={() => elegir(k)} aria-pressed={clave === k}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium ${clave === k ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}>{t}</button>
        ))}
        {clave === 'otro' && (
          <span className="flex items-center gap-2 text-sm text-gray-500">
            <input type="date" className="input w-40" value={rango.desde} max={rango.hasta} onChange={e => e.target.value && setRango(r => ({ ...r, desde: e.target.value }))} aria-label="Desde" />
            a
            <input type="date" className="input w-40" value={rango.hasta} min={rango.desde} max={hoyMX()} onChange={e => e.target.value && setRango(r => ({ ...r, hasta: e.target.value }))} aria-label="Hasta" />
          </span>
        )}
      </div>
      <div className="flex-1 overflow-auto p-8 space-y-6">
        {error && <div className="alert-error mx-0">{error}</div>}
        {!datos && !error && <p className="text-sm text-gray-400">Cargando…</p>}
        {datos && <Reporte d={datos} />}
      </div>
    </div>
  )
}

function Reporte({ d }) {
  const t = d.totales
  return (
    <>
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        <Kpi titulo="Ventas" valor={dinero(t.ventas)} sub={`${dinero(t.contado)} contado · ${dinero(t.credito)} crédito`} />
        <Kpi titulo="Piezas" valor={num(t.piezas)} sub={plural(t.clientes, 'cliente', 'clientes')} />
        <Kpi titulo="Ticket promedio" valor={dinero(t.ticket_promedio)} sub={plural(t.tickets, 'pedido', 'pedidos')} />
        <Kpi titulo="Por cobrar" valor={dinero(d.cartera.saldo)} sub={d.cartera.vencido > 0 ? `${dinero(d.cartera.vencido)} vencido` : 'Nada vencido'} alerta={d.cartera.vencido > 0} />
        <Kpi titulo="Merma" valor={dinero(d.merma.aceptada)} sub={`${num(d.merma.porcentaje)} % de las ventas`} alerta={d.merma.porcentaje >= 3} />
        <Kpi titulo="Faltantes de vendedores" valor={dinero(d.efectivo.faltantes_pendientes)} sub="Pendientes de cobrar" alerta={d.efectivo.faltantes_pendientes > 0} />
      </div>

      <section className="card p-5">
        <h2 className="text-sm font-semibold text-gray-900">Ventas por día</h2>
        <p className="text-xs text-gray-400 mb-3">{fechaCorta(d.desde)} a {fechaCorta(d.hasta)}</p>
        <VentasPorDia dias={d.por_dia} />
      </section>

      <div className="grid xl:grid-cols-2 gap-6">
        <section className="card p-5">
          <h2 className="text-sm font-semibold text-gray-900 mb-3">Ventas por producto</h2>
          <Barras filas={d.por_producto.map(p => ({ id: p.producto_id, nombre: p.producto, valor: p.total, sub: `${num(p.piezas)} pzas · ${plural(p.clientes, 'cliente', 'clientes')}` }))} vacio="Sin ventas en el periodo." />
        </section>
        <section className="card p-5">
          <h2 className="text-sm font-semibold text-gray-900 mb-3">Ventas por municipio</h2>
          <Barras filas={d.por_municipio.map(m => ({ id: m.municipio, nombre: m.municipio, valor: m.total, sub: `${num(m.piezas)} pzas · ${plural(m.clientes, 'cliente', 'clientes')}` }))} vacio="Sin ventas en el periodo." />
        </section>
      </div>

      <MapaSabores puntos={d.mapa} productos={d.por_producto} />

      <section className="card overflow-x-auto">
        <h2 className="text-sm font-semibold text-gray-900 px-5 pt-5">Rendimiento por vendedor</h2>
        <TablaRendimiento filas={d.por_vendedor} nombre="vendedor" titulo="Vendedor" />
      </section>
      <section className="card overflow-x-auto">
        <h2 className="text-sm font-semibold text-gray-900 px-5 pt-5">Rendimiento por ruta</h2>
        <TablaRendimiento filas={d.por_ruta} nombre="ruta" titulo="Ruta" />
      </section>

      <div className="grid xl:grid-cols-3 gap-6">
        <section className="card p-5">
          <h2 className="text-sm font-semibold text-gray-900 mb-1">Merma</h2>
          <p className="text-xs text-gray-400 mb-3">Dañado y caducado aceptado con evidencia; sin evidencia se carga al vendedor.</p>
          {d.merma.por_producto.length === 0 ? <p className="text-sm text-gray-400">Sin merma en el periodo.</p> : (
            <table className="min-w-full text-sm">
              <thead><tr className="text-xs text-gray-400"><th className="text-left font-medium pb-1">Producto</th><th className="text-right font-medium pb-1">Dañado</th><th className="text-right font-medium pb-1">Caducado</th><th className="text-right font-medium pb-1">Pérdida</th></tr></thead>
              <tbody className="divide-y divide-gray-50">
                {d.merma.por_producto.map(m => (
                  <tr key={m.producto}>
                    <td className="py-1.5 text-gray-800">{m.producto}{m.cargado_al_vendedor > 0 && <span className="block text-xs text-amber-700">{dinero(m.cargado_al_vendedor)} al vendedor</span>}</td>
                    <td className="py-1.5 text-right tabular-nums">{num(m.danado)}</td>
                    <td className="py-1.5 text-right tabular-nums">{num(m.caducado)}</td>
                    <td className="py-1.5 text-right tabular-nums">{dinero(m.monto)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="card p-5">
          <h2 className="text-sm font-semibold text-gray-900 mb-1">Cartera</h2>
          <p className="text-xs text-gray-400 mb-3">Al día de hoy · {plural(d.cartera.clientes, 'cliente', 'clientes')} con saldo</p>
          {d.cartera.mayores.length === 0 ? <p className="text-sm text-gray-400">Nadie debe.</p> : (
            <ul className="divide-y divide-gray-50 text-sm">
              {d.cartera.mayores.map(c => (
                <li key={`${c.cliente}-${c.empresa}`} className="py-1.5 flex justify-between gap-3">
                  <span className="min-w-0 truncate text-gray-800">{c.cliente}</span>
                  <span className="text-right whitespace-nowrap tabular-nums">{dinero(c.saldo)}{c.vencido > 0 && <span className="block text-xs text-red-600">{dinero(c.vencido)} vencido</span>}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card p-5">
          <h2 className="text-sm font-semibold text-gray-900 mb-1">Efectivo</h2>
          <p className="text-xs text-gray-400 mb-3">{plural(d.efectivo.cortes, 'corte', 'cortes')} en el periodo</p>
          <dl className="text-sm space-y-1 mb-3">
            <div className="flex justify-between"><dt className="text-gray-500">Debían entregar</dt><dd className="tabular-nums">{dinero(d.efectivo.esperado)}</dd></div>
            <div className="flex justify-between"><dt className="text-gray-500">Entregaron</dt><dd className="tabular-nums">{dinero(d.efectivo.entregado)}</dd></div>
            <div className={`flex justify-between font-semibold ${d.efectivo.diferencia < 0 ? 'text-red-600' : 'text-gray-900'}`}><dt>Diferencia</dt><dd className="tabular-nums">{dinero(d.efectivo.diferencia)}</dd></div>
          </dl>
          {d.efectivo.por_vendedor.length > 0 && (
            <ul className="divide-y divide-gray-50 text-sm border-t border-gray-100 pt-1">
              {d.efectivo.por_vendedor.map(v => (
                <li key={v.vendedor} className="py-1.5 flex justify-between gap-3">
                  <span className="text-gray-800">{v.vendedor}</span>
                  <span className="text-right tabular-nums whitespace-nowrap">
                    <span className={v.diferencia < 0 ? 'text-red-600' : 'text-gray-600'}>{dinero(v.diferencia)}</span>
                    {v.pendiente > 0 && <span className="block text-xs text-amber-700">debe {dinero(v.pendiente)}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  )
}

function Kpi({ titulo, valor, sub, alerta }) {
  return (
    <div className="card p-4">
      <p className="text-xs text-gray-400">{titulo}</p>
      <p className="text-xl font-bold text-gray-900 tabular-nums">{valor}</p>
      {sub && <p className={`text-xs mt-0.5 ${alerta ? 'text-red-600' : 'text-gray-400'}`}>{sub}</p>}
    </div>
  )
}

// Columnas por día con tooltip al pasar el mouse
function VentasPorDia({ dias }) {
  const [hover, setHover] = useState(null)
  const max = Math.max(...dias.map(x => x.total), 1)
  const W = 800, H = 180, base = H - 20
  const ancho = W / dias.length
  const barra = Math.max(Math.min(ancho - 2, 28), 1)
  const etiquetas = Math.ceil(dias.length / 10)
  if (!dias.some(x => x.total > 0)) return <p className="text-sm text-gray-400 py-8 text-center">Sin ventas en el periodo.</p>
  const h = hover != null ? dias[hover] : null
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-48" role="img" aria-label="Ventas por día" onMouseLeave={() => setHover(null)}>
        {[0.5, 1].map(f => <line key={f} x1="0" x2={W} y1={base - (base - 10) * f} y2={base - (base - 10) * f} stroke="#eef0f3" strokeWidth="1" />)}
        <line x1="0" x2={W} y1={base} y2={base} stroke="#d1d5db" strokeWidth="1" />
        {dias.map((x, i) => {
          const alto = (x.total / max) * (base - 10)
          const cx = i * ancho + ancho / 2
          return (
            <g key={x.fecha} onMouseEnter={() => setHover(i)}>
              <rect x={i * ancho} y="0" width={ancho} height={H} fill="transparent" />
              {alto > 0 && <path d={barraRedondeada(cx - barra / 2, base, barra, alto)} fill={AZUL} opacity={hover == null || hover === i ? 1 : 0.45} />}
              {i % etiquetas === 0 && <text x={cx} y={H - 4} textAnchor="middle" fontSize="11" fill="#6b7280">{fechaCorta(x.fecha)}</text>}
            </g>
          )
        })}
        <text x="2" y="20" fontSize="11" fill="#9ca3af">{dinero(max)}</text>
      </svg>
      {h && (
        <div className="absolute top-0 pointer-events-none bg-white border border-gray-200 shadow-md rounded-lg px-3 py-2 text-xs"
          style={{ left: `${Math.min(Math.max(((hover + 0.5) / dias.length) * 100, 10), 85)}%`, transform: 'translateX(-50%)' }}>
          <p className="font-semibold text-gray-900">{fechaCorta(h.fecha)}</p>
          <p className="text-gray-600 tabular-nums">{dinero(h.total)} · {num(h.piezas)} pzas</p>
        </div>
      )}
    </div>
  )
}

// Barra con las esquinas de arriba redondeadas (4 px) y apoyada en la base
function barraRedondeada(x, base, w, h) {
  const r = Math.min(4, w / 2, h)
  return `M${x},${base} V${base - h + r} Q${x},${base - h} ${x + r},${base - h} H${x + w - r} Q${x + w},${base - h} ${x + w},${base - h + r} V${base} Z`
}

function Barras({ filas, vacio }) {
  const [todas, setTodas] = useState(false)
  if (!filas.length) return <p className="text-sm text-gray-400">{vacio}</p>
  const max = Math.max(...filas.map(f => f.valor), 1)
  const visibles = todas ? filas : filas.slice(0, 8)
  return (
    <div>
      <ul className="space-y-2.5">
        {visibles.map(f => (
          <li key={f.id} className="text-sm">
            <div className="flex justify-between gap-3">
              <span className="text-gray-800 truncate">{f.nombre}</span>
              <span className="font-medium tabular-nums text-gray-900">{dinero(f.valor)}</span>
            </div>
            <div className="h-1.5 bg-gray-100 rounded-full mt-1"><div className="h-full rounded-full" style={{ width: `${(f.valor / max) * 100}%`, background: AZUL }} /></div>
            <p className="text-[11px] text-gray-400 mt-0.5">{f.sub}</p>
          </li>
        ))}
      </ul>
      {filas.length > 8 && <button type="button" onClick={() => setTodas(!todas)} className="text-xs text-teal-600 font-medium mt-3">{todas ? 'Ver menos' : `Ver los ${filas.length}`}</button>}
    </div>
  )
}

// Mapa de calor de sabores: burbuja por tienda, tamaño según piezas.
// "Todos": color del producto que más se lleva esa tienda. Un producto: solo ese.
function MapaSabores({ puntos, productos }) {
  const [producto, setProducto] = useState('')
  const colores = useMemo(() => Object.fromEntries(productos.slice(0, SERIES.length).map((p, i) => [p.producto_id, SERIES[i]])), [productos])
  const nombre = id => productos.find(p => p.producto_id === id)?.producto ?? 'Producto'

  const marcas = useMemo(() => {
    const valor = p => (producto ? p.productos[producto] ?? 0 : p.piezas)
    const max = Math.max(...puntos.map(valor), 1)
    return puntos.filter(p => valor(p) > 0).map(p => {
      const top = Object.entries(p.productos).sort((a, b) => b[1] - a[1])[0]?.[0]
      const v = valor(p)
      return {
        id: p.cliente_id, lat: p.latitud, lng: p.longitud,
        radio: 6 + 16 * Math.sqrt(v / max),
        color: producto ? AZUL : (colores[top] ?? OTROS),
        titulo: `${p.nombre}: ${num(v)} pzas${producto ? '' : ` · lo que más lleva: ${nombre(top)}`}`,
      }
    }).sort((a, b) => b.radio - a.radio)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [puntos, producto, colores])

  const usados = new Set(puntos.map(p => Object.entries(p.productos).sort((a, b) => b[1] - a[1])[0]?.[0]))
  const leyenda = productos.filter(p => colores[p.producto_id] && usados.has(p.producto_id))
  const hayOtros = [...usados].some(id => !colores[id])

  return (
    <section className="card p-5">
      <div className="flex items-start justify-between gap-4 flex-wrap mb-3">
        <div>
          <h2 className="text-sm font-semibold text-gray-900">Qué se vende dónde</h2>
          <p className="text-xs text-gray-400">Cada círculo es una tienda; más grande, más piezas.</p>
        </div>
        <select className="input w-64" value={producto} onChange={e => setProducto(e.target.value)} aria-label="Producto del mapa">
          <option value="">Todos (color del que más se lleva)</option>
          {productos.map(p => <option key={p.producto_id} value={p.producto_id}>{p.producto}</option>)}
        </select>
      </div>
      {puntos.length === 0 ? <p className="text-sm text-gray-400 py-8 text-center">No hay ventas a tiendas con ubicación en el periodo.</p> : (
        <>
          <Mapa puntos={marcas} className="h-[28rem]" />
          {!producto && (
            <ul className="flex flex-wrap gap-x-4 gap-y-1 mt-3 text-xs text-gray-600" aria-label="Producto que más se lleva">
              {leyenda.map(p => <li key={p.producto_id} className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full" style={{ background: colores[p.producto_id] }} aria-hidden="true" />{p.producto}</li>)}
              {hayOtros && <li className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full" style={{ background: OTROS }} aria-hidden="true" />Otros</li>}
            </ul>
          )}
          <p className="text-xs text-gray-400 mt-1">{plural(marcas.length, 'tienda', 'tiendas')}{producto ? ` compraron ${nombre(producto)}` : ''}. Pasa el mouse sobre un círculo para ver el detalle.</p>
        </>
      )}
    </section>
  )
}

function TablaRendimiento({ filas, nombre, titulo }) {
  if (!filas.length) return <p className="text-sm text-gray-400 px-5 pb-5 pt-2">Sin actividad en el periodo.</p>
  return (
    <table className="min-w-full mt-2">
      <thead><tr>
        <th className="th">{titulo}</th><th className="th text-right">Vendido</th><th className="th text-right">Piezas</th><th className="th text-right">Salidas</th>
        <th className="th text-right">Visitas</th><th className="th text-right">Visitas con venta</th><th className="th text-right">Tiempo por visita</th><th className="th text-right">Venta por visita</th>
      </tr></thead>
      <tbody className="divide-y divide-gray-50">
        {filas.map(f => (
          <tr key={f[`${nombre}_id`] ?? f[nombre]}>
            <td className="td font-medium text-gray-900">{f[nombre]}</td>
            <td className="td text-right tabular-nums">{dinero(f.total)}</td>
            <td className="td text-right tabular-nums">{num(f.piezas)}</td>
            <td className="td text-right tabular-nums">{f.salidas}</td>
            <td className="td text-right tabular-nums">{f.visitas}</td>
            <td className="td text-right tabular-nums">{f.efectividad != null ? `${f.visitas_con_venta} (${f.efectividad} %)` : '—'}</td>
            <td className="td text-right tabular-nums">{f.minutos_promedio != null ? duracion(f.minutos_promedio) : '—'}</td>
            <td className="td text-right tabular-nums">{f.venta_por_visita != null ? dinero(f.venta_por_visita) : '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
