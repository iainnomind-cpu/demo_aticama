import supabase from '../config/supabaseClient.js'
import { filtrarEmpresa } from '../middleware/roleMiddleware.js'
import { sinCostosParaPlanta } from './insumos_controller.js'
import { asignarFEFO, hoyMX } from '../../../src/utils/lotes.js'

// Producción por lote:
// * El dueño produce directo o manda una orden a planta.
// * Planta ve solo lo que hay que surtir (orden_insumos), nunca la receta,
//   y al cerrar captura lo que realmente salió: así se mide el rendimiento.
// * Cada producción descuenta insumos (de sus lotes, si son intermedios),
//   crea el lote de lo producido con su caducidad y deja el consumo
//   registrado para la trazabilidad.

const redondear = n => Math.round(Number(n) * 1000) / 1000
const num = n => Number(n).toLocaleString('es-MX', { maximumFractionDigits: 3 })

const SELECT_PRODUCCION = `
  *,
  recetas (nombre),
  productos (nombre, presentacion),
  insumos (nombre, unidad_medida),
  perfiles (nombre),
  lotes (id, codigo, caduca_en, cantidad_inicial, cantidad_disponible),
  ordenes_produccion!orden_id (folio)
`

export async function getProducciones(req, res) {
  const query = req.user.supabaseUser
    .from('producciones')
    .select(SELECT_PRODUCCION)
    .order('created_at', { ascending: false })
    .limit(50)
  const { data, error } = await filtrarEmpresa(query, req)
  if (error) return res.status(400).json({ error: error.message })
  res.json(sinCostosParaPlanta(req, data, 'costo_total'))
}

// La receta se lee con el token del usuario: RLS garantiza que sea el dueño de su empresa
async function leerReceta(req, receta_id) {
  const { data } = await req.user.supabaseUser
    .from('recetas')
    .select('id, producto_id, insumo_id, rendimiento, receta_insumos (insumo_id, cantidad_requerida)')
    .eq('id', receta_id)
    .eq('activo', true)
    .single()
  return data
}

function consumosDe(receta, multiplicador) {
  return receta.receta_insumos.map(ri => ({ insumo_id: ri.insumo_id, cantidad: redondear(Number(ri.cantidad_requerida) * multiplicador) }))
}

/**
 * Revisa que alcancen los insumos y de qué lote sale cada uno.
 * Un intermedio caducado (pasta vieja) no se usa.
 */
async function planearConsumos(consumos) {
  const ids = consumos.map(c => c.insumo_id)
  const [{ data: insumos }, { data: lotes }] = await Promise.all([
    supabase.from('insumos').select('id, nombre, unidad_medida, stock_actual, costo_unitario').in('id', ids),
    supabase.from('lotes').select('id, codigo, insumo_id, caduca_en, fecha_produccion, cantidad_disponible').in('insumo_id', ids).gt('cantidad_disponible', 0),
  ])
  const porId = new Map((insumos ?? []).map(i => [i.id, i]))
  const plan = [], faltantes = []
  let costo = 0
  for (const c of consumos) {
    const ins = porId.get(c.insumo_id)
    if (!ins) { faltantes.push('Un insumo de la receta ya no existe'); continue }
    const suyos = (lotes ?? []).filter(l => l.insumo_id === c.insumo_id)
    const fefo = asignarFEFO(suyos, c.cantidad, ins.stock_actual)
    if (fefo.faltan > 0) {
      faltantes.push(`${ins.nombre}: se necesitan ${num(c.cantidad)} ${ins.unidad_medida}, hay ${num(fefo.disponible)}` +
        (fefo.caducadas > 0 ? ` (y ${num(fefo.caducadas)} caducado que no se usa)` : ''))
    }
    plan.push({ ins, cantidad: c.cantidad, asignacion: fefo.asignacion, lotes: suyos })
    costo += Number(ins.costo_unitario) * c.cantidad
  }
  return { plan, faltantes, costo: redondear(costo) }
}

async function ejecutarProduccion({ receta_id, producto_id, insumo_id, consumos, esperada, real, orden_id = null, usuario_id, notas }) {
  const { plan, faltantes, costo } = await planearConsumos(consumos)
  if (faltantes.length) return { error: `Stock insuficiente. ${faltantes.join('; ')}` }

  const { data: produccion, error } = await supabase
    .from('producciones')
    .insert([{ receta_id, producto_id, insumo_id, usuario_id, cantidad_producida: real, cantidad_esperada: esperada, costo_total: costo, notas: notas || null, orden_id }])
    .select()
    .single()
  if (error) return { error: error.message }

  // Insumos: stock, lotes y consumo registrado
  for (const p of plan) {
    await supabase.from('insumos').update({ stock_actual: redondear(Number(p.ins.stock_actual) - p.cantidad) }).eq('id', p.ins.id)
    for (const a of p.asignacion.filter(a => a.lote_id)) {
      const lote = p.lotes.find(l => l.id === a.lote_id)
      await supabase.from('lotes').update({ cantidad_disponible: redondear(Number(lote.cantidad_disponible) - a.cantidad) }).eq('id', a.lote_id)
    }
    await supabase.from('produccion_consumos').insert(p.asignacion.map(a => ({
      produccion_id: produccion.id, empresa_id: produccion.empresa_id, insumo_id: p.ins.id, lote_id: a.lote_id, cantidad: a.cantidad,
    })))
    await supabase.from('movimientos_inventario').insert([{
      tipo_movimiento: 'PRODUCCION', entidad_tipo: 'INSUMO', entidad_id: p.ins.id,
      cantidad: -p.cantidad, referencia_id: produccion.id, usuario_id,
    }])
  }

  // Lo producido: stock y lote nuevo (la base pone código y caducidad)
  const tabla = producto_id ? 'productos' : 'insumos'
  const articulo_id = producto_id ?? insumo_id
  const { data: articulo } = await supabase.from(tabla).select('stock_actual').eq('id', articulo_id).single()
  await supabase.from(tabla).update({ stock_actual: redondear(Number(articulo.stock_actual) + real) }).eq('id', articulo_id)
  const { data: lote, error: errLote } = await supabase
    .from('lotes')
    .insert([{ producto_id, insumo_id, produccion_id: produccion.id, fecha_produccion: hoyMX(), cantidad_inicial: real, cantidad_disponible: real }])
    .select()
    .single()
  if (errLote) return { error: `Se produjo pero no se pudo crear el lote: ${errLote.message}` }
  await supabase.from('movimientos_inventario').insert([{
    tipo_movimiento: 'PRODUCCION', entidad_tipo: producto_id ? 'PRODUCTO' : 'INSUMO', entidad_id: articulo_id,
    cantidad: real, referencia_id: produccion.id, usuario_id, lote_id: lote.id,
  }])

  return { produccion, lote }
}

function cantidadReal(valor, esperada) {
  if (valor === undefined || valor === null || valor === '') return esperada
  const n = Number(valor)
  return n > 0 ? redondear(n) : null
}

// Producción directa del dueño
export async function registrarProduccion(req, res) {
  const { receta_id, notas } = req.body
  const multiplicador = Number(req.body.multiplicador)
  if (!receta_id || !(multiplicador > 0)) return res.status(400).json({ error: 'Faltan datos o multiplicador inválido' })

  const receta = await leerReceta(req, receta_id)
  if (!receta) return res.status(400).json({ error: 'Receta no encontrada' })

  const esperada = redondear(Number(receta.rendimiento) * multiplicador)
  const real = cantidadReal(req.body.cantidad_real, esperada)
  if (real === null) return res.status(400).json({ error: 'La cantidad que salió debe ser mayor a 0' })

  const r = await ejecutarProduccion({
    receta_id, producto_id: receta.producto_id, insumo_id: receta.insumo_id,
    consumos: consumosDe(receta, multiplicador), esperada, real, usuario_id: req.user.id, notas,
  })
  if (r.error) return res.status(400).json({ error: r.error })
  res.status(201).json({ ...r.produccion, lote: r.lote })
}

// ───────── Órdenes para planta ─────────

const SELECT_ORDEN = `
  *,
  productos (nombre, presentacion),
  insumos (nombre, unidad_medida),
  orden_insumos (id, cantidad, insumos (id, nombre, unidad_medida, stock_actual, categoria)),
  creador:perfiles!creada_por (nombre),
  cerrador:perfiles!cerrada_por (nombre),
  producciones!produccion_id (cantidad_producida, cantidad_esperada, lotes (codigo, caduca_en))
`

export async function getOrdenes(req, res) {
  let query = req.user.supabaseUser
    .from('ordenes_produccion')
    .select(SELECT_ORDEN)
    .order('created_at', { ascending: false })
    .limit(100)
  if (['pendiente', 'terminada', 'cancelada'].includes(req.query.estado)) query = query.eq('estado', req.query.estado)
  const { data, error } = await filtrarEmpresa(query, req)
  if (error) return res.status(400).json({ error: error.message })
  res.json(data)
}

export async function crearOrden(req, res) {
  const { receta_id, notas } = req.body
  const multiplicador = Number(req.body.multiplicador)
  if (!receta_id || !(multiplicador > 0)) return res.status(400).json({ error: 'Elige la receta y cuántos lotes' })

  const receta = await leerReceta(req, receta_id)
  if (!receta) return res.status(400).json({ error: 'Receta no encontrada' })

  const consumos = consumosDe(receta, multiplicador)
  const { faltantes } = await planearConsumos(consumos)

  const { data: orden, error } = await supabase
    .from('ordenes_produccion')
    .insert([{
      receta_id, producto_id: receta.producto_id, insumo_id: receta.insumo_id, multiplicador,
      cantidad_esperada: redondear(Number(receta.rendimiento) * multiplicador), notas: notas || null, creada_por: req.user.id,
    }])
    .select()
    .single()
  if (error) return res.status(400).json({ error: error.message })

  const { error: errInsumos } = await supabase.from('orden_insumos')
    .insert(consumos.map(c => ({ orden_id: orden.id, empresa_id: orden.empresa_id, ...c })))
  if (errInsumos) {
    await supabase.from('ordenes_produccion').update({ estado: 'cancelada' }).eq('id', orden.id)
    return res.status(400).json({ error: errInsumos.message })
  }
  // Se puede mandar aunque falte algo (puede llegar antes de producir); al cerrar sí se exige
  res.status(201).json({ ...orden, faltantes })
}

export async function cerrarOrden(req, res) {
  const { id } = req.params
  const { data: orden } = await req.user.supabaseUser
    .from('ordenes_produccion')
    .select('*, orden_insumos (insumo_id, cantidad)')
    .eq('id', id)
    .single()
  if (!orden) return res.status(404).json({ error: 'Orden no encontrada' })
  if (orden.estado !== 'pendiente') return res.status(409).json({ error: `La orden ya está ${orden.estado}` })

  const real = cantidadReal(req.body.cantidad_real, Number(orden.cantidad_esperada))
  if (real === null) return res.status(400).json({ error: 'La cantidad que salió debe ser mayor a 0' })

  // Se aparta primero para que dos personas no la cierren a la vez
  const { data: apartada } = await supabase
    .from('ordenes_produccion')
    .update({ estado: 'terminada', cerrada_por: req.user.id, cerrada_en: new Date().toISOString() })
    .eq('id', id)
    .eq('estado', 'pendiente')
    .select('id')
  if (!apartada?.length) return res.status(409).json({ error: 'La orden ya se cerró' })

  const r = await ejecutarProduccion({
    receta_id: orden.receta_id, producto_id: orden.producto_id, insumo_id: orden.insumo_id,
    consumos: orden.orden_insumos.map(oi => ({ insumo_id: oi.insumo_id, cantidad: Number(oi.cantidad) })),
    esperada: Number(orden.cantidad_esperada), real, orden_id: id, usuario_id: req.user.id,
    notas: [orden.notas, req.body.notas].filter(Boolean).join(' · '),
  })
  if (r.error) {
    await supabase.from('ordenes_produccion').update({ estado: 'pendiente', cerrada_por: null, cerrada_en: null }).eq('id', id)
    return res.status(400).json({ error: r.error })
  }
  await supabase.from('ordenes_produccion').update({ produccion_id: r.produccion.id }).eq('id', id)
  res.json({ orden_id: id, produccion: sinCostosParaPlanta(req, [r.produccion], 'costo_total')[0], lote: r.lote })
}

export async function cancelarOrden(req, res) {
  const { id } = req.params
  const { data: orden } = await req.user.supabaseUser.from('ordenes_produccion').select('id, estado').eq('id', id).single()
  if (!orden) return res.status(404).json({ error: 'Orden no encontrada' })
  const { data } = await supabase.from('ordenes_produccion')
    .update({ estado: 'cancelada', cerrada_por: req.user.id, cerrada_en: new Date().toISOString() })
    .eq('id', id).eq('estado', 'pendiente').select('id')
  if (!data?.length) return res.status(409).json({ error: `La orden ya está ${orden.estado}` })
  res.json({ id, estado: 'cancelada' })
}
