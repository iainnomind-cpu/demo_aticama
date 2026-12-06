import { useEffect, useMemo, useState } from 'react'
import { api } from '../services/apiClient'
import { useAuth } from '../contexts/AuthContext'
import Mapa from '../components/Mapa'
import AltaClienteRapida from '../components/AltaClienteRapida'
import { linkComoLlegar, direccionDe } from '../lib/googleMaps'
import { comprimirImagen } from '../utils/imagen'
import { nombreProducto } from '../utils/productos'

const SIN_RUTA_COLOR = '#94a3b8'
const soloDigitos = t => String(t ?? '').replace(/\D/g, '').slice(-10)

export default function MapaPage() {
  const { perfil, tieneRol } = useAuth()
  const puedeAsignar = tieneRol('dueno', 'operacion')
  const puedeEditarTodos = tieneRol('dueno', 'administracion', 'operacion')
  const puedeEditar = c => puedeEditarTodos || c?.creado_por === perfil?.id

  const [clientes, setClientes] = useState([])
  const [rutas, setRutas] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [aviso, setAviso] = useState(null)
  const [filtroRuta, setFiltroRuta] = useState('')
  const [busqueda, setBusqueda] = useState('')

  const [fichaId, setFichaId] = useState(null)
  const [ficha, setFicha] = useState(null)
  const [cargandoFicha, setCargandoFicha] = useState(false)
  const [editandoUbicacion, setEditandoUbicacion] = useState(null) // { id, lat, lng }
  const [seleccionando, setSeleccionando] = useState(false)
  const [seleccion, setSeleccion] = useState(new Set())
  const [rutaDestino, setRutaDestino] = useState('')
  const [alta, setAlta] = useState(false)
  const [ocupado, setOcupado] = useState(false)

  useEffect(() => { fetchData() }, [])

  async function fetchData() {
    setLoading(true); setError(null)
    try {
      const [c, r] = await Promise.all([api.get('/clientes'), api.get('/rutas')])
      setClientes(c); setRutas(r)
      if (!rutaDestino && r.length) setRutaDestino(r[0].id)
    } catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }

  async function abrirFicha(id) {
    if (seleccionando) {
      setSeleccion(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
      return
    }
    setFichaId(id); setFicha(null); setEditandoUbicacion(null); setCargandoFicha(true)
    try { setFicha(await api.get(`/clientes/${id}/resumen`)) }
    catch (e) { setError(e.message) }
    finally { setCargandoFicha(false) }
  }

  const filtrados = useMemo(() => {
    const t = busqueda.toLowerCase()
    return clientes.filter(c => {
      if (filtroRuta === 'sin' && c.rutas?.length) return false
      if (filtroRuta && filtroRuta !== 'sin' && !c.rutas?.some(r => r.id === filtroRuta)) return false
      return !t || c.nombre.toLowerCase().includes(t) || (c.municipio ?? '').toLowerCase().includes(t)
    })
  }, [clientes, filtroRuta, busqueda])

  const puntos = filtrados.filter(c => c.latitud != null).map(c => ({
    id: c.id, lat: c.latitud, lng: c.longitud, titulo: c.nombre,
    color: (filtroRuta && filtroRuta !== 'sin' ? rutas.find(r => r.id === filtroRuta)?.color : c.rutas?.[0]?.color) ?? SIN_RUTA_COLOR,
    resaltado: seleccion.has(c.id) || c.id === fichaId,
  }))
  const sinUbicacion = filtrados.filter(c => c.latitud == null)

  async function guardarUbicacion() {
    setOcupado(true); setError(null)
    try {
      const { id, lat, lng } = editandoUbicacion
      const datos = { latitud: lat, longitud: lng }
      const d = await direccionDe(lat, lng)
      const actual = clientes.find(c => c.id === id)
      if (d && !actual?.direccion) Object.assign(datos, { direccion: d.direccion, municipio: d.municipio })
      await api.put(`/clientes/${id}`, datos)
      setEditandoUbicacion(null)
      setAviso('Ubicación guardada.')
      await fetchData()
      abrirFicha(id)
    } catch (e) { setError(e.message) }
    finally { setOcupado(false) }
  }

  async function subirFoto(e) {
    const archivo = e.target.files?.[0]
    if (!archivo) return
    setOcupado(true); setError(null)
    try {
      await api.post(`/clientes/${fichaId}/foto`, { imagen: await comprimirImagen(archivo) })
      await abrirFicha(fichaId)
    } catch (err) { setError(err.message) }
    finally { setOcupado(false); e.target.value = '' }
  }

  async function asignar(accion) {
    if (!rutaDestino || !seleccion.size) return
    setOcupado(true); setError(null)
    try {
      await api.post(`/rutas/${rutaDestino}/clientes`, { [accion]: [...seleccion] })
      const ruta = rutas.find(r => r.id === rutaDestino)?.nombre
      const n = seleccion.size, s = n > 1 ? 's' : ''
      setAviso(`${n} cliente${s} ${accion === 'agregar' ? `agregado${s} a` : `quitado${s} de`} ${ruta}.`)
      setSeleccion(new Set()); setSeleccionando(false)
      fetchData()
    } catch (e) { setError(e.message) }
    finally { setOcupado(false) }
  }

  return (
    <div className="flex flex-col h-full bg-[#f7f8fc]">
      <div className="page-header">
        <div>
          <h1 className="page-title">Mapa de clientes</h1>
          <p className="page-subtitle">
            {puntos.length} en el mapa{sinUbicacion.length > 0 && ` · ${sinUbicacion.length} sin ubicación`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {puedeAsignar && (
            <button onClick={() => { setSeleccionando(!seleccionando); setSeleccion(new Set()); setFichaId(null) }}
              className={seleccionando ? 'btn-primary' : 'btn-secondary'}>
              {seleccionando ? 'Terminar selección' : 'Asignar a ruta'}
            </button>
          )}
          <button onClick={() => { setAlta(true); setFichaId(null) }} className="btn-primary">+ Nuevo cliente</button>
        </div>
      </div>

      {error && (
        <div className="alert-error">{error}<button onClick={() => setError(null)} className="ml-auto text-red-400">✕</button></div>
      )}
      {aviso && (
        <div className="mx-8 mt-4 flex items-center bg-emerald-50 border border-emerald-100 text-emerald-700 text-sm rounded-lg px-4 py-2.5">
          {aviso}<button onClick={() => setAviso(null)} className="ml-auto text-emerald-400">✕</button>
        </div>
      )}

      <div className="flex flex-1 overflow-hidden">
        <div className="flex-1 flex flex-col p-6 gap-3 min-w-0">
          <div className="flex flex-wrap gap-2">
            <select className="input max-w-[16rem]" value={filtroRuta} onChange={e => setFiltroRuta(e.target.value)} aria-label="Filtrar por ruta">
              <option value="">Todas las rutas</option>
              <option value="sin">Sin ruta</option>
              {rutas.map(r => <option key={r.id} value={r.id}>{r.nombre}</option>)}
            </select>
            <input className="input max-w-[16rem]" placeholder="Buscar cliente o municipio…" value={busqueda}
              onChange={e => setBusqueda(e.target.value)} aria-label="Buscar cliente" />
          </div>

          {seleccionando && (
            <div className="flex flex-wrap items-center gap-2 bg-teal-50 border border-teal-100 rounded-lg px-3 py-2 text-sm">
              <span className="text-teal-800 font-medium">{seleccion.size} seleccionados · toca los pines</span>
              <select className="input-sm max-w-[14rem] ml-auto" value={rutaDestino} onChange={e => setRutaDestino(e.target.value)} aria-label="Ruta destino">
                {rutas.map(r => <option key={r.id} value={r.id}>{r.nombre}</option>)}
              </select>
              <button onClick={() => asignar('agregar')} disabled={ocupado || !seleccion.size} className="btn-primary py-1.5 text-xs">Agregar a la ruta</button>
              <button onClick={() => asignar('quitar')} disabled={ocupado || !seleccion.size} className="btn-secondary py-1.5 text-xs">Quitar de la ruta</button>
            </div>
          )}

          {editandoUbicacion && (
            <div className="flex items-center gap-2 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2 text-sm text-amber-800">
              Toca el mapa donde está la tienda.
              <button onClick={() => setEditandoUbicacion(null)} className="btn-secondary py-1.5 text-xs ml-auto">Cancelar</button>
              <button onClick={guardarUbicacion} disabled={ocupado || editandoUbicacion.lat == null} className="btn-primary py-1.5 text-xs">Guardar ubicación</button>
            </div>
          )}

          {loading
            ? <div className="flex-1 flex items-center justify-center text-sm text-gray-400">Cargando clientes…</div>
            : <Mapa
                className="flex-1 min-h-[24rem]"
                puntos={puntos}
                onPuntoClick={editandoUbicacion ? undefined : abrirFicha}
                pin={editandoUbicacion?.lat != null ? editandoUbicacion : null}
                onPinCambia={editandoUbicacion ? (lat, lng) => setEditandoUbicacion(u => ({ ...u, lat, lng })) : undefined}
              />}

          {/* Leyenda de rutas */}
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500">
            {rutas.map(r => (
              <span key={r.id} className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full" style={{ background: r.color }} />{r.nombre}
              </span>
            ))}
            <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full" style={{ background: SIN_RUTA_COLOR }} />Sin ruta</span>
          </div>
        </div>

        {/* Panel derecho: ficha del cliente o lista de pendientes de ubicar */}
        {!alta && (
          <aside className="w-96 flex-shrink-0 border-l border-gray-100 bg-white overflow-y-auto">
            {fichaId ? (
              <Ficha
                ficha={ficha} cargando={cargandoFicha} ocupado={ocupado}
                puedeEditar={puedeEditar(ficha)}
                onCerrar={() => { setFichaId(null); setEditandoUbicacion(null) }}
                onCorregirUbicacion={() => setEditandoUbicacion({ id: fichaId, lat: ficha.latitud ?? null, lng: ficha.longitud ?? null })}
                onFoto={subirFoto}
              />
            ) : (
              <div className="p-5">
                <p className="text-sm font-semibold text-gray-800">Clientes sin ubicación ({sinUbicacion.length})</p>
                <p className="text-xs text-gray-400 mb-3">Toca uno y luego el mapa para fijar dónde está.</p>
                <ul className="divide-y divide-gray-50">
                  {sinUbicacion.slice(0, 100).map(c => (
                    <li key={c.id} className="flex items-center justify-between py-2.5">
                      <div className="min-w-0">
                        <p className="text-sm text-gray-800 truncate">{c.nombre}</p>
                        <p className="text-xs text-gray-400 truncate">{[c.municipio, c.telefono].filter(Boolean).join(' · ') || '—'}</p>
                      </div>
                      {puedeEditar(c) && (
                        <button onClick={() => { setFichaId(null); setEditandoUbicacion({ id: c.id, lat: null, lng: null }) }}
                          className="text-xs font-semibold text-teal-600 hover:text-teal-800 px-2">Ubicar</button>
                      )}
                    </li>
                  ))}
                  {!sinUbicacion.length && <li className="py-6 text-center text-sm text-gray-400">Todos tienen ubicación.</li>}
                </ul>
              </div>
            )}
          </aside>
        )}

        {alta && <AltaClienteRapida clientesExistentes={filtrados} onCerrar={() => setAlta(false)} onCreado={c => { setAlta(false); fetchData().then(() => abrirFicha(c.id)) }} />}
      </div>
    </div>
  )
}

function Ficha({ ficha, cargando, ocupado, puedeEditar, onCerrar, onCorregirUbicacion, onFoto }) {
  if (cargando || !ficha) return <div className="p-6 text-sm text-gray-400">Cargando…</div>
  const tel = soloDigitos(ficha.telefono)
  const wa = soloDigitos(ficha.whatsapp || ficha.telefono)
  const ultima = ficha.ultimas_ventas?.[0]

  return (
    <div>
      <div className="relative bg-gray-100 h-44">
        {ficha.foto_url
          ? <img src={ficha.foto_url} alt={`Fachada de ${ficha.nombre}`} className="w-full h-full object-cover" />
          : <div className="h-full flex items-center justify-center text-sm text-gray-400">Sin foto de fachada</div>}
        <button onClick={onCerrar} className="absolute top-2 right-2 bg-white/90 rounded-full w-8 h-8 text-gray-600" aria-label="Cerrar ficha">✕</button>
      </div>

      <div className="p-5 space-y-4">
        <div>
          <p className="text-lg font-semibold text-gray-900">{ficha.nombre}</p>
          <p className="text-xs text-gray-400">
            {ficha.empresas?.nombre ?? 'Compartido'}{ficha.origen && ` · Origen: ${ficha.origen}`}
          </p>
        </div>

        <div className="text-sm text-gray-600 space-y-1">
          {ficha.nombre_contacto && <p>{ficha.nombre_contacto}</p>}
          {ficha.direccion && <p>{ficha.direccion}</p>}
          {ficha.municipio && <p className="text-gray-400">{ficha.municipio}</p>}
        </div>

        <div className="flex flex-wrap gap-2">
          {tel.length === 10 && <a href={`tel:${tel}`} className="btn-secondary py-1.5 text-xs">Llamar</a>}
          {wa.length === 10 && <a href={`https://wa.me/52${wa}`} target="_blank" rel="noreferrer" className="btn-secondary py-1.5 text-xs">WhatsApp</a>}
          {ficha.latitud != null && (
            <a href={linkComoLlegar(ficha.latitud, ficha.longitud)} target="_blank" rel="noreferrer" className="btn-secondary py-1.5 text-xs">Cómo llegar</a>
          )}
        </div>

        <div>
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1.5">Rutas</p>
          {ficha.rutas?.length
            ? ficha.rutas.map(r => (
                <p key={r.id} className="text-sm text-gray-700 flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ background: r.color }} />
                  {r.nombre}{r.perfiles?.nombre && <span className="text-gray-400"> · {r.perfiles.nombre}</span>}
                </p>
              ))
            : <p className="text-sm text-gray-400">Sin ruta</p>}
        </div>

        <div>
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1.5">
            Últimas ventas {ultima && <span className="normal-case font-normal">· la más reciente {new Date(ultima.created_at).toLocaleDateString('es-MX')}</span>}
          </p>
          {ficha.ultimas_ventas?.length
            ? <ul className="text-sm space-y-1">
                {ficha.ultimas_ventas.map(v => (
                  <li key={v.id} className="flex justify-between text-gray-700">
                    <span>{v.cantidad} × {nombreProducto(v.productos)}</span>
                    <span className="text-gray-500">${Number(v.total).toFixed(2)}</span>
                  </li>
                ))}
              </ul>
            : <p className="text-sm text-gray-400">Todavía no hay ventas registradas.</p>}
        </div>

        {puedeEditar && (
          <div className="flex gap-2 border-t border-gray-100 pt-4">
            <button onClick={onCorregirUbicacion} className="btn-secondary flex-1 text-xs">
              {ficha.latitud != null ? 'Corregir ubicación' : 'Fijar ubicación'}
            </button>
            <label className={`btn-secondary flex-1 text-xs text-center cursor-pointer ${ocupado ? 'opacity-50' : ''}`}>
              {ficha.foto_url ? 'Cambiar foto' : 'Agregar foto'}
              <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={onFoto} disabled={ocupado} />
            </label>
          </div>
        )}
      </div>
    </div>
  )
}
