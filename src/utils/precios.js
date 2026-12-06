// Reglas de precio de una venta. Las usa el servidor (precio oficial) y el
// celular del vendedor (para mostrar el total aunque no haya señal).
//
// Orden:
//  1. Cliente distribuidor con precio de distribuidor en el producto.
//  2. Precio fijo de mayoreo del producto, si el pedido llega a sus cajas.
//  3. Escala de mayoreo de la empresa (X % de descuento desde N cajas).
//  4. Precio de menudeo (precio_venta).
// Las cajas se cuentan sobre todo el pedido, por empresa.

const redondear = n => Math.round(n * 100) / 100

export function cajasEquivalentes(cantidad, piezasPorCaja) {
  return Number(cantidad) / Math.max(1, Number(piezasPorCaja) || 1)
}

// lineas: [{ producto, cantidad }] → { [empresa_id]: cajas completas del pedido }
export function cajasPorEmpresa(lineas) {
  const cajas = {}
  for (const { producto, cantidad } of lineas) {
    if (!producto) continue
    cajas[producto.empresa_id] = (cajas[producto.empresa_id] ?? 0) + cajasEquivalentes(cantidad, producto.piezas_por_caja)
  }
  for (const e in cajas) cajas[e] = Math.floor(cajas[e] + 1e-9)
  return cajas
}

export function precioUnitario({ producto, tipoCliente = 'tienda', cajasPedido = 0, escalas = [] }) {
  const menudeo = Number(producto.precio_venta) || 0
  const precios = (producto.producto_precios ?? []).filter(p => p.activo !== false)

  if (tipoCliente === 'distribuidor') {
    const dist = precios.find(p => p.tipo === 'distribuidor')
    if (dist) return { precio: Number(dist.precio), tipo: 'distribuidor' }
  }

  const fijo = precios.find(p => p.tipo === 'mayoreo')
  if (fijo && Number(fijo.cajas_minimas) > 0 && cajasPedido >= Number(fijo.cajas_minimas)) {
    return { precio: Number(fijo.precio), tipo: 'mayoreo' }
  }

  const escala = escalas
    .filter(e => e.activo !== false && e.empresa_id === producto.empresa_id && cajasPedido >= Number(e.cajas_minimas))
    .sort((a, b) => Number(b.cajas_minimas) - Number(a.cajas_minimas))[0]
  if (escala) {
    return { precio: redondear(menudeo * (1 - Number(escala.descuento_pct) / 100)), tipo: 'mayoreo', descuento_pct: Number(escala.descuento_pct) }
  }

  return { precio: menudeo, tipo: 'menudeo' }
}

// Calcula todas las líneas de un pedido con su precio y total.
// lineas: [{ producto, cantidad }]
export function cotizarPedido({ lineas, tipoCliente, escalas }) {
  const cajas = cajasPorEmpresa(lineas)
  const detalle = lineas.map(({ producto, cantidad }) => {
    const { precio, tipo, descuento_pct } = precioUnitario({
      producto, tipoCliente, cajasPedido: cajas[producto.empresa_id] ?? 0, escalas,
    })
    return { producto, cantidad: Number(cantidad), precio_unitario: precio, tipo_precio: tipo, descuento_pct, total: redondear(precio * Number(cantidad)) }
  })
  return { lineas: detalle, cajas, total: redondear(detalle.reduce((s, l) => s + l.total, 0)) }
}

// Saldo de crédito de un cliente con una empresa. Los abonos pagan primero
// las ventas más antiguas; lo que queda sin pagar con fecha de vencimiento
// pasada es saldo vencido.
// cargos: [{ total, created_at, vence_en }], abonos: [{ monto }]
export function estadoDeCuenta(cargos, abonos, hoy = new Date()) {
  let porAplicar = abonos.reduce((s, a) => s + Number(a.monto), 0)
  const pendientes = []
  for (const c of [...cargos].sort((a, b) => new Date(a.created_at) - new Date(b.created_at))) {
    const total = Number(c.total)
    const pagado = Math.min(total, porAplicar)
    porAplicar = redondear(porAplicar - pagado)
    const resta = redondear(total - pagado)
    if (resta > 0) pendientes.push({ ...c, resta })
  }
  // Fecha de hoy en México: a las 8 pm lo que vence hoy todavía no está vencido
  const hoyTxt = hoy.toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
  const vencido = redondear(pendientes.filter(p => p.vence_en && p.vence_en < hoyTxt).reduce((s, p) => s + p.resta, 0))
  const saldo = redondear(pendientes.reduce((s, p) => s + p.resta, 0) - porAplicar)
  return { saldo, vencido, pendientes, a_favor: porAplicar > 0 ? porAplicar : 0 }
}
