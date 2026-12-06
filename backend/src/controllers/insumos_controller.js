import { empresaParaCrear, filtrarEmpresa } from '../middleware/roleMiddleware.js'
import { estaBajo } from './alertas_controller.js'

const CAMPOS_EDITABLES = ['nombre', 'unidad_medida', 'stock_actual', 'stock_minimo', 'costo_unitario', 'categoria', 'vida_util_dias']
export const CATEGORIAS_INSUMO = ['materia_prima', 'empaque', 'intermedio']

function soloCampos(body) {
  const campos = Object.fromEntries(Object.entries(body).filter(([k]) => CAMPOS_EDITABLES.includes(k)))
  if ('vida_util_dias' in campos) campos.vida_util_dias = Number(campos.vida_util_dias) > 0 ? Math.round(Number(campos.vida_util_dias)) : null
  if ('categoria' in campos && !CATEGORIAS_INSUMO.includes(campos.categoria)) delete campos.categoria
  return campos
}

export async function getInsumos(req, res) {
  const query = req.user.supabaseUser
    .from('insumos')
    .select('*, empresas (clave, nombre)')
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

  const { data, error } = await req.user.supabaseUser
    .from('insumos')
    .insert([{ ...soloCampos(req.body), empresa_id }])
    .select()
    .single()
  if (error) return res.status(400).json({ error: error.message })
  res.status(201).json(data)
}

export async function updateInsumo(req, res) {
  const { id } = req.params
  const { data, error } = await req.user.supabaseUser
    .from('insumos')
    .update(soloCampos(req.body))
    .eq('id', id)
    .select()
    .single()
  if (error) return res.status(400).json({ error: error.message })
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
