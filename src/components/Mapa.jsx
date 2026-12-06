import { useEffect, useRef, useState } from 'react'
import { cargarGoogleMaps, GOOGLE_MAPS_KEY } from '../lib/googleMaps'

// Centro por defecto: Tepic, Nayarit
const CENTRO = { lat: 21.5039, lng: -104.8946 }

/**
 * Mapa de clientes.
 *  puntos:       [{ id, lat, lng, color, titulo, resaltado, radio? }] — radio en px para burbujas
 *  onPuntoClick: (id) => void
 *  pin:          { lat, lng } | null — pin editable (alta o corrección de ubicación)
 *  onPinCambia:  (lat, lng) => void — si viene, tocar el mapa mueve el pin
 * Con llave de Google Maps usa el mapa real; sin llave, un mapa simple de respaldo.
 */
export default function Mapa(props) {
  const [sinGoogle, setSinGoogle] = useState(!GOOGLE_MAPS_KEY)
  return sinGoogle
    ? <MapaSimple {...props} />
    : <MapaGoogle {...props} onFalla={() => setSinGoogle(true)} />
}

// ─────────────────────────── Google Maps ───────────────────────────
function MapaGoogle({ puntos = [], onPuntoClick, pin, onPinCambia, className = 'h-96', onFalla }) {
  const contenedor = useRef(null)
  const mapa = useRef(null)
  const marcadores = useRef([])
  const marcadorPin = useRef(null)
  const encuadrado = useRef(false)
  const callbacks = useRef({})
  callbacks.current = { onPuntoClick, onPinCambia }
  const [listo, setListo] = useState(false)

  useEffect(() => {
    let vivo = true
    cargarGoogleMaps().then(maps => {
      if (!vivo || !contenedor.current) return
      mapa.current = new maps.Map(contenedor.current, {
        center: pin ?? CENTRO, zoom: pin ? 17 : 11,
        mapTypeControl: false, streetViewControl: false, fullscreenControl: false,
        clickableIcons: false, gestureHandling: 'greedy',
      })
      mapa.current.addListener('click', e => callbacks.current.onPinCambia?.(e.latLng.lat(), e.latLng.lng()))
      setListo(true)
    }).catch(() => vivo && onFalla())
    return () => { vivo = false }
  }, [])

  // Pines de clientes
  useEffect(() => {
    if (!listo) return
    const maps = window.google.maps
    marcadores.current.forEach(m => m.setMap(null))
    marcadores.current = puntos.filter(p => p.lat != null && p.lng != null).map(p => {
      const m = new maps.Marker({
        map: mapa.current,
        position: { lat: Number(p.lat), lng: Number(p.lng) },
        title: p.titulo,
        zIndex: p.resaltado ? 10 : 1,
        icon: {
          path: maps.SymbolPath.CIRCLE,
          scale: p.radio ?? (p.resaltado ? 10 : 7),
          fillColor: p.color ?? '#64748b', fillOpacity: p.radio ? 0.7 : 1,
          strokeColor: p.resaltado ? '#0f172a' : '#ffffff', strokeWeight: p.resaltado ? 3 : 2,
        },
      })
      m.addListener('click', () => callbacks.current.onPuntoClick?.(p.id))
      return m
    })
    if (!encuadrado.current && marcadores.current.length && !pin) {
      const limites = new maps.LatLngBounds()
      marcadores.current.forEach(m => limites.extend(m.getPosition()))
      mapa.current.fitBounds(limites, 48)
      encuadrado.current = true
    }
  }, [listo, puntos])

  // Pin editable
  useEffect(() => {
    if (!listo) return
    const maps = window.google.maps
    if (!pin) { marcadorPin.current?.setMap(null); marcadorPin.current = null; return }
    if (!marcadorPin.current) {
      marcadorPin.current = new maps.Marker({ map: mapa.current, draggable: !!onPinCambia, zIndex: 20 })
      marcadorPin.current.addListener('dragend', e => callbacks.current.onPinCambia?.(e.latLng.lat(), e.latLng.lng()))
      mapa.current.setCenter(pin)
      mapa.current.setZoom(17)
    }
    marcadorPin.current.setPosition(pin)
  }, [listo, pin?.lat, pin?.lng])

  return (
    <div className={`relative rounded-xl overflow-hidden border border-gray-200 bg-gray-100 ${className}`}>
      <div ref={contenedor} className="absolute inset-0" />
      {!listo && <div className="absolute inset-0 flex items-center justify-center text-sm text-gray-400">Cargando mapa…</div>}
    </div>
  )
}

// ─────────────────────────── Mapa simple (sin llave) ───────────────────────────
// Proyección equirectangular con zoom (rueda o botones) y arrastre para moverse.
function MapaSimple({ puntos = [], onPuntoClick, pin, onPinCambia, className = 'h-96' }) {
  const visibles = puntos.filter(p => p.lat != null && p.lng != null)
  const caja = useRef(null)
  const arrastre = useRef(null)
  const [tam, setTam] = useState({ w: 0, h: 0 })
  const [vista, setVista] = useState(null) // { lat, lng, esc } esc = grados de longitud por píxel

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setTam({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(caja.current)
    return () => ro.disconnect()
  }, [])

  const kx = Math.cos(((vista?.lat ?? CENTRO.lat) * Math.PI) / 180)

  // Encuadre inicial (y al cambiar de tamaño o al aparecer/quitar el pin)
  useEffect(() => {
    if (!tam.w || !tam.h) return
    const todos = [...visibles, ...(pin ? [pin] : [])].map(p => ({ lat: Number(p.lat), lng: Number(p.lng) }))
    if (!todos.length) todos.push(CENTRO)
    const lats = todos.map(p => p.lat), lngs = todos.map(p => p.lng)
    const [minLat, maxLat, minLng, maxLng] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)]
    const k = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180)
    // Al menos ~1 km de ancho para que un solo punto no quede pegado
    const esc = Math.max((maxLng - minLng) / tam.w, (maxLat - minLat) / (tam.h * k), 0.01 / tam.w) * 1.25
    setVista({ lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2, esc })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tam.w, tam.h, visibles.length, pin == null])

  const x = lng => (lng - vista.lng) / vista.esc + tam.w / 2
  const y = lat => (vista.lat - lat) / (vista.esc * kx) + tam.h / 2
  const aCoord = (px, py) => ({ lng: vista.lng + (px - tam.w / 2) * vista.esc, lat: vista.lat - (py - tam.h / 2) * vista.esc * kx })

  function zoom(factor, px = tam.w / 2, py = tam.h / 2) {
    setVista(v => {
      const bajo = { lng: v.lng + (px - tam.w / 2) * v.esc, lat: v.lat - (py - tam.h / 2) * v.esc * kx }
      const esc = Math.min(Math.max(v.esc * factor, 1e-6), 0.05)
      return { esc, lng: bajo.lng - (px - tam.w / 2) * esc, lat: bajo.lat + (py - tam.h / 2) * esc * kx }
    })
  }

  const posicion = e => { const r = caja.current.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] }

  function bajar(e) { const [px, py] = posicion(e); arrastre.current = { px, py, vista, movio: false } }
  function mover(e) {
    const a = arrastre.current
    if (!a) return
    const [px, py] = posicion(e)
    if (Math.abs(px - a.px) + Math.abs(py - a.py) > 4) a.movio = true
    if (a.movio) setVista({ ...a.vista, lng: a.vista.lng - (px - a.px) * a.vista.esc, lat: a.vista.lat + (py - a.py) * a.vista.esc * kx })
  }
  function soltar(e) {
    const a = arrastre.current
    arrastre.current = null
    if (!a || a.movio || !onPinCambia) return
    const [px, py] = posicion(e)
    const c = aCoord(px, py)
    onPinCambia(c.lat, c.lng)
  }

  return (
    <div ref={caja} className={`relative rounded-xl overflow-hidden border border-gray-200 bg-[#eef3f7] select-none ${className}`}
      onWheel={e => { const [px, py] = posicion(e); zoom(e.deltaY > 0 ? 1.25 : 0.8, px, py) }}>
      {vista && tam.w > 0 && (
        <svg width={tam.w} height={tam.h} className={`absolute inset-0 ${onPinCambia ? 'cursor-crosshair' : 'cursor-grab'}`}
          onPointerDown={bajar} onPointerMove={mover} onPointerUp={soltar} onPointerLeave={() => { arrastre.current = null }}
          role="img" aria-label="Mapa simple de clientes">
          <defs>
            <pattern id="cuadricula" width="48" height="48" patternUnits="userSpaceOnUse">
              <path d="M 48 0 L 0 0 0 48" fill="none" stroke="#dbe4ec" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width={tam.w} height={tam.h} fill="url(#cuadricula)" />
          {visibles.map(p => (
            <circle key={p.id} cx={x(Number(p.lng))} cy={y(Number(p.lat))} r={p.radio ?? (p.resaltado ? 10 : 7)}
              fill={p.color ?? '#64748b'} fillOpacity={p.radio ? 0.7 : 1} stroke={p.resaltado ? '#0f172a' : '#fff'} strokeWidth={p.resaltado ? 3 : 2}
              className={onPuntoClick ? 'cursor-pointer' : ''}
              onPointerDown={e => { if (onPuntoClick) e.stopPropagation() }}
              onClick={e => { if (onPuntoClick) { e.stopPropagation(); onPuntoClick(p.id) } }}>
              <title>{p.titulo}</title>
            </circle>
          ))}
          {pin && (
            <g transform={`translate(${x(Number(pin.lng))} ${y(Number(pin.lat))})`} pointerEvents="none">
              <path d="M0 0 C -10 -16 -13 -22 -13 -28 A 13 13 0 1 1 13 -28 C 13 -22 10 -16 0 0 Z" fill="#dc2626" stroke="#fff" strokeWidth="2" />
              <circle cy="-28" r="4.5" fill="#fff" />
            </g>
          )}
        </svg>
      )}
      <div className="absolute top-2 right-2 flex flex-col rounded-lg overflow-hidden shadow border border-gray-200 bg-white">
        <button type="button" onClick={() => zoom(0.6)} className="w-8 h-8 text-lg text-gray-700 hover:bg-gray-50" aria-label="Acercar">+</button>
        <button type="button" onClick={() => zoom(1.6)} className="w-8 h-8 text-lg text-gray-700 hover:bg-gray-50 border-t border-gray-200" aria-label="Alejar">−</button>
      </div>
      <p className="absolute bottom-2 left-2 right-2 text-[11px] text-gray-500 bg-white/80 rounded px-2 py-1 pointer-events-none">
        Mapa simple sin calles (falta la llave de Google Maps). Rueda o +/− para acercar, arrastra para moverte.
        {onPinCambia && ' Toca el lugar para poner el pin.'}
      </p>
    </div>
  )
}
