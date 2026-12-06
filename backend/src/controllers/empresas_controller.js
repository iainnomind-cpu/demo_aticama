import supabase from '../config/supabaseClient.js'

export async function getEmpresas(req, res) {
  const { data, error } = await req.user.supabaseUser
    .from('empresas')
    .select('id, clave, nombre')
    .eq('activo', true)
    .order('nombre')
  if (error) return res.status(400).json({ error: error.message })

  const mias = new Set(req.user.perfil.empresas.map(e => e.id))
  res.json(data.map(e => ({ ...e, mia: mias.has(e.id) })))
}

// Últimos cambios de las empresas del dueño (RLS filtra; la de recetas solo la ve su dueño)
export async function getBitacora(req, res) {
  let query = req.user.supabaseUser
    .from('bitacora')
    .select('id, tabla, registro_id, accion, antes, despues, empresa_id, usuario_id, created_at')
    .order('created_at', { ascending: false })
    .limit(200)
  if (req.query.tabla) query = query.eq('tabla', req.query.tabla)
  if (req.empresaId) query = query.or(`empresa_id.eq.${req.empresaId},empresa_id.is.null`)

  const { data, error } = await query
  if (error) return res.status(400).json({ error: error.message })

  // Nombre de quien hizo el cambio (solo nombres, por eso con service role)
  const ids = [...new Set(data.map(b => b.usuario_id).filter(Boolean))]
  const nombres = {}
  if (ids.length) {
    const { data: perfiles } = await supabase.from('perfiles').select('id, nombre').in('id', ids)
    for (const p of perfiles ?? []) nombres[p.id] = p.nombre
  }

  res.json(data.map(b => ({ ...b, usuario: b.usuario_id ? (nombres[b.usuario_id] ?? '—') : 'Sistema' })))
}
