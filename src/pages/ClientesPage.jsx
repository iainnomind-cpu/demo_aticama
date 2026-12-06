import { useState, useEffect } from 'react'
import { api } from '../services/apiClient'
import { useAuth } from '../contexts/AuthContext'
import AltaClienteRapida from '../components/AltaClienteRapida'
import ImportarClientes from '../components/ImportarClientes'

const EMPTY = {
  nombre: '', nombre_contacto: '', direccion: '', municipio: '', telefono: '', whatsapp: '', notas: '',
  requiere_factura: false, rfc: '', razon_social: '', compartido: false,
  tipo_cliente: 'tienda', cliente_padre_id: '', dias_credito: 0, limite_credito: '',
}

export default function ClientesPage() {
  const { perfil, tieneRol, empresaActiva } = useAuth()
  const canEdit = tieneRol('dueno', 'administracion', 'operacion')
  // El vendedor también da de alta clientes en campo
  const canCreate = canEdit || tieneRol('vendedor')
  const canImport = tieneRol('dueno', 'operacion')
  // El crédito lo autorizan el dueño o administración
  const canCredito = tieneRol('dueno', 'administracion')
  const [alta, setAlta] = useState(false)
  const [importar, setImportar] = useState(false)
  const empresas = perfil?.empresas ?? []
  // Quien está en las dos empresas y no eligió una, da de alta clientes compartidos
  const sinEmpresaElegida = empresas.length > 1 && !empresaActiva
  const nombreEmpresaActiva = empresas.find(e => e.id === empresaActiva)?.nombre ?? empresas[0]?.nombre

  const [clientes, setClientes] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [search, setSearch] = useState('')
  const [panel, setPanel] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const [editingId, setEditingId] = useState(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => { fetchData() }, [])

  async function fetchData() {
    setLoading(true); setError(null)
    try { setClientes(await api.get('/clientes')) }
    catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }

  function openNew() { setPanel(false); setAlta(true) }
  function openEdit(c) {
    setForm({ nombre: c.nombre, nombre_contacto: c.nombre_contacto||'', direccion: c.direccion||'', municipio: c.municipio||'',
              telefono: c.telefono||'', whatsapp: c.whatsapp||'', notas: c.notas||'',
              requiere_factura: c.requiere_factura, rfc: c.rfc||'', razon_social: c.razon_social||'',
              compartido: !c.empresa_id, tipo_cliente: c.tipo_cliente || 'tienda', cliente_padre_id: c.cliente_padre_id || '',
              dias_credito: c.dias_credito ?? 0, limite_credito: c.limite_credito ?? '' })
    setAlta(false); setEditingId(c.id); setPanel(true)
  }
  function closePanel() { setPanel(false); setEditingId(null); setForm(EMPTY) }

  async function handleSubmit(e) {
    e.preventDefault()
    if (form.requiere_factura && (!form.rfc || !form.razon_social)) {
      return setError('Si requiere factura, RFC y Razón Social son obligatorios.')
    }
    if (!form.compartido && sinEmpresaElegida) {
      return setError('Para que el cliente sea de una sola empresa, elígela primero en el menú de la izquierda.')
    }
    setSaving(true); setError(null)
    try {
      const { dias_credito, limite_credito, ...datos } = form
      const body = canCredito ? { ...datos, dias_credito: Number(dias_credito) || 0, limite_credito } : datos
      editingId ? await api.put(`/clientes/${editingId}`, body) : await api.post('/clientes', body)
      closePanel(); fetchData()
    } catch (e) { setError(e.message) }
    finally { setSaving(false) }
  }

  async function handleDelete(id) {
    if (!confirm('¿Dar de baja este cliente?')) return
    try { await api.delete(`/clientes/${id}`); fetchData() }
    catch (e) { setError(e.message) }
  }

  const texto = search.toLowerCase()
  const filtered = clientes.filter(c =>
    c.nombre.toLowerCase().includes(texto) ||
    (c.telefono || '').includes(search) ||
    (c.municipio || '').toLowerCase().includes(texto)
  )
  const sinUbicacion = clientes.filter(c => c.latitud == null).length

  return (
    <div className="flex flex-col h-full bg-[#f7f8fc]">
      {/* Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Directorio de Clientes</h1>
          <p className="page-subtitle">
            {clientes.length} clientes registrados{sinUbicacion > 0 && ` · ${sinUbicacion} sin ubicación`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canImport && (
            <button onClick={() => setImportar(true)} className="btn-secondary flex items-center gap-2">
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"/></svg>
              Importar Excel
            </button>
          )}
          {canCreate && (
            <button onClick={openNew} className="btn-primary flex items-center gap-2">
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
              </svg>
              Nuevo cliente
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="alert-error">
          <svg className="w-4 h-4 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
          {error}
          <button onClick={() => setError(null)} className="ml-auto text-red-400 hover:text-red-600">✕</button>
        </div>
      )}

      {/* Body */}
      <div className="flex flex-1 overflow-hidden">
        {/* Table area */}
        <div className="flex-1 overflow-auto p-8">
          {/* Search */}
          <div className="search-bar mb-4 max-w-xs">
            <svg className="w-4 h-4 text-gray-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><circle cx="11" cy="11" r="8"/><path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35"/></svg>
            <input
              className="bg-transparent outline-none flex-1 text-gray-700 text-sm"
              placeholder="Buscar cliente..."
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>

          <div className="card overflow-hidden">
            {loading ? (
              <div className="empty-state"><div className="w-6 h-6 border-2 border-teal-500 border-t-transparent rounded-full animate-spin"/></div>
            ) : (
              <table className="min-w-full">
                <thead>
                  <tr>
                    <th className="th">Cliente</th>
                    <th className="th">Contacto</th>
                    <th className="th">Dirección</th>
                    <th className="th">Ruta</th>
                    <th className="th">Facturación</th>
                    <th className="th">Empresa</th>
                    {canEdit && <th className="th text-right">Acciones</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {filtered.map(c => (
                    <tr key={c.id} className="tr-hover">
                      <td className="td">
                        <p className="font-semibold text-gray-900">{c.nombre}</p>
                        <div className="flex flex-wrap gap-1 mt-0.5">
                          {c.tipo_cliente === 'distribuidor' && <span className="text-[11px] text-violet-700">Distribuidor</span>}
                          {c.cliente_padre_id && <span className="text-[11px] text-gray-400">Sucursal de {clientes.find(x => x.id === c.cliente_padre_id)?.nombre ?? '—'}</span>}
                          {c.dias_credito > 0 && <span className="text-[11px] text-sky-700">Crédito {c.dias_credito} días{c.limite_credito != null ? ` · hasta ${Number(c.limite_credito).toLocaleString('es-MX')}` : ''}</span>}
                        </div>
                      </td>
                      <td className="td text-gray-500">
                        {c.telefono || <span className="text-gray-300 italic">Sin teléfono</span>}
                        {c.nombre_contacto && <p className="text-xs text-gray-400">{c.nombre_contacto}</p>}
                      </td>
                      <td className="td text-gray-500 max-w-xs">
                        <p className="truncate">{c.direccion || <span className="text-gray-300 italic">—</span>}</p>
                        <p className="text-xs">
                          {c.municipio && <span className="text-gray-400">{c.municipio} · </span>}
                          {c.latitud != null
                            ? <span className="text-teal-600">Con ubicación</span>
                            : <span className="text-amber-600">Sin ubicación</span>}
                        </p>
                      </td>
                      <td className="td">
                        <div className="flex flex-wrap gap-1">
                          {(c.rutas ?? []).map(r => (
                            <span key={r.id} className="inline-flex items-center gap-1 text-xs text-gray-600">
                              <span className="w-2 h-2 rounded-full" style={{ background: r.color }} />{r.nombre}
                            </span>
                          ))}
                          {!c.rutas?.length && <span className="text-xs text-gray-300 italic">Sin ruta</span>}
                        </div>
                      </td>
                      <td className="td">
                        {c.requiere_factura
                          ? <span className="badge-blue">🧾 {c.rfc}</span>
                          : <span className="badge-neutral">Sin factura</span>}
                      </td>
                      <td className="td">
                        {c.empresa_id
                          ? <span className="badge-neutral">{c.empresas?.nombre}</span>
                          : <span className="badge-blue">Compartido</span>}
                      </td>
                      {canEdit && (
                        <td className="td text-right space-x-1">
                          <button onClick={() => openEdit(c)} className="btn-icon" title="Editar">
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"/></svg>
                          </button>
                          <button onClick={() => handleDelete(c.id)} className="btn-icon hover:!text-red-500 hover:!bg-red-50" title="Dar de baja">
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                  {filtered.length === 0 && (
                    <tr><td colSpan={canEdit ? 7 : 6} className="py-16 text-center text-gray-400 text-sm">
                      {search ? 'Sin resultados para tu búsqueda.' : 'No hay clientes registrados aún.'}
                    </td></tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Slide-in panel */}
        {panel && canEdit && (
          <div className="panel">
            <div className="panel-header">
              <div>
                <p className="panel-title">{editingId ? 'Editar cliente' : 'Nuevo cliente'}</p>
                <p className="text-xs text-gray-400">{editingId ? 'Modifica los datos del registro' : 'Completa los datos del nuevo cliente'}</p>
              </div>
              <button onClick={closePanel} className="btn-icon">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
              </button>
            </div>

            <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
              <div>
                <label className="label">Nombre comercial *</label>
                <input className="input" required value={form.nombre} placeholder="Ej. Marisquería El Mar" onChange={e => setForm({...form, nombre: e.target.value})} />
              </div>
              <div>
                <label className="label">Nombre de contacto</label>
                <input className="input" value={form.nombre_contacto} onChange={e => setForm({...form, nombre_contacto: e.target.value})} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">Teléfono</label>
                  <input className="input" value={form.telefono} placeholder="311 123 4567" onChange={e => setForm({...form, telefono: e.target.value})} />
                </div>
                <div>
                  <label className="label">WhatsApp</label>
                  <input className="input" value={form.whatsapp} onChange={e => setForm({...form, whatsapp: e.target.value})} />
                </div>
              </div>
              <div>
                <label className="label">Dirección</label>
                <input className="input" value={form.direccion} placeholder="Calle, número, colonia" onChange={e => setForm({...form, direccion: e.target.value})} />
              </div>
              <div>
                <label className="label">Municipio</label>
                <input className="input" value={form.municipio} onChange={e => setForm({...form, municipio: e.target.value})} />
              </div>
              <div>
                <label className="label">Notas</label>
                <textarea className="input" rows={2} value={form.notas} onChange={e => setForm({...form, notas: e.target.value})} />
              </div>
              <p className="text-xs text-gray-400">La ubicación y la foto se corrigen desde el Mapa.</p>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label" htmlFor="cli-tipo">Tipo de cliente</label>
                  <select id="cli-tipo" className="input" value={form.tipo_cliente} onChange={e => setForm({...form, tipo_cliente: e.target.value})}>
                    <option value="tienda">Tienda</option>
                    <option value="distribuidor">Distribuidor (precio especial)</option>
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor="cli-padre">Sucursal de</label>
                  <select id="cli-padre" className="input" value={form.cliente_padre_id} onChange={e => setForm({...form, cliente_padre_id: e.target.value})}>
                    <option value="">— Es independiente —</option>
                    {clientes.filter(x => x.id !== editingId && !x.cliente_padre_id).map(x => <option key={x.id} value={x.id}>{x.nombre}</option>)}
                  </select>
                </div>
              </div>

              {canCredito && (
                <div className="border-t border-gray-100 pt-4 grid grid-cols-2 gap-3">
                  <div>
                    <label className="label" htmlFor="cli-dias">Días de crédito</label>
                    <input id="cli-dias" className="input" type="number" min="0" max="120" step="1" value={form.dias_credito}
                      onChange={e => setForm({...form, dias_credito: e.target.value})} />
                    <p className="text-xs text-gray-400 mt-1">0 = solo contado</p>
                  </div>
                  <div>
                    <label className="label" htmlFor="cli-limite">Límite de crédito</label>
                    <input id="cli-limite" className="input" type="number" min="0" step="100" placeholder="Sin límite" value={form.limite_credito}
                      disabled={!(Number(form.dias_credito) > 0)} onChange={e => setForm({...form, limite_credito: e.target.value})} />
                    <p className="text-xs text-gray-400 mt-1">Por empresa</p>
                  </div>
                </div>
              )}

              <div className="border-t border-gray-100 pt-4">
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <div className={`w-9 h-5 rounded-full transition-colors ${form.compartido ? 'bg-teal-500' : 'bg-gray-200'} relative`}>
                    <div className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${form.compartido ? 'translate-x-4' : ''}`}/>
                    <input type="checkbox" className="sr-only" checked={form.compartido} onChange={e => setForm({...form, compartido: e.target.checked})} />
                  </div>
                  <span className="text-sm font-medium text-gray-700">Compartido con ambas empresas</span>
                </label>
                <p className="text-xs text-gray-400 mt-1.5 ml-11">
                  {form.compartido
                    ? 'Aticama y Litibú lo ven y le venden.'
                    : sinEmpresaElegida
                      ? 'Elige la empresa en el menú de la izquierda.'
                      : `Solo lo ve ${nombreEmpresaActiva}.`}
                </p>
              </div>

              <div className="border-t border-gray-100 pt-4">
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <div className={`w-9 h-5 rounded-full transition-colors ${form.requiere_factura ? 'bg-teal-500' : 'bg-gray-200'} relative`}>
                    <div className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${form.requiere_factura ? 'translate-x-4' : ''}`}/>
                    <input type="checkbox" className="sr-only" checked={form.requiere_factura} onChange={e => setForm({...form, requiere_factura: e.target.checked})} />
                  </div>
                  <span className="text-sm font-medium text-gray-700">Requiere factura</span>
                </label>
              </div>

              {form.requiere_factura && (
                <div className="bg-blue-50 border border-blue-100 rounded-lg p-4 space-y-3">
                  <div>
                    <label className="label">RFC *</label>
                    <input className="input" required={form.requiere_factura} value={form.rfc} placeholder="XAXX010101000" onChange={e => setForm({...form, rfc: e.target.value.toUpperCase()})} />
                  </div>
                  <div>
                    <label className="label">Razón Social *</label>
                    <input className="input" required={form.requiere_factura} value={form.razon_social} placeholder="Empresa S.A. de C.V." onChange={e => setForm({...form, razon_social: e.target.value})} />
                  </div>
                </div>
              )}
            </form>

            <div className="px-5 py-4 border-t border-gray-100 flex gap-2">
              <button type="button" onClick={closePanel} className="btn-secondary flex-1">Cancelar</button>
              <button onClick={handleSubmit} disabled={saving} className="btn-primary flex-1">
                {saving ? 'Guardando...' : editingId ? 'Guardar cambios' : 'Agregar cliente'}
              </button>
            </div>
          </div>
        )}

        {alta && (
          <AltaClienteRapida
            clientesExistentes={clientes}
            onCerrar={() => setAlta(false)}
            onCreado={() => { setAlta(false); fetchData() }}
          />
        )}
      </div>

      {importar && (
        <ImportarClientes
          onCerrar={() => setImportar(false)}
          onImportado={() => { setImportar(false); fetchData() }}
        />
      )}
    </div>
  )
}
