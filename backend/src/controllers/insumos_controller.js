import { empresaParaCrear, filtrarEmpresa } from '../middleware/roleMiddleware.js'
import { estaBajo } from './alertas_controller.js'
import { registrarAjusteManual } from '../lib/operacion.js'

const CAMPOS_EDITABLES = ['nombre', 'unidad_medida', 'stock_actual', 'stock_minimo', 'costo_unitario', 'categoria', 'vida_util_dias', 'proveedor_id', 'presentacion_compra', 'contenido_compra']
export const CATEGORIAS_INSUMO = ['materia_prima', 'empaque', 'intermedio']

function soloCampos(body) {
  const campos = Object.fromEntries(Object.entries(body).filter(([k]) => CAMPOS_EDITABLES.includes(k)))
  if ('vida_util_dias' in campos) campos.vida_util_dias = Number(campos.vida_util_dias) > 0 ? Math.round(Number(campos.vida_util_dias)) : null
  if ('categoria' in campos && !CATEGORIAS_INSUMO.includes(campos.categoria)) delete campos.categoria
  if ('proveedor_id' in campos) campos.proveedor_id = campos.proveedor_id || null
  if ('presentacion_compra' in campos) campos.presentacion_compra = String(campos.presentacion_compra ?? '').trim() || null
  if ('contenido_compra' in campos) campos.contenido_compra = Number(campos.contenido_compra) > 0 ? Number(campos.contenido_compra) : null
  return campos
}

// El proveedor habitual debe ser de la misma empresa que el insumo
async function proveedorInvalido(req, proveedor_id, empresa_id) {
  if (!proveedor_id) return null
  const { data } = await req.user.supabaseUser.from('proveedores').select('empresa_id, activo').eq('id', proveedor_id).maybeSingle()
  return data && data.activo && data.empresa_id === empresa_id ? null : 'El proveedor no es de la empresa del insumo'
}

export async function getInsumos(req, res) {
  const query = req.user.supabaseUser
    .from('insumos')
    .select('*, empresas (clave, nombre), proveedores (nombre)')
    .eq('activo', true)
    .order('nombre')
  const { data, error } = await filtrarEmpresa(query, req)
  if (error) return res.status(400).json({ error: error.message })
  res.json(sinCostosParaPlanta(req, data))
}

// Producción (planta) consulta existencias, pero no costos
export function sinCostosParaPlanta(req, filas, campo = 'costo_unitario') {
  if (req.user.perfil.rol !== 'produccion') return filas
  return filas.map(({ [campo]: _omitido, ...resto }) => resto)
}

export async function createInsumo(req, res) {
  const empresa_id = empresaParaCrear(req, res)
  if (!empresa_id) return
  const campos = soloCampos(req.body)
  const malProveedor = await proveedorInvalido(req, campos.proveedor_id, empresa_id)
  if (malProveedor) return res.status(400).json({ error: malProveedor })

  const { data, error } = await req.user.supabaseUser
    .from('insumos')
    .insert([{ ...campos, empresa_id }])
    .select()
    .single()
  if (error) return res.status(400).json({ error: error.message })
  res.status(201).json(data)
}

export async function updateInsumo(req, res) {
  const { id } = req.params
  const campos = soloCampos(req.body)
  if (campos.proveedor_id) {
    const { data: actual } = await req.user.supabaseUser.from('insumos').select('empresa_id').eq('id', id).maybeSingle()
    const malProveedor = actual && await proveedorInvalido(req, campos.proveedor_id, actual.empresa_id)
    if (malProveedor) return res.status(400).json({ error: malProveedor })
  }
  const { data: previo } = 'stock_actual' in campos
    ? await req.user.supabaseUser.from('insumos').select('stock_actual').eq('id', id).maybeSingle()
    : { data: null }
  const { data, error } = await req.user.supabaseUser
    .from('insumos')
    .update(campos)
    .eq('id', id)
    .select()
    .single()
  if (error) return res.status(400).json({ error: error.message })
  if (previo) await registrarAjusteManual({ entidad_tipo: 'INSUMO', entidad_id: id, antes: previo.stock_actual, despues: data.stock_actual, usuario_id: req.user.id })
  res.json(data)
}

export async function deleteInsumo(req, res) {
  const { id } = req.params
  const { data, error } = await req.user.supabaseUser
    .from('insumos')
    .update({ activo: false })
    .eq('id', id)
    .select()
    .single()
  if (error) return res.status(400).json({ error: error.message })
  res.json({ message: 'Insumo dado de baja lógica', data })
}

export async function getAlertas(req, res) {
  const query = req.user.supabaseUser
    .from('insumos')
    .select('*')
    .eq('activo', true)
  const { data, error } = await filtrarEmpresa(query, req)
  if (error) return res.status(400).json({ error: error.message })

  const alertas = data.filter(estaBajo)
  res.json(sinCostosParaPlanta(req, alertas))
}
