import supabase from '../config/supabaseClient.js'

/**
 * Clientes: cada uno pertenece a una empresa, o es compartido (empresa_id = null).
 * Si quien lo da de alta pertenece a las dos empresas (Operación, vendedores)
 * y no eligió una, el cliente nace compartido.
 */

const CAMPOS = [
  'nombre', 'nombre_contacto', 'telefono', 'whatsapp', 'direccion', 'municipio',
  'latitud', 'longitud', 'requiere_factura', 'rfc', 'razon_social', 'tipo_cliente', 'origen', 'notas',
  'cliente_padre_id',
]
// El crédito es decisión del dueño o de administración
const CAMPOS_CREDITO = ['dias_credito', 'limite_credito']
const BUCKET_FOTOS = 'fachadas'
const MAX_FOTO_BYTES = 2 * 1024 * 1024

// Solo los campos que vienen en el cuerpo, para que una edición parcial
// (por ejemplo, solo mover el pin) no borre otros datos
function payloadCliente(body, rol) {
  const p = {}
  const campos = ['dueno', 'administracion'].includes(rol) ? [...CAMPOS, ...CAMPOS_CREDITO] : CAMPOS
  for (const c of campos) if (c in body) p[c] = body[c] === '' ? null : body[c]
  if ('dias_credito' in p) p.dias_credito = Number(p.dias_credito) || 0
  if ('requiere_factura' in body && !body.requiere_factura) { p.rfc = null; p.razon_social = null }
  if (p.nombre !== undefined) p.nombre = String(p.nombre ?? '').trim()
  return p
}

function validarCliente(p, esNuevo) {
  if (esNuevo && !p.nombre) return 'El nombre del negocio o de la persona es obligatorio'
  if ('nombre' in p && !p.nombre) return 'El nombre no puede quedar vacío'
  const conUbicacion = p.latitud != null || p.longitud != null
  if (conUbicacion && !(Math.abs(Number(p.latitud)) <= 90 && Math.abs(Number(p.longitud)) <= 180)) return 'Ubicación inválida'
  if ('dias_credito' in p && !(Number.isInteger(p.dias_credito) && p.dias_credito >= 0 && p.dias_credito <= 120)) return 'Los días de crédito van de 0 a 120'
  if (p.limite_credito != null && !(Number(p.limite_credito) >= 0)) return 'Límite de crédito inválido'
  return null
}

// compartido=true → null; si no, la empresa activa (o compartido si no hay una sola)
function empresaDelCliente(req) {
  if (req.body.compartido) return null
  return req.empresaId ?? null
}

export async function getClientes(req, res) {
  let query = req.user.supabaseUser
    .from('clientes')
    .select('*, empresas (clave, nombre), ruta_clientes (rutas (id, nombre, color, activo))')
    .eq('activo', true)
    .order('nombre')
  // Con una empresa elegida: sus clientes más los compartidos
  if (req.empresaId) query = query.or(`empresa_id.eq.${req.empresaId},empresa_id.is.null`)

  const { data, error } = await query
  if (error) return res.status(400).json({ error: error.message })

  // Rutas activas del cliente en forma plana
  res.json(data.map(({ ruta_clientes, ...c }) => ({
    ...c,
    rutas: (ruta_clientes ?? []).map(rc => rc.rutas).filter(r => r?.activo),
  })))
}

export async function createCliente(req, res) {
  const payload = payloadCliente(req.body, req.user.perfil.rol)
  const invalido = validarCliente(payload, true)
  if (invalido) return res.status(400).json({ error: invalido })

  const { data, error } = await req.user.supabaseUser
    .from('clientes')
    .insert([{ ...payload, origen: payload.origen ?? 'Sistema', empresa_id: empresaDelCliente(req), creado_por: req.user.id }])
    .select()
    .single()

  if (error) return res.status(400).json({ error: error.message })
  res.status(201).json(data)
}

export async function updateCliente(req, res) {
  const { id } = req.params
  const payload = payloadCliente(req.body, req.user.perfil.rol)
  const pideCredito = ['dias_credito', 'limite_credito'].some(c => c in req.body)
  if (pideCredito && !['dueno', 'administracion'].includes(req.user.perfil.rol)) {
    return res.status(403).json({ error: 'Solo el dueño o administración autorizan crédito' })
  }
  const invalido = validarCliente(payload, false)
  if (invalido) return res.status(400).json({ error: invalido })

  // El vendedor solo corrige datos de sus clientes; no cambia a qué empresa pertenecen
  if (req.user.perfil.rol !== 'vendedor') {
    // Compartir siempre se puede; volverlo privado requiere elegir a qué empresa
    if (req.body.compartido === true) payload.empresa_id = null
    else if (req.body.compartido === false && req.empresaId) payload.empresa_id = req.empresaId
  }

  const { data, error } = await req.user.supabaseUser
    .from('clientes')
    .update(payload)
    .eq('id', id)
    .select()
    .single()

  if (error) return res.status(400).json({ error: error.code === 'PGRST116' ? 'No puedes editar este cliente' : error.message })
  res.json(data)
}

export async function deleteCliente(req, res) {
  const { id } = req.params
  const { data, error } = await req.user.supabaseUser
    .from('clientes')
    .update({ activo: false })
    .eq('id', id)
    .select()
    .single()

  if (error) return res.status(400).json({ error: error.message })
  res.json({ message: 'Cliente dado de baja lógica', data })
}

/**
 * POST /api/clientes/duplicados  { telefono, latitud, longitud, excluir_id }
 * Busca en todas las empresas por teléfono y por cercanía (50 m). De los que el
 * usuario puede ver devuelve los datos; de los demás solo avisa que existen.
 */
export async function buscarDuplicados(req, res) {
  const { telefono, latitud, longitud, excluir_id } = req.body
  const encontrados = new Map() // id → { motivos, distancia_m }
  const anotar = (id, motivo, distancia_m) => {
    if (id === excluir_id) return
    const e = encontrados.get(id) ?? { motivos: [] }
    e.motivos.push(motivo)
    if (distancia_m != null) e.distancia_m = Number(distancia_m)
    encontrados.set(id, e)
  }

  const digitos = String(telefono ?? '').replace(/\D/g, '').slice(-10)
  if (digitos.length === 10) {
    const { data } = await supabase.from('clientes').select('id')
      .eq('activo', true).eq('telefono_normalizado', digitos)
    for (const c of data ?? []) anotar(c.id, 'telefono')
  }
  if (latitud != null && longitud != null) {
    const { data } = await supabase.rpc('clientes_cercanos', { p_lat: latitud, p_lng: longitud, p_metros: 50 })
    for (const c of Array.isArray(data) ? data : []) anotar(c.id, 'cercania', c.distancia_m)
  }
  if (!encontrados.size) return res.json([])

  // Lo que el usuario sí puede ver (RLS)
  const { data: visibles } = await req.user.supabaseUser
    .from('clientes')
    .select('id, nombre, telefono, direccion, municipio, empresa_id')
    .in('id', [...encontrados.keys()])
  const porId = new Map((visibles ?? []).map(c => [c.id, c]))

  res.json([...encontrados].map(([id, e]) => porId.has(id)
    ? { ...porId.get(id), motivos: e.motivos, distancia_m: e.distancia_m ?? null }
    : { oculto: true, motivos: e.motivos }))
}

// El usuario puede ver el cliente (RLS); devuelve el registro o null
async function clienteVisible(req, id) {
  const { data } = await req.user.supabaseUser.from('clientes').select('id, foto_path, creado_por').eq('id', id).maybeSingle()
  return data
}

/**
 * POST /api/clientes/:id/foto  { imagen: 'data:image/jpeg;base64,...' }
 * La imagen llega ya comprimida desde el teléfono.
 */
export async function subirFoto(req, res) {
  const { id } = req.params
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/s.exec(req.body?.imagen ?? '')
  if (!m) return res.status(400).json({ error: 'La foto debe ser JPG, PNG o WEBP' })
  const archivo = Buffer.from(m[2], 'base64')
  if (archivo.length > MAX_FOTO_BYTES) return res.status(400).json({ error: 'La foto pesa demasiado (máximo 2 MB)' })

  const cliente = await clienteVisible(req, id)
  if (!cliente) return res.status(404).json({ error: 'Cliente no encontrado' })

  const extension = m[1].split('/')[1].replace('jpeg', 'jpg')
  const ruta = `${id}/${Date.now()}.${extension}`
  const { error: errSubida } = await supabase.storage.from(BUCKET_FOTOS).upload(ruta, archivo, { contentType: m[1] })
  if (errSubida) return res.status(400).json({ error: `No se pudo guardar la foto: ${errSubida.message}` })

  // Se guarda con el token del usuario: RLS confirma que puede editar este cliente
  const { error } = await req.user.supabaseUser.from('clientes').update({ foto_path: ruta }).eq('id', id).select('id').single()
  if (error) {
    await supabase.storage.from(BUCKET_FOTOS).remove([ruta])
    return res.status(403).json({ error: 'No puedes cambiar la foto de este cliente' })
  }
  if (cliente.foto_path) await supabase.storage.from(BUCKET_FOTOS).remove([cliente.foto_path])
  res.status(201).json({ foto_path: ruta })
}

/**
 * GET /api/clientes/:id/resumen
 * Datos para la ficha del mapa: cliente, URL temporal de la foto,
 * rutas y últimas ventas (cada empresa ve solo sus líneas).
 */
export async function getResumen(req, res) {
  const { id } = req.params
  const { data: cliente, error } = await req.user.supabaseUser
    .from('clientes')
    .select('*, empresas (clave, nombre), ruta_clientes (rutas (id, nombre, color, activo, perfiles!vendedor_id (nombre)))')
    .eq('id', id)
    .maybeSingle()
  if (error) return res.status(400).json({ error: error.message })
  if (!cliente) return res.status(404).json({ error: 'Cliente no encontrado' })

  let foto_url = null
  if (cliente.foto_path) {
    const { data } = await supabase.storage.from(BUCKET_FOTOS).createSignedUrl(cliente.foto_path, 60 * 60)
    foto_url = data?.signedUrl ?? null
  }

  const { data: ventas } = await req.user.supabaseUser
    .from('ventas')
    .select('id, cantidad, total, created_at, productos (nombre, presentacion)')
    .eq('cliente_id', id)
    .order('created_at', { ascending: false })
    .limit(5)

  const { ruta_clientes, ...resto } = cliente
  res.json({
    ...resto,
    foto_url,
    rutas: (ruta_clientes ?? []).map(rc => rc.rutas).filter(r => r?.activo),
    ultimas_ventas: ventas ?? [],
  })
}
