import { useEffect, useState } from 'react'
import { api } from '../services/apiClient'
import { useAuth } from '../contexts/AuthContext'
import { dinero } from '../components/entrega/comun'

const fecha = f => f ? new Date(f.length === 10 ? `${f}T12:00:00` : f).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'

export default function CobranzaPage() {
  const { tieneRol } = useAuth()
  const esOficina = tieneRol('dueno', 'administracion', 'operacion')
  const [pestana, setPestana] = useState(esOficina ? 'clientes' : 'faltantes')

  return (
    <div className="flex flex-col h-full bg-[#f7f8fc]">
      <div className="page-header">
        <div>
          <h1 className="page-title">{esOficina ? 'Cobranza' : 'Mis faltantes'}</h1>
          <p className="page-subtitle">{esOficina ? 'Ventas a crédito por cobrar y faltantes de los vendedores' : 'Lo que quedó a tu cargo en los cortes'}</p>
        </div>
      </div>
      {esOficina && (
        <nav className="px-8 pt-4 flex gap-2" aria-label="Secciones de cobranza">
          {[['clientes', 'Clientes con saldo'], ['faltantes', 'Faltantes de vendedores']].map(([k, t]) => (
            <button key={k} type="button" onClick={() => setPestana(k)} aria-current={pestana === k ? 'page' : undefined}
              className={`px-4 py-2 rounded-lg text-sm font-medium ${pestana === k ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}>{t}</button>
          ))}
        </nav>
      )}
      <div className="flex-1 overflow-auto p-8">
        {pestana === 'clientes' ? <Saldos /> : <Faltantes />}
      </div>
    </div>
  )
}

function Saldos() {
  const [filas, setFilas] = useState([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState(null)
  const [sel, setSel] = useState(null) // fila elegida
  const [cuenta, setCuenta] = useState(null)
  const [abono, setAbono] = useState({ monto: '', notas: '' })
  const [guardando, setGuardando] = useState(false)

  async function cargar() {
    setCargando(true)
    try { setFilas(await api.get('/cobranza/saldos')) }
    catch (e) { setError(e.message) }
    finally { setCargando(false) }
  }
  useEffect(() => { cargar() }, [])

  async function abrir(f) {
    setSel(f); setCuenta(null); setAbono({ monto: '', notas: '' }); setError(null)
    try { setCuenta(await api.get(`/cobranza/clientes/${f.cliente_id}`)) }
    catch (e) { setError(e.message) }
  }

  async function registrar(e) {
    e.preventDefault()
    setGuardando(true); setError(null)
    try {
      await api.post('/cobranza/abonos', { cliente_id: sel.cliente_id, empresa_id: sel.empresa_id, monto: Number(abono.monto), notas: abono.notas })
      await cargar()
      const actual = (await api.get('/cobranza/saldos')).find(x => x.cliente_id === sel.cliente_id && x.empresa_id === sel.empresa_id)
      if (actual) abrir(actual); else { setSel(null); setCuenta(null) }
    } catch (err) { setError(err.message) }
    finally { setGuardando(false) }
  }

  const total = filas.reduce((s, f) => s + f.saldo, 0)
  const vencido = filas.reduce((s, f) => s + f.vencido, 0)
  const cuentaSel = cuenta?.cuentas?.find(c => c.empresa_id === sel?.empresa_id)

  return (
    <div className="flex gap-6 items-start">
      <div className="flex-1 min-w-0 space-y-4">
        <div className="grid grid-cols-2 gap-4 max-w-md">
          <div className="card p-4"><p className="text-xs text-gray-400">Por cobrar</p><p className="text-xl font-bold text-gray-900">{dinero(total)}</p></div>
          <div className="card p-4"><p className="text-xs text-gray-400">Vencido</p><p className={`text-xl font-bold ${vencido > 0 ? 'text-red-600' : 'text-gray-900'}`}>{dinero(vencido)}</p></div>
        </div>
        {error && !sel && <div className="alert-error mx-0">{error}</div>}
        <div className="card overflow-hidden">
          <table className="min-w-full">
            <thead><tr>
              <th className="th">Cliente</th><th className="th">Empresa</th><th className="th text-right">Saldo</th>
              <th className="th text-right">Vencido</th><th className="th">Vence primero</th><th className="th">Último pago</th>
            </tr></thead>
            <tbody className="divide-y divide-gray-50">
              {filas.map(f => (
                <tr key={`${f.cliente_id}-${f.empresa_id}`} className={`tr-hover cursor-pointer ${sel?.cliente_id === f.cliente_id && sel?.empresa_id === f.empresa_id ? 'bg-teal-50/50' : ''}`} onClick={() => abrir(f)}>
                  <td className="td"><p className="font-medium text-gray-900">{f.cliente}</p><p className="text-xs text-gray-400">{f.dias_credito} días{f.limite_credito != null ? ` · límite ${dinero(f.limite_credito)}` : ''}</p></td>
                  <td className="td text-gray-500">{f.empresa}</td>
                  <td className="td text-right font-semibold text-gray-900">{dinero(f.saldo)}</td>
                  <td className={`td text-right ${f.vencido > 0 ? 'text-red-600 font-semibold' : 'text-gray-300'}`}>{f.vencido > 0 ? dinero(f.vencido) : '—'}</td>
                  <td className="td text-gray-500">{fecha(f.vence_primero)}</td>
                  <td className="td text-gray-400">{fecha(f.ultimo_abono)}</td>
                </tr>
              ))}
              {!cargando && filas.length === 0 && <tr><td colSpan={6} className="py-16 text-center text-sm text-gray-400">Nadie debe nada. Las ventas a crédito aparecerán aquí.</td></tr>}
              {cargando && <tr><td colSpan={6} className="py-16 text-center text-sm text-gray-400">Cargando…</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {sel && (
        <aside className="w-96 flex-shrink-0 card p-5 space-y-4" aria-label={`Estado de cuenta de ${sel.cliente}`}>
          <div className="flex items-start justify-between">
            <div>
              <p className="font-semibold text-gray-900">{sel.cliente}</p>
              <p className="text-xs text-gray-400">{sel.empresa}{sel.telefono ? ` · ${sel.telefono}` : ''}</p>
            </div>
            <button type="button" onClick={() => setSel(null)} className="btn-icon" aria-label="Cerrar">✕</button>
          </div>
          <div className="flex justify-between text-sm"><span className="text-gray-500">Saldo</span><span className="font-bold text-gray-900">{dinero(cuentaSel?.saldo ?? sel.saldo)}</span></div>
          {!cuenta ? <p className="text-sm text-gray-400">Cargando movimientos…</p> : (
            <ul className="text-sm divide-y divide-gray-50 max-h-72 overflow-y-auto">
              {(cuentaSel?.movimientos ?? []).map((m, i) => (
                <li key={i} className="py-2 flex justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block text-gray-700 truncate">{m.detalle}</span>
                    <span className="block text-xs text-gray-400">{fecha(m.fecha)}{m.vence_en ? ` · vence ${fecha(m.vence_en)}` : ''}{m.cobro ? ` · cobró ${m.cobro}` : ''}</span>
                  </span>
                  <span className={m.tipo === 'abono' ? 'text-emerald-600' : 'text-gray-900'}>{m.tipo === 'abono' ? `−${dinero(m.abono)}` : dinero(m.cargo)}</span>
                </li>
              ))}
            </ul>
          )}
          <form onSubmit={registrar} className="border-t border-gray-100 pt-4 space-y-3">
            <p className="text-sm font-semibold text-gray-800">Registrar pago</p>
            <div>
              <label className="label" htmlFor="abono-monto">Monto</label>
              <input id="abono-monto" className="input" type="number" step="0.01" min="0.01" max={sel.saldo} required value={abono.monto} onChange={e => setAbono({ ...abono, monto: e.target.value })} />
            </div>
            <div>
              <label className="label" htmlFor="abono-notas">Cómo pagó</label>
              <input id="abono-notas" className="input" placeholder="Transferencia, depósito, efectivo en planta…" value={abono.notas} onChange={e => setAbono({ ...abono, notas: e.target.value })} />
            </div>
            {error && <p className="text-xs text-red-600">{error}</p>}
            <button type="submit" disabled={guardando || !(Number(abono.monto) > 0)} className="btn-primary w-full">{guardando ? 'Guardando…' : 'Registrar pago'}</button>
          </form>
        </aside>
      )}
    </div>
  )
}

function Faltantes() {
  const { tieneRol } = useAuth()
  const puedeResolver = tieneRol('dueno', 'administracion')
  const [estado, setEstado] = useState('pendiente')
  const [filas, setFilas] = useState([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState(null)

  async function cargar() {
    setCargando(true)
    try { setFilas(await api.get(`/cobranza/cargos${estado ? `?estado=${estado}` : ''}`)) }
    catch (e) { setError(e.message) }
    finally { setCargando(false) }
  }
  useEffect(() => { cargar() }, [estado])

  async function resolver(c, nuevo) {
    const notas = nuevo === 'condonado' ? prompt('¿Por qué se perdona este faltante?') : prompt('¿Cómo lo pagó? (ej. descuento de nómina)', 'Descuento de nómina')
    if (notas === null) return
    try { await api.put(`/cobranza/cargos/${c.id}`, { estado: nuevo, notas }); cargar() }
    catch (e) { setError(e.message) }
  }

  const total = filas.reduce((s, c) => s + Number(c.monto), 0)
  const porVendedor = Object.values(filas.reduce((acc, c) => {
    const k = c.vendedor_id
    acc[k] ??= { nombre: c.perfiles?.nombre ?? 'Vendedor', total: 0 }
    acc[k].total += Number(c.monto)
    return acc
  }, {}))

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 flex-wrap">
        <select className="input w-44" value={estado} onChange={e => setEstado(e.target.value)} aria-label="Filtrar por estado">
          <option value="pendiente">Pendientes</option>
          <option value="pagado">Pagados</option>
          <option value="condonado">Perdonados</option>
          <option value="">Todos</option>
        </select>
        <span className="text-sm text-gray-500">Total: <strong className="text-gray-900">{dinero(total)}</strong></span>
        {porVendedor.length > 1 && porVendedor.map(v => <span key={v.nombre} className="badge-neutral text-xs">{v.nombre}: {dinero(v.total)}</span>)}
      </div>
      {error && <div className="alert-error mx-0">{error}</div>}
      <div className="card overflow-hidden">
        <table className="min-w-full">
          <thead><tr>
            <th className="th">Fecha</th><th className="th">Vendedor</th><th className="th">Concepto</th><th className="th">Empresa</th>
            <th className="th text-right">Monto</th><th className="th">Estado</th>{puedeResolver && estado === 'pendiente' && <th className="th"></th>}
          </tr></thead>
          <tbody className="divide-y divide-gray-50">
            {filas.map(c => (
              <tr key={c.id} className="tr-hover">
                <td className="td text-xs text-gray-400">{fecha(c.created_at)}<p>{c.entregas?.rutas?.nombre}</p></td>
                <td className="td text-gray-700">{c.perfiles?.nombre}</td>
                <td className="td text-gray-700">{c.concepto}{c.notas ? <p className="text-xs text-gray-400">{c.notas}</p> : null}</td>
                <td className="td text-gray-500">{c.empresas?.nombre}</td>
                <td className="td text-right font-semibold text-gray-900">{dinero(c.monto)}</td>
                <td className="td"><span className={c.estado === 'pendiente' ? 'text-amber-600 text-sm' : c.estado === 'pagado' ? 'text-emerald-600 text-sm' : 'text-gray-400 text-sm'}>{c.estado === 'condonado' ? 'perdonado' : c.estado}</span></td>
                {puedeResolver && estado === 'pendiente' && (
                  <td className="td text-right whitespace-nowrap">
                    <button type="button" onClick={() => resolver(c, 'pagado')} className="text-xs font-medium text-teal-600 mr-3">Pagado</button>
                    <button type="button" onClick={() => resolver(c, 'condonado')} className="text-xs text-gray-400 hover:text-gray-600">Perdonar</button>
                  </td>
                )}
              </tr>
            ))}
            {!cargando && filas.length === 0 && <tr><td colSpan={7} className="py-16 text-center text-sm text-gray-400">Sin faltantes {estado ? `${estado === 'condonado' ? 'perdonados' : estado + 's'}` : ''}.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}
