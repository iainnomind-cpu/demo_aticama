import { useEffect, useState } from 'react'
import { api } from '../services/apiClient'
import { useAuth } from '../contexts/AuthContext'
import { dinero } from '../components/entrega/comun'
import { hoyMX } from '../utils/lotes'

const fecha = f => f ? new Date(f.length === 10 ? `${f}T12:00:00` : f).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
const METODOS = ['Transferencia', 'Efectivo', 'Depósito', 'Cheque']
const vacio = { nombre: '', contacto: '', telefono: '', dias_credito: 0, notas: '' }

export default function ProveedoresPage() {
  const { perfil, empresaActiva } = useAuth()
  const [filas, setFilas] = useState([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState(null)
  const [sel, setSel] = useState(null)        // proveedor con su estado de cuenta
  const [editando, setEditando] = useState(null) // 'nuevo' | proveedor

  async function cargar() {
    setCargando(true)
    try {
      const lista = await api.get('/compras/proveedores')
      setFilas(lista)
      return lista
    } catch (e) { setError(e.message) }
    finally { setCargando(false) }
  }
  useEffect(() => { cargar(); setSel(null) }, [empresaActiva])

  function abrir(p) { setEditando(null); setSel(p) }

  const porPagar = filas.reduce((s, p) => s + p.saldo, 0)
  const vencido = filas.reduce((s, p) => s + p.vencido, 0)
  const variasEmpresas = (perfil?.empresas?.length ?? 0) > 1 && !empresaActiva

  return (
    <div className="flex flex-col h-full bg-[#f7f8fc]">
      <div className="page-header">
        <div>
          <h1 className="page-title">Proveedores</h1>
          <p className="page-subtitle">A quién se le compra y cuánto se le debe</p>
        </div>
        <button type="button" onClick={() => { setSel(null); setEditando('nuevo') }} className="btn-primary">+ Nuevo proveedor</button>
      </div>
      <div className="flex-1 overflow-auto p-8">
        <div className="flex gap-6 items-start">
          <div className="flex-1 min-w-0 space-y-4">
            <div className="grid grid-cols-2 gap-4 max-w-md">
              <div className="card p-4"><p className="text-xs text-gray-400">Por pagar</p><p className="text-xl font-bold text-gray-900">{dinero(porPagar)}</p></div>
              <div className="card p-4"><p className="text-xs text-gray-400">Vencido</p><p className={`text-xl font-bold ${vencido > 0 ? 'text-red-600' : 'text-gray-900'}`}>{dinero(vencido)}</p></div>
            </div>
            {error && <div className="alert-error mx-0">{error}</div>}
            <div className="card overflow-x-auto">
              <table className="min-w-full">
                <thead><tr>
                  <th className="th">Proveedor</th>{variasEmpresas && <th className="th">Empresa</th>}<th className="th text-right">Crédito</th>
                  <th className="th text-right">Se le debe</th><th className="th text-right">Vencido</th><th className="th">Vence primero</th><th className="th">Último pago</th>
                </tr></thead>
                <tbody className="divide-y divide-gray-50">
                  {filas.map(p => (
                    <tr key={p.id} className={`tr-hover cursor-pointer ${sel?.id === p.id ? 'bg-teal-50/50' : ''}`} onClick={() => abrir(p)}>
                      <td className="td">
                        <button type="button" className="font-medium text-gray-900 text-left hover:underline" onClick={e => { e.stopPropagation(); abrir(p) }}>{p.nombre}</button>
                        <p className="text-xs text-gray-400">{[p.contacto, p.telefono].filter(Boolean).join(' · ') || '—'}</p>
                      </td>
                      {variasEmpresas && <td className="td text-gray-500">{p.empresas?.nombre}</td>}
                      <td className="td text-right text-gray-500">{p.dias_credito > 0 ? `${p.dias_credito} días` : 'Contado'}</td>
                      <td className="td text-right font-semibold text-gray-900">{p.saldo > 0 ? dinero(p.saldo) : <span className="text-gray-300 font-normal">—</span>}</td>
                      <td className={`td text-right ${p.vencido > 0 ? 'text-red-600 font-semibold' : 'text-gray-300'}`}>{p.vencido > 0 ? dinero(p.vencido) : '—'}</td>
                      <td className="td text-gray-500">{fecha(p.vence_primero)}</td>
                      <td className="td text-gray-400">{fecha(p.ultimo_pago)}</td>
                    </tr>
                  ))}
                  {!cargando && filas.length === 0 && <tr><td colSpan={7} className="py-16 text-center text-sm text-gray-400">No hay proveedores. Da de alta al primero.</td></tr>}
                  {cargando && filas.length === 0 && <tr><td colSpan={7} className="py-16 text-center text-sm text-gray-400">Cargando…</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          {editando && (
            <FormProveedor
              inicial={editando === 'nuevo' ? null : editando}
              onCerrar={() => setEditando(null)}
              onGuardado={async p => {
                setEditando(null)
                const lista = await cargar()
                const actual = lista?.find(x => x.id === p.id)
                if (actual) setSel(actual)
              }}
              onBaja={async () => { setEditando(null); setSel(null); await cargar() }}
            />
          )}
          {sel && !editando && (
            <EstadoCuenta
              key={sel.id}
              proveedor={sel}
              onCerrar={() => setSel(null)}
              onEditar={() => setEditando(sel)}
              onPago={async () => {
                const lista = await cargar()
                setSel(lista?.find(x => x.id === sel.id) ?? null)
              }}
            />
          )}
        </div>
      </div>
    </div>
  )
}

function FormProveedor({ inicial, onCerrar, onGuardado, onBaja }) {
  const [form, setForm] = useState(inicial ? { ...vacio, ...inicial, contacto: inicial.contacto ?? '', telefono: inicial.telefono ?? '', notas: inicial.notas ?? '' } : vacio)
  const [error, setError] = useState(null)
  const [guardando, setGuardando] = useState(false)
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  async function guardar(e) {
    e.preventDefault()
    setGuardando(true); setError(null)
    const datos = { nombre: form.nombre, contacto: form.contacto, telefono: form.telefono, dias_credito: Number(form.dias_credito || 0), notas: form.notas }
    try { onGuardado(inicial ? await api.put(`/compras/proveedores/${inicial.id}`, datos) : await api.post('/compras/proveedores', datos)) }
    catch (err) { setError(err.message) }
    finally { setGuardando(false) }
  }

  async function baja() {
    if (!confirm(`¿Dar de baja a ${inicial.nombre}? Sus compras quedan en el historial.`)) return
    try { await api.delete(`/compras/proveedores/${inicial.id}`); onBaja() }
    catch (err) { setError(err.message) }
  }

  return (
    <aside className="fixed inset-y-0 right-0 z-30 w-96 max-w-full overflow-y-auto rounded-none shadow-2xl xl:static xl:z-auto xl:max-h-none xl:rounded-xl xl:shadow-sm flex-shrink-0 card p-5" aria-label={inicial ? `Editar ${inicial.nombre}` : 'Nuevo proveedor'}>
      <form onSubmit={guardar} className="space-y-3">
        <div className="flex items-start justify-between">
          <p className="font-semibold text-gray-900">{inicial ? 'Editar proveedor' : 'Nuevo proveedor'}</p>
          <button type="button" onClick={onCerrar} className="btn-icon" aria-label="Cerrar">✕</button>
        </div>
        <div>
          <label className="label" htmlFor="prov-nombre">Nombre *</label>
          <input id="prov-nombre" required className="input" placeholder="Ej. Chilero Don Ramón" value={form.nombre} onChange={e => set('nombre', e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="prov-contacto">Contacto</label>
            <input id="prov-contacto" className="input" value={form.contacto} onChange={e => set('contacto', e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="prov-telefono">WhatsApp</label>
            <input id="prov-telefono" type="tel" inputMode="tel" className="input" placeholder="10 dígitos" value={form.telefono} onChange={e => set('telefono', e.target.value)} />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="prov-dias">Días de crédito</label>
          <input id="prov-dias" type="number" min="0" max="180" step="1" className="input" value={form.dias_credito} onChange={e => set('dias_credito', e.target.value)} />
          <p className="text-xs text-gray-400 mt-1">0 = se le paga de contado.</p>
        </div>
        <div>
          <label className="label" htmlFor="prov-notas">Qué nos vende</label>
          <input id="prov-notas" className="input" placeholder="Ej. chile pachanga por tonelada" value={form.notas} onChange={e => set('notas', e.target.value)} />
        </div>
        {error && <p className="text-xs text-red-600">{error}</p>}
        <button type="submit" disabled={guardando} className="btn-primary w-full">{guardando ? 'Guardando…' : 'Guardar'}</button>
        {inicial && <button type="button" onClick={baja} className="w-full text-xs text-gray-400 hover:text-red-600">Dar de baja</button>}
      </form>
    </aside>
  )
}

function EstadoCuenta({ proveedor, onCerrar, onEditar, onPago }) {
  const hoy = hoyMX()
  const [cuenta, setCuenta] = useState(null)
  const [pago, setPago] = useState({ monto: '', metodo: 'Transferencia', referencia: '', fecha: hoy })
  const [error, setError] = useState(null)
  const [guardando, setGuardando] = useState(false)

  async function cargar() {
    try { setCuenta(await api.get(`/compras/proveedores/${proveedor.id}/estado`)) }
    catch (e) { setError(e.message) }
  }
  useEffect(() => { cargar() }, [proveedor.id, proveedor.saldo])

  async function registrar(e) {
    e.preventDefault()
    setGuardando(true); setError(null)
    try {
      await api.post('/compras/pagos', { proveedor_id: proveedor.id, ...pago, monto: Number(pago.monto) })
      setPago(p => ({ ...p, monto: '', referencia: '' }))
      await onPago()
    } catch (err) { setError(err.message) }
    finally { setGuardando(false) }
  }

  const saldo = cuenta?.saldo ?? proveedor.saldo
  const pendientes = (cuenta?.compras ?? []).filter(c => c.resta > 0).sort((a, b) => (a.vence_en ?? '').localeCompare(b.vence_en ?? ''))

  return (
    <aside className="fixed inset-y-0 right-0 z-30 w-96 max-w-full overflow-y-auto rounded-none shadow-2xl xl:static xl:z-auto xl:max-h-none xl:rounded-xl xl:shadow-sm flex-shrink-0 card p-5 space-y-4" aria-label={`Cuenta de ${proveedor.nombre}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold text-gray-900">{proveedor.nombre}</p>
          <p className="text-xs text-gray-400">{[proveedor.contacto, proveedor.telefono, proveedor.dias_credito > 0 ? `${proveedor.dias_credito} días de crédito` : 'de contado'].filter(Boolean).join(' · ')}</p>
          {proveedor.notas && <p className="text-xs text-gray-500 mt-0.5">{proveedor.notas}</p>}
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          <button type="button" onClick={onEditar} className="text-xs font-medium text-teal-600 px-2">Editar</button>
          <button type="button" onClick={onCerrar} className="btn-icon" aria-label="Cerrar">✕</button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-lg bg-gray-50 p-3"><p className="text-xs text-gray-400">Se le debe</p><p className="text-lg font-bold text-gray-900">{dinero(saldo)}</p></div>
        <div className="rounded-lg bg-gray-50 p-3"><p className="text-xs text-gray-400">Vencido</p><p className={`text-lg font-bold ${(cuenta?.vencido ?? proveedor.vencido) > 0 ? 'text-red-600' : 'text-gray-900'}`}>{dinero(cuenta?.vencido ?? proveedor.vencido)}</p></div>
      </div>

      {pendientes.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Notas por pagar</p>
          <ul className="text-sm divide-y divide-gray-50">
            {pendientes.map(c => (
              <li key={c.id} className="py-1.5 flex justify-between gap-3">
                <span className="min-w-0">
                  <span className="block text-gray-700">Compra #{c.folio}{c.factura ? ` · nota ${c.factura}` : ''}</span>
                  <span className={`block text-xs ${c.vence_en < hoy ? 'text-red-600' : 'text-gray-400'}`}>{c.vence_en < hoy ? 'venció' : 'vence'} {fecha(c.vence_en)}</span>
                </span>
                <span className="text-gray-900 whitespace-nowrap">{dinero(c.resta)}{c.resta < c.total && <span className="block text-[11px] text-gray-400 text-right">de {dinero(c.total)}</span>}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {saldo > 0 && (
        <form onSubmit={registrar} className="border-t border-gray-100 pt-4 space-y-3" aria-label="Registrar pago al proveedor">
          <p className="text-sm font-semibold text-gray-800">Registrar pago</p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="pago-monto">Monto</label>
              <input id="pago-monto" className="input" type="number" step="0.01" min="0.01" max={saldo} required value={pago.monto} onChange={e => setPago({ ...pago, monto: e.target.value })} />
            </div>
            <div>
              <label className="label" htmlFor="pago-fecha">Fecha</label>
              <input id="pago-fecha" className="input" type="date" max={hoy} required value={pago.fecha} onChange={e => setPago({ ...pago, fecha: e.target.value })} />
            </div>
            <div>
              <label className="label" htmlFor="pago-metodo">Cómo</label>
              <select id="pago-metodo" className="input" value={pago.metodo} onChange={e => setPago({ ...pago, metodo: e.target.value })}>
                {METODOS.map(m => <option key={m}>{m}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="pago-ref">Referencia</label>
              <input id="pago-ref" className="input" placeholder="Folio, cheque…" value={pago.referencia} onChange={e => setPago({ ...pago, referencia: e.target.value })} />
            </div>
          </div>
          <p className="text-xs text-gray-400">Se aplica primero a la nota más vieja.</p>
          {error && <p className="text-xs text-red-600">{error}</p>}
          <button type="submit" disabled={guardando || !(Number(pago.monto) > 0)} className="btn-primary w-full">{guardando ? 'Guardando…' : 'Registrar pago'}</button>
        </form>
      )}

      <div className="border-t border-gray-100 pt-4">
        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Movimientos</p>
        {!cuenta ? <p className="text-sm text-gray-400">Cargando…</p> : cuenta.movimientos.length === 0 ? (
          <p className="text-sm text-gray-400">Sin compras a crédito ni pagos.</p>
        ) : (
          <ul className="text-sm divide-y divide-gray-50 max-h-72 overflow-y-auto">
            {cuenta.movimientos.map((m, i) => (
              <li key={i} className="py-2 flex justify-between gap-3">
                <span className="min-w-0">
                  <span className="block text-gray-700 truncate">{m.detalle}</span>
                  <span className="block text-xs text-gray-400">{fecha(m.fecha)}{m.vence_en ? ` · vence ${fecha(m.vence_en)}` : ''}{m.registro ? ` · ${m.registro}` : ''}</span>
                </span>
                <span className="text-right whitespace-nowrap">
                  <span className={`block ${m.tipo === 'pago' ? 'text-emerald-600' : 'text-gray-900'}`}>{m.tipo === 'pago' ? `−${dinero(m.abono)}` : dinero(m.cargo)}</span>
                  <span className="block text-[11px] text-gray-400">saldo {dinero(m.saldo)}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {cuenta?.compras?.some(c => c.forma_pago === 'contado') && (
        <p className="text-xs text-gray-400">También hay {cuenta.compras.filter(c => c.forma_pago === 'contado').length} compras de contado en Compras → Lo que ha llegado.</p>
      )}
    </aside>
  )
}
