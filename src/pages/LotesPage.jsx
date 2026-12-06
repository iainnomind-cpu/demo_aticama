import { useEffect, useState } from 'react'
import { api } from '../services/apiClient'
import { useAuth } from '../contexts/AuthContext'

const fecha = f => f ? new Date(f.length === 10 ? `${f}T12:00:00` : f).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
const num = n => Number(n ?? 0).toLocaleString('es-MX', { maximumFractionDigits: 2 })

const ESTADOS = {
  caducado:      ['Caducado', 'bg-red-50 text-red-700'],
  por_caducar:   ['Por caducar', 'bg-amber-50 text-amber-700'],
  vigente:       ['Vigente', 'bg-emerald-50 text-emerald-700'],
  sin_caducidad: ['Sin caducidad', 'bg-gray-100 text-gray-600'],
  agotado:       ['Agotado', 'bg-gray-100 text-gray-500'],
}

function Estado({ lote }) {
  const [texto, clase] = ESTADOS[lote.estado] ?? ESTADOS.vigente
  const dias = lote.estado === 'por_caducar' ? ` · ${lote.dias === 0 ? 'hoy' : `${lote.dias} d`}` : ''
  return <span className={`inline-block text-xs font-medium px-2 py-0.5 rounded whitespace-nowrap ${clase}`}>{texto}{dias}</span>
}

const FILTROS = [
  ['', 'Con existencia'],
  ['por_caducar', 'Por caducar'],
  ['caducado', 'Caducados'],
  ['todos', 'Todos'],
]

export default function LotesPage() {
  const { tieneRol, perfil } = useAuth()
  const puedeVerTraza = tieneRol('dueno', 'administracion')
  const verRuta = tieneRol('dueno', 'administracion', 'operacion')
  // Operación solo trabaja producto terminado; planta sobre todo intermedios
  const [articulo, setArticulo] = useState(perfil?.rol === 'produccion' ? 'insumo' : 'producto')
  const [filtro, setFiltro] = useState('')
  const [lotes, setLotes] = useState([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState(null)
  const [sel, setSel] = useState(null)

  async function cargar() {
    setCargando(true); setError(null)
    try {
      const q = new URLSearchParams({ articulo })
      if (filtro === 'todos') q.set('todos', '1')
      else if (filtro) q.set('estado', filtro)
      setLotes(await api.get(`/lotes?${q}`))
    } catch (e) { setError(e.message) }
    finally { setCargando(false) }
  }
  useEffect(() => { cargar() }, [articulo, filtro])

  return (
    <div className="flex flex-col h-full bg-[#f7f8fc]">
      <div className="page-header">
        <div>
          <h1 className="page-title">Lotes</h1>
          <p className="page-subtitle">Cada producción con su caducidad, y a dónde fue cada lote</p>
        </div>
      </div>

      <div className="px-4 sm:px-8 pt-4 flex flex-wrap items-center gap-2">
        {perfil?.rol !== 'operacion' && (
          <div className="flex rounded-lg bg-white shadow-sm p-0.5 mr-2" role="group" aria-label="Tipo de lote">
            {[['producto', 'Producto terminado'], ['insumo', 'Insumos e intermedios']].map(([k, t]) => (
              <button key={k} type="button" aria-pressed={articulo === k} onClick={() => { setArticulo(k); setSel(null) }}
                className={`px-3 py-1.5 rounded-md text-sm ${articulo === k ? 'bg-gray-900 text-white' : 'text-gray-600'}`}>{t}</button>
            ))}
          </div>
        )}
        {FILTROS.map(([k, t]) => (
          <button key={k} type="button" aria-pressed={filtro === k} onClick={() => setFiltro(k)}
            className={`px-3 py-1.5 rounded-full text-xs font-medium border ${filtro === k ? 'bg-teal-600 text-white border-teal-600' : 'bg-white text-gray-600 border-gray-200'}`}>{t}</button>
        ))}
      </div>

      <div className="flex-1 overflow-auto p-4 sm:p-8">
        {error && <div className="alert-error mx-0 mb-4">{error}</div>}
        <div className="flex gap-6 items-start">
          <div className="card flex-1 min-w-0 overflow-x-auto">
            {cargando ? (
              <p className="p-8 text-center text-sm text-gray-400">Cargando…</p>
            ) : lotes.length === 0 ? (
              <p className="p-8 text-center text-sm text-gray-400">
                {filtro ? 'No hay lotes con este filtro.' : 'Todavía no hay lotes. Se crean solos al registrar una producción o al recibir una compra.'}
              </p>
            ) : (
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-gray-400 uppercase tracking-wide border-b border-gray-100">
                    <th className="px-4 py-3">Lote</th>
                    <th className="px-4 py-3">{articulo === 'producto' ? 'Producto' : 'Insumo'}</th>
                    <th className="px-4 py-3">{articulo === 'producto' ? 'Producido' : 'Entró'}</th>
                    <th className="px-4 py-3">Caduca</th>
                    <th className="px-4 py-3 text-right">En almacén</th>
                    {verRuta && articulo === 'producto' && <th className="px-4 py-3 text-right">En ruta</th>}
                    <th className="px-4 py-3"><span className="sr-only">Acciones</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {lotes.map(l => (
                    <tr key={l.id} className={sel?.id === l.id ? 'bg-teal-50/50' : ''}>
                      <td className="px-4 py-3 font-mono text-xs text-gray-800 whitespace-nowrap">{l.codigo}</td>
                      <td className="px-4 py-3">
                        <p className="text-gray-800">{l.nombre}</p>
                        <p className="text-xs text-gray-400">{l.empresas?.nombre}</p>
                      </td>
                      <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{fecha(l.fecha_produccion)}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <p className="text-gray-600">{fecha(l.caduca_en)}</p>
                        <Estado lote={l} />
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <span className="font-semibold text-gray-900">{num(l.cantidad_disponible)}</span>
                        <span className="text-xs text-gray-400"> / {num(l.cantidad_inicial)} {l.unidad}</span>
                      </td>
                      {verRuta && articulo === 'producto' && <td className="px-4 py-3 text-right text-gray-600">{l.en_ruta ? num(l.en_ruta) : '—'}</td>}
                      <td className="px-4 py-3 text-right">
                        {puedeVerTraza && (
                          <button type="button" onClick={() => setSel(l)} className="text-xs font-medium text-teal-700 hover:underline whitespace-nowrap">
                            Ver a dónde fue
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {sel && (
            <Trazabilidad lote={sel} onCerrar={() => setSel(null)} onBaja={() => { cargar(); setSel(null) }} />
          )}
        </div>
      </div>
    </div>
  )
}

function Trazabilidad({ lote, onCerrar, onBaja }) {
  const { tieneRol } = useAuth()
  const [t, setT] = useState(null)
  const [error, setError] = useState(null)
  const [baja, setBaja] = useState(null) // { cantidad, motivo }
  const [guardando, setGuardando] = useState(false)

  useEffect(() => {
    setT(null); setError(null); setBaja(null)
    api.get(`/lotes/${lote.id}/trazabilidad`).then(setT).catch(e => setError(e.message))
  }, [lote.id])

  async function darDeBaja(e) {
    e.preventDefault()
    setGuardando(true); setError(null)
    try {
      await api.post(`/lotes/${lote.id}/baja`, { cantidad: Number(baja.cantidad), motivo: baja.motivo })
      onBaja()
    } catch (err) { setError(err.message) }
    finally { setGuardando(false) }
  }

  const p = t?.produccion
  const rendimiento = p?.cantidad_esperada ? Math.round(Number(p.cantidad_producida) / Number(p.cantidad_esperada) * 100) : null

  return (
    <aside className="card w-full max-w-md p-5 space-y-5 fixed inset-x-0 bottom-0 top-16 z-30 overflow-y-auto rounded-b-none sm:static sm:rounded-b-xl sm:max-h-[calc(100vh-12rem)]" aria-label={`Trazabilidad del lote ${lote.codigo}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-mono text-sm font-semibold text-gray-900">{lote.codigo}</p>
          <p className="text-sm text-gray-600">{lote.nombre}</p>
          <p className="text-xs text-gray-400">{t?.compra ? 'Llegó' : 'Producido'} {fecha(lote.fecha_produccion)} · caduca {fecha(lote.caduca_en)}</p>
        </div>
        <button type="button" onClick={onCerrar} className="btn-icon" aria-label="Cerrar trazabilidad">✕</button>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!t ? !error && <p className="text-sm text-gray-400">Cargando…</p> : (
        <>
          {t.compra ? (
          <section>
            <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">De dónde vino</h3>
            <div className="text-sm text-gray-700 space-y-1">
              <p>Compra #{t.compra.folio} a <strong>{t.compra.proveedor}</strong></p>
              <p className="text-xs text-gray-500">{[fecha(t.compra.fecha), t.compra.factura && `nota ${t.compra.factura}`, t.compra.recibio && `recibió ${t.compra.recibio}`, t.compra.forma_pago === 'credito' ? 'a crédito' : 'de contado'].filter(Boolean).join(' · ')}</p>
              <p className="text-xs text-gray-500">${Number(t.compra.precio_unitario).toLocaleString('es-MX', { minimumFractionDigits: 2 })} por {lote.unidad}</p>
            </div>
          </section>
          ) : (
          <section>
            <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Cómo se hizo</h3>
            {p ? (
              <div className="text-sm text-gray-700 space-y-1">
                <p>{fecha(p.created_at)}{p.perfiles?.nombre ? ` · ${p.perfiles.nombre}` : ''}{p.ordenes_produccion?.folio ? ` · orden #${p.ordenes_produccion.folio}` : ''}</p>
                <p>Salieron <strong>{num(p.cantidad_producida)}</strong> {lote.unidad}{p.cantidad_esperada ? ` de ${num(p.cantidad_esperada)} esperados` : ''}
                  {rendimiento !== null && <span className={`ml-1 text-xs font-semibold ${rendimiento < 95 ? 'text-amber-600' : 'text-emerald-600'}`}>({rendimiento} %)</span>}
                </p>
                {p.notas && <p className="text-xs text-gray-500">{p.notas}</p>}
              </div>
            ) : <p className="text-sm text-gray-400">Sin producción registrada.</p>}
            {t.consumos.length > 0 && (
              <ul className="mt-2 text-sm divide-y divide-gray-50 border border-gray-100 rounded-lg">
                {t.consumos.map((c, i) => (
                  <li key={i} className="px-3 py-1.5 flex justify-between gap-3">
                    <span className="text-gray-700">{c.insumo}{c.lote ? <span className="font-mono text-xs text-gray-400"> · {c.lote.codigo}</span> : ''}</span>
                    {c.cantidad !== undefined && <span className="text-gray-500 whitespace-nowrap">{num(c.cantidad)} {c.unidad}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
          )}

          {lote.articulo === 'insumo' ? (
            <section>
              <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Se usó en</h3>
              {t.usos.length === 0 ? <p className="text-sm text-gray-400">Todavía no se usa en ninguna producción.</p> : (
                <ul className="text-sm space-y-1">
                  {t.usos.map((u, i) => (
                    <li key={i} className="flex justify-between gap-3">
                      <span className="text-gray-700">{u.producto} <span className="font-mono text-xs text-gray-400">{u.lotes.map(l => l.codigo).join(', ')}</span></span>
                      <span className="text-gray-500 whitespace-nowrap">{num(u.cantidad)} {lote.unidad}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : (
            <>
              <section>
                <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Salió en</h3>
                {t.camionetas.length === 0 ? <p className="text-sm text-gray-400">No ha salido en ninguna ruta.</p> : (
                  <ul className="text-sm space-y-1">
                    {t.camionetas.map(c => (
                      <li key={c.entrega_id} className="flex justify-between gap-3">
                        <span className="text-gray-700">{c.ruta} · {c.vendedor} <span className="text-xs text-gray-400">{fecha(c.fecha)}{c.estado === 'EN_RUTA' ? ' · en ruta' : ''}</span></span>
                        <span className="text-gray-500 whitespace-nowrap">{num(c.cantidad)}{c.devuelta > 0 ? ` (regresaron ${num(c.devuelta)})` : ''}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section>
                <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">Clientes que lo compraron</h3>
                {t.clientes.length === 0 ? <p className="text-sm text-gray-400">Sin ventas todavía.</p> : (
                  <>
                    {t.clientes.some(c => !c.seguro) && (
                      <p className="text-xs text-gray-500 mb-2">"Posible": la camioneta llevaba también otro lote de este producto.</p>
                    )}
                    <ul className="text-sm divide-y divide-gray-50">
                      {t.clientes.map((c, i) => (
                        <li key={i} className="py-1.5 flex justify-between gap-3">
                          <span className="min-w-0">
                            <span className="block text-gray-800">{c.nombre}{!c.seguro && <span className="ml-1 text-[11px] text-amber-700 bg-amber-50 px-1.5 rounded">posible</span>}</span>
                            <span className="block text-xs text-gray-400 truncate">{[c.telefono, c.municipio].filter(Boolean).join(' · ')} · {fecha(c.fecha)}</span>
                          </span>
                          <span className="text-gray-600 whitespace-nowrap">{num(c.cantidad)} pzas</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </section>
            </>
          )}

          {t.bajas.length > 0 && (
            <section>
              <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Bajas</h3>
              <ul className="text-sm space-y-1">
                {t.bajas.map((b, i) => <li key={i} className="text-gray-600">{fecha(b.created_at)} · {num(-b.cantidad)} · {b.notas}</li>)}
              </ul>
            </section>
          )}

          {tieneRol('dueno', 'administracion') && Number(lote.cantidad_disponible) > 0 && (
            <section className="border-t border-gray-100 pt-4">
              {!baja ? (
                <button type="button" className="btn-secondary text-xs"
                  onClick={() => setBaja({ cantidad: lote.cantidad_disponible, motivo: lote.estado === 'caducado' ? 'Caducado' : '' })}>
                  Dar de baja del almacén
                </button>
              ) : (
                <form onSubmit={darDeBaja} className="space-y-2">
                  <p className="text-sm font-semibold text-gray-800">Dar de baja</p>
                  <div className="flex gap-2">
                    <input type="number" min="0.01" step="any" max={lote.cantidad_disponible} required className="input-sm w-24 text-right" aria-label="Cantidad a dar de baja"
                      value={baja.cantidad} onChange={e => setBaja({ ...baja, cantidad: e.target.value })} />
                    <input required className="input-sm flex-1" placeholder="Motivo (caducado, dañado…)" aria-label="Motivo de la baja"
                      value={baja.motivo} onChange={e => setBaja({ ...baja, motivo: e.target.value })} />
                  </div>
                  <div className="flex gap-2">
                    <button type="submit" disabled={guardando} className="btn-primary text-xs">{guardando ? 'Guardando…' : 'Dar de baja'}</button>
                    <button type="button" onClick={() => setBaja(null)} className="btn-secondary text-xs">Cancelar</button>
                  </div>
                </form>
              )}
            </section>
          )}
        </>
      )}
    </aside>
  )
}
