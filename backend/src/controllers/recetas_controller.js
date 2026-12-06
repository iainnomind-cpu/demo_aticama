import { filtrarEmpresa } from '../middleware/roleMiddleware.js'

// RLS deja ver y editar recetas solo al dueño de cada empresa.
// La empresa de la receta la pone la base de datos a partir del producto.

export async function getRecetas(req, res) {
  const query = req.user.supabaseUser
    .from('recetas')
    .select(`
      *,
      productos (id, nombre, presentacion, marcas (nombre)),
      intermedio:insumos (id, nombre, unidad_medida),
      receta_insumos (id, cantidad_requerida, insumos (id, nombre, unidad_medida, stock_actual, categoria))
    `)
    .eq('activo', true)
    .order('created_at', { ascending: false })
  const { data, error } = await filtrarEmpresa(query, req)

  if (error) return res.status(400).json({ error: error.message })
  res.json(data)
}

export async function createReceta(req, res) {
  const { nombre, descripcion, rendimiento, insumos_detalle } = req.body
  // Produce un producto terminado o un intermedio (pasta de chile, salsa a granel)
  const producto_id = req.body.producto_id || null
  const insumo_id = req.body.insumo_id || null

  const invalido = validarReceta(req.body)
  if (invalido) return res.status(400).json({ error: invalido })
  if (!producto_id === !insumo_id) return res.status(400).json({ error: 'Elige qué produce la receta: un producto o un intermedio' })
  if (insumo_id && insumos_detalle.some(i => i.insumo_id === insumo_id)) {
    return res.status(400).json({ error: 'El intermedio no puede ser ingrediente de su propia receta' })
  }
  if (insumo_id) {
    // Queda marcado como intermedio (RLS: debe ser un insumo de la empresa del dueño)
    const { data: marcado } = await req.user.supabaseUser.from('insumos').update({ categoria: 'intermedio' }).eq('id', insumo_id).select('id')
    if (!marcado?.length) return res.status(400).json({ error: 'Insumo no encontrado' })
  }

  // 1. Insertar la receta principal
  const { data: receta, error: recetaError } = await req.user.supabaseUser
    .from('recetas')
    .insert([{ producto_id, insumo_id, nombre, descripcion, rendimiento }])
    .select()
    .single()

  if (recetaError) return res.status(400).json({ error: recetaError.message })

  // 2. Formatear y preparar los insumos asociados
  const insumosInsert = insumos_detalle.map(i => ({
    receta_id: receta.id,
    insumo_id: i.insumo_id,
    cantidad_requerida: i.cantidad_requerida
  }))

  // 3. Insertar dependencias
  const { error: detalleError } = await req.user.supabaseUser
    .from('receta_insumos')
    .insert(insumosInsert)

  if (detalleError) {
    // Si falla el detalle, damos de baja la receta principal para no dejar huerfanos lógicos
    await req.user.supabaseUser.from('recetas').update({ activo: false }).eq('id', receta.id)
    return res.status(400).json({ error: detalleError.message })
  }

  res.status(201).json(receta)
}

/**
 * PUT /api/recetas/:id
 * Ajusta nombre, descripción, rendimiento y las cantidades de insumos.
 * El producto no cambia: para otro producto se crea otra receta.
 * Los renglones se actualizan uno a uno para que la bitácora muestre
 * exactamente qué cantidad cambió.
 */
export async function updateReceta(req, res) {
  const { id } = req.params
  const { nombre, descripcion, rendimiento, insumos_detalle } = req.body
  const invalido = validarReceta(req.body)
  if (invalido) return res.status(400).json({ error: invalido })

  const db = req.user.supabaseUser
  const { data: receta, error: recetaError } = await db
    .from('recetas')
    .update({ nombre: nombre.trim(), descripcion, rendimiento })
    .eq('id', id)
    .eq('activo', true)
    .select('id, insumo_id, receta_insumos (id, insumo_id, cantidad_requerida)')
    .single()
  if (recetaError || !receta) return res.status(404).json({ error: 'Receta no encontrada' })

  if (receta.insumo_id && insumos_detalle.some(i => i.insumo_id === receta.insumo_id)) {
    return res.status(400).json({ error: 'El intermedio no puede ser ingrediente de su propia receta' })
  }
  const actuales = new Map(receta.receta_insumos.map(ri => [ri.insumo_id, ri]))
  const nuevos = new Map(insumos_detalle.map(i => [i.insumo_id, Number(i.cantidad_requerida)]))

  for (const [insumo_id, cantidad] of nuevos) {
    const actual = actuales.get(insumo_id)
    const { error } = actual
      ? (Number(actual.cantidad_requerida) === cantidad
          ? { error: null }
          : await db.from('receta_insumos').update({ cantidad_requerida: cantidad }).eq('id', actual.id))
      : await db.from('receta_insumos').insert([{ receta_id: id, insumo_id, cantidad_requerida: cantidad }])
    if (error) return res.status(400).json({ error: error.message })
  }
  for (const [insumo_id, actual] of actuales) {
    if (nuevos.has(insumo_id)) continue
    const { error } = await db.from('receta_insumos').delete().eq('id', actual.id)
    if (error) return res.status(400).json({ error: error.message })
  }

  res.json({ id })
}

function validarReceta({ nombre, rendimiento, insumos_detalle }) {
  if (!nombre?.trim()) return 'El nombre de la receta es obligatorio'
  if (!(Number(rendimiento) > 0)) return 'El rendimiento debe ser mayor a 0'
  if (!Array.isArray(insumos_detalle) || insumos_detalle.length === 0) return 'La receta debe incluir al menos un insumo'
  if (insumos_detalle.some(i => !i.insumo_id || !(Number(i.cantidad_requerida) > 0))) return 'Cada insumo necesita una cantidad mayor a 0'
  if (new Set(insumos_detalle.map(i => i.insumo_id)).size !== insumos_detalle.length) return 'Hay un insumo repetido en la receta'
  return null
}

export async function deleteReceta(req, res) {
  const { id } = req.params
  const { data, error } = await req.user.supabaseUser
    .from('recetas')
    .update({ activo: false })
    .eq('id', id)
    .select()
    .single()
  if (error) return res.status(400).json({ error: error.message })
  res.json({ message: 'Receta dada de baja lógica', data })
}
