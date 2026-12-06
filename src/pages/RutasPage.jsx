import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../services/apiClient'
import { useAuth } from '../contexts/AuthContext'

const COLORES = ['#0d9488', '#2563eb', '#d97706', '#db2777', '#7c3aed', '#dc2626', '#16a34a', '#0891b2']
const FRECUENCIAS = ['Semanal', 'Cada 15 días', 'Mensual', 'Otra']
const DIAS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
const VACIA = { nombre: '', vendedor_id: '', frecuencia: '', dia_visita: '', municipios: '', color: COLORES[0] }

export default function RutasPage() {
  const { tieneRol } = useAuth()
  const canEdit = tieneRol('dueno', 'operacion')

  const [rutas, setRutas] = useState([])
  const [clientes, setClientes] = useState([])
  const [vendedores, setVendedores] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [panel, setPanel] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState(VACIA)
  const [clientesSel, setClientesSel] = useState([])
  const [searchCliente, setSearchCliente] = useState('')
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  useEffect(() => { fetchData() }, [])

  async function fetchData() {
    setLoading(true); setError(null)
    try {
      const [r, c, v] = await Promise.all([
        api.get('/rutas'), api.get('/clientes'), canEdit ? api.get('/usuarios/vendedores') : [],
      ])
      setRutas(r); setClientes(c); setVendedores(v)
    } catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }

  function openNew() {
    setForm({ ...VACIA, color: COLORES[rutas.length % COLORES.length] })
    setClientesSel([]); setEditingId(null); setPanel(true)
  }
  function openEdit(r) {
    setForm({
      nombre: r.nombre, vendedor_id: r.vendedor?.id ?? '', frecuencia: r.frecuencia ?? '',
      dia_visita: r.dia_visita ?? '', municipios: r.municipios ?? '', color: r.color ?? COLORES[0],
    })
    setClientesSel(r.ruta_clientes.map(rc => rc.cliente_id))
    setEditingId(r.id); setPanel(true)
  }
  function closePanel() { setPanel(false); setEditingId(null); setForm(VACIA); setClientesSel([]); setSearchCliente('') }

  function toggleCliente(id) {
    setClientesSel(s => s.includes(id) ? s.filter(c => c !== id) : [...s, id])
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (!form.nombre.trim()) { setError('Escribe el nombre de la ruta.'); return }
    setSaving(true); setError(null)
    try {
      const body = { ...form, vendedor_id: form.vendedor_id || null, frecuencia: form.frecuencia || null, clientes: clientesSel }
      if (editingId) await api.put(`/rutas/${editingId}`, body)
      else await api.post('/rutas', body)
      closePanel(); fetchData()
    } catch (e) { setError(e.message) }
    finally { setSaving(false) }
  }

  async function handleDelete(id) {
    if (!confirm('¿Dar de baja esta ruta? Los clientes no se borran.')) return
    try { await api.delete(`/rutas/${id}`); fetchData() }
    catch (e) { setError(e.message) }
  }

  const texto = searchCliente.toLowerCase()
  const filteredClientes = clientes.filter(c =>
    c.nombre.toLowerCase().includes(texto) || (c.municipio ?? '').toLowerCase().includes(texto))

  return (
    <div className="flex flex-col h-full bg-[#f7f8fc]">
      <div className="page-header">
        <div>
          <h1 className="page-title">Gestión de Rutas</h1>
          <p className="page-subtitle">{rutas.length} rutas configuradas</p>
        </div>
        <div className="flex items-center gap-2">
          <Link to="/mapa" className="btn-secondary">Ver en el mapa</Link>
          {canEdit && (
            <button onClick={openNew} className="btn-primary flex items-center gap-2">
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4"/></svg>
              Nueva ruta
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="alert-error">
          {error}
          <button onClick={() => setError(null)} className="ml-auto text-red-400">✕</button>
        </div>
      )}

      <div className="flex flex-1 overflow-hidden">
        <div className="flex-1 overflow-auto p-8">
          {loading ? (
            <div className="empty-state"><div className="w-6 h-6 border-2 border-teal-500 border-t-transparent rounded-full animate-spin"/></div>
          ) : rutas.length === 0 ? (
            <div className="empty-state">
              <p className="font-medium text-gray-400">No hay rutas configuradas</p>
              <p className="text-sm text-gray-300 mt-1">Crea la primera usando el botón de arriba</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {rutas.map(ruta => (
                <div key={ruta.id} className="card p-5 flex flex-col border-t-4" style={{ borderTopColor: ruta.color }}>
                  <div className="flex items-start justify-between mb-3">
                    <div>
                      <p className="font-semibold text-gray-900">{ruta.nombre}</p>
                      <p className="text-xs text-gray-400">
                        {[ruta.frecuencia, ruta.dia_visita].filter(Boolean).join(' · ') || 'Sin frecuencia'}
                        {' · '}{ruta.ruta_clientes.length} clientes
                      </p>
                    </div>
                    {canEdit && (
                      <div className="flex gap-1">
                        <button onClick={() => openEdit(ruta)} className="btn-icon" title="Editar ruta">
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"/></svg>
                        </button>
                        <button onClick={() => handleDelete(ruta.id)} className="btn-icon hover:!text-red-500 hover:!bg-red-50" title="Dar de baja">
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
                        </button>
                      </div>
                    )}
                  </div>

                  <p className="text-sm mb-3">
                    <span className="text-gray-400">Vendedor: </span>
                    {ruta.vendedor?.nombre
                      ? <span className="font-medium text-gray-800">{ruta.vendedor.nombre}</span>
                      : <span className="text-amber-600">sin asignar</span>}
                  </p>
                  {ruta.municipios && <p className="text-xs text-gray-500 mb-3">{ruta.municipios}</p>}

                  <div className="flex-1">
                    {ruta.ruta_clientes.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {ruta.ruta_clientes.slice(0, 6).map(rc => (
                          <span key={rc.cliente_id} className="badge-neutral text-xs">{rc.clientes?.nombre}</span>
                        ))}
                        {ruta.ruta_clientes.length > 6 && <span className="badge-neutral text-xs">+{ruta.ruta_clientes.length - 6} más</span>}
                      </div>
                    ) : (
                      <p className="text-sm text-gray-300 italic">Sin clientes asignados</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {panel && canEdit && (
          <div className="panel">
            <div className="panel-header">
              <div>
                <p className="panel-title">{editingId ? 'Editar ruta' : 'Nueva ruta'}</p>
                <p className="text-xs text-gray-400">Vendedor, frecuencia y clientes</p>
              </div>
              <button onClick={closePanel} className="btn-icon" aria-label="Cerrar">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
              </button>
            </div>

            <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
              <div>
                <label className="label" htmlFor="r-nombre">Nombre de la ruta *</label>
                <input id="r-nombre" className="input" value={form.nombre} placeholder="Ej. Ruta Tepic Centro" onChange={e => set('nombre', e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="r-vend">Vendedor habitual</label>
                <select id="r-vend" className="input" value={form.vendedor_id} onChange={e => set('vendedor_id', e.target.value)}>
                  <option value="">Sin asignar</option>
                  {vendedores.map(v => <option key={v.id} value={v.id}>{v.nombre}</option>)}
                </select>
                <p className="text-xs text-gray-400 mt-1">El vendedor ve a los clientes de su ruta. Si se va, asigna la ruta a otro.</p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label" htmlFor="r-frec">Frecuencia</label>
                  <select id="r-frec" className="input" value={form.frecuencia} onChange={e => set('frecuencia', e.target.value)}>
                    <option value="">—</option>
                    {FRECUENCIAS.map(f => <option key={f}>{f}</option>)}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor="r-dia">Día de visita</label>
                  <select id="r-dia" className="input" value={form.dia_visita} onChange={e => set('dia_visita', e.target.value)}>
                    <option value="">—</option>
                    {DIAS.map(d => <option key={d}>{d}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <label className="label" htmlFor="r-mun">Municipios</label>
                <input id="r-mun" className="input" value={form.municipios} placeholder="Ej. Tepic, Xalisco" onChange={e => set('municipios', e.target.value)} />
              </div>
              <div>
                <p className="label">Color en el mapa</p>
                <div className="flex gap-2">
                  {COLORES.map(c => (
                    <button key={c} type="button" onClick={() => set('color', c)} aria-label={`Color ${c}`}
                      className={`w-7 h-7 rounded-full border-2 ${form.color === c ? 'border-gray-900' : 'border-white'} shadow`}
                      style={{ background: c }} />
                  ))}
                </div>
              </div>

              <div className="border-t border-gray-100 pt-4">
                <p className="label">Clientes en la ruta ({clientesSel.length})</p>
                <div className="search-bar mb-2">
                  <input className="bg-transparent outline-none flex-1 text-gray-700 text-sm" placeholder="Filtrar por nombre o municipio…"
                    value={searchCliente} onChange={e => setSearchCliente(e.target.value)} aria-label="Filtrar clientes" />
                </div>
                <div className="border border-gray-200 rounded-lg max-h-56 overflow-y-auto divide-y divide-gray-50">
                  {filteredClientes.map(c => (
                    <label key={c.id} className={`flex items-center gap-3 px-3 py-2.5 cursor-pointer ${clientesSel.includes(c.id) ? 'bg-teal-50' : 'hover:bg-gray-50'}`}>
                      <input type="checkbox" className="accent-teal-600" checked={clientesSel.includes(c.id)} onChange={() => toggleCliente(c.id)} />
                      <span className="text-sm text-gray-800 truncate">{c.nombre}</span>
                      {c.municipio && <span className="text-xs text-gray-400 ml-auto flex-shrink-0">{c.municipio}</span>}
                    </label>
                  ))}
                  {filteredClientes.length === 0 && <p className="text-sm text-gray-400 text-center py-4">Sin resultados</p>}
                </div>
                <p className="text-xs text-gray-400 mt-1">También puedes asignar clientes tocándolos en el Mapa.</p>
              </div>
            </form>

            <div className="px-5 py-4 border-t border-gray-100 flex gap-2">
              <button type="button" onClick={closePanel} className="btn-secondary flex-1">Cancelar</button>
              <button onClick={handleSubmit} disabled={saving} className="btn-primary flex-1">
                {saving ? 'Guardando...' : editingId ? 'Guardar cambios' : 'Crear ruta'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
