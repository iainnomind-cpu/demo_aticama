import supabase from '../config/supabaseClient.js'
import { estadoDeCuenta } from '../../../src/utils/precios.js'

// Cuentas por cobrar a clientes (ventas a crédito y sus abonos) y faltantes
// a cargo de los vendedores. Cada empresa ve solo lo suyo.

const redondear = n => Math.round(Number(n) * 100) / 100

function empresasVisibles(req) {
  const mias = (req.user.perfil.empresas ?? []).map(e => e.id)
  return req.empresaId ? mias.filter(e => e === req.empresaId) : mias
}

/**
 * GET /api/cobranza/saldos
 * Clientes con saldo a crédito, por empresa: saldo, vencido y vencimiento más antiguo.
 */
export async function getSaldos(req, res) {
  const empresas = empresasVisibles(req)
  if (empresas.length === 0) return res.json([])
  const [{ data: cargos, error }, { data: abonos }, { data: nombres }] = await Promise.all([
    supabase.from('ventas').select('cliente_id, empresa_id, total, created_at, vence_en').eq('forma_pago', 'credito').in('empresa_id', empresas),
    supabase.from('abonos').select('cliente_id, empresa_id, monto, created_at').in('empresa_id', empresas),
    supabase.from('empresas').select('id, nombre'),
  ])
  if (error) return res.status(400).json({ error: error.message })

  const grupos = {}
  const g = (c, e) => (grupos[`${c}|${e}`] ??= { cliente_id: c, empresa_id: e, cargos: [], abonos: [] })
  for (const v of cargos ?? []) g(v.cliente_id, v.empresa_id).cargos.push(v)
  for (const a of abonos ?? []) g(a.cliente_id, a.empresa_id).abonos.push(a)

  const ids = [...new Set(Object.values(grupos).map(x => x.cliente_id))]
  // Datos del cliente con el token del usuario: si no lo puede ver, no aparece
  const { data: clientes } = ids.length
    ? await req.user.supabaseUser.from('clientes').select('id, nombre, telefono, dias_credito, limite_credito').in('id', ids)
    : { data: [] }
  const porId = Object.fromEntries((clientes ?? []).map(c => [c.id, c]))

  const filas = []
  for (const x of Object.values(grupos)) {
    const cliente = porId[x.cliente_id]
    if (!cliente) continue
    const { saldo, vencido, pendientes } = estadoDeCuenta(x.cargos, x.abonos)
    if (saldo <= 0) continue
    filas.push({
      cliente_id: x.cliente_id,
      cliente: cliente.nombre,
      telefono: cliente.telefono,
      dias_credito: cliente.dias_credito,
      limite_credito: cliente.limite_credito,
      empresa_id: x.empresa_id,
      empresa: nombres.find(n => n.id === x.empresa_id)?.nombre ?? '',
      saldo,
      vencido,
      vence_primero: pendientes.map(p => p.vence_en).filter(Boolean).sort()[0] ?? null,
      ultimo_abono: x.abonos.map(a => a.created_at).sort().at(-1) ?? null,
    })
  }
  filas.sort((a, b) => b.vencido - a.vencido || b.saldo - a.saldo)
  res.json(filas)
}

/**
 * GET /api/cobranza/clientes/:id → movimientos (ventas a crédito y abonos) por empresa
 */
export async function getEstadoCuenta(req, res) {
  const { id } = req.params
  const { data: cliente } = await req.user.supabaseUser.from('clientes').select('id, nombre, dias_credito, limite_credito').eq('id', id).maybeSingle()
  if (!cliente) return res.status(404).json({ error: 'Cliente no encontrado' })
  const empresas = empresasVisibles(req)

  const [{ data: cargos }, { data: abonos }, { data: nombres }] = await Promise.all([
    supabase.from('ventas').select('id, pedido_id, empresa_id, total, created_at, vence_en, cantidad, productos(nombre, presentacion)').eq('cliente_id', id).eq('forma_pago', 'credito').in('empresa_id', empresas),
    supabase.from('abonos').select('id, empresa_id, monto, notas, created_at, entrega_id, perfiles!registrado_por(nombre)').eq('cliente_id', id).in('empresa_id', empresas),
    supabase.from('empresas').select('id, nombre'),
  ])

  const cuentas = empresas.map(e => {
    const c = (cargos ?? []).filter(v => v.empresa_id === e)
    const a = (abonos ?? []).filter(x => x.empresa_id === e)
    const { saldo, vencido } = estadoDeCuenta(c, a)
    const movimientos = [
      ...c.map(v => ({ tipo: 'venta', fecha: v.created_at, cargo: Number(v.total), abono: 0, vence_en: v.vence_en, detalle: `${v.cantidad} × ${[v.productos?.nombre, v.productos?.presentacion].filter(Boolean).join(' ')}` })),
      ...a.map(x => ({ tipo: 'abono', fecha: x.created_at, cargo: 0, abono: Number(x.monto), detalle: x.notas || 'Abono', cobro: x.perfiles?.nombre ?? null })),
    ].sort((p, q) => new Date(p.fecha) - new Date(q.fecha))
    return { empresa_id: e, empresa: nombres.find(n => n.id === e)?.nombre ?? '', saldo, vencido, movimientos }
  }).filter(c => c.movimientos.length > 0)

  res.json({ cliente, cuentas })
}

/**
 * POST /api/cobranza/abonos { cliente_id, empresa_id, monto, notas }
 * Pago recibido en oficina (transferencia, depósito, efectivo en planta).
 */
export async function registrarAbono(req, res) {
  const { cliente_id, monto, notas } = req.body
  const empresa_id = req.body.empresa_id || req.empresaId
  if (!(Number(monto) > 0)) return res.status(400).json({ error: 'Monto inválido' })
  if (!empresa_id || !empresasVisibles(req).includes(empresa_id)) return res.status(400).json({ error: 'Elige la empresa que recibe el pago' })

  const [{ data: cargos }, { data: abonos }] = await Promise.all([
    supabase.from('ventas').select('total, created_at, vence_en').eq('cliente_id', cliente_id).eq('empresa_id', empresa_id).eq('forma_pago', 'credito'),
    supabase.from('abonos').select('monto').eq('cliente_id', cliente_id).eq('empresa_id', empresa_id),
  ])
  const { saldo } = estadoDeCuenta(cargos ?? [], abonos ?? [])
  if (Number(monto) > saldo + 0.001) return res.status(400).json({ error: `El cliente solo debe $${saldo.toFixed(2)}` })

  // RLS: dueño, administración u operación de esa empresa
  const { data, error } = await req.user.supabaseUser.from('abonos')
    .insert([{ cliente_id, empresa_id, monto: redondear(monto), notas: notas || null, registrado_por: req.user.id }])
    .select().single()
  if (error) return res.status(400).json({ error: error.message })
  res.status(201).json(data)
}

/**
 * GET /api/cobranza/cargos?estado=pendiente
 * El vendedor ve los suyos; la oficina los de sus empresas.
 */
export async function getCargos(req, res) {
  let query = req.user.supabaseUser
    .from('cargos_vendedor')
    .select('*, perfiles!vendedor_id(nombre), empresas(nombre), entregas(abierta_en, rutas(nombre))')
    .order('created_at', { ascending: false })
  if (req.query.estado) query = query.eq('estado', req.query.estado)
  if (req.empresaId && req.user.perfil.rol !== 'vendedor') query = query.eq('empresa_id', req.empresaId)
  const { data, error } = await query
  if (error) return res.status(400).json({ error: error.message })
  res.json(data)
}

/**
 * PUT /api/cobranza/cargos/:id { estado: 'pagado'|'condonado', notas }
 */
export async function resolverCargo(req, res) {
  const { estado, notas } = req.body
  if (!['pagado', 'condonado', 'pendiente'].includes(estado)) return res.status(400).json({ error: 'Estado inválido' })
  const resuelto = estado !== 'pendiente'
  const { data, error } = await req.user.supabaseUser.from('cargos_vendedor')
    .update({ estado, notas: notas ?? null, resuelto_por: resuelto ? req.user.id : null, resuelto_en: resuelto ? new Date().toISOString() : null })
    .eq('id', req.params.id)
    .select().maybeSingle()
  if (error) return res.status(400).json({ error: error.message })
  if (!data) return res.status(404).json({ error: 'No encontrado o sin permiso' })
  res.json(data)
}
