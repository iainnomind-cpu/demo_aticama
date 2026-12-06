import { useEffect, useState } from 'react'
import { api } from '../services/apiClient'
import { useAuth } from '../contexts/AuthContext'

// Esquema de mayoreo de la empresa: "desde N cajas en el pedido, X % de descuento".
// Aplica a todos sus productos, salvo los que tengan un precio fijo de mayoreo.
export default function EsquemaMayoreo({ onCerrar }) {
  const { perfil, empresaActiva } = useAuth()
  const empresas = perfil?.empresas ?? []
  const empresa = empresas.length === 1 ? empresas[0] : empresas.find(e => e.id === empresaActiva)

  const [filas, setFilas] = useState([])
  const [cargando, setCargando] = useState(true)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState(null)
  const [ok, setOk] = useState(false)

  useEffect(() => {
    if (!empresa) { setCargando(false); return }
    api.get('/productos/escalas')
      .then(e => setFilas(e.filter(x => x.empresa_id === empresa.id).map(x => ({ cajas_minimas: x.cajas_minimas, descuento_pct: Number(x.descuento_pct) }))))
      .catch(e => setError(e.message))
      .finally(() => setCargando(false))
  }, [empresa?.id])

  function cambiar(i, campo, valor) {
    setOk(false)
    setFilas(f => f.map((x, j) => j === i ? { ...x, [campo]: valor } : x))
  }

  async function guardar(e) {
    e.preventDefault()
    setGuardando(true); setError(null); setOk(false)
    try {
      const r = await api.put('/productos/escalas', { escalas: filas })
      setFilas(r.map(x => ({ cajas_minimas: x.cajas_minimas, descuento_pct: Number(x.descuento_pct) })))
      setOk(true)
    } catch (err) { setError(err.message) }
    finally { setGuardando(false) }
  }

  return (
    <div className="bg-white border-b border-gray-100 px-8 py-5">
      <div className="flex items-start justify-between gap-4 mb-3">
        <div>
          <p className="text-sm font-semibold text-gray-900">Esquema de mayoreo{empresa ? ` · ${empresa.nombre}` : ''}</p>
          <p className="text-xs text-gray-400 max-w-xl">
            Se cuentan las cajas de todo el pedido. El descuento es sobre el precio de menudeo.
            Un producto con precio fijo de mayoreo usa ese precio en lugar del esquema; al cliente distribuidor se le cobra su precio.
          </p>
        </div>
        <button type="button" onClick={onCerrar} className="btn-icon" aria-label="Cerrar esquema de mayoreo">✕</button>
      </div>

      {!empresa ? (
        <p className="text-sm text-amber-700 bg-amber-50 rounded-lg px-3 py-2">Elige la empresa en el menú para configurar su mayoreo.</p>
      ) : cargando ? (
        <p className="text-sm text-gray-400">Cargando…</p>
      ) : (
        <form onSubmit={guardar} className="space-y-2 max-w-md">
          {filas.length === 0 && <p className="text-sm text-gray-400">Sin mayoreo general: solo aplica el precio fijo de cada producto.</p>}
          {filas.map((f, i) => (
            <div key={i} className="flex items-center gap-2 text-sm">
              <span className="text-gray-500">Desde</span>
              <input type="number" min="1" step="1" required className="input-sm w-20 text-right" aria-label={`Cajas mínimas escala ${i + 1}`}
                value={f.cajas_minimas} onChange={e => cambiar(i, 'cajas_minimas', parseInt(e.target.value) || '')} />
              <span className="text-gray-500">cajas →</span>
              <input type="number" min="0.5" max="99" step="0.5" required className="input-sm w-20 text-right" aria-label={`Descuento escala ${i + 1}`}
                value={f.descuento_pct} onChange={e => cambiar(i, 'descuento_pct', parseFloat(e.target.value) || '')} />
              <span className="text-gray-500">% menos</span>
              <button type="button" onClick={() => { setOk(false); setFilas(filas.filter((_, j) => j !== i)) }} className="ml-auto text-xs text-red-500">Quitar</button>
            </div>
          ))}
          <div className="flex items-center gap-3 pt-2">
            <button type="button" onClick={() => { setOk(false); setFilas([...filas, { cajas_minimas: (filas.at(-1)?.cajas_minimas ?? 0) + 10, descuento_pct: (filas.at(-1)?.descuento_pct ?? 0) + 5 }]) }}
              className="btn-secondary text-xs">+ Agregar escala</button>
            <button type="submit" disabled={guardando} className="btn-primary text-xs">{guardando ? 'Guardando…' : 'Guardar esquema'}</button>
            {ok && <span className="text-xs text-emerald-600">Guardado</span>}
          </div>
          {error && <p className="text-xs text-red-600">{error}</p>}
        </form>
      )}
    </div>
  )
}
