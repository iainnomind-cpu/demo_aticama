import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { api } from '../services/apiClient'

const CADA_MS = 2 * 60 * 1000 // revisa existencias cada 2 minutos
const VISTAS_KEY = 'alertas_vistas'

const clave = a => `${a.tipo}:${a.id}:${a.agotado || a.caducado || a.vencido ? 0 : 1}`
const urgente = a => a.agotado || a.caducado || (a.tipo === 'pago' && a.dias <= 0)
const cuando = d => d < 0 ? `caducó hace ${-d} ${-d === 1 ? 'día' : 'días'}` : d === 0 ? 'caduca hoy' : `caduca en ${d} ${d === 1 ? 'día' : 'días'}`
// Texto corto de cada alerta para la lista y el aviso
const cuandoPago = d => d < 0 ? `venció hace ${-d} ${-d === 1 ? 'día' : 'días'}` : d === 0 ? 'vence hoy' : `vence en ${d} ${d === 1 ? 'día' : 'días'}`
const pesos = n => '$' + Number(n).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
function resumen(a) {
  if (a.tipo === 'lote') return `lote ${a.lote} ${cuando(a.dias)}`
  if (a.tipo === 'pago') return `pago de ${pesos(a.monto)} ${cuandoPago(a.dias)}`
  return a.agotado ? 'agotado' : `quedan ${fmt(a.stock_actual)} ${a.unidad}`
}

function fmt(n) {
  return Number(n).toLocaleString('es-MX', { maximumFractionDigits: 2 })
}

// Campanita con lo que está por acabarse. Si aparece algo nuevo desde la
// última vez, muestra un aviso emergente para que no pase desapercibido.
export default function CampanaAlertas({ empresaActiva }) {
  const navigate = useNavigate()
  const [alertas, setAlertas] = useState([])
  const [abierta, setAbierta] = useState(false)
  const [aviso, setAviso] = useState(null)
  const caja = useRef(null)

  useEffect(() => {
    let vivo = true
    async function cargar() {
      try {
        const lista = await api.get('/alertas')
        if (!vivo) return
        setAlertas(lista)

        const vistas = new Set(JSON.parse(sessionStorage.getItem(VISTAS_KEY) ?? '[]'))
        const nuevas = lista.filter(a => !vistas.has(clave(a)))
        if (nuevas.length) setAviso(nuevas)
      } catch { /* sin conexión: se reintenta en la siguiente vuelta */ }
    }
    cargar()
    const t = setInterval(cargar, CADA_MS)
    // Al volver a la pestaña se revisa de inmediato
    const alVolver = () => document.visibilityState === 'visible' && cargar()
    document.addEventListener('visibilitychange', alVolver)
    return () => { vivo = false; clearInterval(t); document.removeEventListener('visibilitychange', alVolver) }
  }, [empresaActiva])

  useEffect(() => {
    if (!abierta) return
    const fuera = e => caja.current && !caja.current.contains(e.target) && setAbierta(false)
    const esc = e => e.key === 'Escape' && setAbierta(false)
    document.addEventListener('mousedown', fuera)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', fuera); document.removeEventListener('keydown', esc) }
  }, [abierta])

  function marcarVistas() {
    const vistas = new Set(JSON.parse(sessionStorage.getItem(VISTAS_KEY) ?? '[]'))
    alertas.forEach(a => vistas.add(clave(a)))
    sessionStorage.setItem(VISTAS_KEY, JSON.stringify([...vistas]))
    setAviso(null)
  }

  function ir(a) {
    marcarVistas()
    setAbierta(false)
    navigate({ lote: '/lotes', pago: '/proveedores', insumo: '/insumos' }[a.tipo] ?? '/productos')
  }

  const agotados = alertas.filter(urgente).length

  return (
    <>
      <div ref={caja} className="relative">
        <button
          type="button"
          onClick={() => { setAbierta(v => !v); marcarVistas() }}
          aria-label={alertas.length ? `${alertas.length} avisos de existencias, caducidad y pagos` : 'Sin avisos'}
          aria-expanded={abierta}
          className="relative w-9 h-9 flex items-center justify-center rounded-lg text-white/60 hover:text-white hover:bg-white/5 transition-colors"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6 6 0 10-12 0v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"/>
          </svg>
          {alertas.length > 0 && (
            <span className={`absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold text-white flex items-center justify-center ${agotados ? 'bg-red-500' : 'bg-amber-500'}`}>
              {alertas.length > 99 ? '99+' : alertas.length}
            </span>
          )}
        </button>

        {abierta && (
          <div className="absolute left-0 top-11 z-50 w-80 bg-white rounded-xl shadow-xl border border-gray-100 overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-100">
              <p className="text-sm font-semibold text-gray-900">Avisos</p>
              <p className="text-xs text-gray-400">Existencias en su mínimo, lotes por caducar y pagos por vencer</p>
            </div>
            {alertas.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-gray-400">Todo en orden. Nada en su mínimo, por caducar ni por pagar.</p>
            ) : (
              <ul className="max-h-80 overflow-y-auto divide-y divide-gray-50">
                {alertas.map(a => (
                  <li key={`${a.tipo}-${a.id}`}>
                    <button type="button" onClick={() => ir(a)} className="w-full text-left px-4 py-2.5 hover:bg-gray-50 flex items-start gap-3">
                      <span className={`mt-1.5 w-2 h-2 rounded-full flex-shrink-0 ${urgente(a) ? 'bg-red-500' : 'bg-amber-400'}`} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm text-gray-800 truncate">{a.nombre}</span>
                        <span className="block text-xs text-gray-400">
                          {a.tipo === 'lote' ? `Lote ${a.lote}` : a.tipo === 'pago' ? `Pago a proveedor · compra #${a.folio}` : a.tipo === 'insumo' ? 'Insumo' : 'Producto'}{a.empresa ? ` · ${a.empresa}` : ''}
                        </span>
                      </span>
                      {a.tipo === 'pago' ? (
                        <span className="text-right flex-shrink-0">
                          <span className={`block text-sm font-semibold ${a.dias <= 0 ? 'text-red-600' : 'text-amber-600'}`}>{pesos(a.monto)}</span>
                          <span className="block text-[11px] text-gray-400">{cuandoPago(a.dias)}</span>
                        </span>
                      ) : a.tipo === 'lote' ? (
                        <span className="text-right flex-shrink-0">
                          <span className={`block text-sm font-semibold ${a.caducado ? 'text-red-600' : 'text-amber-600'}`}>
                            {a.caducado ? 'Caducado' : a.dias === 0 ? 'Hoy' : `${a.dias} ${a.dias === 1 ? 'día' : 'días'}`}
                          </span>
                          <span className="block text-[11px] text-gray-400">{fmt(a.cantidad)} {a.unidad}</span>
                        </span>
                      ) : (
                        <span className="text-right flex-shrink-0">
                          <span className={`block text-sm font-semibold ${a.agotado ? 'text-red-600' : 'text-amber-600'}`}>
                            {a.agotado ? 'Agotado' : `${fmt(a.stock_actual)} ${a.unidad}`}
                          </span>
                          <span className="block text-[11px] text-gray-400">mín. {fmt(a.stock_minimo)}</span>
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* Aviso emergente cuando hay algo nuevo por acabarse */}
      {/* En un portal: el menú lateral usa transform y atraparía al aviso fijo */}
      {aviso && !abierta && createPortal(
        <div role="alert" className="fixed bottom-5 left-5 md:left-[16.25rem] z-50 w-80 max-w-[calc(100vw-2.5rem)] bg-white rounded-xl shadow-2xl border border-amber-200 p-4">
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-lg bg-amber-50 flex items-center justify-center flex-shrink-0">
              <svg className="w-4 h-4 text-amber-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/>
              </svg>
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-gray-900">
                {aviso.length === 1 ? 'Hay algo que revisar' : `${aviso.length} cosas por revisar`}
              </p>
              <ul className="mt-1 space-y-0.5">
                {aviso.slice(0, 3).map(a => (
                  <li key={`${a.tipo}-${a.id}`} className="text-xs text-gray-600 truncate">
                    {a.nombre}: {urgente(a) ? <strong className="text-red-600">{resumen(a)}</strong> : resumen(a)}
                  </li>
                ))}
                {aviso.length > 3 && <li className="text-xs text-gray-400">y {aviso.length - 3} más</li>}
              </ul>
              <div className="mt-3 flex gap-2">
                <button type="button" onClick={() => { setAbierta(true); marcarVistas() }} className="btn-primary text-xs px-3 py-1.5">Ver todo</button>
                <button type="button" onClick={marcarVistas} className="btn-secondary text-xs px-3 py-1.5">Entendido</button>
              </div>
            </div>
          </div>
        </div>
      , document.body)}
    </>
  )
}
