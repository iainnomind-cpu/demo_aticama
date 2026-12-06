import supabase from '../config/supabaseClient.js'
import { aplicar, insertar, ajustar, actualizar, insertada, responderError } from '../lib/operacion.js'
import { empresaParaCrear, filtrarEmpresa } from '../middleware/roleMiddleware.js'
import { estaBajo } from './alertas_controller.js'
import { estadoDeCuenta } from '../../../src/utils/precios.js'
import { hoyMX } from '../../../src/utils/lotes.js'
import { cantidadSugerida, costoPromedio, sumarDias } from '../../../src/utils/compras.js'

// Compras de cada empresa (privadas): proveedores, lista sugerida, órdenes,
// recepción de mercancía y cuentas por pagar. Solo dueño y administración.
// Las lecturas van con el token del usuario (RLS); las escrituras de órdenes,
// recepciones y pagos las hace el servidor después de validar.

const redondear = (n, d = 3) => Math.round(Number(n) * 10 ** d) / 10 ** d
const pesos = n => redondear(n, 2)
const FECHA = /^\d{4}-\d{2}-\d{2}$/

// ───────── Proveedores ─────────

function datosProveedor(body, parcial = false) {
  const d = {}
  if (!parcial || 'nombre' in body) {
    d.nombre = String(body.nombre ?? '').trim()
    if (!d.nombre) return { error: 'Escribe el nombre del proveedor' }
  }
  for (const k of ['contacto', 'notas']) if (k in body) d[k] = String(body[k] ?? '').trim() || null
  if ('telefono' in body) {
    const tel = String(body.telefono ?? '').replace(/[^\d+]/g, '')
    d.telefono = tel || null
  }
  if ('dias_credito' in body) {
    const dias = Number(body.dias_credito || 0)
    if (!Number.isInteger(dias) || dias < 0 || dias > 180) return { error: 'Los días de crédito van de 0 a 180' }
    d.dias_credito = dias
  }
  return { d }
}

// Recepciones a crédito (cargos) y pagos de cada proveedor, como en cobranza
async function cuentasDe(proveedorIds) {
  if (!proveedorIds.length) return {}
  const [{ data: cargos }, { data: pagos }] = await Promise.all([
    supabase.from('recepciones').select('id, folio, proveedor_id, total, fecha, vence_en, factura, created_at').eq('forma_pago', 'credito').in('proveedor_id', proveedorIds),
    supabase.from('pagos_proveedor').select('proveedor_id, monto, fecha, created_at').in('proveedor_id', proveedorIds),
  ])
  const hoy = new Date(`${hoyMX()}T12:00:00Z`)
  const cuentas = {}
  for (const id of proveedorIds) {
    // Se paga primero la compra más vieja (por fecha de la nota)
    const suyos = (cargos ?? []).filter(c => c.proveedor_id === id)
      .sort((a, b) => a.fecha.localeCompare(b.fecha) || a.created_at.localeCompare(b.created_at))
      .map((c, i) => ({ ...c, created_at: new Date(Date.UTC(2000, 0, 1) + i).toISOString() }))
    const abonos = (pagos ?? []).filter(p => p.proveedor_id === id)
    cuentas[id] = { ...estadoDeCuenta(suyos, abonos, hoy), ultimo_pago: abonos.map(p => p.fecha).sort().at(-1) ?? null }
  }
  return cuentas
}

export async function getProveedores(req, res) {
  const query = req.user.supabaseUser.from('proveedores')
    .select('*, empresas (nombre)')
    .eq('activo', true)
    .order('nombre')
  const { data, error } = await filtrarEmpresa(query, req)
  if (error) return res.status(400).json({ error: error.message })
  const cuentas = await cuentasDe(data.map(p => p.id))
  res.json(data.map(p => {
    const c = cuentas[p.id]
    return {
      ...p,
      saldo: c.saldo,
      vencido: c.vencido,
      a_favor: c.a_favor,
      vence_primero: c.pendientes.map(x => x.vence_en).filter(Boolean).sort()[0] ?? null,
      ultimo_pago: c.ultimo_pago,
    }
  }))
}

export async function createProveedor(req, res) {
  const empresa_id = empresaParaCrear(req, res)
  if (!empresa_id) return
  const { d, error: invalido } = datosProveedor(req.body)
  if (invalido) return res.status(400).json({ error: invalido })
  const { data, error } = await req.user.supabaseUser.from('proveedores').insert([{ ...d, empresa_id }]).select().single()
  if (error) return res.status(400).json({ error: /duplicate|unique/i.test(error.message) ? `Ya existe el proveedor ${d.nombre}` : error.message })
  res.status(201).json(data)
}

export async function updateProveedor(req, res) {
  const { d, error: invalido } = datosProveedor(req.body, true)
  if (invalido) return res.status(400).json({ error: invalido })
  const { data, error } = await req.user.supabaseUser.from('proveedores').update(d).eq('id', req.params.id).select().maybeSingle()
  if (error) return res.status(400).json({ error: /duplicate|unique/i.test(error.message) ? `Ya existe el proveedor ${d.nombre}` : error.message })
  if (!data) return res.status(404).json({ error: 'Proveedor no encontrado' })
  res.json(data)
}

export async function deleteProveedor(req, res) {
  const { id } = req.params
  const { data: prov } = await req.user.supabaseUser.from('proveedores').select('id, nombre').eq('id', id).maybeSingle()
  if (!prov) return res.status(404).json({ error: 'Proveedor no encontrado' })
  const saldo = (await cuentasDe([id]))[id].saldo
  if (saldo > 0) return res.status(400).json({ error: `No se puede dar de baja: se le deben $${saldo.toFixed(2)}` })
  const { error } = await req.user.supabaseUser.from('proveedores').update({ activo: false }).eq('id', id)
  if (error) return res.status(400).json({ error: error.message })
  // Sus insumos se quedan sin proveedor habitual
  await supabase.from('insumos').update({ proveedor_id: null }).eq('proveedor_id', id)
  res.json({ id, activo: false })
}

/**
 * GET /api/compras/proveedores/:id/estado
 * Compras a crédito, pagos y lo que falta pagar de cada nota.
 */
export async function getEstadoProveedor(req, res) {
  const { id } = req.params
  const { data: proveedor } = await req.user.supabaseUser.from('proveedores').select('*, empresas (nombre)').eq('id', id).maybeSingle()
  if (!proveedor) return res.status(404).json({ error: 'Proveedor no encontrado' })

  const [{ data: recepciones }, { data: pagos }, cuentas] = await Promise.all([
    supabase.from('recepciones')
      .select('id, folio, fecha, forma_pago, total, vence_en, factura, notas, orden_id, ordenes_compra!orden_id (folio), recepcion_lineas (cantidad, precio_unitario, insumos (nombre, unidad_medida), lotes (codigo))')
      .eq('proveedor_id', id).order('fecha', { ascending: false }).limit(50),
    supabase.from('pagos_proveedor').select('id, monto, fecha, metodo, referencia, notas, created_at, perfiles!registrado_por (nombre)').eq('proveedor_id', id),
    cuentasDe([id]),
  ])
  const c = cuentas[id]
  const resta = Object.fromEntries(c.pendientes.map(p => [p.id, p.resta]))

  const movimientos = [
    ...(recepciones ?? []).filter(r => r.forma_pago === 'credito').map(r => ({
      tipo: 'compra', fecha: r.fecha, cargo: Number(r.total), abono: 0, vence_en: r.vence_en,
      detalle: `Compra #${r.folio}${r.factura ? ` · nota ${r.factura}` : ''}`, resta: resta[r.id] ?? 0,
    })),
    ...(pagos ?? []).map(p => ({
      tipo: 'pago', fecha: p.fecha, cargo: 0, abono: Number(p.monto),
      detalle: [p.metodo || 'Pago', p.referencia].filter(Boolean).join(' · '), notas: p.notas, registro: p.perfiles?.nombre ?? null,
    })),
  ].sort((a, b) => a.fecha.localeCompare(b.fecha) || (a.tipo === 'compra' ? -1 : 1))
  let saldo = 0
  for (const m of movimientos) { saldo = pesos(saldo + m.cargo - m.abono); m.saldo = saldo }

  res.json({
    proveedor,
    saldo: c.saldo,
    vencido: c.vencido,
    a_favor: c.a_favor,
    movimientos: movimientos.reverse(),
    compras: (recepciones ?? []).map(r => ({ ...r, total: Number(r.total), resta: r.forma_pago === 'credito' ? (resta[r.id] ?? 0) : 0 })),
  })
}

// ───────── Lista de compras sugerida ─────────

async function enCaminoPorInsumo(req) {
  const { data: ordenes } = await filtrarEmpresa(
    req.user.supabaseUser.from('ordenes_compra').select('id').in('estado', ['abierta', 'parcial']), req)
  const ids = (ordenes ?? []).map(o => o.id)
  if (!ids.length) return {}
  const { data: lineas } = await supabase.from('orden_compra_lineas').select('insumo_id, cantidad, cantidad_recibida').in('orden_id', ids)
  const camino = {}
  for (const l of lineas ?? []) {
    const falta = Number(l.cantidad) - Number(l.cantidad_recibida)
    if (falta > 0) camino[l.insumo_id] = redondear((camino[l.insumo_id] ?? 0) + falta)
  }
  return camino
}

/**
 * GET /api/compras/sugerida
 * Lo que está en su mínimo, agrupado por proveedor habitual.
 * Lo que ya viene en una orden abierta se descuenta.
 */
export async function getSugerida(req, res) {
  const query = req.user.supabaseUser.from('insumos')
    .select('id, nombre, unidad_medida, stock_actual, stock_minimo, costo_unitario, categoria, proveedor_id, presentacion_compra, contenido_compra, empresa_id, empresas (nombre), proveedores (id, nombre, contacto, telefono, activo)')
    .eq('activo', true)
    .order('nombre')
  const [{ data: insumos, error }, camino] = await Promise.all([filtrarEmpresa(query, req), enCaminoPorInsumo(req)])
  if (error) return res.status(400).json({ error: error.message })

  const grupos = new Map()
  for (const i of insumos.filter(estaBajo)) {
    const proveedor = i.proveedores?.activo ? i.proveedores : null
    const clave = `${i.empresa_id}|${proveedor?.id ?? ''}`
    if (!grupos.has(clave)) grupos.set(clave, { empresa_id: i.empresa_id, empresa: i.empresas?.nombre ?? '', proveedor, lineas: [] })
    const en_camino = camino[i.id] ?? 0
    grupos.get(clave).lineas.push({
      insumo_id: i.id, nombre: i.nombre, unidad: i.unidad_medida, categoria: i.categoria,
      stock_actual: Number(i.stock_actual), stock_minimo: Number(i.stock_minimo), en_camino,
      cantidad: cantidadSugerida(i, en_camino), precio_unitario: Number(i.costo_unitario),
      presentacion_compra: i.presentacion_compra, contenido_compra: i.contenido_compra,
    })
  }
  // Primero los que tienen proveedor; "sin proveedor" al final
  const lista = [...grupos.values()].sort((a, b) => (!a.proveedor - !b.proveedor) || (a.proveedor?.nombre ?? '').localeCompare(b.proveedor?.nombre ?? ''))
  res.json(lista)
}

// ───────── Órdenes de compra ─────────

const SELECT_ORDEN = `
  id, folio, empresa_id, proveedor_id, estado, notas, enviada_en, created_at,
  empresas (nombre),
  proveedores (id, nombre, contacto, telefono, dias_credito),
  creador:perfiles!creada_por (nombre),
  orden_compra_lineas (id, insumo_id, cantidad, precio_unitario, cantidad_recibida,
    insumos (nombre, unidad_medida, presentacion_compra, contenido_compra, vida_util_dias, categoria))
`

const conTotal = o => ({
  ...o,
  total: pesos((o.orden_compra_lineas ?? []).reduce((s, l) => s + Number(l.cantidad) * Number(l.precio_unitario), 0)),
})

export async function getOrdenes(req, res) {
  let query = req.user.supabaseUser.from('ordenes_compra').select(SELECT_ORDEN).order('created_at', { ascending: false }).limit(100)
  if (req.query.estado === 'pendientes') query = query.in('estado', ['abierta', 'parcial'])
  else if (req.query.estado) query = query.eq('estado', req.query.estado)
  if (req.query.proveedor_id) query = query.eq('proveedor_id', req.query.proveedor_id)
  const { data, error } = await filtrarEmpresa(query, req)
  if (error) return res.status(400).json({ error: error.message })
  res.json(data.map(conTotal))
}

async function leerProveedor(req, id) {
  if (!id) return null
  const { data } = await req.user.supabaseUser.from('proveedores').select('id, nombre, empresa_id, dias_credito, activo').eq('id', id).maybeSingle()
  return data
}

// Revisa las líneas: cantidades, precios e insumos de la misma empresa que el proveedor
async function validarLineas(req, lineas, empresa_id, { conPrecio = true } = {}) {
  if (!Array.isArray(lineas) || lineas.length === 0) return { error: 'Agrega al menos un insumo' }
  const ids = lineas.map(l => l.insumo_id)
  const { data: insumos } = await req.user.supabaseUser.from('insumos').select('id, nombre, empresa_id, categoria, activo').in('id', ids)
  const porId = new Map((insumos ?? []).map(i => [i.id, i]))
  const limpias = []
  for (const l of lineas) {
    const ins = porId.get(l.insumo_id)
    if (!ins || !ins.activo) return { error: 'Uno de los insumos no existe' }
    if (ins.empresa_id !== empresa_id) return { error: `${ins.nombre} es de otra empresa` }
    const cantidad = Number(l.cantidad)
    if (!(cantidad > 0)) return { error: `Indica cuánto de ${ins.nombre}` }
    const precio = Number(l.precio_unitario ?? 0)
    if (!(precio >= 0) || (conPrecio && l.precio_unitario === undefined)) return { error: `Precio inválido en ${ins.nombre}` }
    limpias.push({ ...l, ins, cantidad: redondear(cantidad), precio_unitario: redondear(precio, 4) })
  }
  return { lineas: limpias }
}

/**
 * POST /api/compras/ordenes { proveedor_id, lineas: [{ insumo_id, cantidad, precio_unitario }], notas }
 */
export async function crearOrden(req, res) {
  const proveedor = await leerProveedor(req, req.body.proveedor_id)
  if (!proveedor || !proveedor.activo) return res.status(400).json({ error: 'Elige el proveedor' })
  const { lineas, error: invalido } = await validarLineas(req, req.body.lineas, proveedor.empresa_id, { conPrecio: false })
  if (invalido) return res.status(400).json({ error: invalido })
  if (new Set(lineas.map(l => l.insumo_id)).size !== lineas.length) return res.status(400).json({ error: 'Hay un insumo repetido' })

  const { data: orden, error } = await supabase.from('ordenes_compra')
    .insert([{ proveedor_id: proveedor.id, notas: String(req.body.notas ?? '').trim() || null, creada_por: req.user.id }])
    .select().single()
  if (error) return res.status(400).json({ error: error.message })
  const { error: errLineas } = await supabase.from('orden_compra_lineas').insert(lineas.map(l => ({
    orden_id: orden.id, insumo_id: l.insumo_id, cantidad: l.cantidad, precio_unitario: l.precio_unitario,
  })))
  if (errLineas) {
    await supabase.from('ordenes_compra').delete().eq('id', orden.id)
    return res.status(400).json({ error: errLineas.message })
  }
  const { data } = await supabase.from('ordenes_compra').select(SELECT_ORDEN).eq('id', orden.id).single()
  res.status(201).json(conTotal(data))
}

async function leerOrden(req, id) {
  const { data } = await req.user.supabaseUser.from('ordenes_compra').select(SELECT_ORDEN).eq('id', id).maybeSingle()
  return data
}

/** POST /api/compras/ordenes/:id/enviada — se mandó por WhatsApp */
export async function marcarEnviada(req, res) {
  const orden = await leerOrden(req, req.params.id)
  if (!orden) return res.status(404).json({ error: 'Orden no encontrada' })
  const { data } = await supabase.from('ordenes_compra').update({ enviada_en: new Date().toISOString() }).eq('id', orden.id).select('id, enviada_en').single()
  res.json(data)
}

/**
 * POST /api/compras/ordenes/:id/cancelar
 * Si no ha llegado nada se cancela; si ya llegó una parte, se cierra con lo recibido.
 */
export async function cancelarOrden(req, res) {
  const orden = await leerOrden(req, req.params.id)
  if (!orden) return res.status(404).json({ error: 'Orden no encontrada' })
  if (!['abierta', 'parcial'].includes(orden.estado)) return res.status(409).json({ error: `La orden #${orden.folio} ya está ${orden.estado}` })
  const estado = orden.estado === 'parcial' ? 'recibida' : 'cancelada'
  await supabase.from('ordenes_compra').update({ estado, notas: [orden.notas, req.body?.motivo && `Cerrada: ${req.body.motivo}`].filter(Boolean).join(' · ') || null }).eq('id', orden.id)
  res.json({ id: orden.id, estado })
}

// ───────── Recepción de mercancía ─────────

/**
 * POST /api/compras/recepciones
 * { proveedor_id, orden_id?, fecha?, forma_pago: 'contado'|'credito', dias_credito?, factura?, notas?,
 *   lineas: [{ insumo_id, orden_linea_id?, cantidad, precio_unitario, caduca_en? }] }
 * Sube el inventario, crea el lote (menos el empaque sin caducidad), actualiza el
 * costo promedio y, si es a crédito, queda la cuenta por pagar.
 */
export async function registrarRecepcion(req, res) {
  const b = req.body
  const proveedor = await leerProveedor(req, b.proveedor_id)
  if (!proveedor || !proveedor.activo) return res.status(400).json({ error: 'Elige el proveedor' })
  if (!['contado', 'credito'].includes(b.forma_pago)) return res.status(400).json({ error: 'Indica si se pagó de contado o a crédito' })

  const hoy = hoyMX()
  const fecha = b.fecha || hoy
  if (!FECHA.test(fecha) || fecha > hoy) return res.status(400).json({ error: 'La fecha de recepción no puede ser futura' })

  let vence_en = null
  if (b.forma_pago === 'credito') {
    const dias = b.dias_credito === undefined || b.dias_credito === '' ? proveedor.dias_credito : Number(b.dias_credito)
    if (!Number.isInteger(dias) || dias < 1 || dias > 180) {
      return res.status(400).json({ error: `${proveedor.nombre} no tiene días de crédito; indica a cuántos días se paga` })
    }
    vence_en = sumarDias(fecha, dias)
  }

  const { lineas, error: invalido } = await validarLineas(req, b.lineas, proveedor.empresa_id)
  if (invalido) return res.status(400).json({ error: invalido })
  for (const l of lineas) {
    if (l.caduca_en && (!FECHA.test(l.caduca_en) || l.caduca_en <= fecha)) return res.status(400).json({ error: `La caducidad de ${l.ins.nombre} debe ser posterior a la recepción` })
  }

  // Contra una orden: debe ser del proveedor y seguir abierta; cada línea, de esa orden
  let orden = null
  if (b.orden_id) {
    orden = await leerOrden(req, b.orden_id)
    if (!orden || orden.proveedor_id !== proveedor.id) return res.status(400).json({ error: 'La orden no es de este proveedor' })
    if (!['abierta', 'parcial'].includes(orden.estado)) return res.status(409).json({ error: `La orden #${orden.folio} ya está ${orden.estado}` })
    for (const l of lineas) {
      if (!l.orden_linea_id) continue
      const ol = orden.orden_compra_lineas.find(x => x.id === l.orden_linea_id)
      if (!ol || ol.insumo_id !== l.insumo_id) return res.status(400).json({ error: `${l.ins.nombre} no corresponde a la orden #${orden.folio}` })
    }
  } else if (lineas.some(l => l.orden_linea_id)) {
    return res.status(400).json({ error: 'Falta la orden de compra' })
  }

  // Recepción, existencias, costo promedio, lotes, movimientos y avance de la orden: todo junto o nada
  const total = pesos(lineas.reduce((s, l) => s + l.cantidad * l.precio_unitario, 0))
  const recepcionId = crypto.randomUUID()
  const factura = String(b.factura ?? '').trim() || null
  const origen = `Compra a ${proveedor.nombre}${factura ? ` · nota ${factura}` : ''}`
  const ops = [insertar('recepciones', {
    id: recepcionId, proveedor_id: proveedor.id, orden_id: orden?.id ?? null, fecha, forma_pago: b.forma_pago, total, vence_en,
    factura, notas: String(b.notas ?? '').trim() || null, recibida_por: req.user.id,
  })]
  const { data: actuales } = await supabase.from('insumos').select('id, nombre, unidad_medida, stock_actual, costo_unitario, categoria').in('id', lineas.map(l => l.insumo_id))
  const resultado = []
  const recibido = {}
  for (const l of lineas) {
    const ins = actuales.find(x => x.id === l.insumo_id)
    const costo = costoPromedio(ins.stock_actual, ins.costo_unitario, l.cantidad, l.precio_unitario)
    ops.push(ajustar('insumos', 'stock_actual', ins.id, l.cantidad))
    ops.push(actualizar('insumos', ins.id, { costo_unitario: costo }))

    // El empaque sin caducidad no necesita lote
    const loteId = ins.categoria !== 'empaque' || l.caduca_en ? crypto.randomUUID() : null
    if (loteId) {
      ops.push(insertar('lotes', {
        id: loteId, insumo_id: ins.id, recepcion_id: recepcionId, fecha_produccion: fecha, caduca_en: l.caduca_en || null,
        cantidad_inicial: l.cantidad, cantidad_disponible: l.cantidad, notas: origen,
      }))
    }
    ops.push(insertar('recepcion_lineas', {
      recepcion_id: recepcionId, insumo_id: ins.id, orden_linea_id: l.orden_linea_id || null,
      cantidad: l.cantidad, precio_unitario: l.precio_unitario, lote_id: loteId,
    }))
    ops.push(insertar('movimientos_inventario', {
      tipo_movimiento: 'ENTRADA', entidad_tipo: 'INSUMO', entidad_id: ins.id, cantidad: l.cantidad,
      referencia_id: recepcionId, usuario_id: req.user.id, lote_id: loteId, notas: origen,
    }))
    if (l.orden_linea_id) {
      ops.push(ajustar('orden_compra_lineas', 'cantidad_recibida', l.orden_linea_id, l.cantidad))
      recibido[l.orden_linea_id] = (recibido[l.orden_linea_id] ?? 0) + l.cantidad
    }
    resultado.push({ insumo_id: ins.id, nombre: ins.nombre, unidad: ins.unidad_medida, cantidad: l.cantidad, precio_unitario: l.precio_unitario, costo_anterior: Number(ins.costo_unitario), costo_nuevo: costo, loteId })
  }

  let estado_orden = null
  if (orden) {
    estado_orden = orden.orden_compra_lineas.every(ol => Number(ol.cantidad_recibida) + (recibido[ol.id] ?? 0) >= Number(ol.cantidad)) ? 'recibida' : 'parcial'
    // Solo si la orden sigue abierta: si otra recepción la cerró, se rechaza esta completa
    ops.push(actualizar('ordenes_compra', orden.id, { estado: estado_orden }, { donde: { estado: orden.estado }, mensaje: `La orden #${orden.folio} cambió mientras se guardaba; vuelve a intentarlo` }))
  }

  let guardado
  try { guardado = await aplicar(ops) } catch (e) { return responderError(res, e) }
  const recepcion = insertada(guardado, 'recepciones')
  const lotes = guardado.filter(g => g.tabla === 'lotes').map(g => g.fila)
  for (const x of resultado) {
    const lote = lotes.find(l => l.id === x.loteId)
    x.lote = lote ? { id: lote.id, codigo: lote.codigo, caduca_en: lote.caduca_en } : null
    delete x.loteId
  }

  res.status(201).json({ ...recepcion, total: Number(recepcion.total), proveedor: proveedor.nombre, lineas: resultado, estado_orden })
}

export async function getRecepciones(req, res) {
  let query = req.user.supabaseUser.from('recepciones')
    .select('id, folio, fecha, forma_pago, total, vence_en, factura, notas, created_at, proveedores (nombre), empresas (nombre), ordenes_compra!orden_id (folio), quien:perfiles!recibida_por (nombre), recepcion_lineas (cantidad, precio_unitario, insumos (nombre, unidad_medida), lotes (codigo, caduca_en))')
    .order('fecha', { ascending: false }).order('created_at', { ascending: false }).limit(100)
  if (req.query.proveedor_id) query = query.eq('proveedor_id', req.query.proveedor_id)
  const { data, error } = await filtrarEmpresa(query, req)
  if (error) return res.status(400).json({ error: error.message })
  res.json(data.map(r => ({ ...r, total: Number(r.total) })))
}

// ───────── Pagos a proveedores ─────────

/** POST /api/compras/pagos { proveedor_id, monto, fecha?, metodo?, referencia?, notas? } */
export async function registrarPago(req, res) {
  const proveedor = await leerProveedor(req, req.body.proveedor_id)
  if (!proveedor) return res.status(400).json({ error: 'Elige el proveedor' })
  const monto = pesos(req.body.monto)
  if (!(monto > 0)) return res.status(400).json({ error: 'Monto inválido' })
  const hoy = hoyMX()
  const fecha = req.body.fecha || hoy
  if (!FECHA.test(fecha) || fecha > hoy) return res.status(400).json({ error: 'La fecha del pago no puede ser futura' })

  const { saldo } = (await cuentasDe([proveedor.id]))[proveedor.id]
  if (monto > saldo + 0.001) return res.status(400).json({ error: saldo > 0 ? `A ${proveedor.nombre} solo se le deben $${saldo.toFixed(2)}` : `No se le debe nada a ${proveedor.nombre}` })

  const { data, error } = await supabase.from('pagos_proveedor').insert([{
    proveedor_id: proveedor.id, monto, fecha,
    metodo: String(req.body.metodo ?? '').trim() || null,
    referencia: String(req.body.referencia ?? '').trim() || null,
    notas: String(req.body.notas ?? '').trim() || null,
    registrado_por: req.user.id,
  }]).select().single()
  if (error) return res.status(400).json({ error: error.message })
  res.status(201).json({ ...data, saldo: pesos(saldo - monto) })
}

/** Pagos que vencen pronto o ya vencieron, para la campanita */
export async function pagosPorVencer(req, diasAviso) {
  const { data: proveedores } = await filtrarEmpresa(
    req.user.supabaseUser.from('proveedores').select('id, nombre, empresas (nombre)').eq('activo', true), req)
  if (!proveedores?.length) return []
  const cuentas = await cuentasDe(proveedores.map(p => p.id))
  const hoy = hoyMX()
  const limite = sumarDias(hoy, diasAviso)
  const alertas = []
  for (const p of proveedores) {
    for (const c of cuentas[p.id].pendientes) {
      if (!c.vence_en || c.vence_en > limite) continue
      const dias = Math.round((Date.parse(c.vence_en) - Date.parse(hoy)) / 86400000)
      alertas.push({
        id: c.id, tipo: 'pago', nombre: p.nombre, empresa: p.empresas?.nombre ?? null, proveedor_id: p.id,
        folio: c.folio, monto: c.resta, vence_en: c.vence_en, dias, vencido: dias < 0, agotado: false,
      })
    }
  }
  return alertas.sort((a, b) => a.dias - b.dias)
}
