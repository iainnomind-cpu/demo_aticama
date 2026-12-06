import { useState } from 'react'
import { api } from '../services/apiClient'
import { useAuth } from '../contexts/AuthContext'
import Mapa from './Mapa'
import { direccionDe } from '../lib/googleMaps'
import { comprimirImagen, ubicacionActual } from '../utils/imagen'

const PASOS = ['Ubicación', 'Datos', 'Foto']
const VACIO = { nombre: '', nombre_contacto: '', telefono: '', whatsapp: '', mismoWhatsapp: true, direccion: '', municipio: '' }

/**
 * Alta de cliente en 3 pasos, pensada para hacerse parado en la tienda:
 * 1. Ubicación (GPS del teléfono, pin ajustable)  2. Datos mínimos  3. Foto de fachada
 */
export default function AltaClienteRapida({ onCerrar, onCreado, clientesExistentes = [] }) {
  // Clientes ya registrados como referencia (en gris) para ubicar el pin
  const referencia = clientesExistentes
    .filter(c => c.latitud != null)
    .map(c => ({ id: c.id, lat: c.latitud, lng: c.longitud, titulo: c.nombre, color: '#cbd5e1' }))
  const { perfil, empresaActiva, tieneRol } = useAuth()
  const empresas = perfil?.empresas ?? []
  const puedeElegirEmpresa = tieneRol('dueno', 'administracion', 'operacion')
  const sinEmpresaElegida = empresas.length > 1 && !empresaActiva

  const [paso, setPaso] = useState(0)
  const [pin, setPin] = useState(null)
  const [precision, setPrecision] = useState(null)
  const [form, setForm] = useState(VACIO)
  const [compartido, setCompartido] = useState(sinEmpresaElegida)
  const [foto, setFoto] = useState(null)
  const [duplicados, setDuplicados] = useState(null)
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState(null)
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  async function usarMiUbicacion() {
    setOcupado(true); setError(null)
    try {
      const u = await ubicacionActual()
      await moverPin(u.lat, u.lng)
      setPrecision(u.precision)
    } catch (e) { setError(e.message) }
    finally { setOcupado(false) }
  }

  async function moverPin(lat, lng) {
    setPin({ lat, lng })
    setPrecision(null)
    const d = await direccionDe(lat, lng)
    if (d) setForm(f => ({ ...f, direccion: d.direccion, municipio: d.municipio ?? f.municipio }))
  }

  // Al pasar de "Datos" a "Foto" se buscan posibles duplicados
  async function revisarDuplicados() {
    if (!form.nombre.trim()) { setError('Escribe el nombre del negocio o de la persona.'); return }
    if (!compartido && sinEmpresaElegida && puedeElegirEmpresa) {
      setError('Para que sea de una sola empresa, elígela en el menú de la izquierda.'); return
    }
    setOcupado(true); setError(null)
    try {
      const encontrados = await api.post('/clientes/duplicados', {
        telefono: form.telefono, latitud: pin?.lat ?? null, longitud: pin?.lng ?? null,
      })
      if (encontrados.length) setDuplicados(encontrados)
      else setPaso(2)
    } catch (e) { setError(e.message) }
    finally { setOcupado(false) }
  }

  async function elegirFoto(e) {
    const archivo = e.target.files?.[0]
    if (!archivo) return
    setError(null)
    try { setFoto(await comprimirImagen(archivo)) }
    catch (err) { setError(err.message) }
  }

  async function guardar() {
    setOcupado(true); setError(null)
    try {
      const cliente = await api.post('/clientes', {
        nombre: form.nombre, nombre_contacto: form.nombre_contacto,
        telefono: form.telefono, whatsapp: form.mismoWhatsapp ? form.telefono : form.whatsapp,
        direccion: form.direccion, municipio: form.municipio,
        latitud: pin?.lat ?? null, longitud: pin?.lng ?? null,
        origen: 'Campo', compartido,
      })
      if (foto) {
        try { await api.post(`/clientes/${cliente.id}/foto`, { imagen: foto }) }
        catch { /* el cliente ya quedó; la foto se puede subir después */ }
      }
      onCreado?.(cliente)
    } catch (e) { setError(e.message) }
    finally { setOcupado(false) }
  }

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <p className="panel-title">Nuevo cliente</p>
          <p className="text-xs text-gray-400">Paso {paso + 1} de 3 · {PASOS[paso]}</p>
        </div>
        <button onClick={onCerrar} className="btn-icon" aria-label="Cerrar">
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
        </button>
      </div>

      {/* Indicador de pasos */}
      <div className="flex gap-1.5 px-5 pt-4">
        {PASOS.map((p, i) => <div key={p} className={`h-1 flex-1 rounded-full ${i <= paso ? 'bg-teal-500' : 'bg-gray-200'}`} />)}
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        {error && <p className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</p>}

        {paso === 0 && (
          <>
            <button type="button" onClick={usarMiUbicacion} disabled={ocupado}
              className="w-full btn-primary py-3 flex items-center justify-center gap-2">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M17.657 16.657L13.414 20.9a2 2 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"/><path strokeLinecap="round" strokeLinejoin="round" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"/></svg>
              {ocupado ? 'Buscando ubicación…' : pin ? 'Volver a tomar mi ubicación' : 'Usar mi ubicación'}
            </button>
            <Mapa pin={pin} onPinCambia={moverPin} puntos={referencia} className="h-72" />
            <p className="text-xs text-gray-500">
              {pin
                ? `Pin en ${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}${precision ? ` · precisión ±${precision} m` : ''}. Si quedó mal, toca el lugar correcto en el mapa.`
                : 'Párate en la tienda y toca "Usar mi ubicación", o toca el mapa para poner el pin.'}
            </p>
          </>
        )}

        {paso === 1 && !duplicados && (
          <>
            <div>
              <label className="label" htmlFor="ac-nombre">Nombre del negocio o de la persona *</label>
              <input id="ac-nombre" className="input" value={form.nombre} autoFocus placeholder="Ej. Abarrotes Doña Juanita"
                onChange={e => set('nombre', e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="ac-tel">Teléfono</label>
              <input id="ac-tel" className="input" type="tel" inputMode="tel" value={form.telefono} placeholder="311 123 4567"
                onChange={e => set('telefono', e.target.value)} />
              <label className="flex items-center gap-2 mt-2 text-sm text-gray-600">
                <input type="checkbox" className="accent-teal-600" checked={form.mismoWhatsapp} onChange={e => set('mismoWhatsapp', e.target.checked)} />
                Es el mismo número de WhatsApp
              </label>
            </div>
            {!form.mismoWhatsapp && (
              <div>
                <label className="label" htmlFor="ac-wa">WhatsApp</label>
                <input id="ac-wa" className="input" type="tel" inputMode="tel" value={form.whatsapp} onChange={e => set('whatsapp', e.target.value)} />
              </div>
            )}
            <div>
              <label className="label" htmlFor="ac-contacto">Nombre de contacto</label>
              <input id="ac-contacto" className="input" value={form.nombre_contacto} placeholder="Opcional" onChange={e => set('nombre_contacto', e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="ac-dir">Dirección</label>
              <input id="ac-dir" className="input" value={form.direccion} placeholder="Calle y número, colonia" onChange={e => set('direccion', e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="ac-mun">Municipio</label>
              <input id="ac-mun" className="input" value={form.municipio} placeholder="Ej. Tepic" onChange={e => set('municipio', e.target.value)} />
            </div>
            {puedeElegirEmpresa && (
              <label className="flex items-start gap-2 text-sm text-gray-700 border-t border-gray-100 pt-4">
                <input type="checkbox" className="accent-teal-600 mt-0.5" checked={compartido} onChange={e => setCompartido(e.target.checked)} />
                <span>
                  Compartido con ambas empresas
                  <span className="block text-xs text-gray-400">
                    {compartido ? 'Aticama y Litibú lo ven y le venden.'
                      : sinEmpresaElegida ? 'Elige la empresa en el menú de la izquierda.'
                      : `Solo lo ve ${empresas.find(e => e.id === empresaActiva)?.nombre ?? empresas[0]?.nombre}.`}
                  </span>
                </span>
              </label>
            )}
          </>
        )}

        {paso === 1 && duplicados && (
          <div className="space-y-3">
            <p className="text-sm font-semibold text-amber-800 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
              Ya hay {duplicados.length === 1 ? 'un cliente parecido' : `${duplicados.length} clientes parecidos`}. ¿Es alguno de estos?
            </p>
            {duplicados.map((d, i) => (
              <div key={d.id ?? i} className="border border-gray-200 rounded-lg px-3 py-2.5 text-sm">
                {d.oculto ? (
                  <p className="text-gray-600">Un cliente de la otra empresa con {d.motivos.includes('telefono') ? 'el mismo teléfono' : 'una ubicación a menos de 50 m'}.</p>
                ) : (
                  <>
                    <p className="font-semibold text-gray-900">{d.nombre}</p>
                    <p className="text-xs text-gray-500">
                      {[d.telefono, d.direccion, d.municipio].filter(Boolean).join(' · ') || 'Sin datos de contacto'}
                    </p>
                    <p className="text-xs text-amber-700 mt-1">
                      {d.motivos.includes('telefono') && 'Mismo teléfono. '}
                      {d.motivos.includes('cercania') && `A ${d.distancia_m} m de aquí.`}
                    </p>
                  </>
                )}
              </div>
            ))}
            <div className="flex gap-2 pt-1">
              <button type="button" onClick={onCerrar} className="btn-secondary flex-1">Sí, ya existe</button>
              <button type="button" onClick={() => { setDuplicados(null); setPaso(2) }} className="btn-primary flex-1">No, es otro cliente</button>
            </div>
          </div>
        )}

        {paso === 2 && (
          <>
            <p className="text-sm text-gray-600">Una foto de la fachada ayuda a reconocer la tienda y confirma que la visita fue real.</p>
            <label className="block border-2 border-dashed border-gray-200 rounded-xl overflow-hidden cursor-pointer hover:border-teal-400 transition-colors">
              {foto
                ? <img src={foto} alt="Fachada del cliente" className="w-full max-h-72 object-cover" />
                : <div className="py-12 text-center text-sm text-gray-400">Toca para tomar la foto</div>}
              <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={elegirFoto} />
            </label>
            {foto && <button type="button" onClick={() => setFoto(null)} className="text-xs text-red-500">Quitar foto</button>}
          </>
        )}
      </div>

      {!(paso === 1 && duplicados) && (
        <div className="px-5 py-4 border-t border-gray-100 flex gap-2">
          {paso > 0
            ? <button type="button" onClick={() => setPaso(paso - 1)} className="btn-secondary flex-1">Atrás</button>
            : <button type="button" onClick={onCerrar} className="btn-secondary flex-1">Cancelar</button>}
          {paso === 0 && (
            <button type="button" onClick={() => setPaso(1)} className="btn-primary flex-1">
              {pin ? 'Siguiente' : 'Seguir sin ubicación'}
            </button>
          )}
          {paso === 1 && <button type="button" onClick={revisarDuplicados} disabled={ocupado} className="btn-primary flex-1">{ocupado ? 'Revisando…' : 'Siguiente'}</button>}
          {paso === 2 && (
            <button type="button" onClick={guardar} disabled={ocupado} className="btn-primary flex-1">
              {ocupado ? 'Guardando…' : foto ? 'Guardar cliente' : 'Guardar sin foto'}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
