import { filtrarEmpresa } from '../middleware/roleMiddleware.js'
import { estadoLote, diasParaCaducar, hoyMX } from '../../../src/utils/lotes.js'
import { DIAS_AVISO_PAGO } from '../../../src/utils/compras.js'
import { pagosPorVencer } from './compras_controller.js'

// Insumos y producto terminado en o por debajo de su mínimo, para la campanita.
// Cada rol recibe solo lo que puede ver: la planta y administración ven insumos,
// operación solo producto terminado. Las reglas RLS limitan además por empresa.
const VEN_INSUMOS = ['dueno', 'administracion', 'produccion']
// Pagos a proveedores por vencer: quien hace las compras
const VEN_PAGOS = ['dueno', 'administracion']

export function estaBajo(fila) {
  return Number(fila.stock_minimo) > 0 && Number(fila.stock_actual) <= Number(fila.stock_minimo)
}

export async function getAlertas(req, res) {
  const db = req.user.supabaseUser
  const verInsumos = VEN_INSUMOS.includes(req.user.perfil.rol)

  const [ins, prod, lotes, pagos] = await Promise.all([
    verInsumos
      ? filtrarEmpresa(db.from('insumos').select('id, nombre, unidad_medida, stock_actual, stock_minimo, empresas (nombre)').eq('activo', true), req)
      : { data: [] },
    filtrarEmpresa(db.from('productos').select('id, nombre, presentacion, stock_actual, stock_minimo, empresas (nombre)').eq('activo', true), req),
    filtrarEmpresa(db.from('lotes').select('id, codigo, producto_id, insumo_id, caduca_en, cantidad_disponible, productos (nombre, presentacion), insumos (nombre, unidad_medida), empresas (nombre)').gt('cantidad_disponible', 0), req),
    VEN_PAGOS.includes(req.user.perfil.rol) ? pagosPorVencer(req, DIAS_AVISO_PAGO) : [],
  ])
  if (ins.error || prod.error || lotes.error) return res.status(400).json({ error: (ins.error ?? prod.error ?? lotes.error).message })

  // Lotes caducados o por caducar en almacén (los de insumo, solo quien ve insumos)
  const hoy = hoyMX()
  const porCaducar = (lotes.data ?? [])
    .filter(l => l.producto_id || verInsumos)
    .map(l => ({ l, estado: estadoLote(l, hoy) }))
    .filter(x => x.estado === 'caducado' || x.estado === 'por_caducar')
    .map(({ l, estado }) => ({
      id: l.id,
      tipo: 'lote',
      articulo: l.producto_id ? 'producto' : 'insumo',
      nombre: l.producto_id ? [l.productos?.nombre, l.productos?.presentacion].filter(Boolean).join(' ') : l.insumos?.nombre,
      lote: l.codigo,
      unidad: l.producto_id ? 'piezas' : l.insumos?.unidad_medida,
      empresa: l.empresas?.nombre ?? null,
      cantidad: Number(l.cantidad_disponible),
      caduca_en: l.caduca_en,
      dias: diasParaCaducar(l.caduca_en, hoy),
      caducado: estado === 'caducado',
      agotado: false,
    }))

  const alerta = (f, tipo, nombre, unidad) => ({
    id: f.id,
    tipo,
    nombre,
    unidad,
    empresa: f.empresas?.nombre ?? null,
    stock_actual: Number(f.stock_actual),
    stock_minimo: Number(f.stock_minimo),
    agotado: Number(f.stock_actual) <= 0,
  })

  const existencias = [
    ...ins.data.filter(estaBajo).map(i => alerta(i, 'insumo', i.nombre, i.unidad_medida)),
    ...prod.data.filter(estaBajo).map(p => alerta(p, 'producto', [p.nombre, p.presentacion].filter(Boolean).join(' '), 'piezas')),
  ]
  // Primero lo agotado, luego lo que está más lejos de su mínimo
  existencias.sort((a, b) => (b.agotado - a.agotado) || (a.stock_actual / a.stock_minimo - b.stock_actual / b.stock_minimo))
  porCaducar.sort((a, b) => a.dias - b.dias)
  // Lo urgente (agotado o caducado) arriba
  const urgente = a => a.agotado || a.caducado
  const pagoUrgente = p => p.vencido || p.dias === 0
  res.json([
    ...existencias.filter(urgente), ...porCaducar.filter(urgente), ...pagos.filter(pagoUrgente),
    ...existencias.filter(a => !urgente(a)), ...porCaducar.filter(a => !urgente(a)), ...pagos.filter(p => !pagoUrgente(p)),
  ])
}
