import supabase from '../config/supabaseClient.js'

// Las rutas son compartidas entre las dos empresas.
const CAMPOS = ['nombre', 'vendedor_id', 'frecuencia', 'dia_visita', 'municipios', 'color']
const FRECUENCIAS = ['Semanal', 'Cada 15 días', 'Mensual', 'Otra']

function payloadRuta(body) {
  const p = {}
  for (const c of CAMPOS) if (c in body) p[c] = body[c] === '' ? null : body[c]
  if ('nombre' in p) p.nombre = String(p.nombre ?? '').trim()
  return p
}

async function validarRuta(p, esNueva) {
  if (esNueva && !p.nombre) return 'El nombre de la ruta es obligatorio'
  if ('nombre' in p && !p.nombre) return 'El nombre no puede quedar vacío'
  if (p.frecuencia && !FRECUENCIAS.includes(p.frecuencia)) return 'Frecuencia no válida'
  if (p.color && !/^#[0-9a-f]{6}$/i.test(p.color)) return 'Color no válido'
  if (p.vendedor_id) {
    const { data } = await supabase.from('perfiles').select('rol, activo').eq('id', p.vendedor_id).maybeSingle()
    if (!data || data.rol !== 'vendedor' || !data.activo) return 'El vendedor no existe o está dado de baja'
  }
  return null
}

function mensajeError(error) {
  if (error.code === '23505') return 'Ya existe una ruta con ese nombre'
  return error.message
}

export async function getRutas(req, res) {
  const { data, error } = await req.user.supabaseUser
    .from('rutas')
    .select(`
      *,
      perfiles!vendedor_id (id, nombre),
      ruta_clientes (cliente_id, orden, clientes (id, nombre, direccion, municipio, latitud, longitud, activo))
    `)
    .eq('activo', true)
    .order('nombre')

  if (error) return res.status(400).json({ error: error.message })

  // Solo clientes activos que el usuario puede ver (los privados de la otra empresa no)
  res.json(data.map(r => ({
    ...r,
    vendedor: r.perfiles ?? null,
    ruta_clientes: (r.ruta_clientes ?? [])
      .filter(rc => rc.clientes?.activo)
      .sort((a, b) => a.orden - b.orden),
  })))
}

async function agregarClientes(db, ruta_id, clientes) {
  if (!clientes?.length) return null
  const { data: actuales } = await db.from('ruta_clientes').select('cliente_id, orden').eq('ruta_id', ruta_id)
  const ya = new Set((actuales ?? []).map(a => a.cliente_id))
  let orden = Math.max(0, ...(actuales ?? []).map(a => a.orden)) + 1
  const nuevos = clientes.filter(c => !ya.has(c)).map(cliente_id => ({ ruta_id, cliente_id, orden: orden++ }))
  if (!nuevos.length) return null
  const { error } = await db.from('ruta_clientes').insert(nuevos)
  return error
}

export async function createRuta(req, res) {
  const payload = payloadRuta(req.body)
  const invalido = await validarRuta(payload, true)
  if (invalido) return res.status(400).json({ error: invalido })

  const { data: ruta, error: rutaErr } = await req.user.supabaseUser
    .from('rutas')
    .insert([payload])
    .select()
    .single()
  if (rutaErr) return res.status(400).json({ error: mensajeError(rutaErr) })

  const error = await agregarClientes(req.user.supabaseUser, ruta.id, req.body.clientes)
  if (error) return res.status(400).json({ error: error.message })
  res.status(201).json(ruta)
}

// PUT /api/rutas/:id — datos de la ruta; si viene `clientes`, reemplaza la lista
export async function updateRuta(req, res) {
  const { id } = req.params
  const payload = payloadRuta(req.body)
  const invalido = await validarRuta(payload, false)
  if (invalido) return res.status(400).json({ error: invalido })

  const db = req.user.supabaseUser
  if (Object.keys(payload).length) {
    const { error } = await db.from('rutas').update(payload).eq('id', id).select('id').single()
    if (error) return res.status(400).json({ error: mensajeError(error) })
  }

  if (Array.isArray(req.body.clientes)) {
    const { data: actuales } = await db.from('ruta_clientes').select('cliente_id').eq('ruta_id', id)
    const nuevos = new Set(req.body.clientes)
    const quitar = (actuales ?? []).map(a => a.cliente_id).filter(c => !nuevos.has(c))
    if (quitar.length) {
      const { error } = await db.from('ruta_clientes').delete().eq('ruta_id', id).in('cliente_id', quitar)
      if (error) return res.status(400).json({ error: error.message })
    }
    const error = await agregarClientes(db, id, req.body.clientes)
    if (error) return res.status(400).json({ error: error.message })
  }
  res.json({ id })
}

// POST /api/rutas/:id/clientes  { agregar: [ids], quitar: [ids] } — desde el mapa
export async function asignarClientes(req, res) {
  const { id } = req.params
  const { agregar = [], quitar = [] } = req.body
  const db = req.user.supabaseUser

  const { data: ruta } = await db.from('rutas').select('id').eq('id', id).eq('activo', true).maybeSingle()
  if (!ruta) return res.status(404).json({ error: 'Ruta no encontrada' })

  if (quitar.length) {
    const { error } = await db.from('ruta_clientes').delete().eq('ruta_id', id).in('cliente_id', quitar)
    if (error) return res.status(400).json({ error: error.message })
  }
  const error = await agregarClientes(db, id, agregar)
  if (error) return res.status(400).json({ error: error.message })
  res.json({ id, agregados: agregar.length, quitados: quitar.length })
}

export async function deleteRuta(req, res) {
  const { id } = req.params
  const { data, error } = await req.user.supabaseUser
    .from('rutas')
    .update({ activo: false })
    .eq('id', id)
    .select()
    .single()

  if (error) return res.status(400).json({ error: error.message })
  res.json(data)
}
