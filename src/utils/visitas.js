// Visitas automáticas y jornada del vendedor.
// La detección corre en el celular; el resumen de la jornada, en el servidor.
// Están aquí juntas para probarlas sin GPS.

export const RADIO_LLEGADA_M = 50    // a esta distancia del pin se cuenta como "en la tienda"
export const RADIO_SALIDA_M = 80     // más lejos que esto ya se fue (margen para el GPS que brinca)
export const PRECISION_MAX_M = 100   // lecturas peores se ignoran
export const PERMANENCIA_S = 60      // pasar enfrente no es visita: hay que quedarse un minuto
export const CONFIRMAR_SALIDA_S = 30 // la salida se confirma con una segunda lectura
export const HUECO_MAX_S = 15 * 60   // si la app estuvo cerrada, la salida es la última vez que se vio cerca

const seg = (a, b) => (Date.parse(b) - Date.parse(a)) / 1000

/** Distancia en metros entre dos puntos { lat, lng } (haversine). */
export function distanciaM(a, b) {
  const R = 6371000
  const rad = x => (Number(x) * Math.PI) / 180
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

/** Cliente con pin más cercano a la lectura: { cliente, distancia } o null. */
export function masCercano(lectura, clientes) {
  let mejor = null
  for (const c of clientes) {
    if (c.latitud == null || c.longitud == null) continue
    const d = distanciaM(lectura, { lat: Number(c.latitud), lng: Number(c.longitud) })
    if (!mejor || d < mejor.distancia) mejor = { cliente: c, distancia: d }
  }
  return mejor
}

export const ESTADO_INICIAL = { abierta: null, candidato: null, saliendo: null }

/**
 * Procesa una lectura del GPS { lat, lng, precision, momento (ISO) }.
 * estado: { abierta: { id_local, cliente_id, llegada, ultimaCerca } | null,
 *           candidato: { cliente_id, desde, lat, lng, distancia, precision } | null,
 *           saliendo: { desde } | null }
 * Devuelve { estado, eventos: [{ tipo: 'llegada'|'salida', ... }] }.
 * nuevoId: función que genera el id_local de la visita (inyectable para probar).
 */
export function procesarLectura(estado, lectura, clientes, nuevoId = () => crypto.randomUUID()) {
  const eventos = []
  if (lectura.precision != null && lectura.precision > PRECISION_MAX_M) return { estado, eventos }
  let { abierta, candidato, saliendo } = estado ?? ESTADO_INICIAL

  // ¿Sigue en la tienda?
  if (abierta) {
    const cliente = clientes.find(c => c.id === abierta.cliente_id)
    const d = cliente && cliente.latitud != null ? distanciaM(lectura, { lat: Number(cliente.latitud), lng: Number(cliente.longitud) }) : Infinity
    const hueco = seg(abierta.ultimaCerca, lectura.momento) > HUECO_MAX_S
    if (d <= RADIO_SALIDA_M && !hueco) {
      return { estado: { abierta: { ...abierta, ultimaCerca: lectura.momento }, candidato: null, saliendo: null }, eventos }
    }
    // Se alejó (o la app estuvo cerrada mucho tiempo): confirmar salida
    const lejisimos = d > RADIO_SALIDA_M * 3
    if (hueco || lejisimos || (saliendo && seg(saliendo.desde, lectura.momento) >= CONFIRMAR_SALIDA_S)) {
      const momento = hueco ? abierta.ultimaCerca : (saliendo?.desde ?? lectura.momento)
      eventos.push({ tipo: 'salida', id_local: abierta.id_local, cliente_id: abierta.cliente_id, momento })
      abierta = null; saliendo = null; candidato = null
      if (hueco && d <= RADIO_SALIDA_M) {
        // Volvió a abrir la app ya en la misma tienda: empieza otra visita
        candidato = { cliente_id: cliente.id, desde: lectura.momento, lat: lectura.lat, lng: lectura.lng, distancia: d, precision: lectura.precision ?? null }
        return { estado: { abierta, candidato, saliendo }, eventos }
      }
    } else {
      return { estado: { abierta, candidato: null, saliendo: saliendo ?? { desde: lectura.momento } }, eventos }
    }
  }

  // ¿Llegó a una tienda?
  const cerca = masCercano(lectura, clientes)
  if (!cerca || cerca.distancia > RADIO_LLEGADA_M) return { estado: { abierta, candidato: null, saliendo: null }, eventos }
  if (!candidato || candidato.cliente_id !== cerca.cliente.id || seg(candidato.desde, lectura.momento) > HUECO_MAX_S) {
    candidato = { cliente_id: cerca.cliente.id, desde: lectura.momento, lat: lectura.lat, lng: lectura.lng, distancia: cerca.distancia, precision: lectura.precision ?? null }
    return { estado: { abierta, candidato, saliendo: null }, eventos }
  }
  if (seg(candidato.desde, lectura.momento) < PERMANENCIA_S) return { estado: { abierta, candidato, saliendo: null }, eventos }

  const id_local = nuevoId()
  eventos.push({
    tipo: 'llegada', id_local, cliente_id: candidato.cliente_id, momento: candidato.desde,
    lat: candidato.lat, lng: candidato.lng, precision: candidato.precision,
  })
  return { estado: { abierta: { id_local, cliente_id: candidato.cliente_id, llegada: candidato.desde, ultimaCerca: lectura.momento }, candidato: null, saliendo: null }, eventos }
}

// ───────── Fechas en hora de México ─────────

export const ZONA = 'America/Mexico_City'
export const fechaMX = ts => new Date(ts).toLocaleDateString('en-CA', { timeZone: ZONA })
export const horaMX = ts => new Date(ts).toLocaleTimeString('en-GB', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', hour12: false })

/** "1 h 05 min", "12 min" */
export function duracion(minutos) {
  const m = Math.round(Number(minutos) || 0)
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`
}

/**
 * Resumen de la jornada de un vendedor en un día.
 * visitas: [{ cliente_id, llegada, salida }]  ventas: [{ cliente_id, momento, total }]
 * planeados: ids de clientes de la ruta. horario: { inicio: 'HH:MM', fin: 'HH:MM' }
 */
export function resumirJornada({ visitas = [], ventas = [], planeados = [], horario = { inicio: '07:00', fin: '19:00' } }) {
  const orden = [...visitas].sort((a, b) => Date.parse(a.llegada) - Date.parse(b.llegada))
  const momentos = [
    ...orden.flatMap(v => [v.llegada, v.salida].filter(Boolean)),
    ...ventas.map(v => v.momento),
  ].sort((a, b) => Date.parse(a) - Date.parse(b))

  let enTiendas = 0
  const muertos = []
  orden.forEach((v, i) => {
    if (v.salida) enTiendas += seg(v.llegada, v.salida) / 60
    const sig = orden[i + 1]
    if (v.salida && sig && Date.parse(sig.llegada) > Date.parse(v.salida)) {
      muertos.push({ desde: v.salida, hasta: sig.llegada, minutos: seg(v.salida, sig.llegada) / 60 })
    }
  })
  const visitados = new Set([...orden.map(v => v.cliente_id), ...ventas.map(v => v.cliente_id)])
  const planeadosSet = new Set(planeados)
  const conVenta = new Set(ventas.map(v => v.cliente_id))
  const fuera = momentos.filter(m => horaMX(m) < horario.inicio || horaMX(m) > horario.fin)
  const cerradas = orden.filter(v => v.salida)

  return {
    inicio: momentos[0] ?? null,
    fin: momentos.at(-1) ?? null,
    visitas: orden.length,
    visitados: visitados.size,
    planeados: planeadosSet.size,
    visitados_de_ruta: [...visitados].filter(c => planeadosSet.has(c)).length,
    fuera_de_ruta: [...visitados].filter(c => !planeadosSet.has(c)).length,
    sin_visitar: [...planeadosSet].filter(c => !visitados.has(c)),
    con_venta: conVenta.size,
    minutos_en_tiendas: Math.round(enTiendas),
    minutos_promedio: cerradas.length ? Math.round(enTiendas / cerradas.length) : null,
    minutos_muertos: Math.round(muertos.reduce((s, m) => s + m.minutos, 0)),
    muertos: muertos.map(m => ({ ...m, minutos: Math.round(m.minutos) })),
    fuera_de_horario: fuera.length,
    total_ventas: Math.round(ventas.reduce((s, v) => s + Number(v.total || 0), 0) * 100) / 100,
  }
}
