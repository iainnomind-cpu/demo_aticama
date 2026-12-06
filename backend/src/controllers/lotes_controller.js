import supabase from '../config/supabaseClient.js'
import { filtrarEmpresa } from '../middleware/roleMiddleware.js'
import { estadoLote, diasParaCaducar, hoyMX } from '../../../src/utils/lotes.js'

const redondear = n => Math.round(Number(n) * 1000) / 1000
const nombreDe = p => [p?.nombre, p?.presentacion].filter(Boolean).join(' ')

const SELECT_LOTE = `
  id, codigo, empresa_id, producto_id, insumo_id, produccion_id, recepcion_id, fecha_produccion, caduca_en,
  cantidad_inicial, cantidad_disponible, notas, created_at,
  productos (nombre, presentacion), insumos (nombre, unidad_medida), empresas (nombre)
`

function conEstado(lote, hoy) {
  return {
    ...lote,
    articulo: lote.producto_id ? 'producto' : 'insumo',
    nombre: lote.producto_id ? nombreDe(lote.productos) : lote.insumos?.nombre,
    unidad: lote.producto_id ? 'pzas' : lote.insumos?.unidad_medida,
    estado: Number(lote.cantidad_disponible) > 0 ? estadoLote(lote, hoy) : 'agotado',
    dias: diasParaCaducar(lote.caduca_en, hoy),
  }
}

/**
 * GET /api/lotes?articulo=producto|insumo&estado=&producto_id=&todos=1
 * Por omisión solo los que tienen existencia. Incluye cuánto de cada lote
 * anda en camionetas que no han regresado.
 */
export async function getLotes(req, res) {
  const db = req.user.supabaseUser
  let query = db.from('lotes').select(SELECT_LOTE).order('caduca_en', { ascending: true, nullsFirst: false }).limit(1000)
  if (!req.query.todos) query = query.gt('cantidad_disponible', 0)
  if (req.query.producto_id) query = query.eq('producto_id', req.query.producto_id)
  const { data, error } = await filtrarEmpresa(query, req)
  if (error) return res.status(400).json({ error: error.message })

  // Planta no maneja producto terminado en ruta; los demás ven lo que va en camionetas
  const hoy = hoyMX()
  let lotes = data.map(l => conEstado(l, hoy))
  if (req.query.articulo) lotes = lotes.filter(l => l.articulo === req.query.articulo)
  if (req.query.estado) lotes = lotes.filter(l => l.estado === req.query.estado)

  const ids = lotes.filter(l => l.producto_id).map(l => l.id)
  const enRuta = {}
  if (ids.length && ['dueno', 'administracion', 'operacion'].includes(req.user.perfil.rol)) {
    const { data: cargas } = await db.from('entrega_lotes')
      .select('lote_id, cantidad, cantidad_devuelta, entregas (estado)')
      .in('lote_id', ids)
    for (const c of cargas ?? []) {
      if (c.entregas?.estado !== 'EN_RUTA') continue
      enRuta[c.lote_id] = (enRuta[c.lote_id] ?? 0) + Number(c.cantidad) - Number(c.cantidad_devuelta)
    }
  }
  res.json(lotes.map(l => ({ ...l, en_ruta: enRuta[l.id] ?? 0 })))
}

/**
 * GET /api/lotes/:id/trazabilidad
 * Hacia atrás: cuándo y con qué se hizo (lotes de intermedios usados).
 * Hacia adelante: en qué producciones se usó (si es intermedio) o en qué
 * camionetas salió y a qué clientes se vendió (si es producto).
 * Las cantidades de insumos solo las ve el dueño: dejan ver la fórmula.
 */
export async function getTrazabilidad(req, res) {
  const { id } = req.params
  const { data: lote } = await req.user.supabaseUser.from('lotes').select(SELECT_LOTE).eq('id', id).single()
  if (!lote) return res.status(404).json({ error: 'Lote no encontrado' })
  const esDueno = req.user.perfil.rol === 'dueno'

  const [{ data: produccion }, { data: consumos }, { data: usos }, { data: cargas }, { data: bajas }, { data: compra }] = await Promise.all([
    lote.produccion_id
      ? supabase.from('producciones')
        .select('id, created_at, cantidad_producida, cantidad_esperada, notas, perfiles (nombre), ordenes_produccion!orden_id (folio)')
        .eq('id', lote.produccion_id).single()
      : { data: null },
    lote.produccion_id
      ? supabase.from('produccion_consumos')
        .select('cantidad, insumos (nombre, unidad_medida, categoria), lotes (id, codigo, caduca_en)')
        .eq('produccion_id', lote.produccion_id)
      : { data: [] },
    lote.insumo_id
      ? supabase.from('produccion_consumos')
        .select('cantidad, producciones (id, created_at, productos (nombre, presentacion), lotes (id, codigo, caduca_en))')
        .eq('lote_id', id)
      : { data: [] },
    lote.producto_id
      ? supabase.from('entrega_lotes')
        .select('entrega_id, cantidad, cantidad_devuelta, entregas (id, created_at, estado, rutas (nombre), perfiles!distribuidor_id (nombre))')
        .eq('lote_id', id)
      : { data: [] },
    supabase.from('movimientos_inventario').select('cantidad, notas, created_at, perfiles (nombre)').eq('lote_id', id).eq('tipo_movimiento', 'AJUSTE'),
    // Materia prima comprada: a quién, cuándo y a qué precio (dueño y administración compran)
    lote.recepcion_id
      ? supabase.from('recepciones')
        .select('folio, fecha, factura, forma_pago, proveedores (nombre), quien:perfiles!recibida_por (nombre), recepcion_lineas (lote_id, cantidad, precio_unitario)')
        .eq('id', lote.recepcion_id).single()
      : { data: null },
  ])

  // Clientes que compraron el producto en las camionetas que llevaron el lote.
  // Si la camioneta llevaba solo este lote de ese producto, la venta es de este lote seguro.
  let clientes = []
  const entregas = (cargas ?? []).map(c => c.entrega_id)
  if (entregas.length) {
    const [{ data: ventas }, { data: otros }] = await Promise.all([
      supabase.from('ventas')
        .select('entrega_id, cantidad, created_at, registrada_en, clientes (id, nombre, telefono, direccion, municipio)')
        .in('entrega_id', entregas).eq('producto_id', lote.producto_id),
      supabase.from('entrega_lotes').select('entrega_id, lote_id').in('entrega_id', entregas).eq('producto_id', lote.producto_id),
    ])
    const lotesPorEntrega = {}
    for (const o of otros ?? []) (lotesPorEntrega[o.entrega_id] ??= new Set()).add(o.lote_id)
    clientes = (ventas ?? []).filter(v => v.clientes).map(v => ({
      ...v.clientes,
      cantidad: Number(v.cantidad),
      fecha: v.registrada_en ?? v.created_at,
      entrega_id: v.entrega_id,
      seguro: lotesPorEntrega[v.entrega_id]?.size === 1,
    }))
  }

  res.json({
    lote: conEstado(lote, hoyMX()),
    produccion,
    compra: compra ? {
      folio: compra.folio, fecha: compra.fecha, factura: compra.factura, forma_pago: compra.forma_pago,
      proveedor: compra.proveedores?.nombre, recibio: compra.quien?.nombre ?? null,
      precio_unitario: Number(compra.recepcion_lineas?.find(l => l.lote_id === id)?.precio_unitario ?? 0),
    } : null,
    consumos: (consumos ?? []).map(c => ({
      insumo: c.insumos?.nombre, unidad: c.insumos?.unidad_medida, categoria: c.insumos?.categoria,
      lote: c.lotes ?? null, ...(esDueno ? { cantidad: Number(c.cantidad) } : {}),
    })),
    usos: (usos ?? []).map(u => ({
      cantidad: Number(u.cantidad), fecha: u.producciones?.created_at,
      producto: nombreDe(u.producciones?.productos), lotes: u.producciones?.lotes ?? [],
    })),
    camionetas: (cargas ?? []).map(c => ({
      entrega_id: c.entrega_id, cantidad: Number(c.cantidad), devuelta: Number(c.cantidad_devuelta),
      fecha: c.entregas?.created_at, estado: c.entregas?.estado, ruta: c.entregas?.rutas?.nombre, vendedor: c.entregas?.perfiles?.nombre,
    })),
    clientes,
    bajas: bajas ?? [],
  })
}

/**
 * POST /api/lotes/:id/baja  { cantidad, motivo }
 * Saca del almacén producto caducado o dañado de un lote.
 */
export async function bajaLote(req, res) {
  const { id } = req.params
  const cantidad = Number(req.body.cantidad)
  const motivo = String(req.body.motivo ?? '').trim()
  if (!(cantidad > 0)) return res.status(400).json({ error: 'Indica cuánto se da de baja' })
  if (!motivo) return res.status(400).json({ error: 'Escribe el motivo de la baja' })

  const { data: lote } = await req.user.supabaseUser.from('lotes').select('id, codigo, producto_id, insumo_id, cantidad_disponible').eq('id', id).single()
  if (!lote) return res.status(404).json({ error: 'Lote no encontrado' })
  if (cantidad > Number(lote.cantidad_disponible)) return res.status(400).json({ error: `El lote ${lote.codigo} solo tiene ${lote.cantidad_disponible} en almacén` })

  const tabla = lote.producto_id ? 'productos' : 'insumos'
  const articulo_id = lote.producto_id ?? lote.insumo_id
  const { data: articulo } = await supabase.from(tabla).select('stock_actual').eq('id', articulo_id).single()

  await supabase.from('lotes').update({ cantidad_disponible: redondear(Number(lote.cantidad_disponible) - cantidad) }).eq('id', id)
  await supabase.from(tabla).update({ stock_actual: Math.max(0, redondear(Number(articulo.stock_actual) - cantidad)) }).eq('id', articulo_id)
  await supabase.from('movimientos_inventario').insert([{
    tipo_movimiento: 'AJUSTE', entidad_tipo: lote.producto_id ? 'PRODUCTO' : 'INSUMO', entidad_id: articulo_id,
    cantidad: -cantidad, referencia_id: id, lote_id: id, usuario_id: req.user.id, notas: `Baja del lote ${lote.codigo}: ${motivo}`,
  }])
  res.json({ id, cantidad_disponible: redondear(Number(lote.cantidad_disponible) - cantidad) })
}
