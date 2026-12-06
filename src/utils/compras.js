// Compras: cantidades sugeridas, costo promedio y mensaje para el proveedor.
// Lo usan el servidor y las pantallas, para que lo que se ve sea lo que se guarda.

export const DIAS_AVISO_PAGO = 7

const redondear = (n, d = 3) => Math.round(Number(n) * 10 ** d) / 10 ** d

/**
 * Cuánto pedir de un insumo que está en su mínimo: lo necesario para llegar
 * al doble del mínimo, descontando lo que ya viene en camino, redondeado a
 * presentaciones completas (bultos, cajas) si el insumo tiene una.
 */
export function cantidadSugerida({ stock_actual, stock_minimo, contenido_compra }, enCamino = 0) {
  const minimo = Number(stock_minimo)
  if (!(minimo > 0)) return 0
  const falta = minimo * 2 - Number(stock_actual) - Number(enCamino)
  if (falta <= 0) return 0
  const contenido = Number(contenido_compra)
  if (contenido > 0) return redondear(Math.ceil(redondear(falta / contenido, 6)) * contenido)
  return redondear(Math.ceil(falta * 100) / 100)
}

/** Costo promedio ponderado después de recibir `cantidad` a `precio`. */
export function costoPromedio(stockActual, costoActual, cantidad, precio) {
  const stock = Math.max(0, Number(stockActual))
  const total = stock + Number(cantidad)
  if (!(total > 0)) return Number(precio)
  if (!(stock > 0)) return redondear(precio, 4)
  return redondear((stock * Number(costoActual) + Number(cantidad) * Number(precio)) / total, 4)
}

/** "3 × Bulto de 25 kg" cuando la cantidad es múltiplo de la presentación. */
export function enPresentacion(cantidad, contenido, presentacion) {
  const c = Number(contenido)
  if (!(c > 0) || !presentacion) return null
  const n = redondear(Number(cantidad) / c, 3)
  return `${n.toLocaleString('es-MX', { maximumFractionDigits: 2 })} × ${presentacion}`
}

/** Suma días a una fecha AAAA-MM-DD. */
export function sumarDias(fecha, dias) {
  const d = new Date(`${fecha}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + Number(dias))
  return d.toISOString().slice(0, 10)
}

const cant = n => Number(n).toLocaleString('es-MX', { maximumFractionDigits: 3 })

/** Texto de la orden para mandarla por WhatsApp (sin precios: el proveedor pone los suyos). */
export function mensajeOrdenCompra({ folio, empresa, proveedor, lineas, notas }) {
  const renglones = lineas.map(l => {
    const pres = enPresentacion(l.cantidad, l.contenido_compra, l.presentacion_compra)
    return `• ${l.nombre}: ${cant(l.cantidad)} ${String(l.unidad ?? '').toLowerCase()}${pres ? ` (${pres})` : ''}`
  })
  return [
    `Hola${proveedor?.contacto ? ` ${proveedor.contacto}` : ''}, le escribimos de ${empresa}.`,
    `Pedido #${folio}:`,
    ...renglones,
    ...(notas ? ['', notas] : []),
    '',
    '¿Nos confirma cuándo lo puede entregar? Gracias.',
  ].join('\n')
}

/** Enlace de WhatsApp; los números de 10 dígitos se toman como de México. */
export function enlaceWhatsApp(telefono, texto) {
  let n = String(telefono ?? '').replace(/\D/g, '')
  if (!n) return null
  if (n.length === 10) n = `52${n}`
  return `https://wa.me/${n}?text=${encodeURIComponent(texto)}`
}
