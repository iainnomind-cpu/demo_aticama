import supabase from '../config/supabaseClient.js'
import { filtrarEmpresa } from '../middleware/roleMiddleware.js'
import { distanciaM, resumirJornada, fechaMX } from '../../../src/utils/visitas.js'
import { hoyMX } from '../../../src/utils/lotes.js'
import { sumarDias } from '../../../src/utils/compras.js'

// Visitas automáticas (llegada y salida en cada tienda), jornada del vendedor,
// clientes sin visitar y lista de posventa.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const nombreProducto = p => [p?.nombre, p?.presentacion].filter(Boolean).join(' ')
// México no tiene horario de verano desde 2022: el día va de 00:00 a 24:00 en UTC−6
const inicioDia = f => `${f}T00:00:00-06:00`
const momentoVenta = v => v.registrada_en ?? v.created_at
const misEmpresas = req => {
  const mias = (req.user.perfil.empresas ?? []).map(e => e.id)
  return req.empresaId ? mias.filter(e => e === req.empresaId) : mias
}

/**
 * POST /api/visitas/eventos
 * { entrega_id, tipo: 'llegada'|'salida', id_local, cliente_id, momento, lat?, lng?, precision? }
 * Lo manda el celular del vendedor (también desde la cola sin señal): reenviar no duplica.
 */
export async function registrarEvento(req, res) {
  const { entrega_id, tipo, id_local, cliente_id, momento } = req.body
  if (!['llegada', 'salida'].includes(tipo)) return res.status(400).json({ error: 'Evento inválido' })
  if (!UUID.test(String(id_local ?? ''))) return res.status(400).json({ error: 'Falta el folio de la visita' })
  const cuando = Date.parse(momento)
  if (!Number.isFinite(cuando) || cuando > Date.now() + 5 * 60000) return res.status(400).json({ error: 'Hora inválida' })

  const { data: entrega } = await supabase.from('entregas').select('id, distribuidor_id, abierta_en, ruta_id').eq('id', entrega_id).maybeSingle()
  if (!entrega || entrega.distribuidor_id !== req.user.id) return res.status(403).json({ error: 'Esta entrega no es tuya' })
  if (cuando < Date.parse(entrega.abierta_en) - 60 * 60000) return res.status(400).json({ error: 'La visita es de antes de salir a ruta' })

  if (tipo === 'salida') {
    const { data: visita } = await supabase.from('visitas').select('id, llegada, salida').eq('entrega_id', entrega_id).eq('id_local', id_local).maybeSingle()
    if (!visita) return res.status(404).json({ error: 'No se encontró la llegada de esta visita' })
    if (visita.salida) return res.json(visita) // ya se había registrado
    const salida = new Date(Math.max(cuando, Date.parse(visita.llegada))).toISOString()
    const { data, error } = await supabase.from('visitas').update({ salida }).eq('id', visita.id).select().single()
    if (error) return res.status(400).json({ error: error.message })
    return res.json(data)
  }

  // Llegada: el cliente debe ser uno que el vendedor puede ver
  const { data: cliente } = await req.user.supabaseUser.from('clientes').select('id, latitud, longitud').eq('id', cliente_id).maybeSingle()
  if (!cliente) return res.status(400).json({ error: 'Cliente no encontrado' })
  const { data: previa } = await supabase.from('visitas').select('*').eq('entrega_id', entrega_id).eq('id_local', id_local).maybeSingle()
  if (previa) return res.json(previa)

  const lat = Number(req.body.lat), lng = Number(req.body.lng)
  const conPunto = Number.isFinite(lat) && Number.isFinite(lng) && req.body.lat != null && req.body.lng != null
  const distancia = conPunto && cliente.latitud != null
    ? Math.round(distanciaM({ lat, lng }, { lat: Number(cliente.latitud), lng: Number(cliente.longitud) }))
    : null
  const { data, error } = await supabase.from('visitas').insert([{
    entrega_id, vendedor_id: req.user.id, cliente_id, id_local, llegada: new Date(cuando).toISOString(),
    latitud: conPunto ? lat : null, longitud: conPunto ? lng : null,
    precision_m: Number(req.body.precision) > 0 ? Math.round(Number(req.body.precision)) : null, distancia_m: distancia,
  }]).select().single()
  if (error) return res.status(400).json({ error: error.message })
  res.status(201).json(data)
}

async function horarioGeneral() {
  const { data } = await supabase.from('empresas').select('horario_inicio, horario_fin')
  const hhmm = t => String(t ?? '').slice(0, 5)
  const inicios = (data ?? []).map(e => hhmm(e.horario_inicio)).filter(Boolean).sort()
  const fines = (data ?? []).map(e => hhmm(e.horario_fin)).filter(Boolean).sort()
  return { inicio: inicios[0] ?? '07:00', fin: fines.at(-1) ?? '19:00' }
}

/**
 * GET /api/visitas/jornadas?fecha=AAAA-MM-DD
 * Por cada camioneta que anduvo en ruta ese día: inicio y fin, tiempo en tiendas,
 * tiempos muertos, clientes visitados contra los de la ruta y lo que pasó fuera de horario.
 * Las ventas cuentan como visita aunque no haya GPS; el dinero solo de las empresas propias.
 */
export async function getJornadas(req, res) {
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(req.query.fecha ?? '') ? req.query.fecha : hoyMX()
  const desde = inicioDia(fecha), hasta = inicioDia(sumarDias(fecha, 1))

  const { data: entregas, error } = await req.user.supabaseUser.from('entregas')
    .select('id, ruta_id, distribuidor_id, estado, abierta_en, cerrada_en, rutas (nombre), perfiles!distribuidor_id (nombre)')
    .lt('abierta_en', hasta)
    .order('abierta_en')
  if (error) return res.status(400).json({ error: error.message })
  const activas = (entregas ?? []).filter(e => !e.cerrada_en || e.cerrada_en >= desde)
  if (!activas.length) return res.json({ fecha, horario: await horarioGeneral(), jornadas: [] })

  const ids = activas.map(e => e.id)
  const rutas = [...new Set(activas.map(e => e.ruta_id))]
  const [{ data: visitas }, { data: ventas }, { data: rutaClientes }, horario] = await Promise.all([
    supabase.from('visitas').select('id, entrega_id, cliente_id, llegada, salida, distancia_m, clientes (nombre)').in('entrega_id', ids).gte('llegada', desde).lt('llegada', hasta),
    supabase.from('ventas').select('entrega_id, cliente_id, total, empresa_id, created_at, registrada_en, clientes (nombre)').in('entrega_id', ids),
    supabase.from('ruta_clientes').select('ruta_id, cliente_id, clientes (nombre, activo)').in('ruta_id', rutas),
    horarioGeneral(),
  ])
  const mias = new Set(misEmpresas(req))

  const jornadas = activas.map(e => {
    const suyas = (visitas ?? []).filter(v => v.entrega_id === e.id)
    const delDia = (ventas ?? []).filter(v => v.entrega_id === e.id && momentoVenta(v) >= new Date(desde).toISOString() && momentoVenta(v) < new Date(hasta).toISOString())
    const deRuta = (rutaClientes ?? []).filter(rc => rc.ruta_id === e.ruta_id && rc.clientes?.activo !== false)
    const resumen = resumirJornada({
      visitas: suyas,
      ventas: delDia.map(v => ({ cliente_id: v.cliente_id, momento: momentoVenta(v), total: mias.has(v.empresa_id) ? v.total : 0 })),
      planeados: deRuta.map(rc => rc.cliente_id),
      horario,
    })
    const conVenta = new Set(delDia.map(v => v.cliente_id))
    const nombres = Object.fromEntries([...deRuta.map(rc => [rc.cliente_id, rc.clientes?.nombre]), ...delDia.map(v => [v.cliente_id, v.clientes?.nombre])])
    // Ventas sin visita registrada (sin GPS o la app cerrada)
    const sinGps = [...conVenta].filter(c => !suyas.some(v => v.cliente_id === c))
    return {
      entrega_id: e.id,
      vendedor: e.perfiles?.nombre ?? 'Vendedor',
      vendedor_id: e.distribuidor_id,
      ruta: e.rutas?.nombre ?? '',
      estado: e.estado,
      ...resumen,
      sin_visitar: resumen.sin_visitar.map(id => ({ id, nombre: nombres[id] ?? 'Cliente' })),
      detalle: [
        ...suyas.sort((a, b) => a.llegada.localeCompare(b.llegada)).map(v => ({
          cliente_id: v.cliente_id, cliente: v.clientes?.nombre ?? 'Cliente', llegada: v.llegada, salida: v.salida,
          minutos: v.salida ? Math.round((Date.parse(v.salida) - Date.parse(v.llegada)) / 60000) : null,
          distancia_m: v.distancia_m, vendio: conVenta.has(v.cliente_id), gps: true,
        })),
        ...sinGps.map(c => ({
          cliente_id: c, cliente: nombres[c] ?? 'Cliente',
          llegada: delDia.filter(v => v.cliente_id === c).map(momentoVenta).sort()[0], salida: null, minutos: null,
          vendio: true, gps: false,
        })),
      ].sort((a, b) => a.llegada.localeCompare(b.llegada)),
    }
  })
  res.json({ fecha, horario, jornadas })
}

/** Última visita o venta de cada cliente: { [cliente_id]: ISO } */
async function ultimoContacto(ids) {
  const ultimo = {}
  if (!ids.length) return ultimo
  const desde = new Date(Date.now() - 400 * 86400000).toISOString()
  const [{ data: visitas }, { data: ventas }] = await Promise.all([
    supabase.from('visitas').select('cliente_id, llegada').in('cliente_id', ids).gte('llegada', desde),
    supabase.from('ventas').select('cliente_id, created_at, registrada_en').in('cliente_id', ids).gte('created_at', desde),
  ])
  const anotar = (c, m) => { if (!ultimo[c] || m > ultimo[c]) ultimo[c] = m }
  for (const v of visitas ?? []) anotar(v.cliente_id, new Date(v.llegada).toISOString())
  for (const v of ventas ?? []) anotar(v.cliente_id, new Date(momentoVenta(v)).toISOString())
  return ultimo
}

/**
 * GET /api/visitas/sin-visitar?dias=30
 * Clientes que nadie ha visitado ni les ha vendido en N días (o nunca):
 * alguien los dejó de atender o los atiende por fuera.
 */
export async function getSinVisitar(req, res) {
  const dias = Math.min(Math.max(Math.round(Number(req.query.dias) || 30), 1), 365)
  const { data: clientes, error } = await req.user.supabaseUser.from('clientes')
    .select('id, nombre, telefono, whatsapp, municipio, direccion, created_at, ruta_clientes (rutas (id, nombre, vendedor_id, perfiles!vendedor_id (nombre)))')
    .eq('activo', true)
  if (error) return res.status(400).json({ error: error.message })
  const ultimo = await ultimoContacto(clientes.map(c => c.id))
  const hoy = hoyMX()
  const limite = sumarDias(hoy, -dias)

  const filas = clientes
    .map(c => {
      const u = ultimo[c.id] ?? null
      const rutas = (c.ruta_clientes ?? []).map(rc => rc.rutas).filter(Boolean)
      return {
        id: c.id, nombre: c.nombre, telefono: c.telefono, whatsapp: c.whatsapp, municipio: c.municipio, direccion: c.direccion,
        rutas: rutas.map(r => r.nombre), vendedores: [...new Set(rutas.map(r => r.perfiles?.nombre).filter(Boolean))],
        ultimo_contacto: u,
        dias: u ? Math.round((Date.parse(hoy) - Date.parse(fechaMX(u))) / 86400000) : null,
        alta: c.created_at,
      }
    })
    .filter(c => !c.ultimo_contacto || fechaMX(c.ultimo_contacto) <= limite)
    .sort((a, b) => (b.dias ?? 1e9) - (a.dias ?? 1e9) || a.nombre.localeCompare(b.nombre))
  res.json({ dias, clientes: filas })
}

/**
 * GET /api/visitas/posventa?dias=15
 * Clientes cuya última compra (de las empresas propias) fue hace N días o más,
 * dentro de los últimos 6 meses, para llamarles o mandarles WhatsApp.
 */
export async function getPosventa(req, res) {
  const dias = Math.min(Math.max(Math.round(Number(req.query.dias) || 15), 1), 180)
  const desde = new Date(Date.now() - 183 * 86400000).toISOString()
  const query = req.user.supabaseUser.from('ventas')
    .select('cliente_id, pedido_id, cantidad, total, empresa_id, created_at, registrada_en, productos (nombre, presentacion), clientes (id, nombre, telefono, whatsapp, municipio), empresas (nombre)')
    .gte('created_at', desde)
  const { data: ventas, error } = await filtrarEmpresa(query, req)
  if (error) return res.status(400).json({ error: error.message })

  const hoy = hoyMX()
  const porCliente = {}
  for (const v of ventas ?? []) {
    if (!v.clientes) continue
    const c = (porCliente[v.cliente_id] ??= { cliente: v.clientes, compras: new Set(), total: 0, ultima: null, lineas: [], empresas: new Set() })
    const m = new Date(momentoVenta(v)).toISOString()
    c.compras.add(v.pedido_id ?? m)
    c.total += Number(v.total)
    c.empresas.add(v.empresas?.nombre)
    if (!c.ultima || m > c.ultima) c.ultima = m
    c.lineas.push({ m, pedido: v.pedido_id ?? m, texto: `${Number(v.cantidad)} × ${nombreProducto(v.productos)}` })
  }
  const filas = Object.values(porCliente)
    .map(c => {
      const ultimaFecha = fechaMX(c.ultima)
      const pedidoUltimo = c.lineas.filter(l => l.m === c.ultima)[0]?.pedido
      return {
        ...c.cliente,
        ultima_compra: c.ultima,
        dias: Math.round((Date.parse(hoy) - Date.parse(ultimaFecha)) / 86400000),
        compras: c.compras.size,
        total: Math.round(c.total * 100) / 100,
        empresas: [...c.empresas].filter(Boolean),
        ultimo_pedido: c.lineas.filter(l => l.pedido === pedidoUltimo).map(l => l.texto),
      }
    })
    .filter(c => c.dias >= dias)
    .sort((a, b) => a.dias - b.dias || b.total - a.total)
  res.json({ dias, clientes: filas })
}
