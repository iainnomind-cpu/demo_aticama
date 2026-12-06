import { createClient } from '@supabase/supabase-js'

/**
 * Verifica el JWT del header Authorization y adjunta el usuario al request.
 * El JWT lo emite Supabase Auth; lo verificamos creando un cliente scoped al token.
 *
 * También resuelve la empresa activa:
 *   - req.user.perfil.empresas: empresas a las que pertenece el usuario
 *   - req.empresaId: empresa elegida en el header X-Empresa-Id (validada),
 *     o la única empresa del usuario; null si tiene varias y no eligió
 */
export async function authMiddleware(req, res, next) {
  const authHeader = req.headers['authorization']
  if (!authHeader?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token requerido' })
  }

  const token = authHeader.split(' ')[1]

  // Cliente scoped al token del usuario (respeta RLS de Supabase)
  const supabaseUser = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { autoRefreshToken: false, persistSession: false },
    }
  )

  const { data: { user }, error } = await supabaseUser.auth.getUser(token)
  if (error || !user) {
    return res.status(401).json({ error: 'Token inválido o expirado' })
  }

  // Recuperar perfil con rol y empresas
  const { data: perfil, error: perfilError } = await supabaseUser
    .from('perfiles')
    .select('id, nombre, rol, activo, perfil_empresas (empresas (id, clave, nombre))')
    .eq('id', user.id)
    .single()

  if (perfilError || !perfil) {
    return res.status(403).json({ error: 'Perfil no encontrado' })
  }

  // La baja surte efecto de inmediato, aunque el token siga vigente
  if (!perfil.activo) {
    return res.status(403).json({ error: 'Usuario inactivo' })
  }

  const { perfil_empresas, ...datosPerfil } = perfil
  const empresas = (perfil_empresas ?? []).map(pe => pe.empresas).filter(Boolean)

  const elegida = req.headers['x-empresa-id']
  let empresaId = null
  if (elegida && empresas.some(e => e.id === elegida)) empresaId = elegida
  else if (empresas.length === 1) empresaId = empresas[0].id

  req.user = { ...user, perfil: { ...datosPerfil, empresas }, supabaseUser }
  req.empresaId = empresaId
  next()
}
