// Lotes y caducidad. Lo usan el servidor (carga de camioneta, producción)
// y las pantallas, para que la sugerencia que se ve sea la que se aplica.

export const DIAS_AVISO_CADUCIDAD = 15

// Fecha de hoy en Nayarit/Jalisco (AAAA-MM-DD), no la del servidor en UTC
export function hoyMX(fecha = new Date()) {
  return fecha.toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
}

export function diasParaCaducar(caducaEn, hoy = hoyMX()) {
  if (!caducaEn) return null
  return Math.round((Date.parse(caducaEn) - Date.parse(hoy)) / 86400000)
}

// 'caducado' | 'por_caducar' | 'vigente' | 'sin_caducidad'
export function estadoLote(lote, hoy = hoyMX(), diasAviso = DIAS_AVISO_CADUCIDAD) {
  const dias = diasParaCaducar(lote.caduca_en, hoy)
  if (dias === null) return 'sin_caducidad'
  if (dias < 0) return 'caducado'
  if (dias <= diasAviso) return 'por_caducar'
  return 'vigente'
}

// Primero lo que caduca antes; lo que no tiene caducidad al final
export function ordenFEFO(a, b) {
  if (a.caduca_en !== b.caduca_en) {
    if (!a.caduca_en) return 1
    if (!b.caduca_en) return -1
    return a.caduca_en < b.caduca_en ? -1 : 1
  }
  return String(a.fecha_produccion ?? '').localeCompare(String(b.fecha_produccion ?? ''))
}

/**
 * De qué lotes sale una cantidad: primero el stock sin lote (es el más viejo:
 * existía antes de los lotes o se ajustó a mano), luego los lotes por fecha
 * de caducidad. Los lotes caducados no salen.
 *
 * lotes: [{ id, codigo, caduca_en, fecha_produccion, cantidad_disponible }]
 * stockTotal: stock_actual del artículo (incluye lo que no tiene lote)
 * → { asignacion: [{ lote_id, codigo, caduca_en, cantidad }], faltan, caducadas, disponible }
 */
export function asignarFEFO(lotes, cantidad, stockTotal, hoy = hoyMX()) {
  const conLote = lotes.filter(l => Number(l.cantidad_disponible) > 0)
  const enLotes = conLote.reduce((s, l) => s + Number(l.cantidad_disponible), 0)
  const sinLote = Math.max(0, Number(stockTotal) - enLotes)
  const caducadas = conLote.filter(l => estadoLote(l, hoy) === 'caducado').reduce((s, l) => s + Number(l.cantidad_disponible), 0)
  const vigentes = conLote.filter(l => estadoLote(l, hoy) !== 'caducado').sort(ordenFEFO)

  const asignacion = []
  let resta = Number(cantidad)
  const tomar = (lote, max) => {
    const n = Math.min(resta, max)
    if (n <= 0) return
    asignacion.push({ lote_id: lote?.id ?? null, codigo: lote?.codigo ?? null, caduca_en: lote?.caduca_en ?? null, cantidad: n })
    resta -= n
  }
  tomar(null, sinLote)
  for (const l of vigentes) tomar(l, Number(l.cantidad_disponible))

  const disponible = Math.min(Number(stockTotal), sinLote + vigentes.reduce((s, l) => s + Number(l.cantidad_disponible), 0))
  return { asignacion, faltan: Math.max(0, resta), caducadas, disponible }
}

/**
 * Al cerrar la ruta, a qué lote regresa lo devuelto. Lo vendido salió en
 * orden FEFO, así que lo que queda en la camioneta es de los últimos lotes:
 * se llena desde el último cargado hacia atrás.
 * cargados: [{ id, cantidad, orden }] → [{ id, devuelta }]
 */
export function repartirDevolucion(cargados, devuelto) {
  let resta = Number(devuelto)
  const salida = []
  for (const c of [...cargados].sort((a, b) => b.orden - a.orden)) {
    const n = Math.min(resta, Number(c.cantidad))
    salida.push({ id: c.id, devuelta: n })
    resta -= n
  }
  return salida
}
