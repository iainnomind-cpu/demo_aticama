// Carga única de Google Maps (Maps JavaScript + Geocoding).
// Sin VITE_GOOGLE_MAPS_API_KEY el sistema usa el mapa simple de respaldo.
export const GOOGLE_MAPS_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || ''

let carga = null

export function cargarGoogleMaps() {
  if (!GOOGLE_MAPS_KEY) return Promise.reject(new Error('Sin llave de Google Maps'))
  if (window.google?.maps) return Promise.resolve(window.google.maps)
  if (carga) return carga
  carga = new Promise((resolve, reject) => {
    const callback = `__mapaListo${Date.now()}`
    window[callback] = () => { delete window[callback]; resolve(window.google.maps) }
    const s = document.createElement('script')
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(GOOGLE_MAPS_KEY)}&language=es&region=MX&callback=${callback}`
    s.async = true
    s.onerror = () => { carga = null; reject(new Error('No se pudo cargar Google Maps')) }
    document.head.appendChild(s)
  })
  return carga
}

// Dirección y municipio a partir de coordenadas (null si no hay llave o falla)
export async function direccionDe(lat, lng) {
  try {
    const maps = await cargarGoogleMaps()
    const { results } = await new maps.Geocoder().geocode({ location: { lat, lng } })
    const r = results?.[0]
    if (!r) return null
    const parte = tipo => r.address_components.find(c => c.types.includes(tipo))?.long_name
    return {
      direccion: r.formatted_address,
      municipio: parte('locality') || parte('administrative_area_level_2') || null,
    }
  } catch {
    return null
  }
}

// Link para abrir la navegación en el teléfono
export function linkComoLlegar(lat, lng) {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`
}
