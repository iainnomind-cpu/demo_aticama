import { useEffect, useRef, useState } from 'react'
import { procesarLectura, ESTADO_INICIAL, PRECISION_MAX_M, horaMX, duracion } from '../../utils/visitas'
import { enviarOGuardar, pendientes } from '../../services/colaOffline'

// Visitas automáticas: con la app abierta en ruta, el celular marca la llegada
// a ~50 m de un cliente (después de un minuto ahí) y la salida al alejarse.
// Solo se mandan esos dos momentos, no el recorrido.

const CLAVE = id => `visita_abierta_${id}`
const leer = id => { try { return JSON.parse(localStorage.getItem(CLAVE(id)) ?? 'null') ?? ESTADO_INICIAL } catch { return ESTADO_INICIAL } }
const RUTA = '/visitas/eventos'

function enviar(entregaId, ev, nombre) {
  // Si hay eventos de visita en la cola, este va detrás: la salida nunca se adelanta a su llegada
  const encolar = pendientes().some(p => p.entregaId === entregaId && p.ruta === RUTA)
  return enviarOGuardar({
    ruta: RUTA,
    cuerpo: { entrega_id: entregaId, ...ev },
    descripcion: `${ev.tipo === 'llegada' ? 'Llegada a' : 'Salida de'} ${nombre} (${horaMX(ev.momento)})`,
    entregaId,
    encolar,
  }).then(r => r.enviado).catch(() => false) // rechazado por el servidor: no se reintenta
}

/**
 * Sigue el GPS mientras la entrega está en ruta y la pantalla abierta.
 * activo: es la entrega del vendedor y está en ruta. cerrada: ya se hizo el corte.
 * onEvento: se llama cuando una llegada o salida llegó al servidor (para refrescar).
 * Devuelve { estado, gps: 'esperando'|'ok'|'impreciso'|'sin_permiso'|'no_disponible', precision }.
 */
export function useVisitas({ entregaId, clientes, activo, cerrada, onEvento }) {
  const [estado, setEstado] = useState(() => leer(entregaId))
  const [gps, setGps] = useState('esperando')
  const [precision, setPrecision] = useState(null)
  const estadoRef = useRef(estado)
  const clientesRef = useRef(clientes)
  clientesRef.current = clientes
  const onEventoRef = useRef(onEvento)
  onEventoRef.current = onEvento
  const nombre = id => clientesRef.current.find(c => c.id === id)?.nombre ?? 'cliente'

  const actualizar = nuevo => {
    estadoRef.current = nuevo
    try { localStorage.setItem(CLAVE(entregaId), JSON.stringify(nuevo)) } catch { /* lleno */ }
    setEstado(nuevo)
  }

  useEffect(() => {
    if (cerrada) {
      // La ruta se cerró con una visita abierta: termina cuando se le vio por última vez
      const abierta = estadoRef.current.abierta
      if (abierta) enviar(entregaId, { tipo: 'salida', id_local: abierta.id_local, cliente_id: abierta.cliente_id, momento: abierta.ultimaCerca }, nombre(abierta.cliente_id))
      if (abierta || estadoRef.current.candidato) actualizar(ESTADO_INICIAL)
      return
    }
    if (!activo) return
    if (!navigator.geolocation) { setGps('no_disponible'); return }
    const id = navigator.geolocation.watchPosition(
      p => {
        const lectura = { lat: p.coords.latitude, lng: p.coords.longitude, precision: p.coords.accuracy, momento: new Date(p.timestamp || Date.now()).toISOString() }
        setPrecision(Math.round(p.coords.accuracy))
        setGps(p.coords.accuracy > PRECISION_MAX_M ? 'impreciso' : 'ok')
        const { estado: nuevo, eventos } = procesarLectura(estadoRef.current, lectura, clientesRef.current)
        for (const ev of eventos) enviar(entregaId, ev, nombre(ev.cliente_id)).then(ok => ok && onEventoRef.current?.())
        if (nuevo !== estadoRef.current) actualizar(nuevo)
      },
      err => { if (err.code === 1) setGps('sin_permiso'); else if (err.code === 2) setGps('no_disponible') },
      { enableHighAccuracy: true, maximumAge: 15000, timeout: 60000 },
    )
    return () => navigator.geolocation.clearWatch(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activo, cerrada, entregaId])

  return { estado, gps, precision }
}

/** Aviso arriba de la venta: en qué tienda está o si falta la ubicación. */
export function VisitaActual({ visitas, clientes }) {
  const { estado, gps, precision } = visitas
  const [, refrescar] = useState(0)
  useEffect(() => { const t = setInterval(() => refrescar(x => x + 1), 30000); return () => clearInterval(t) }, [])
  const nombre = id => clientes.find(c => c.id === id)?.nombre ?? 'Cliente'
  const sinPin = clientes.filter(c => c.latitud == null || c.longitud == null).length

  if (gps === 'sin_permiso' || gps === 'no_disponible') {
    return (
      <div className="text-sm bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-4 py-3" role="status">
        {gps === 'sin_permiso'
          ? 'Activa la ubicación del celular para que tus visitas se registren solas.'
          : 'No se pudo leer la ubicación. Tus visitas no se están registrando.'}
      </div>
    )
  }
  if (estado.abierta) {
    const min = (Date.now() - Date.parse(estado.abierta.llegada)) / 60000
    return (
      <div className="text-sm bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg px-4 py-3 flex items-center justify-between gap-3" role="status">
        <span className="min-w-0 truncate">En <strong>{nombre(estado.abierta.cliente_id)}</strong> desde las {horaMX(estado.abierta.llegada)}</span>
        <span className="text-xs whitespace-nowrap">{duracion(min)}</span>
      </div>
    )
  }
  return (
    <p className="text-xs text-gray-400 flex items-center gap-1.5" role="status">
      <span className={`w-1.5 h-1.5 rounded-full ${gps === 'ok' ? 'bg-emerald-500' : 'bg-gray-300'}`} aria-hidden="true" />
      {estado.candidato
        ? `Cerca de ${nombre(estado.candidato.cliente_id)}…`
        : gps === 'esperando' ? 'Buscando ubicación…'
          : gps === 'impreciso' ? `Señal de GPS débil (±${precision} m): las visitas se registran al mejorar`
            : 'Visitas automáticas activas'}
      {sinPin > 0 && ` · ${sinPin} cliente${sinPin === 1 ? '' : 's'} sin ubicación`}
    </p>
  )
}

/** Lista de visitas de la entrega para el resumen. */
export function ListaVisitas({ visitas, ventas }) {
  const conVenta = new Set((ventas ?? []).map(v => v.clientes?.id))
  const lista = [...(visitas ?? [])].sort((a, b) => a.llegada.localeCompare(b.llegada))
  const enTiendas = lista.filter(v => v.salida).reduce((s, v) => s + (Date.parse(v.salida) - Date.parse(v.llegada)) / 60000, 0)
  return (
    <div className="card p-4">
      <div className="flex items-baseline justify-between gap-3 mb-2">
        <p className="text-sm font-semibold text-gray-900">Visitas ({lista.length})</p>
        {lista.length > 0 && <p className="text-xs text-gray-400">{duracion(enTiendas)} en tiendas</p>}
      </div>
      {lista.length === 0 ? <p className="text-sm text-gray-400">Sin visitas registradas. Se marcan solas al llegar a un cliente con la app abierta.</p> : (
        <ul className="divide-y divide-gray-50">
          {lista.map(v => (
            <li key={v.id} className="py-2 flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0">
                <span className="block text-gray-800 truncate">{v.clientes?.nombre ?? 'Cliente'}</span>
                <span className="block text-xs text-gray-400">
                  {horaMX(v.llegada)}{v.salida ? ` – ${horaMX(v.salida)}` : ' · sigue ahí'}
                  {v.salida && ` · ${duracion((Date.parse(v.salida) - Date.parse(v.llegada)) / 60000)}`}
                </span>
              </span>
              <span className={`text-xs whitespace-nowrap ${conVenta.has(v.cliente_id) ? 'text-emerald-600' : 'text-gray-400'}`}>
                {conVenta.has(v.cliente_id) ? 'Con venta' : 'Sin venta'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
