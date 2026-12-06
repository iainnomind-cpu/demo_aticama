import supabase from '../config/supabaseClient.js'
import { estadoDeCuenta } from '../../../src/utils/precios.js'
import { hoyMX } from '../../../src/utils/lotes.js'
import { sumarDias } from '../../../src/utils/compras.js'
import { fechaMX } from '../../../src/utils/visitas.js'

// Reportes para los socios. Cada empresa ve solo su dinero: ventas, merma,
// cartera y efectivo de las empresas a las que pertenece el usuario.
// Las visitas (rutas y vendedores son compartidos) solo dan tiempos y conteos.

const redondear = n => Math.round(Number(n) * 100) / 100
const nombreProducto = p => [p?.nombre, p?.presentacion].filter(Boolean).join(' ')
const momentoVenta = v => v.registrada_en ?? v.created_at
const FECHA = /^\d{4}-\d{2}-\d{2}$/

function misEmpresas(req) {
  const mias = (req.user.perfil.empresas ?? []).map(e => e.id)
  return req.empresaId ? mias.filter(e => e === req.empresaId) : mias
}

/** Suma en un acumulador por clave */
function acumular(mapa, clave, base, f) {
  const x = (mapa[clave] ??= { ...base })
  f(x)
  return x
}

/**
 * GET /api/reportes?desde=AAAA-MM-DD&hasta=AAAA-MM-DD (por omisión, los últimos 30 días)
 */
export async function getReportes(req, res) {
  const hoy = hoyMX()
  let hasta = FECHA.test(req.query.hasta ?? '') ? req.query.hasta : hoy
  let desde = FECHA.test(req.query.desde ?? '') ? req.query.desde : sumarDias(hasta, -29)
  if (desde > hasta) [desde, hasta] = [hasta, desde]
  if (Date.parse(hasta) - Date.parse(desde) > 400 * 86400000) desde = sumarDias(hasta, -400)
  const empresas = misEmpresas(req)
  if (!empresas.length) return res.status(403).json({ error: 'No perteneces a ninguna empresa' })

  // Margen de un día para las ventas que se registraron sin señal y se subieron después
  const desdeTs = new Date(`${sumarDias(desde, -1)}T00:00:00-06:00`).toISOString()
  const hastaTs = new Date(`${sumarDias(hasta, 1)}T00:00:00-06:00`).toISOString()
  const enRango = ts => { const f = fechaMX(ts); return f >= desde && f <= hasta }

  const [ventasR, visitasR, incidenciasR, cortesR, cargosR, creditoR, abonosR, empresasR] = await Promise.all([
    supabase.from('ventas')
      .select('id, entrega_id, cliente_id, producto_id, cantidad, total, forma_pago, pedido_id, empresa_id, created_at, registrada_en, productos (nombre, presentacion), clientes (nombre, municipio, latitud, longitud), entregas (ruta_id, distribuidor_id, rutas (nombre), perfiles!distribuidor_id (nombre))')
      .in('empresa_id', empresas).gte('created_at', desdeTs).lt('created_at', hastaTs),
    supabase.from('visitas')
      .select('id, entrega_id, cliente_id, vendedor_id, llegada, salida, entregas (ruta_id, rutas (nombre)), perfiles!vendedor_id (nombre)')
      .gte('llegada', desdeTs).lt('llegada', hastaTs),
    supabase.from('incidencias')
      .select('id, tipo, origen, estado, cantidad, empresa_id, producto_id, created_at, productos (nombre, presentacion, precio_venta)')
      .in('empresa_id', empresas).in('estado', ['aceptada', 'rechazada']).gte('created_at', desdeTs).lt('created_at', hastaTs),
    supabase.from('cortes_ruta')
      .select('id, entrega_id, detalle_empresas, created_at, entregas (distribuidor_id, rutas (nombre), perfiles!distribuidor_id (nombre))')
      .gte('created_at', desdeTs).lt('created_at', hastaTs),
    supabase.from('cargos_vendedor')
      .select('id, vendedor_id, empresa_id, monto, concepto, estado, created_at, perfiles!vendedor_id (nombre)')
      .in('empresa_id', empresas).eq('estado', 'pendiente'),
    supabase.from('ventas').select('cliente_id, empresa_id, total, created_at, vence_en, clientes (nombre)').eq('forma_pago', 'credito').in('empresa_id', empresas),
    supabase.from('abonos').select('cliente_id, empresa_id, monto, created_at').in('empresa_id', empresas),
    supabase.from('empresas').select('id, nombre'),
  ])
  const fallo = [ventasR, visitasR, incidenciasR, cortesR, cargosR, creditoR, abonosR].find(r => r.error)
  if (fallo) return res.status(400).json({ error: fallo.error.message })
  const nombreEmpresa = id => (empresasR.data ?? []).find(e => e.id === id)?.nombre ?? ''

  // ───────── Ventas ─────────
  const ventas = (ventasR.data ?? []).filter(v => enRango(momentoVenta(v)))
  const totales = { ventas: 0, piezas: 0, contado: 0, credito: 0, tickets: 0, clientes: 0 }
  const porProducto = {}, porMunicipio = {}, porRuta = {}, porVendedor = {}, porDia = {}, mapa = {}
  const tickets = new Set(), clientes = new Set()
  for (const v of ventas) {
    const total = Number(v.total), piezas = Number(v.cantidad)
    totales.ventas += total
    totales.piezas += piezas
    totales[v.forma_pago === 'credito' ? 'credito' : 'contado'] += total
    tickets.add(v.pedido_id ?? v.id)
    clientes.add(v.cliente_id)
    const sumar = x => { x.total += total; x.piezas += piezas; (x._clientes ??= new Set()).add(v.cliente_id) }
    acumular(porProducto, v.producto_id, { producto_id: v.producto_id, producto: nombreProducto(v.productos), empresa: nombreEmpresa(v.empresa_id), total: 0, piezas: 0 }, sumar)
    acumular(porMunicipio, v.clientes?.municipio || 'Sin municipio', { municipio: v.clientes?.municipio || 'Sin municipio', total: 0, piezas: 0 }, sumar)
    const ruta = v.entregas?.ruta_id ?? 'sin-ruta'
    acumular(porRuta, ruta, { ruta_id: v.entregas?.ruta_id ?? null, ruta: v.entregas?.rutas?.nombre ?? 'Sin ruta', total: 0, piezas: 0 }, x => { sumar(x); (x._entregas ??= new Set()).add(v.entrega_id) })
    const vend = v.entregas?.distribuidor_id ?? 'sin-vendedor'
    acumular(porVendedor, vend, { vendedor_id: v.entregas?.distribuidor_id ?? null, vendedor: v.entregas?.perfiles?.nombre ?? 'Sin vendedor', total: 0, piezas: 0 }, x => { sumar(x); (x._entregas ??= new Set()).add(v.entrega_id) })
    acumular(porDia, fechaMX(momentoVenta(v)), { fecha: fechaMX(momentoVenta(v)), total: 0, piezas: 0 }, sumar)
    if (v.clientes?.latitud != null && v.clientes?.longitud != null) {
      const p = acumular(mapa, v.cliente_id, {
        cliente_id: v.cliente_id, nombre: v.clientes.nombre, municipio: v.clientes.municipio,
        latitud: Number(v.clientes.latitud), longitud: Number(v.clientes.longitud), total: 0, piezas: 0, productos: {},
      }, x => { x.total += total; x.piezas += piezas })
      p.productos[v.producto_id] = (p.productos[v.producto_id] ?? 0) + piezas
    }
  }
  totales.tickets = tickets.size
  totales.clientes = clientes.size
  totales.ticket_promedio = tickets.size ? redondear(totales.ventas / tickets.size) : 0

  // ───────── Rendimiento (visitas) ─────────
  const visitas = (visitasR.data ?? []).filter(v => enRango(v.llegada))
  const ventaEnVisita = new Set(ventas.map(v => `${v.entrega_id}|${v.cliente_id}`))
  const rend = (lista, clave, base) => {
    const r = {}
    for (const v of lista) {
      acumular(r, clave(v), base(v), x => {
        x.visitas += 1
        if (v.salida) { x._minutos += (Date.parse(v.salida) - Date.parse(v.llegada)) / 60000; x._cerradas += 1 }
        if (ventaEnVisita.has(`${v.entrega_id}|${v.cliente_id}`)) x.con_venta += 1
      })
    }
    return r
  }
  const baseRend = { visitas: 0, con_venta: 0, _minutos: 0, _cerradas: 0 }
  const rendRuta = rend(visitas, v => v.entregas?.ruta_id ?? 'sin-ruta', v => ({ ...baseRend, ruta: v.entregas?.rutas?.nombre ?? 'Sin ruta' }))
  const rendVend = rend(visitas, v => v.vendedor_id, v => ({ ...baseRend, vendedor: v.perfiles?.nombre ?? 'Vendedor' }))

  const cerrar = (mapaVentas, mapaRend, nombre) => {
    const claves = new Set([...Object.keys(mapaVentas), ...Object.keys(mapaRend)])
    return [...claves].map(k => {
      const v = mapaVentas[k] ?? {}, r = mapaRend[k] ?? {}
      return {
        [`${nombre}_id`]: k.startsWith('sin-') ? null : k,
        [nombre]: v[nombre] ?? r[nombre] ?? '',
        total: redondear(v.total ?? 0), piezas: redondear(v.piezas ?? 0),
        clientes: v._clientes?.size ?? 0, salidas: v._entregas?.size ?? 0,
        visitas: r.visitas ?? 0, visitas_con_venta: r.con_venta ?? 0,
        efectividad: r.visitas ? Math.round((r.con_venta / r.visitas) * 100) : null,
        minutos_promedio: r._cerradas ? Math.round(r._minutos / r._cerradas) : null,
        venta_por_visita: r.visitas ? redondear((v.total ?? 0) / r.visitas) : null,
      }
    }).sort((a, b) => b.total - a.total || b.visitas - a.visitas)
  }
  const limpiar = lista => lista.map(({ _clientes, ...x }) => ({ ...x, total: redondear(x.total), piezas: redondear(x.piezas), clientes: _clientes?.size ?? 0 }))

  // ───────── Merma ─────────
  const merma = { aceptada: 0, rechazada: 0, piezas: 0, por_producto: [] }
  const mermaProd = {}
  for (const i of incidenciasR.data ?? []) {
    if (!enRango(i.created_at)) continue
    const monto = redondear(Number(i.cantidad) * Number(i.productos?.precio_venta ?? 0))
    merma[i.estado] = redondear(merma[i.estado] + monto)
    merma.piezas += Number(i.cantidad)
    acumular(mermaProd, i.producto_id, { producto: nombreProducto(i.productos), danado: 0, caducado: 0, monto: 0, cargado_al_vendedor: 0 }, x => {
      x[i.tipo] += Number(i.cantidad)
      if (i.estado === 'aceptada') x.monto = redondear(x.monto + monto)
      else x.cargado_al_vendedor = redondear(x.cargado_al_vendedor + monto)
    })
  }
  merma.por_producto = Object.values(mermaProd).sort((a, b) => (b.monto + b.cargado_al_vendedor) - (a.monto + a.cargado_al_vendedor))
  merma.porcentaje = totales.ventas > 0 ? Math.round((merma.aceptada / totales.ventas) * 1000) / 10 : 0

  // ───────── Cartera (al día de hoy, no depende del periodo) ─────────
  const grupos = {}
  for (const v of creditoR.data ?? []) {
    const g = (grupos[`${v.cliente_id}|${v.empresa_id}`] ??= { cliente: v.clientes?.nombre ?? 'Cliente', empresa: nombreEmpresa(v.empresa_id), cargos: [], abonos: [] })
    g.cargos.push(v)
  }
  for (const a of abonosR.data ?? []) grupos[`${a.cliente_id}|${a.empresa_id}`]?.abonos.push(a)
  const cartera = { saldo: 0, vencido: 0, clientes: 0, mayores: [] }
  for (const g of Object.values(grupos)) {
    const { saldo, vencido } = estadoDeCuenta(g.cargos, g.abonos)
    if (saldo <= 0) continue
    cartera.saldo = redondear(cartera.saldo + saldo)
    cartera.vencido = redondear(cartera.vencido + vencido)
    cartera.clientes += 1
    cartera.mayores.push({ cliente: g.cliente, empresa: g.empresa, saldo, vencido })
  }
  cartera.mayores = cartera.mayores.sort((a, b) => b.vencido - a.vencido || b.saldo - a.saldo).slice(0, 8)

  // ───────── Efectivo (cortes del periodo, solo el bloque de mis empresas) ─────────
  const efectivo = { esperado: 0, entregado: 0, diferencia: 0, cortes: 0, faltantes_pendientes: 0, por_vendedor: [] }
  const efVend = {}
  for (const c of cortesR.data ?? []) {
    if (!enRango(c.created_at)) continue
    const bloques = (Array.isArray(c.detalle_empresas) ? c.detalle_empresas : []).filter(b => empresas.includes(b.empresa_id))
    if (!bloques.length) continue
    efectivo.cortes += 1
    for (const b of bloques) {
      efectivo.esperado = redondear(efectivo.esperado + Number(b.esperado || 0))
      efectivo.entregado = redondear(efectivo.entregado + Number(b.efectivo || 0))
      acumular(efVend, c.entregas?.distribuidor_id ?? 'sin', { vendedor: c.entregas?.perfiles?.nombre ?? 'Vendedor', esperado: 0, entregado: 0, diferencia: 0, pendiente: 0 }, x => {
        x.esperado = redondear(x.esperado + Number(b.esperado || 0))
        x.entregado = redondear(x.entregado + Number(b.efectivo || 0))
        x.diferencia = redondear(x.entregado - x.esperado)
      })
    }
  }
  efectivo.diferencia = redondear(efectivo.entregado - efectivo.esperado)
  for (const c of cargosR.data ?? []) {
    efectivo.faltantes_pendientes = redondear(efectivo.faltantes_pendientes + Number(c.monto))
    acumular(efVend, c.vendedor_id, { vendedor: c.perfiles?.nombre ?? 'Vendedor', esperado: 0, entregado: 0, diferencia: 0, pendiente: 0 }, x => {
      x.pendiente = redondear(x.pendiente + Number(c.monto))
    })
  }
  efectivo.por_vendedor = Object.values(efVend).sort((a, b) => b.pendiente - a.pendiente || a.diferencia - b.diferencia)

  // ───────── Días del periodo (los que no tuvieron venta, en cero) ─────────
  const dias = []
  for (let f = desde; f <= hasta && dias.length < 401; f = sumarDias(f, 1)) {
    const d = porDia[f]
    dias.push({ fecha: f, total: redondear(d?.total ?? 0), piezas: redondear(d?.piezas ?? 0) })
  }

  res.json({
    desde, hasta,
    empresas: empresas.map(nombreEmpresa),
    totales: {
      ...totales,
      ventas: redondear(totales.ventas), piezas: redondear(totales.piezas),
      contado: redondear(totales.contado), credito: redondear(totales.credito),
      visitas: visitas.length,
    },
    por_producto: limpiar(Object.values(porProducto)).sort((a, b) => b.total - a.total),
    por_municipio: limpiar(Object.values(porMunicipio)).sort((a, b) => b.total - a.total),
    por_ruta: cerrar(porRuta, rendRuta, 'ruta'),
    por_vendedor: cerrar(porVendedor, rendVend, 'vendedor'),
    por_dia: dias,
    mapa: Object.values(mapa).map(p => ({ ...p, total: redondear(p.total) })),
    merma, cartera, efectivo,
  })
}
