import { useState, useEffect } from 'react'
import { api } from '../services/apiClient'

const TABLAS = {
  recetas:          'Receta',
  receta_insumos:   'Ingrediente de receta',
  insumos:          'Insumo',
  productos:        'Producto',
  producto_precios: 'Precio',
  marcas:           'Marca',
  clientes:         'Cliente',
  perfiles:         'Usuario',
  perfil_empresas:  'Empresa de usuario',
}

const ACCION_BADGE = {
  ALTA:   'badge-success',
  CAMBIO: 'badge-blue',
  BAJA:   'badge-danger',
}

// Campos internos que no aportan al leer un cambio
const OCULTOS = ['id', 'created_at', 'empresa_id', 'creado_por']

function camposCambiados(antes, despues) {
  if (!antes || !despues) return []
  return Object.keys(despues)
    .filter(k => !OCULTOS.includes(k) && JSON.stringify(antes[k]) !== JSON.stringify(despues[k]))
    .map(k => ({ campo: k.replace(/_/g, ' '), antes: antes[k], despues: despues[k] }))
}

function valor(v) {
  if (v === null || v === undefined || v === '') return '—'
  if (typeof v === 'boolean') return v ? 'sí' : 'no'
  return String(v)
}

export default function BitacoraPage() {
  const [registros, setRegistros] = useState([])
  const [tabla, setTabla] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  useEffect(() => { fetchData() }, [tabla])

  async function fetchData() {
    setLoading(true); setError(null)
    try { setRegistros(await api.get(`/empresas/bitacora${tabla ? `?tabla=${tabla}` : ''}`)) }
    catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }

  return (
    <div className="flex flex-col h-full bg-[#f7f8fc]">
      <div className="page-header">
        <div>
          <h1 className="page-title">Bitácora de cambios</h1>
          <p className="page-subtitle">Quién cambió qué y cuándo · últimos 200 movimientos</p>
        </div>
        <select className="input max-w-[14rem]" value={tabla} onChange={e => setTabla(e.target.value)} aria-label="Filtrar por tipo">
          <option value="">Todo</option>
          {Object.entries(TABLAS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>

      {error && (
        <div className="alert-error">
          {error}
          <button onClick={() => setError(null)} className="ml-auto text-red-400 hover:text-red-600">✕</button>
        </div>
      )}

      <div className="flex-1 overflow-auto p-8">
        <div className="card overflow-hidden">
          {loading ? (
            <div className="empty-state"><div className="w-6 h-6 border-2 border-teal-500 border-t-transparent rounded-full animate-spin"/></div>
          ) : (
            <table className="min-w-full">
              <thead>
                <tr>
                  <th className="th">Fecha</th>
                  <th className="th">Quién</th>
                  <th className="th">Qué</th>
                  <th className="th">Detalle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {registros.map(r => {
                  const fila = r.despues ?? r.antes ?? {}
                  const cambios = camposCambiados(r.antes, r.despues)
                  return (
                    <tr key={r.id} className="tr-hover align-top">
                      <td className="td text-gray-500 whitespace-nowrap text-sm">
                        {new Date(r.created_at).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })}
                      </td>
                      <td className="td text-sm font-medium text-gray-800">{r.usuario}</td>
                      <td className="td">
                        <span className={`${ACCION_BADGE[r.accion]} mr-2`}>{r.accion.toLowerCase()}</span>
                        <span className="text-sm text-gray-700">{TABLAS[r.tabla] ?? r.tabla}</span>
                        {fila.nombre && <span className="text-sm font-semibold text-gray-900"> · {fila.nombre}</span>}
                      </td>
                      <td className="td text-xs text-gray-500">
                        {r.accion === 'CAMBIO' && cambios.length > 0
                          ? cambios.map(c => (
                              <p key={c.campo}>
                                <span className="font-medium text-gray-600">{c.campo}:</span> {valor(c.antes)} → <span className="text-gray-800">{valor(c.despues)}</span>
                              </p>
                            ))
                          : '—'}
                      </td>
                    </tr>
                  )
                })}
                {registros.length === 0 && (
                  <tr><td colSpan={4} className="py-16 text-center text-gray-400 text-sm">Todavía no hay cambios registrados.</td></tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  )
}
