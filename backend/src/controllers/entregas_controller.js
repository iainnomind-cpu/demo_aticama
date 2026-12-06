import supabase from '../config/supabaseClient.js'
import { cotizarPedido, estadoDeCuenta } from '../../../src/utils/precios.js'
import { asignarFEFO, repartirDevolucion, hoyMX } from '../../../src/utils/lotes.js'
import { sumarDias } from '../../../src/utils/compras.js'
import { aplicar, insertar, ajustar, actualizar, insertada, responderError } from '../lib/operacion.js'

// Las entregas son compartidas: una camioneta lleva productos de las dos empresas.
// Cada línea de venta queda en la empresa de su producto (lo pone la base de datos).
// El precio lo calcula siempre el servidor: el vendedor no lo puede cambiar.

const BUCKET_INCIDENCIAS = 'incidencias'
const MAX_FOTO_BYTES = 2 * 1024 * 1024
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const redondear = n => Math.round(Number(n) * 100) / 100

const SELECT_PRODUCTO = 'id, nombre, presentacion, precio_venta, piezas_por_caja, empresa_id, producto_precios (tipo, precio, cajas_minimas, activo)'

export async function getEntregas(req, res) {
  // El RLS ya filtra para que el vendedor solo vea las suyas
  const { data, error } = await req.user.supabaseUser
    .from('entregas')
    .select(`
      *,
      rutas (nombre),
      perfiles!distribuidor_id (nombre),
      entrega_detalle (id, cantidad_asignada, cantidad_vendida, cantidad_devuelta, cantidad_merma, productos(id, nombre, presentacion, precio_venta))
    `)
    .order('created_at', { ascending: false })

  if (error) return res.status(400).json({ error: error.message })
  res.json(data)
}

/**
 * Todo lo que el vendedor necesita para trabajar la ruta, incluso sin señal:
 * inventario de la camioneta con precios, clientes con su crédito, escalas
 * de mayoreo, ventas, incidencias, abonos y el corte.
 */
export async function getEntregaById(req, res) {
  const { id } = req.params
  const db = req.user.supabaseUser
  const { data, error } = await db
    .from('entregas')
    .select(`
      *,
      rutas (nombre, ruta_clientes(clientes(id, nombre, direccion, telefono, tipo_cliente, dias_credito, limite_credito, latitud, longitud))),
      perfiles!distribuidor_id (nombre),
      entrega_detalle (id, cantidad_asignada, cantidad_vendida, cantidad_devuelta, cantidad_merma, productos(${SELECT_PRODUCTO})),
      ventas (id, pedido_id, cantidad, precio_unitario, total, forma_pago, tipo_precio, empresa_id, created_at, registrada_en, credito_excepcion, clientes(id, nombre), productos(id, nombre, presentacion)),
      cortes_ruta (*),
      entrega_lotes (producto_id, cantidad, cantidad_devuelta, orden, lotes (codigo, caduca_en))
    `)
    .eq('id', id)
    .single()
  if (error) return res.status(400).json({ error: error.message })

  // Solo precios vigentes
  for (const d of data.entrega_detalle ?? []) {
    if (d.productos) d.productos.producto_precios = (d.productos.producto_precios ?? []).filter(p => p.activo)
  }

  const [{ data: incidencias }, { data: abonos }, { data: escalas }, { data: visitas }] = await Promise.all([
    db.from('incidencias').select('id, producto_id, cliente_id, tipo, origen, cantidad, foto_path, notas, estado, empresa_id, created_at, productos(nombre, presentacion), clientes(nombre)').eq('entrega_id', id).order('created_at'),
    db.from('abonos').select('id, cliente_id, empresa_id, monto, pedido_id, created_at, clientes(nombre)').eq('entrega_id', id).order('created_at'),
    db.from('escalas_mayoreo').select('empresa_id, cajas_minimas, descuento_pct, activo').eq('activo', true),
    db.from('visitas').select('id, id_local, cliente_id, llegada, salida, distancia_m, clientes(nombre)').eq('entrega_id', id).order('llegada'),
  ])

  // URL temporal de las fotos de evidencia
  for (const inc of incidencias ?? []) {
    if (!inc.foto_path) continue
    const { data: firmada } = await supabase.storage.from(BUCKET_INCIDENCIAS).createSignedUrl(inc.foto_path, 60 * 60)
    inc.foto_url = firmada?.signedUrl ?? null
  }

  // Saldo de crédito de los clientes de la ruta (cada empresa ve el suyo)
  // Se calcula con service role (el vendedor no ve ventas de otras rutas) y se
  // filtra a las empresas de quien consulta
  const mias = new Set((req.user.perfil.empresas ?? []).map(e => e.id))
  const clientes = (data.rutas?.ruta_clientes ?? []).map(rc => rc.clientes).filter(Boolean)
  const todos = await saldosDeClientes(supabase, clientes.map(c => c.id))
  const saldos = Object.fromEntries(Object.entries(todos).map(([c, porEmpresa]) =>
    [c, Object.fromEntries(Object.entries(porEmpresa).filter(([e]) => mias.has(e)))]))

  // Corte: cada quien ve solo el bloque de sus empresas
  const corte = Array.isArray(data.cortes_ruta) ? data.cortes_ruta[0] : data.cortes_ruta
  if (corte?.detalle_empresas) corte.detalle_empresas = corte.detalle_empresas.filter(b => mias.has(b.empresa_id))

  res.json({ ...data, cortes_ruta: corte ?? null, incidencias: incidencias ?? [], abonos: abonos ?? [], escalas: escalas ?? [], visitas: visitas ?? [], saldos })
}

// { [cliente_id]: { [empresa_id]: { saldo, vencido } } }
export async function saldosDeClientes(db, ids) {
  if (ids.length === 0) return {}
  const [{ data: cargos }, { data: abonos }] = await Promise.all([
    db.from('ventas').select('cliente_id, empresa_id, total, created_at, vence_en').eq('forma_pago', 'credito').in('cliente_id', ids),
    db.from('abonos').select('cliente_id, empresa_id, monto').in('cliente_id', ids),
  ])
  const grupos = {}
  const grupo = (c, e) => ((grupos[c] ??= {})[e] ??= { cargos: [], abonos: [] })
  for (const v of cargos ?? []) grupo(v.cliente_id, v.empresa_id).cargos.push(v)
  for (const a of abonos ?? []) grupo(a.cliente_id, a.empresa_id).abonos.push(a)

  const salida = {}
  for (const [c, porEmpresa] of Object.entries(grupos)) {
    salida[c] = {}
    for (const [e, g] of Object.entries(porEmpresa)) {
      const { saldo, vencido } = estadoDeCuenta(g.cargos, g.abonos)
      salida[c][e] = { saldo, vencido }
    }
  }
  return salida
}

// Abrir una entrega a un vendedor
export async function createEntrega(req, res) {
  const { distribuidor_id, ruta_id, detalles } = req.body // detalles: [{producto_id, cantidad_asignada}]
  const usuario_id = req.user.id

  if (!distribuidor_id || !ruta_id) return res.status(400).json({ error: 'Elige vendedor y ruta' })
  if (!detalles || detalles.length === 0) return res.status(400).json({ error: 'Faltan productos para asignar' })
  if (new Set(detalles.map(d => d.producto_id)).size !== detalles.length) return res.status(400).json({ error: 'Un producto viene repetido en la carga' })

  // 1. El vendedor debe existir y estar activo
  const { data: vendedor } = await supabase
    .from('perfiles').select('id, rol, activo').eq('id', distribuidor_id).single()
  if (!vendedor || !vendedor.activo || vendedor.rol !== 'vendedor') {
    return res.status(400).json({ error: 'El vendedor no existe o está dado de baja' })
  }

  // Una ruta abierta a la vez: si tiene otra sin cerrar, el corte de esa se
  // revolvería con esta. Se avisa; quien carga puede confirmar (p. ej. segunda vuelta).
  if (!req.body.confirmar_otra_abierta) {
    const { data: abiertas } = await supabase
      .from('entregas').select('id, rutas(nombre)').eq('distribuidor_id', distribuidor_id).eq('estado', 'EN_RUTA').limit(1)
    if (abiertas?.length) {
      return res.status(409).json({
        error: `Este vendedor tiene abierta la ruta ${abiertas[0].rutas?.nombre ?? ''} sin cerrar. Haz su corte antes de cargarle otra.`,
        entrega_abierta: abiertas[0].id,
      })
    }
  }

  // 2. Validar stock con los productos que el usuario puede ver (RLS) y
  //    elegir lotes: primero lo que caduca antes. Lo caducado no sale.
  const planes = []
  for (const d of detalles) {
    const cantidad = Number(d.cantidad_asignada)
    if (!(cantidad > 0)) return res.status(400).json({ error: 'Cada producto necesita una cantidad mayor a 0' })
    const { data: prod } = await req.user.supabaseUser
      .from('productos').select('nombre, stock_actual').eq('id', d.producto_id).single()
    if (!prod) return res.status(400).json({ error: 'Producto no encontrado' })
    const { data: lotes } = await supabase.from('lotes')
      .select('id, codigo, caduca_en, fecha_produccion, cantidad_disponible')
      .eq('producto_id', d.producto_id).gt('cantidad_disponible', 0)
    const fefo = asignarFEFO(lotes ?? [], cantidad, prod.stock_actual)
    if (fefo.faltan > 0) {
      return res.status(400).json({ error: `Stock insuficiente de ${prod.nombre} para asignar a la ruta: hay ${fefo.disponible}` +
        (fefo.caducadas > 0 ? ` (y ${fefo.caducadas} caducadas que no pueden salir).` : '.') })
    }
    planes.push({ producto_id: d.producto_id, cantidad, fefo, lotes: lotes ?? [] })
  }

  // 3. Entrega, carga, descuento del almacén y de los lotes: todo junto o nada
  const entregaId = crypto.randomUUID()
  const ops = [insertar('entregas', { id: entregaId, distribuidor_id, ruta_id, abierta_por: usuario_id, estado: 'EN_RUTA' })]
  const cargados = []
  for (const p of planes) {
    ops.push(insertar('entrega_detalle', { entrega_id: entregaId, producto_id: p.producto_id, cantidad_asignada: p.cantidad }))
    ops.push(ajustar('productos', 'stock_actual', p.producto_id, -p.cantidad))
    for (const [orden, a] of p.fefo.asignacion.entries()) {
      if (a.lote_id) ops.push(ajustar('lotes', 'cantidad_disponible', a.lote_id, -a.cantidad))
      ops.push(insertar('entrega_lotes', { entrega_id: entregaId, producto_id: p.producto_id, lote_id: a.lote_id, cantidad: a.cantidad, orden }))
      ops.push(insertar('movimientos_inventario', {
        tipo_movimiento: 'SALIDA', entidad_tipo: 'PRODUCTO', entidad_id: p.producto_id, cantidad: -a.cantidad,
        referencia_id: entregaId, lote_id: a.lote_id, usuario_id,
        notas: a.codigo ? `Asignación a ruta · lote ${a.codigo}` : 'Asignación a ruta',
      }))
      cargados.push({ producto_id: p.producto_id, ...a })
    }
  }
  let entrega
  try {
    entrega = insertada(await aplicar(ops), 'entregas')
  } catch (e) { return responderError(res, e) }

  res.status(201).json({ ...entrega, lotes: cargados })
}

// La entrega debe estar abierta y, si es vendedor, ser suya
async function entregaAbierta(req, entrega_id) {
  const { data: entrega } = await req.user.supabaseUser
    .from('entregas').select('id, estado, distribuidor_id').eq('id', entrega_id).maybeSingle()
  if (!entrega) return { status: 404, error: 'Entrega no encontrada.' }
  if (req.user.perfil.rol === 'vendedor' && entrega.distribuidor_id !== req.user.id) {
    return { status: 403, error: 'Esta entrega no es tuya.' }
  }
  if (entrega.estado !== 'EN_RUTA') return { status: 400, error: 'La entrega no está activa.' }
  return { entrega }
}

const disponibleEn = d => Number(d.cantidad_asignada) - Number(d.cantidad_vendida) - Number(d.cantidad_devuelta) - Number(d.cantidad_merma ?? 0)

/**
 * POST /api/entregas/:id/pedidos
 * { pedido_id, cliente_id, forma_pago: 'contado'|'credito', lineas: [{ producto_id, cantidad }],
 *   registrada_en?, latitud?, longitud? }
 * Si el pedido ya llegó antes (reintento al recuperar señal), devuelve lo ya guardado.
 */
export async function registrarPedido(req, res) {
  const { id: entrega_id } = req.params
  const { pedido_id, cliente_id, forma_pago = 'contado', registrada_en, latitud, longitud, sin_senal } = req.body
  const lineas = (req.body.lineas ?? []).filter(l => Number(l.cantidad) > 0)

  if (!pedido_id || !UUID.test(pedido_id)) return res.status(400).json({ error: 'Falta el folio del pedido' })
  if (!cliente_id) return res.status(400).json({ error: 'Elige el cliente' })
  if (lineas.length === 0) return res.status(400).json({ error: 'El pedido no tiene productos' })
  if (!['contado', 'credito'].includes(forma_pago)) return res.status(400).json({ error: 'Forma de pago inválida' })
  if (new Set(lineas.map(l => l.producto_id)).size !== lineas.length) return res.status(400).json({ error: 'Un producto viene repetido en el pedido' })

  const chequeo = await entregaAbierta(req, entrega_id)

  // ¿Ya se había guardado? (reintento sin señal). Se revisa con service role
  // porque el vendedor no ve las líneas de una empresa a la que no pertenezca.
  const { data: previas } = await supabase.from('ventas').select('id, total, entrega_id').eq('pedido_id', pedido_id)
  if (previas?.length) {
    if (previas[0].entrega_id !== entrega_id) return res.status(400).json({ error: 'Folio de pedido repetido' })
    return res.status(200).json({ duplicado: true, pedido_id, total: redondear(previas.reduce((s, v) => s + Number(v.total), 0)) })
  }
  if (chequeo.error) return res.status(chequeo.status).json({ error: chequeo.error })

  // Cliente visible para quien vende (RLS)
  const { data: cliente } = await req.user.supabaseUser
    .from('clientes').select('id, nombre, tipo_cliente, dias_credito, limite_credito').eq('id', cliente_id).maybeSingle()
  if (!cliente) return res.status(400).json({ error: 'Cliente no encontrado' })

  // Inventario de la camioneta con los datos de precio de cada producto
  const { data: detalles } = await supabase
    .from('entrega_detalle')
    .select(`id, producto_id, cantidad_asignada, cantidad_vendida, cantidad_devuelta, cantidad_merma, productos(${SELECT_PRODUCTO})`)
    .eq('entrega_id', entrega_id)
  const porProducto = Object.fromEntries((detalles ?? []).map(d => [d.producto_id, d]))

  for (const l of lineas) {
    const d = porProducto[l.producto_id]
    if (!d) return res.status(400).json({ error: 'Un producto no fue asignado a esta entrega.' })
    if (disponibleEn(d) < Number(l.cantidad)) {
      return res.status(400).json({ error: `Solo tienes ${disponibleEn(d)} de ${d.productos.nombre} en la camioneta.` })
    }
  }

  const { data: escalas } = await supabase.from('escalas_mayoreo').select('empresa_id, cajas_minimas, descuento_pct, activo').eq('activo', true)
  const cotizado = cotizarPedido({
    lineas: lineas.map(l => ({
      producto: { ...porProducto[l.producto_id].productos, producto_precios: (porProducto[l.producto_id].productos.producto_precios ?? []).filter(p => p.activo) },
      cantidad: l.cantidad,
    })),
    tipoCliente: cliente.tipo_cliente,
    escalas: escalas ?? [],
  })

  // Hora de la venta: la del celular si es creíble (una venta sin señal llega después)
  const momento = registrada_en && !isNaN(Date.parse(registrada_en)) && Date.parse(registrada_en) <= Date.now() + 5 * 60000
    ? registrada_en : null

  // Crédito: el cliente debe tenerlo, sin saldo vencido y dentro de su límite
  let vence_en = null
  let credito_excepcion = null
  if (forma_pago === 'credito') {
    let problema = null
    if (!(cliente.dias_credito > 0)) problema = `${cliente.nombre} no tiene crédito autorizado`
    else {
      const saldos = (await saldosDeClientes(supabase, [cliente.id]))[cliente.id] ?? {}
      const totalesEmpresa = {}
      for (const l of cotizado.lineas) totalesEmpresa[l.producto.empresa_id] = (totalesEmpresa[l.producto.empresa_id] ?? 0) + l.total
      for (const [empresa, total] of Object.entries(totalesEmpresa)) {
        const s = saldos[empresa] ?? { saldo: 0, vencido: 0 }
        if (s.vencido > 0) { problema = `${cliente.nombre} tiene $${s.vencido.toFixed(2)} vencidos. Cobra antes de dar más crédito.`; break }
        if (cliente.limite_credito != null && s.saldo + total > Number(cliente.limite_credito)) {
          problema = `Rebasa el límite de crédito de ${cliente.nombre} ($${Number(cliente.limite_credito).toFixed(2)}). Saldo actual: $${s.saldo.toFixed(2)}`
          break
        }
      }
    }
    if (problema) {
      // Con señal se detiene la venta. Sin señal el producto ya se entregó:
      // rechazarla solo borraría el registro (y parecería faltante del vendedor).
      // Se guarda marcada para que la oficina la revise.
      if (!sin_senal) return res.status(400).json({ error: problema })
      credito_excepcion = `Vendida sin señal: ${problema}`
    }
    // Se cuenta desde el día de la venta en México (no en UTC: después de las 6 pm sería mañana)
    vence_en = sumarDias(hoyMX(momento ? new Date(momento) : new Date()), Number(cliente.dias_credito) || 0)
  }

  const conUbicacion = Math.abs(Number(latitud)) <= 90 && Math.abs(Number(longitud)) <= 180 && latitud != null && longitud != null
  const filas = cotizado.lineas.map(l => ({
    entrega_id, cliente_id, pedido_id,
    producto_id: l.producto.id,
    cantidad: l.cantidad,
    precio_unitario: l.precio_unitario,
    total: l.total,
    tipo_precio: l.tipo_precio,
    forma_pago,
    vence_en,
    credito_excepcion,
    registrada_en: momento,
    latitud: conUbicacion ? latitud : null,
    longitud: conUbicacion ? longitud : null,
  }))

  // Venta y descuento de la camioneta juntos. La entrega debe seguir en ruta y la
  // base no deja vender más de lo que trae, aunque lleguen dos pedidos a la vez.
  try {
    await aplicar([
      actualizar('entregas', entrega_id, { estado: 'EN_RUTA' }, { donde: { estado: 'EN_RUTA' }, mensaje: 'La entrega ya se cerró' }),
      // Primero la venta: si el mismo pedido llega dos veces a la vez, el segundo choca aquí
      insertar('ventas', filas),
      ...cotizado.lineas.map(l => ajustar('entrega_detalle', 'cantidad_vendida', porProducto[l.producto.id].id, l.cantidad)),
    ])
  } catch (e) {
    // Llegó el mismo pedido dos veces al mismo tiempo: ya quedó guardado
    if (/Ya estaba registrado/.test(e.message)) {
      const { data: guardadas } = await supabase.from('ventas').select('total').eq('pedido_id', pedido_id)
      return res.status(200).json({ duplicado: true, pedido_id, total: redondear((guardadas ?? []).reduce((s, v) => s + Number(v.total), 0)) })
    }
    return responderError(res, e)
  }

  res.status(201).json({
    pedido_id,
    forma_pago,
    vence_en,
    credito_excepcion,
    total: cotizado.total,
    lineas: cotizado.lineas.map(l => ({ producto_id: l.producto.id, cantidad: l.cantidad, precio_unitario: l.precio_unitario, tipo_precio: l.tipo_precio, total: l.total })),
  })
}

// Compatibilidad: una venta de un solo producto es un pedido de una línea.
// El precio que mande el celular se ignora; lo calcula el servidor.
export async function registrarVenta(req, res) {
  const { cliente_id, producto_id, cantidad } = req.body
  if (!cantidad || cantidad <= 0) return res.status(400).json({ error: 'Cantidad inválida' })
  req.body = { pedido_id: req.body.pedido_id ?? crypto.randomUUID(), cliente_id, forma_pago: req.body.forma_pago, lineas: [{ producto_id, cantidad }] }
  return registrarPedido(req, res)
}

/**
 * POST /api/entregas/:id/abonos  { pedido_id, cliente_id, empresa_id, monto }
 * El vendedor cobra en ruta un saldo a crédito; entra al efectivo del corte.
 */
export async function registrarAbonoRuta(req, res) {
  const { id: entrega_id } = req.params
  const { pedido_id, cliente_id, empresa_id, monto, notas } = req.body
  if (!pedido_id || !UUID.test(pedido_id)) return res.status(400).json({ error: 'Falta el folio del cobro' })
  if (!(Number(monto) > 0)) return res.status(400).json({ error: 'Monto inválido' })

  const { data: previo } = await supabase.from('abonos').select('id, entrega_id').eq('pedido_id', pedido_id).eq('empresa_id', empresa_id).maybeSingle()
  if (previo) return res.status(200).json({ duplicado: true, id: previo.id })

  const chequeo = await entregaAbierta(req, entrega_id)
  if (chequeo.error) return res.status(chequeo.status).json({ error: chequeo.error })

  const mias = (req.user.perfil.empresas ?? []).map(e => e.id)
  if (!mias.includes(empresa_id)) return res.status(400).json({ error: 'Empresa inválida' })
  const { data: cliente } = await req.user.supabaseUser.from('clientes').select('id').eq('id', cliente_id).maybeSingle()
  if (!cliente) return res.status(400).json({ error: 'Cliente no encontrado' })

  const s = ((await saldosDeClientes(supabase, [cliente_id]))[cliente_id] ?? {})[empresa_id] ?? { saldo: 0 }
  if (Number(monto) > s.saldo + 0.001) return res.status(400).json({ error: `El cliente solo debe $${s.saldo.toFixed(2)}` })

  // Validado arriba; se guarda con service role para dejar quién cobró y en qué entrega
  const { data, error } = await supabase.from('abonos')
    .insert([{ cliente_id, empresa_id, monto: redondear(monto), entrega_id, pedido_id, registrado_por: req.user.id, notas: notas || 'Cobro en ruta' }])
    .select().single()
  if (error) return res.status(400).json({ error: error.message })
  res.status(201).json(data)
}

/**
 * POST /api/entregas/:id/incidencias
 * { id_local, producto_id, cantidad, tipo: 'danado'|'caducado', origen: 'camioneta'|'tienda', cliente_id?, notas?, foto? }
 */
export async function registrarIncidencia(req, res) {
  const { id: entrega_id } = req.params
  const { id_local, producto_id, cantidad, tipo, origen = 'camioneta', cliente_id, notas, foto } = req.body
  if (!id_local || !UUID.test(id_local)) return res.status(400).json({ error: 'Falta el folio de la incidencia' })
  if (!(Number(cantidad) > 0)) return res.status(400).json({ error: 'Cantidad inválida' })
  if (!['danado', 'caducado'].includes(tipo)) return res.status(400).json({ error: 'Tipo inválido' })
  if (!['camioneta', 'tienda'].includes(origen)) return res.status(400).json({ error: 'Origen inválido' })
  if (origen === 'tienda' && !cliente_id) return res.status(400).json({ error: 'Indica en qué tienda se recogió' })

  const { data: previa } = await supabase.from('incidencias').select('id').eq('id_local', id_local).maybeSingle()
  if (previa) return res.status(200).json({ duplicado: true, id: previa.id })

  const chequeo = await entregaAbierta(req, entrega_id)
  if (chequeo.error) return res.status(chequeo.status).json({ error: chequeo.error })

  const { data: d } = await supabase.from('entrega_detalle')
    .select('id, cantidad_asignada, cantidad_vendida, cantidad_devuelta, cantidad_merma')
    .eq('entrega_id', entrega_id).eq('producto_id', producto_id).maybeSingle()
  if (origen === 'camioneta') {
    if (!d) return res.status(400).json({ error: 'El producto no viene en la camioneta' })
    if (disponibleEn(d) < Number(cantidad)) return res.status(400).json({ error: `Solo hay ${disponibleEn(d)} en la camioneta` })
  }

  let foto_path = null
  if (foto) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/s.exec(foto)
    if (!m) return res.status(400).json({ error: 'La foto debe ser JPG, PNG o WEBP' })
    const archivo = Buffer.from(m[2], 'base64')
    if (archivo.length > MAX_FOTO_BYTES) return res.status(400).json({ error: 'La foto pesa demasiado (máximo 2 MB)' })
    foto_path = `${entrega_id}/${id_local}.${m[1].split('/')[1].replace('jpeg', 'jpg')}`
    const { error: errFoto } = await supabase.storage.from(BUCKET_INCIDENCIAS).upload(foto_path, archivo, { contentType: m[1], upsert: true })
    if (errFoto) return res.status(400).json({ error: `No se pudo guardar la foto: ${errFoto.message}` })
  }

  // Incidencia y merma de la camioneta juntas
  let data
  try {
    data = insertada(await aplicar([
      actualizar('entregas', entrega_id, { estado: 'EN_RUTA' }, { donde: { estado: 'EN_RUTA' }, mensaje: 'La entrega ya se cerró' }),
      insertar('incidencias', {
        entrega_id, producto_id, cliente_id: cliente_id || null, tipo, origen,
        cantidad: Number(cantidad), foto_path, notas: notas || null, id_local, reportada_por: req.user.id,
      }),
      ...(origen === 'camioneta' ? [ajustar('entrega_detalle', 'cantidad_merma', d.id, Number(cantidad))] : []),
    ]), 'incidencias')
  } catch (e) {
    if (/Ya estaba registrado/.test(e.message)) {
      const { data: previa } = await supabase.from('incidencias').select('id').eq('id_local', id_local).maybeSingle()
      return res.status(200).json({ duplicado: true, id: previa?.id })
    }
    if (foto_path) await supabase.storage.from(BUCKET_INCIDENCIAS).remove([foto_path])
    return responderError(res, e)
  }
  res.status(201).json(data)
}

/**
 * POST /api/entregas/:id/cerrar
 * { devoluciones: [{ producto_id, cantidad_devuelta }],
 *   efectivo_por_empresa?: { [empresa_id]: monto }  ← corte separado
 *   efectivo_entregado?: número                     ← total (se reparte en proporción)
 *   incidencias?: [{ id, estado: 'aceptada'|'rechazada' }], notas_cierre }
 */
export async function cerrarEntrega(req, res) {
  const { id: entrega_id } = req.params
  const { devoluciones, efectivo_por_empresa, efectivo_entregado, notas_cierre } = req.body
  const decisiones = Object.fromEntries((req.body.incidencias ?? []).map(i => [i.id, i.estado]))
  const usuario_id = req.user.id

  const { data: entrega } = await req.user.supabaseUser.from('entregas').select('id, estado, distribuidor_id').eq('id', entrega_id).maybeSingle()
  if (!entrega) return res.status(404).json({ error: 'Entrega no encontrada.' })
  if (entrega.estado === 'CERRADA') return res.status(400).json({ error: 'Ya está cerrada.' })

  const { data: detalles } = await supabase.from('entrega_detalle')
    .select('id, producto_id, cantidad_asignada, cantidad_vendida, cantidad_devuelta, cantidad_merma, productos(id, nombre, presentacion, precio_venta, empresa_id)')
    .eq('entrega_id', entrega_id)
  // El corte abarca todas las empresas de la camioneta: quien cierra debe pertenecer a todas
  const mias = new Set((req.user.perfil.empresas ?? []).map(e => e.id))
  if (detalles.some(d => !mias.has(d.productos.empresa_id))) {
    return res.status(403).json({ error: 'Esta ruta lleva producto de otra empresa: el corte lo hace Operación.' })
  }

  // Se aparta la ruta: desde aquí ya no entran ventas y un segundo cierre se rechaza
  const cerrada_en = new Date().toISOString()
  try {
    await aplicar([actualizar('entregas', entrega_id, { estado: 'CERRADA', cerrada_en, cerrada_por: usuario_id },
      { donde: { estado: 'EN_RUTA' }, mensaje: 'La ruta ya se está cerrando o ya se cerró' })])
  } catch (e) { return responderError(res, e) }

  // Si algo falla, la ruta regresa a "en ruta" como estaba: no queda nada a medias
  try {
    const { ops, cargos, corte } = await planearCierre({ entrega, entrega_id, decisiones, devoluciones, efectivo_por_empresa, efectivo_entregado, notas_cierre, usuario_id })
    const resultado = await aplicar(ops)
    return res.json({ message: 'Ruta cerrada con éxito', corte: insertada(resultado, 'cortes_ruta') ?? corte, cargos })
  } catch (e) {
    await aplicar([actualizar('entregas', entrega_id, { estado: 'EN_RUTA', cerrada_en: null, cerrada_por: null }, { donde: { estado: 'CERRADA', cerrada_en }, exigir: false })])
      .catch(() => { /* no se pudo regresar: queda cerrada sin corte y se ve en la pantalla */ })
    if (e.status) return res.status(e.status).json({ error: e.message })
    throw e
  }
}

/** Calcula el corte con la ruta ya apartada (ya no cambian ventas ni existencias de la camioneta). */
async function planearCierre({ entrega, entrega_id, decisiones, devoluciones, efectivo_por_empresa, efectivo_entregado, notas_cierre, usuario_id }) {
  const falla = mensaje => Object.assign(new Error(mensaje), { status: 400 })
  const [{ data: detalles }, { data: lotesCargados }, { data: empresas }] = await Promise.all([
    supabase.from('entrega_detalle')
      .select('id, producto_id, cantidad_asignada, cantidad_vendida, cantidad_devuelta, cantidad_merma, productos(id, nombre, presentacion, precio_venta, empresa_id)')
      .eq('entrega_id', entrega_id),
    supabase.from('entrega_lotes').select('id, producto_id, lote_id, cantidad, cantidad_devuelta, orden').eq('entrega_id', entrega_id),
    supabase.from('empresas').select('id, nombre'),
  ])
  const devPorProducto = Object.fromEntries((devoluciones ?? []).map(d => [d.producto_id, Number(d.cantidad_devuelta) || 0]))
  for (const d of detalles) {
    const dev = devPorProducto[d.producto_id] ?? 0
    if (dev < 0 || dev > disponibleEn(d)) throw falla(`Devolución inválida de ${d.productos.nombre}: máximo ${disponibleEn(d)}`)
  }

  const ops = []
  const bloques = {}
  const bloque = e => (bloques[e] ??= {
    empresa_id: e, empresa: empresas.find(x => x.id === e)?.nombre ?? '',
    ventas_contado: 0, ventas_credito: 0, abonos: 0, esperado: 0, efectivo: 0, diferencia: 0,
    producto_no_devuelto: 0, merma_aceptada: 0, merma_rechazada: 0,
  })
  const cargos = []

  // 1. Devoluciones (regresan al almacén y a su lote) y producto que no regresó
  for (const d of detalles) {
    const dev = devPorProducto[d.producto_id] ?? 0
    const faltan = disponibleEn(d) - dev
    const b = bloque(d.productos.empresa_id)
    if (dev > 0) {
      ops.push(ajustar('entrega_detalle', 'cantidad_devuelta', d.id, dev))
      ops.push(ajustar('productos', 'stock_actual', d.producto_id, dev))
      ops.push(insertar('movimientos_inventario', {
        tipo_movimiento: 'ENTRADA', entidad_tipo: 'PRODUCTO', entidad_id: d.producto_id,
        cantidad: dev, referencia_id: entrega_id, usuario_id, notas: 'Devolución de ruta',
      }))
      // Lo que queda en la camioneta es de los últimos lotes cargados
      const suyos = (lotesCargados ?? []).filter(l => l.producto_id === d.producto_id)
        .map(l => ({ ...l, cantidad: Number(l.cantidad) - Number(l.cantidad_devuelta) }))
      for (const r of repartirDevolucion(suyos, dev)) {
        if (!(r.devuelta > 0)) continue
        ops.push(ajustar('entrega_lotes', 'cantidad_devuelta', r.id, r.devuelta))
        const c = suyos.find(x => x.id === r.id)
        if (c.lote_id) ops.push(ajustar('lotes', 'cantidad_disponible', c.lote_id, r.devuelta))
      }
    }
    if (faltan > 0) {
      const monto = redondear(faltan * Number(d.productos.precio_venta))
      b.producto_no_devuelto = redondear(b.producto_no_devuelto + monto)
      if (monto > 0) cargos.push({ empresa_id: b.empresa_id, monto, concepto: `No devolvió ${faltan} × ${[d.productos.nombre, d.productos.presentacion].filter(Boolean).join(' ')}` })
    }
  }

  // 2. Incidencias: con foto se aceptan, sin foto cuentan como faltante (salvo decisión explícita)
  const { data: incidencias } = await supabase.from('incidencias')
    .select('id, producto_id, tipo, origen, cantidad, foto_path, estado, empresa_id, productos(nombre, presentacion, precio_venta)')
    .eq('entrega_id', entrega_id).eq('estado', 'pendiente')
  const revisada_en = new Date().toISOString()
  for (const inc of incidencias ?? []) {
    const estado = ['aceptada', 'rechazada'].includes(decisiones[inc.id]) ? decisiones[inc.id] : (inc.foto_path ? 'aceptada' : 'rechazada')
    ops.push(actualizar('incidencias', inc.id, { estado, revisada_por: usuario_id, revisada_en }, { donde: { estado: 'pendiente' }, mensaje: 'Una incidencia cambió mientras se cerraba' }))
    const monto = redondear(Number(inc.cantidad) * Number(inc.productos.precio_venta))
    const b = bloque(inc.empresa_id)
    const nombre = [inc.productos.nombre, inc.productos.presentacion].filter(Boolean).join(' ')
    if (estado === 'aceptada') {
      b.merma_aceptada = redondear(b.merma_aceptada + monto)
      ops.push(insertar('movimientos_inventario', {
        tipo_movimiento: 'SALIDA', entidad_tipo: 'PRODUCTO', entidad_id: inc.producto_id, cantidad: 0,
        referencia_id: entrega_id, usuario_id,
        notas: `${inc.tipo === 'caducado' ? 'Caducado' : 'Dañado'} (${inc.origen}): ${inc.cantidad} pzas. Sin reingreso a almacén`,
      }))
    } else if (inc.origen === 'camioneta') {
      b.merma_rechazada = redondear(b.merma_rechazada + monto)
      cargos.push({ empresa_id: inc.empresa_id, monto, concepto: `${inc.tipo === 'caducado' ? 'Caducado' : 'Dañado'} sin evidencia: ${inc.cantidad} × ${nombre}` })
    }
  }

  // 3. Lo que debió entregar en efectivo, por empresa
  const [{ data: ventas }, { data: abonos }] = await Promise.all([
    supabase.from('ventas').select('total, forma_pago, empresa_id').eq('entrega_id', entrega_id),
    supabase.from('abonos').select('monto, empresa_id').eq('entrega_id', entrega_id),
  ])
  for (const v of ventas ?? []) {
    const b = bloque(v.empresa_id)
    if (v.forma_pago === 'credito') b.ventas_credito = redondear(b.ventas_credito + Number(v.total))
    else b.ventas_contado = redondear(b.ventas_contado + Number(v.total))
  }
  for (const a of abonos ?? []) {
    const b = bloque(a.empresa_id)
    b.abonos = redondear(b.abonos + Number(a.monto))
  }
  const lista = Object.values(bloques)
  for (const b of lista) b.esperado = redondear(b.ventas_contado + b.abonos)

  // 4. Efectivo entregado: separado por empresa o un total que se reparte en proporción
  if (efectivo_por_empresa && typeof efectivo_por_empresa === 'object') {
    for (const b of lista) b.efectivo = redondear(Number(efectivo_por_empresa[b.empresa_id]) || 0)
  } else {
    const total = Number(efectivo_entregado) || 0
    const esperadoTotal = lista.reduce((s, b) => s + b.esperado, 0)
    let repartido = 0
    lista.forEach((b, i) => {
      b.efectivo = i === lista.length - 1
        ? redondear(total - repartido)
        : redondear(esperadoTotal > 0 ? total * b.esperado / esperadoTotal : total / lista.length)
      repartido = redondear(repartido + b.efectivo)
    })
  }
  for (const b of lista) {
    b.diferencia = redondear(b.efectivo - b.esperado)
    if (b.diferencia < 0) cargos.push({ empresa_id: b.empresa_id, monto: -b.diferencia, concepto: 'Faltante de efectivo en el corte' })
  }

  const total_ventas_esperado = redondear(lista.reduce((s, b) => s + b.esperado, 0))
  const efectivo_total = redondear(lista.reduce((s, b) => s + b.efectivo, 0))
  const corte = {
    entrega_id, total_ventas_esperado, efectivo_entregado: efectivo_total,
    diferencia: redondear(efectivo_total - total_ventas_esperado), notas_cierre: notas_cierre || null, detalle_empresas: lista,
  }
  ops.push(insertar('cortes_ruta', corte))

  // 5. Faltantes a cargo del vendedor
  if (cargos.length) ops.push(insertar('cargos_vendedor', cargos.map(c => ({ ...c, vendedor_id: entrega.distribuidor_id, entrega_id }))))

  return { ops, cargos, corte }
}
