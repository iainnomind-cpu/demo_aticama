import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../services/apiClient'
import { useAuth } from '../contexts/AuthContext'
import { dinero } from '../components/entrega/comun'
import { hoyMX } from '../utils/lotes'
import { sumarDias, enlaceWhatsApp } from '../utils/compras'
import { horaMX, duracion } from '../utils/visitas'

const fecha = f => f ? new Date(f.length === 10 ? `${f}T12:00:00` : f).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
const hace = d => d == null ? 'Nunca' : d === 0 ? 'Hoy' : d === 1 ? 'Ayer' : `Hace ${d} días`

export default function VisitasPage() {
  const { tieneRol } = useAuth()
  const [pestana, setPestana] = useState('jornadas')
  return (
    <div className="flex flex-col h-full bg-[#f7f8fc]">
      <div className="page-header">
        <div>
          <h1 className="page-title">Visitas</h1>
          <p className="page-subtitle">Jornada de cada vendedor, clientes desatendidos y a quién llamar</p>
        </div>
      </div>
      <nav className="px-8 pt-4 flex gap-2 flex-wrap" aria-label="Secciones de visitas">
        {[['jornadas', 'Jornadas'], ['sin-visitar', 'Sin visitar'], ['posventa', 'Posventa']].map(([k, t]) => (
          <button key={k} type="button" onClick={() => setPestana(k)} aria-current={pestana === k ? 'page' : undefined}
            className={`px-4 py-2 rounded-lg text-sm font-medium ${pestana === k ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}>{t}</button>
        ))}
      </nav>
      <div className="flex-1 overflow-auto p-8">
        {pestana === 'jornadas' && <Jornadas />}
        {pestana === 'sin-visitar' && <SinVisitar />}
        {pestana === 'posventa' && <Posventa puedeVerDinero={tieneRol('dueno', 'administracion')} />}
      </div>
    </div>
  )
}

function useCarga(ruta) {
  const { empresaActiva } = useAuth()
  const [datos, setDatos] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    let vivo = true
    setDatos(null); setError(null)
    api.get(ruta).then(d => vivo && setDatos(d)).catch(e => vivo && setError(e.message))
    return () => { vivo = false }
  }, [ruta, empresaActiva])
  return { datos, error }
}

// ───────── Jornadas ─────────
function Jornadas() {
  const [dia, setDia] = useState(hoyMX())
  const [abierta, setAbierta] = useState(null)
  const { datos, error } = useCarga(`/visitas/jornadas?fecha=${dia}`)
  const navigate = useNavigate()
  const jornadas = datos?.jornadas ?? []

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        <button type="button" onClick={() => setDia(sumarDias(dia, -1))} className="btn-secondary px-3" aria-label="Día anterior">←</button>
        <input type="date" value={dia} max={hoyMX()} onChange={e => e.target.value && setDia(e.target.value)} className="input w-44" aria-label="Día" />
        <button type="button" onClick={() => setDia(sumarDias(dia, 1))} disabled={dia >= hoyMX()} className="btn-secondary px-3 disabled:opacity-40" aria-label="Día siguiente">→</button>
        {dia !== hoyMX() && <button type="button" onClick={() => setDia(hoyMX())} className="text-sm text-teal-600 font-medium ml-1">Hoy</button>}
        {datos && <span className="text-xs text-gray-400 ml-auto">Horario: {datos.horario.inicio} a {datos.horario.fin}</span>}
      </div>
      {error && <div className="alert-error mx-0">{error}</div>}
      {!datos && !error && <p className="text-sm text-gray-400">Cargando…</p>}
      {datos && jornadas.length === 0 && <div className="card p-8 text-center text-sm text-gray-400">Nadie salió a ruta este día.</div>}

      {jornadas.map(j => {
        const avance = j.planeados ? Math.round((j.visitados_de_ruta / j.planeados) * 100) : null
        const abiertaEsta = abierta === j.entrega_id
        return (
          <div key={j.entrega_id} className="card">
            <button type="button" onClick={() => setAbierta(abiertaEsta ? null : j.entrega_id)} aria-expanded={abiertaEsta}
              className="w-full text-left p-5 flex flex-wrap items-center gap-x-8 gap-y-3">
              <div className="min-w-[12rem] flex-1">
                <p className="font-semibold text-gray-900">{j.vendedor}</p>
                <p className="text-xs text-gray-400">{j.ruta} · {j.estado === 'EN_RUTA' ? 'En ruta' : 'Cerrada'}</p>
              </div>
              <Dato titulo="Jornada" valor={j.inicio ? `${horaMX(j.inicio)} – ${horaMX(j.fin)}` : '—'} />
              <Dato titulo="Clientes de la ruta" valor={`${j.visitados_de_ruta} de ${j.planeados}`} extra={avance != null ? <Barra pct={avance} /> : null} />
              <Dato titulo="Con venta" valor={j.con_venta} />
              <Dato titulo="En tiendas" valor={duracion(j.minutos_en_tiendas)} sub={j.minutos_promedio != null ? `${duracion(j.minutos_promedio)} por visita` : null} />
              <Dato titulo="Tiempo muerto" valor={duracion(j.minutos_muertos)} alerta={j.minutos_muertos >= 90} />
              <Dato titulo="Vendido" valor={dinero(j.total_ventas)} />
              <div className="flex gap-1.5 flex-wrap">
                {j.fuera_de_horario > 0 && <Etiqueta color="amber">{j.fuera_de_horario} fuera de horario</Etiqueta>}
                {j.fuera_de_ruta > 0 && <Etiqueta color="sky">{j.fuera_de_ruta} fuera de ruta</Etiqueta>}
                {j.visitas === 0 && j.con_venta > 0 && <Etiqueta color="gray">Sin GPS</Etiqueta>}
              </div>
            </button>

            {abiertaEsta && (
              <div className="border-t border-gray-100 p-5 grid lg:grid-cols-[2fr_1fr] gap-6">
                <div>
                  <p className="text-sm font-semibold text-gray-900 mb-2">Recorrido</p>
                  {j.detalle.length === 0 ? <p className="text-sm text-gray-400">Sin visitas registradas.</p> : (
                    <ol className="space-y-0">
                      {j.detalle.map((d, i) => {
                        const muerto = j.muertos.find(m => m.hasta === d.llegada)
                        return (
                          <li key={`${d.cliente_id}-${i}`}>
                            {muerto && muerto.minutos >= 5 && (
                              <p className={`text-xs pl-6 py-1 ${muerto.minutos >= 45 ? 'text-amber-700' : 'text-gray-400'}`}>
                                ↓ {duracion(muerto.minutos)} entre tiendas
                              </p>
                            )}
                            <div className="flex items-center gap-3 py-1.5 text-sm">
                              <span className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${d.vendio ? 'bg-emerald-500' : 'bg-gray-300'}`} aria-hidden="true" />
                              <span className="w-24 text-gray-500 tabular-nums flex-shrink-0">{horaMX(d.llegada)}{d.salida ? `–${horaMX(d.salida)}` : ''}</span>
                              <span className="flex-1 min-w-0 truncate text-gray-800">{d.cliente}</span>
                              <span className="text-xs text-gray-400 whitespace-nowrap">
                                {d.gps ? (d.minutos != null ? duracion(d.minutos) : 'sin salida') : 'venta sin GPS'}
                                {' · '}{d.vendio ? <span className="text-emerald-600">vendió</span> : 'no compró'}
                              </span>
                            </div>
                          </li>
                        )
                      })}
                    </ol>
                  )}
                  <button type="button" onClick={() => navigate(`/entregas/${j.entrega_id}`)} className="text-xs text-teal-600 font-medium mt-3">Ver la entrega →</button>
                </div>
                <div>
                  <p className="text-sm font-semibold text-gray-900 mb-2">No visitó ({j.sin_visitar.length})</p>
                  {j.sin_visitar.length === 0 ? <p className="text-sm text-emerald-600">Visitó a todos los clientes de la ruta.</p> : (
                    <ul className="text-sm text-gray-600 space-y-1">{j.sin_visitar.map(c => <li key={c.id}>{c.nombre}</li>)}</ul>
                  )}
                </div>
              </div>
            )}
          </div>
        )
      })}
      {jornadas.length > 0 && (
        <p className="text-xs text-gray-400">
          Las visitas se registran solas cuando el vendedor tiene la app abierta: llegada a ~50 m del cliente y salida al alejarse.
          Una venta sin visita registrada cuenta como visitado.
        </p>
      )}
    </div>
  )
}

function Dato({ titulo, valor, sub, extra, alerta }) {
  return (
    <div>
      <p className="text-[11px] text-gray-400 uppercase tracking-wide">{titulo}</p>
      <p className={`text-sm font-semibold ${alerta ? 'text-amber-700' : 'text-gray-900'}`}>{valor}</p>
      {sub && <p className="text-[11px] text-gray-400">{sub}</p>}
      {extra}
    </div>
  )
}

function Barra({ pct }) {
  return (
    <div className="w-24 h-1.5 bg-gray-100 rounded-full mt-1" role="meter" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Avance de la ruta">
      <div className={`h-full rounded-full ${pct >= 80 ? 'bg-emerald-500' : pct >= 50 ? 'bg-amber-400' : 'bg-red-400'}`} style={{ width: `${Math.min(pct, 100)}%` }} />
    </div>
  )
}

function Etiqueta({ color, children }) {
  const c = { amber: 'bg-amber-50 text-amber-700', sky: 'bg-sky-50 text-sky-700', gray: 'bg-gray-100 text-gray-600' }[color]
  return <span className={`text-xs px-2 py-0.5 rounded-full font-medium whitespace-nowrap ${c}`}>{children}</span>
}

// ───────── Sin visitar ─────────
function SinVisitar() {
  const [dias, setDias] = useState(30)
  const { datos, error } = useCarga(`/visitas/sin-visitar?dias=${dias}`)
  const lista = datos?.clientes ?? []
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap text-sm text-gray-600">
        Clientes sin visita ni venta en
        {[15, 30, 60, 90].map(d => (
          <button key={d} type="button" onClick={() => setDias(d)} aria-pressed={dias === d}
            className={`px-3 py-1 rounded-full text-sm ${dias === d ? 'bg-teal-600 text-white' : 'bg-white border border-gray-200 text-gray-600'}`}>{d} días</button>
        ))}
      </div>
      {error && <div className="alert-error mx-0">{error}</div>}
      {!datos && !error && <p className="text-sm text-gray-400">Cargando…</p>}
      {datos && (
        <div className="card overflow-x-auto">
          <table className="min-w-full">
            <thead><tr>
              <th className="th">Cliente</th><th className="th">Municipio</th><th className="th">Ruta</th><th className="th">Último contacto</th><th className="th"><span className="sr-only">Contacto</span></th>
            </tr></thead>
            <tbody className="divide-y divide-gray-50">
              {lista.length === 0 && <tr><td colSpan={5} className="td text-center text-gray-400 py-8">Todos los clientes se han atendido en los últimos {dias} días.</td></tr>}
              {lista.map(c => (
                <tr key={c.id}>
                  <td className="td font-medium text-gray-900">{c.nombre}</td>
                  <td className="td text-gray-500">{c.municipio ?? '—'}</td>
                  <td className="td text-gray-500">{c.rutas.length ? c.rutas.join(', ') : <span className="text-amber-700">Sin ruta</span>}{c.vendedores.length > 0 && <span className="block text-xs text-gray-400">{c.vendedores.join(', ')}</span>}</td>
                  <td className="td"><span className={c.dias == null || c.dias >= dias * 2 ? 'text-red-600' : 'text-amber-700'}>{hace(c.dias)}</span>{c.ultimo_contacto && <span className="block text-xs text-gray-400">{fecha(c.ultimo_contacto)}</span>}</td>
                  <td className="td text-right"><Contacto cliente={c} texto={`Hola, le saludamos para saber si necesita producto. ¿Le pasamos a visitar?`} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ───────── Posventa ─────────
function Posventa({ puedeVerDinero }) {
  const [dias, setDias] = useState(15)
  const { datos, error } = useCarga(`/visitas/posventa?dias=${dias}`)
  const lista = datos?.clientes ?? []
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap text-sm text-gray-600">
        Compraron hace
        {[7, 15, 30, 60].map(d => (
          <button key={d} type="button" onClick={() => setDias(d)} aria-pressed={dias === d}
            className={`px-3 py-1 rounded-full text-sm ${dias === d ? 'bg-teal-600 text-white' : 'bg-white border border-gray-200 text-gray-600'}`}>{d} días o más</button>
        ))}
      </div>
      {error && <div className="alert-error mx-0">{error}</div>}
      {!datos && !error && <p className="text-sm text-gray-400">Cargando…</p>}
      {datos && (
        <div className="card overflow-x-auto">
          <table className="min-w-full">
            <thead><tr>
              <th className="th">Cliente</th><th className="th">Última compra</th><th className="th">Lo que llevó</th>
              <th className="th text-right">Compras</th>{puedeVerDinero && <th className="th text-right">Total 6 meses</th>}<th className="th"><span className="sr-only">Contacto</span></th>
            </tr></thead>
            <tbody className="divide-y divide-gray-50">
              {lista.length === 0 && <tr><td colSpan={6} className="td text-center text-gray-400 py-8">Nadie para llamar: todos compraron hace menos de {dias} días.</td></tr>}
              {lista.map(c => (
                <tr key={c.id}>
                  <td className="td"><span className="font-medium text-gray-900">{c.nombre}</span>{c.municipio && <span className="block text-xs text-gray-400">{c.municipio}</span>}</td>
                  <td className="td whitespace-nowrap">{hace(c.dias)}<span className="block text-xs text-gray-400">{fecha(c.ultima_compra)}</span></td>
                  <td className="td text-sm text-gray-600 max-w-xs">{c.ultimo_pedido.join(', ')}</td>
                  <td className="td text-right">{c.compras}</td>
                  {puedeVerDinero && <td className="td text-right">{dinero(c.total)}</td>}
                  <td className="td text-right">
                    <Contacto cliente={c} texto={`Hola, le saludamos de ${c.empresas.join(' y ')}. ¿Cómo le fue con ${c.ultimo_pedido.length === 1 ? 'el producto' : 'los productos'} de la última vez? ¿Le llevamos más en la próxima visita?`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function Contacto({ cliente, texto }) {
  const tel = cliente.telefono || cliente.whatsapp
  const wa = enlaceWhatsApp(cliente.whatsapp || cliente.telefono, texto)
  if (!tel) return <span className="text-xs text-gray-300">Sin teléfono</span>
  return (
    <span className="inline-flex gap-2 justify-end">
      <a href={`tel:${String(tel).replace(/[^\d+]/g, '')}`} className="text-xs font-medium px-2.5 py-1 rounded-lg border border-gray-200 text-gray-700 hover:bg-gray-50">Llamar</a>
      {wa && <a href={wa} target="_blank" rel="noreferrer" className="text-xs font-medium px-2.5 py-1 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700">WhatsApp</a>}
    </span>
  )
}
