import { useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { enviarOGuardar } from '../../services/colaOffline'
import { dinero, clientesDeRuta, nombreEmpresa } from './comun'

// Cobro en ruta de saldos a crédito. El dinero entra al corte de la empresa.
export default function CobroRuta({ entrega, onListo }) {
  const { perfil } = useAuth()
  const conSaldo = clientesDeRuta(entrega).flatMap(c =>
    Object.entries(entrega.saldos?.[c.id] ?? {})
      .filter(([, s]) => s.saldo > 0)
      .map(([empresa_id, s]) => ({ cliente: c, empresa_id, ...s })))

  const [sel, setSel] = useState(null)
  const [monto, setMonto] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [mensaje, setMensaje] = useState(null)

  async function cobrar(e) {
    e.preventDefault()
    const m = Number(monto)
    if (!sel || !(m > 0) || m > sel.saldo) return
    setEnviando(true); setMensaje(null)
    try {
      const r = await enviarOGuardar({
        ruta: `/entregas/${entrega.id}/abonos`,
        entregaId: entrega.id,
        descripcion: `Cobro a ${sel.cliente.nombre} · ${dinero(m)}`,
        cuerpo: { pedido_id: crypto.randomUUID(), cliente_id: sel.cliente.id, empresa_id: sel.empresa_id, monto: m },
      })
      setMensaje({ tipo: 'ok', texto: r.enviado ? `Cobro registrado: ${dinero(m)}` : `Sin señal: el cobro de ${dinero(m)} quedó guardado y se enviará solo.` })
      setSel(null); setMonto('')
      onListo?.()
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err.message })
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div className="space-y-4">
      {mensaje && (
        <div role="status" className={`text-sm rounded-lg px-4 py-3 ${mensaje.tipo === 'ok' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-red-50 text-red-700 border border-red-200'}`}>{mensaje.texto}</div>
      )}
      <div className="card overflow-hidden">
        <p className="px-4 pt-4 text-xs font-semibold text-gray-400 uppercase tracking-wide">Clientes de la ruta que deben</p>
        {conSaldo.length === 0 ? (
          <p className="px-4 py-8 text-sm text-gray-400 text-center">Nadie de esta ruta tiene saldo pendiente.</p>
        ) : (
          <ul className="divide-y divide-gray-50 mt-2">
            {conSaldo.map(s => {
              const activo = sel?.cliente.id === s.cliente.id && sel?.empresa_id === s.empresa_id
              return (
                <li key={`${s.cliente.id}-${s.empresa_id}`}>
                  <button type="button" onClick={() => { setSel(s); setMonto(String(s.saldo)) }}
                    className={`w-full text-left px-4 py-3 flex items-center justify-between gap-3 ${activo ? 'bg-teal-50' : 'hover:bg-gray-50'}`}>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-gray-900 truncate">{s.cliente.nombre}</span>
                      <span className="block text-xs text-gray-400">{nombreEmpresa(perfil, s.empresa_id)}</span>
                    </span>
                    <span className="text-right">
                      <span className="block text-sm font-semibold text-gray-900">{dinero(s.saldo)}</span>
                      {s.vencido > 0 && <span className="block text-xs text-red-600">{dinero(s.vencido)} vencido</span>}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {sel && (
        <form onSubmit={cobrar} className="card p-4 space-y-3">
          <p className="text-sm text-gray-700">Cobro a <strong>{sel.cliente.nombre}</strong> para {nombreEmpresa(perfil, sel.empresa_id)}</p>
          <div>
            <label className="label" htmlFor="monto-cobro">Monto recibido (máximo {dinero(sel.saldo)})</label>
            <input id="monto-cobro" className="input" type="number" inputMode="decimal" step="0.01" min="0.01" max={sel.saldo} required
              value={monto} onChange={e => setMonto(e.target.value)} />
          </div>
          <button type="submit" disabled={enviando || !(Number(monto) > 0) || Number(monto) > sel.saldo} className="btn-primary w-full py-3">
            {enviando ? 'Registrando…' : `Registrar cobro ${dinero(monto)}`}
          </button>
        </form>
      )}
    </div>
  )
}
