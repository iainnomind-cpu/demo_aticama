import { useState, useEffect } from 'react'
import { api } from '../services/apiClient'
import { useAuth } from '../contexts/AuthContext'
import { ROL_BADGE } from '../components/AppLayout'

const ROLES = [
  { value: 'dueno',          desc: 'Todo lo de su empresa, incluidas las recetas.' },
  { value: 'administracion', desc: 'Insumos, productos, precios y cortes. No ve recetas.' },
  { value: 'operacion',      desc: 'Rutas, clientes y entregas de las dos empresas.' },
  { value: 'produccion',     desc: 'Consulta insumos y producción. No ve recetas.' },
  { value: 'vendedor',       desc: 'Solo sus entregas y ventas.' },
]
// Estos roles trabajan para las dos empresas
const ROLES_COMPARTIDOS = ['operacion', 'vendedor']

const EMPTY = { nombre: '', email: '', password: '', rol: 'vendedor', empresas: [], activo: true }

export default function UsuariosPage() {
  const { perfil } = useAuth()

  const [usuarios, setUsuarios] = useState([])
  const [empresas, setEmpresas] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [aviso, setAviso] = useState(null)
  const [search, setSearch] = useState('')
  const [panel, setPanel] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const [editingId, setEditingId] = useState(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => { fetchData() }, [])

  async function fetchData() {
    setLoading(true); setError(null)
    try {
      const [u, e] = await Promise.all([api.get('/usuarios'), api.get('/empresas')])
      setUsuarios(u); setEmpresas(e)
    } catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }

  // Empresas que se pueden marcar para un rol
  function empresasPermitidas(rol) {
    return ROLES_COMPARTIDOS.includes(rol) ? empresas : empresas.filter(e => e.mia)
  }

  function empresasPorDefecto(rol) {
    return empresasPermitidas(rol).map(e => e.id)
  }

  function openNew() {
    setForm({ ...EMPTY, empresas: empresasPorDefecto(EMPTY.rol) })
    setEditingId(null); setPanel(true)
  }
  function openEdit(u) {
    setForm({ nombre: u.nombre, email: u.email ?? '', password: '', rol: u.rol, empresas: u.empresas, activo: u.activo })
    setEditingId(u.id); setPanel(true)
  }
  function closePanel() { setPanel(false); setEditingId(null); setForm(EMPTY) }

  function cambiarRol(rol) {
    const permitidas = empresasPermitidas(rol).map(e => e.id)
    const empresasForm = ROLES_COMPARTIDOS.includes(rol) && !editingId
      ? permitidas
      : form.empresas.filter(id => permitidas.includes(id))
    setForm({ ...form, rol, empresas: empresasForm.length ? empresasForm : permitidas.slice(0, 1) })
  }

  function toggleEmpresa(id) {
    setForm(f => ({
      ...f,
      empresas: f.empresas.includes(id) ? f.empresas.filter(x => x !== id) : [...f.empresas, id],
    }))
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (form.empresas.length === 0) return setError('Elige al menos una empresa.')
    setSaving(true); setError(null); setAviso(null)
    try {
      if (editingId) {
        await api.put(`/usuarios/${editingId}`, form)
        setAviso(`Se guardaron los cambios de ${form.nombre}.`)
      } else {
        await api.post('/usuarios', form)
        setAviso(`${form.nombre} ya puede entrar con ${form.email} y la contraseña temporal que le diste.`)
      }
      closePanel(); fetchData()
    } catch (e) { setError(e.message) }
    finally { setSaving(false) }
  }

  async function cambiarEstado(u, activo) {
    const pregunta = activo
      ? `¿Reactivar a ${u.nombre}? Podrá volver a entrar al sistema.`
      : `¿Dar de baja a ${u.nombre}? Ya no podrá entrar al sistema. Sus clientes, ventas y rutas se quedan en la empresa.`
    if (!confirm(pregunta)) return
    setError(null); setAviso(null)
    try {
      await api.put(`/usuarios/${u.id}`, { nombre: u.nombre, rol: u.rol, empresas: u.empresas, activo })
      setAviso(activo ? `${u.nombre} fue reactivado.` : `${u.nombre} fue dado de baja.`)
      fetchData()
    } catch (e) { setError(e.message) }
  }

  const nombreEmpresa = id => empresas.find(e => e.id === id)?.nombre ?? '—'
  const filtered = usuarios.filter(u =>
    u.nombre.toLowerCase().includes(search.toLowerCase()) ||
    (u.email || '').toLowerCase().includes(search.toLowerCase())
  )
  const activos = usuarios.filter(u => u.activo).length

  return (
    <div className="flex flex-col h-full bg-[#f7f8fc]">
      <div className="page-header">
        <div>
          <h1 className="page-title">Usuarios</h1>
          <p className="page-subtitle">{activos} activos · {usuarios.length - activos} dados de baja</p>
        </div>
        <button onClick={openNew} className="btn-primary flex items-center gap-2">
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
          Nuevo usuario
        </button>
      </div>

      {error && (
        <div className="alert-error">
          <svg className="w-4 h-4 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
          {error}
          <button onClick={() => setError(null)} className="ml-auto text-red-400 hover:text-red-600">✕</button>
        </div>
      )}
      {aviso && (
        <div className="mx-8 mt-4 flex items-center gap-2 bg-emerald-50 border border-emerald-100 text-emerald-700 text-sm rounded-lg px-4 py-3">
          {aviso}
          <button onClick={() => setAviso(null)} className="ml-auto text-emerald-400 hover:text-emerald-600">✕</button>
        </div>
      )}

      <div className="flex flex-1 overflow-hidden">
        <div className="flex-1 overflow-auto p-8">
          <div className="search-bar mb-4 max-w-xs">
            <svg className="w-4 h-4 text-gray-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><circle cx="11" cy="11" r="8"/><path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35"/></svg>
            <input className="bg-transparent outline-none flex-1 text-gray-700 text-sm" placeholder="Buscar por nombre o correo..."
              value={search} onChange={e => setSearch(e.target.value)} />
          </div>

          <div className="card overflow-hidden">
            {loading ? (
              <div className="empty-state"><div className="w-6 h-6 border-2 border-teal-500 border-t-transparent rounded-full animate-spin"/></div>
            ) : (
              <table className="min-w-full">
                <thead>
                  <tr>
                    <th className="th">Usuario</th>
                    <th className="th">Rol</th>
                    <th className="th">Empresas</th>
                    <th className="th">Estado</th>
                    <th className="th text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {filtered.map(u => {
                    const badge = ROL_BADGE[u.rol] ?? { label: u.rol, color: 'bg-gray-500' }
                    const soyYo = u.id === perfil?.id
                    return (
                      <tr key={u.id} className={`tr-hover ${u.activo ? '' : 'opacity-60'}`}>
                        <td className="td">
                          <p className="font-semibold text-gray-900">{u.nombre}{soyYo && <span className="text-gray-400 font-normal"> (tú)</span>}</p>
                          <p className="text-xs text-gray-400">{u.email ?? '—'}</p>
                        </td>
                        <td className="td">
                          <span className={`inline-block text-[10px] font-bold text-white px-2 py-0.5 rounded ${badge.color}`}>{badge.label}</span>
                        </td>
                        <td className="td text-gray-600 text-sm">{u.empresas.map(nombreEmpresa).join(' · ')}</td>
                        <td className="td">
                          {u.activo
                            ? <span className="badge-success">Activo</span>
                            : <span className="badge-neutral">Dado de baja</span>}
                        </td>
                        <td className="td text-right space-x-1 whitespace-nowrap">
                          <button onClick={() => openEdit(u)} className="btn-icon" title="Editar">
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"/></svg>
                          </button>
                          {!soyYo && (u.activo
                            ? <button onClick={() => cambiarEstado(u, false)} className="text-xs font-semibold text-red-500 hover:text-red-700 px-2 py-1">Dar de baja</button>
                            : <button onClick={() => cambiarEstado(u, true)} className="text-xs font-semibold text-teal-600 hover:text-teal-800 px-2 py-1">Reactivar</button>)}
                        </td>
                      </tr>
                    )
                  })}
                  {filtered.length === 0 && (
                    <tr><td colSpan={5} className="py-16 text-center text-gray-400 text-sm">
                      {search ? 'Sin resultados para tu búsqueda.' : 'No hay usuarios registrados aún.'}
                    </td></tr>
                  )}
                </tbody>
              </table>
            )}
          </div>

          <p className="text-xs text-gray-400 mt-4 max-w-xl">
            Usa correos de la empresa por puesto (por ejemplo, vendedor1.aticama@…), no personales.
            Así, si alguien se va, la cuenta y su información se quedan con la empresa.
          </p>
        </div>

        {panel && (
          <div className="panel">
            <div className="panel-header">
              <div>
                <p className="panel-title">{editingId ? 'Editar usuario' : 'Nuevo usuario'}</p>
                <p className="text-xs text-gray-400">{editingId ? form.email : 'Recibirá acceso con una contraseña temporal'}</p>
              </div>
              <button onClick={closePanel} className="btn-icon">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
              </button>
            </div>

            <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
              <div>
                <label className="label" htmlFor="u-nombre">Nombre o puesto *</label>
                <input id="u-nombre" className="input" required value={form.nombre} placeholder="Ej. Vendedor Ruta Norte"
                  onChange={e => setForm({ ...form, nombre: e.target.value })} />
              </div>
              {!editingId && (
                <div>
                  <label className="label" htmlFor="u-email">Correo institucional *</label>
                  <input id="u-email" className="input" type="email" required value={form.email} placeholder="vendedor1.aticama@gmail.com"
                    onChange={e => setForm({ ...form, email: e.target.value })} />
                </div>
              )}
              <div>
                <label className="label" htmlFor="u-pass">{editingId ? 'Nueva contraseña' : 'Contraseña temporal *'}</label>
                <input id="u-pass" className="input" type="text" required={!editingId} minLength={8} value={form.password}
                  placeholder={editingId ? 'Déjala vacía para no cambiarla' : 'Mínimo 8 caracteres'}
                  onChange={e => setForm({ ...form, password: e.target.value })} />
              </div>

              <div className="border-t border-gray-100 pt-4">
                <p className="label mb-2">Rol *</p>
                <div className="space-y-2">
                  {ROLES.map(r => (
                    <label key={r.value} className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${form.rol === r.value ? 'border-teal-400 bg-teal-50/50' : 'border-gray-100 hover:border-gray-200'}`}>
                      <input type="radio" name="rol" className="mt-0.5 accent-teal-600" checked={form.rol === r.value}
                        disabled={editingId === perfil?.id}
                        onChange={() => cambiarRol(r.value)} />
                      <span>
                        <span className="block text-sm font-semibold text-gray-800">{ROL_BADGE[r.value].label}</span>
                        <span className="block text-xs text-gray-500">{r.desc}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="border-t border-gray-100 pt-4">
                <p className="label mb-2">Empresas *</p>
                <div className="flex flex-wrap gap-2">
                  {empresasPermitidas(form.rol).map(e => (
                    <label key={e.id} className={`flex items-center gap-2 px-3 py-2 rounded-lg border cursor-pointer text-sm ${form.empresas.includes(e.id) ? 'border-teal-400 bg-teal-50/50 text-teal-800' : 'border-gray-200 text-gray-600'}`}>
                      <input type="checkbox" className="accent-teal-600" checked={form.empresas.includes(e.id)}
                        onChange={() => toggleEmpresa(e.id)} />
                      {e.nombre}
                    </label>
                  ))}
                </div>
                <p className="text-xs text-gray-400 mt-2">
                  {ROLES_COMPARTIDOS.includes(form.rol)
                    ? 'Operación y vendedores trabajan para las dos empresas.'
                    : 'Este rol ve información privada, por eso solo puede ser de tus empresas.'}
                </p>
              </div>
            </form>

            <div className="px-5 py-4 border-t border-gray-100 flex gap-2">
              <button type="button" onClick={closePanel} className="btn-secondary flex-1">Cancelar</button>
              <button onClick={handleSubmit} disabled={saving} className="btn-primary flex-1">
                {saving ? 'Guardando...' : editingId ? 'Guardar cambios' : 'Crear usuario'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
