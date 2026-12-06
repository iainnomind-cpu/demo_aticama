import { useState } from 'react'
import { nombreProducto } from '../../utils/productos'
import { comprimirImagen } from '../../utils/imagen'
import { enviarOGuardar } from '../../services/colaOffline'
import { clientesDeRuta } from './comun'

// Producto dañado o caducado. Sin foto de evidencia se cobra como faltante.
export default function IncidenciaRuta({ entrega, disponibles, onListo }) {
  const productos = (entrega.entrega_detalle ?? []).map(d => d.productos)
  const clientes = clientesDeRuta(entrega)
  const vacio = { producto_id: productos[0]?.id ?? '', cantidad: 1, tipo: 'danado', origen: 'camioneta', cliente_id: '', notas: '' }
  const [form, setForm] = useState(vacio)
  const [foto, setFoto] = useState(null)
  const [enviando, setEnviando] = useState(false)
  const [mensaje, setMensaje] = useState(null)

  const max = form.origen === 'camioneta' ? Math.max(0, disponibles[form.producto_id] ?? 0) : 9999

  async function elegirFoto(e) {
    const archivo = e.target.files?.[0]
    if (!archivo) return
    try { setFoto(await comprimirImagen(archivo, 1024, 0.7)) }
    catch (err) { setMensaje({ tipo: 'error', texto: err.message }) }
  }

  async function reportar(e) {
    e.preventDefault()
    setEnviando(true); setMensaje(null)
    try {
      const p = productos.find(x => x.id === form.producto_id)
      const r = await enviarOGuardar({
        ruta: `/entregas/${entrega.id}/incidencias`,
        entregaId: entrega.id,
        descripcion: `${form.tipo === 'danado' ? 'Dañado' : 'Caducado'}: ${form.cantidad} × ${nombreProducto(p)}`,
        cuerpo: { ...form, cantidad: Number(form.cantidad), cliente_id: form.origen === 'tienda' ? form.cliente_id : null, id_local: crypto.randomUUID(), foto },
      })
      setMensaje({ tipo: 'ok', texto: r.enviado ? 'Incidencia registrada.' : 'Sin señal: la incidencia quedó guardada y se enviará sola.' })
      setForm(vacio); setFoto(null)
      onListo?.()
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err.message })
    } finally {
      setEnviando(false)
    }
  }

  return (
    <form onSubmit={reportar} className="card p-4 space-y-4">
      {mensaje && (
        <div role="status" className={`text-sm rounded-lg px-4 py-3 ${mensaje.tipo === 'ok' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-red-50 text-red-700 border border-red-200'}`}>{mensaje.texto}</div>
      )}
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Tipo">
        {[['danado', 'Dañado'], ['caducado', 'Caducado']].map(([v, t]) => (
          <button key={v} type="button" role="radio" aria-checked={form.tipo === v} onClick={() => setForm({ ...form, tipo: v })}
            className={`py-2.5 rounded-lg border text-sm font-medium ${form.tipo === v ? 'border-teal-500 bg-teal-50 text-teal-700' : 'border-gray-200 text-gray-600'}`}>{t}</button>
        ))}
      </div>
      <div>
        <label className="label" htmlFor="inc-origen">¿Dónde estaba?</label>
        <select id="inc-origen" className="input" value={form.origen} onChange={e => setForm({ ...form, origen: e.target.value })}>
          <option value="camioneta">En la camioneta</option>
          <option value="tienda">Lo recogí en una tienda</option>
        </select>
      </div>
      {form.origen === 'tienda' && (
        <div>
          <label className="label" htmlFor="inc-cliente">Tienda</label>
          <select id="inc-cliente" className="input" required value={form.cliente_id} onChange={e => setForm({ ...form, cliente_id: e.target.value })}>
            <option value="">Elige la tienda…</option>
            {clientes.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </div>
      )}
      <div className="grid grid-cols-3 gap-2">
        <div className="col-span-2">
          <label className="label" htmlFor="inc-producto">Producto</label>
          <select id="inc-producto" className="input" value={form.producto_id} onChange={e => setForm({ ...form, producto_id: e.target.value })}>
            {productos.map(p => <option key={p.id} value={p.id}>{nombreProducto(p)}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="inc-cantidad">Piezas</label>
          <input id="inc-cantidad" className="input" type="number" inputMode="numeric" min="1" max={max} required
            value={form.cantidad} onChange={e => setForm({ ...form, cantidad: e.target.value })} />
        </div>
      </div>
      <div>
        <p className="label">Foto de evidencia</p>
        {foto ? (
          <div className="flex items-center gap-3">
            <img src={foto} alt="Evidencia" className="w-20 h-20 object-cover rounded-lg border" />
            <button type="button" onClick={() => setFoto(null)} className="text-xs text-red-600">Quitar foto</button>
          </div>
        ) : (
          <label className="flex items-center justify-center gap-2 py-4 border-2 border-dashed border-gray-200 rounded-lg text-sm text-gray-500 cursor-pointer hover:border-teal-400">
            <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={elegirFoto} />
            Tomar foto
          </label>
        )}
        {!foto && form.origen === 'camioneta' && <p className="text-xs text-amber-700 mt-1.5">Sin foto, en el corte se cobra como faltante.</p>}
      </div>
      <div>
        <label className="label" htmlFor="inc-notas">Notas</label>
        <input id="inc-notas" className="input" value={form.notas} onChange={e => setForm({ ...form, notas: e.target.value })} placeholder="Ej. se rompió la tapa" />
      </div>
      <button type="submit" disabled={enviando || !form.producto_id || !(Number(form.cantidad) > 0) || Number(form.cantidad) > max} className="btn-primary w-full py-3">
        {enviando ? 'Registrando…' : 'Registrar incidencia'}
      </button>
    </form>
  )
}
