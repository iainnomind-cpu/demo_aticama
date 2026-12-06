import { empresaParaCrear, filtrarEmpresa } from '../middleware/roleMiddleware.js'
import { registrarAjusteManual } from '../lib/operacion.js'

// =======================
// MARCAS
// =======================

export async function getMarcas(req, res) {
  const query = req.user.supabaseUser
    .from('marcas')
    .select('*, empresas (clave, nombre)')
    .eq('activo', true)
    .order('nombre')
  const { data, error } = await filtrarEmpresa(query, req)
  if (error) return res.status(400).json({ error: error.message })
  res.json(data)
}

export async function createMarca(req, res) {
  const empresa_id = empresaParaCrear(req, res)
  if (!empresa_id) return

  const { nombre } = req.body
  const { data, error } = await req.user.supabaseUser
    .from('marcas')
    .insert([{ nombre, empresa_id }])
    .select()
    .single()
  if (error) return res.status(400).json({ error: error.message })
  res.status(201).json(data)
}

// =======================
// PRODUCTOS
// =======================

// La empresa del producto la pone la base de datos a partir de la marca
const CAMPOS_EDITABLES = [
  'marca_id', 'nombre', 'presentacion', 'piezas_por_caja', 'codigo_barras',
  'precio_venta', 'stock_actual', 'stock_minimo', 'vida_util_dias',
]

function soloCampos(body) {
  const campos = Object.fromEntries(Object.entries(body).filter(([k]) => CAMPOS_EDITABLES.includes(k)))
  if (campos.codigo_barras === '') campos.codigo_barras = null
  if ('vida_util_dias' in campos) campos.vida_util_dias = Number(campos.vida_util_dias) > 0 ? Math.round(Number(campos.vida_util_dias)) : null
  return campos
}

/**
 * Guarda los precios de mayoreo y distribuidor.
 * precios: [{ tipo: 'mayoreo'|'distribuidor', precio, cajas_minimas }]
 * Un precio vacío da de baja ese tipo de precio.
 */
async function guardarPrecios(db, producto_id, precios) {
  if (!Array.isArray(precios)) return null
  for (const p of precios) {
    if (!['mayoreo', 'distribuidor'].includes(p.tipo)) continue
    const vacio = p.precio === '' || p.precio === null || p.precio === undefined
    const { error } = vacio
      ? await db.from('producto_precios').update({ activo: false }).eq('producto_id', producto_id).eq('tipo', p.tipo)
      : await db.from('producto_precios').upsert({
          producto_id,
          tipo: p.tipo,
          precio: p.precio,
          cajas_minimas: p.tipo === 'mayoreo' ? (p.cajas_minimas || 0) : 0,
          activo: true,
        }, { onConflict: 'producto_id,tipo' })
    if (error) return error
  }
  return null
}

export async function getProductos(req, res) {
  const query = req.user.supabaseUser
    .from('productos')
    .select('*, marcas (id, nombre), empresas (clave, nombre), producto_precios (tipo, precio, cajas_minimas, activo)')
    .eq('activo', true)
    .order('nombre')
  const { data, error } = await filtrarEmpresa(query, req)
  if (error) return res.status(400).json({ error: error.message })

  // Solo precios vigentes
  res.json(data.map(p => ({ ...p, producto_precios: (p.producto_precios ?? []).filter(pp => pp.activo) })))
}

export async function createProducto(req, res) {
  const { data, error } = await req.user.supabaseUser
    .from('productos')
    .insert([soloCampos(req.body)])
    .select()
    .single()
  if (error) return res.status(400).json({ error: error.message })

  const errPrecios = await guardarPrecios(req.user.supabaseUser, data.id, req.body.precios)
  if (errPrecios) return res.status(400).json({ error: errPrecios.message })
  res.status(201).json(data)
}

export async function updateProducto(req, res) {
  const { id } = req.params
  const campos = soloCampos(req.body)
  const { data: previo } = 'stock_actual' in campos
    ? await req.user.supabaseUser.from('productos').select('stock_actual').eq('id', id).maybeSingle()
    : { data: null }
  const { data, error } = await req.user.supabaseUser
    .from('productos')
    .update(campos)
    .eq('id', id)
    .select()
    .single()
  if (error) return res.status(400).json({ error: error.message })
  if (previo) await registrarAjusteManual({ entidad_tipo: 'PRODUCTO', entidad_id: id, antes: previo.stock_actual, despues: data.stock_actual, usuario_id: req.user.id })

  const errPrecios = await guardarPrecios(req.user.supabaseUser, id, req.body.precios)
  if (errPrecios) return res.status(400).json({ error: errPrecios.message })
  res.json(data)
}

export async function deleteProducto(req, res) {
  const { id } = req.params
  const { data, error } = await req.user.supabaseUser
    .from('productos')
    .update({ activo: false })
    .eq('id', id)
    .select()
    .single()
  if (error) return res.status(400).json({ error: error.message })
  res.json({ message: 'Producto dado de baja lógica', data })
}

// =======================
// ESQUEMA DE MAYOREO (por empresa)
// =======================

export async function getEscalas(req, res) {
  const query = req.user.supabaseUser
    .from('escalas_mayoreo')
    .select('id, empresa_id, cajas_minimas, descuento_pct, empresas (nombre)')
    .eq('activo', true)
    .order('cajas_minimas')
  const { data, error } = await filtrarEmpresa(query, req)
  if (error) return res.status(400).json({ error: error.message })
  res.json(data)
}

/**
 * PUT /api/productos/escalas  { escalas: [{ cajas_minimas, descuento_pct }] }
 * Reemplaza el esquema de la empresa activa. Lista vacía = sin mayoreo general.
 */
export async function guardarEscalas(req, res) {
  const empresa_id = empresaParaCrear(req, res)
  if (!empresa_id) return

  const escalas = (req.body.escalas ?? []).map(e => ({ cajas_minimas: Number(e.cajas_minimas), descuento_pct: Number(e.descuento_pct) }))
  for (const e of escalas) {
    if (!Number.isInteger(e.cajas_minimas) || e.cajas_minimas < 1) return res.status(400).json({ error: 'Las cajas mínimas deben ser un número entero mayor a 0' })
    if (!(e.descuento_pct > 0 && e.descuento_pct < 100)) return res.status(400).json({ error: 'El descuento debe estar entre 0 y 100 %' })
  }
  if (new Set(escalas.map(e => e.cajas_minimas)).size !== escalas.length) return res.status(400).json({ error: 'Hay dos escalas con las mismas cajas' })
  const ordenadas = [...escalas].sort((a, b) => a.cajas_minimas - b.cajas_minimas)
  if (ordenadas.some((e, i) => i > 0 && e.descuento_pct < ordenadas[i - 1].descuento_pct)) {
    return res.status(400).json({ error: 'A más cajas, el descuento no puede ser menor' })
  }

  const db = req.user.supabaseUser
  const { error: errBaja } = await db.from('escalas_mayoreo').update({ activo: false }).eq('empresa_id', empresa_id)
  if (errBaja) return res.status(400).json({ error: errBaja.message })
  if (ordenadas.length) {
    const { error } = await db.from('escalas_mayoreo')
      .upsert(ordenadas.map(e => ({ ...e, empresa_id, activo: true })), { onConflict: 'empresa_id,cajas_minimas' })
    if (error) return res.status(400).json({ error: error.message })
  }
  return getEscalas(req, res)
}
