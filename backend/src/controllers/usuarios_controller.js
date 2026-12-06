import supabase from '../config/supabaseClient.js'

/**
 * Usuarios del sistema. Solo el dueño los administra, y solo dentro de sus empresas.
 * Las reglas (qué rol en qué empresa) viven en la función asignar_usuario de la
 * base de datos; se llama con el token del dueño para que quede en la bitácora.
 */

const ROLES = ['dueno', 'administracion', 'operacion', 'produccion', 'vendedor']
const BANEO_INDEFINIDO = '876000h' // ~100 años

function validar({ nombre, rol, empresas }) {
  if (!nombre?.trim()) return 'El nombre es obligatorio'
  if (!ROLES.includes(rol)) return 'Rol no válido'
  if (!Array.isArray(empresas) || empresas.length === 0) return 'Elige al menos una empresa'
  return null
}

async function asignar(req, perfilId, { nombre, rol, empresas, activo }) {
  return req.user.supabaseUser.rpc('asignar_usuario', {
    p_perfil: perfilId,
    p_nombre: nombre.trim(),
    p_rol: rol,
    p_empresas: empresas,
    p_activo: activo,
  })
}

export async function getUsuarios(req, res) {
  // RLS: el dueño ve a la gente de sus empresas
  const { data: perfiles, error } = await req.user.supabaseUser
    .from('perfiles')
    .select('id, nombre, rol, activo, created_at, perfil_empresas (empresa_id)')
    .order('nombre')
  if (error) return res.status(400).json({ error: error.message })

  // El correo vive en auth.users; solo se consulta el de los perfiles visibles
  const correos = {}
  await Promise.all(perfiles.map(async p => {
    const { data } = await supabase.auth.admin.getUserById(p.id)
    correos[p.id] = data?.user?.email ?? null
  }))

  res.json(perfiles.map(({ perfil_empresas, ...p }) => ({
    ...p,
    email: correos[p.id],
    empresas: (perfil_empresas ?? []).map(pe => pe.empresa_id),
  })))
}

export async function createUsuario(req, res) {
  const { email, password, nombre, rol, empresas } = req.body
  const invalido = validar(req.body)
  if (invalido) return res.status(400).json({ error: invalido })
  if (!email?.trim()) return res.status(400).json({ error: 'El correo es obligatorio' })
  if (!password || password.length < 8) return res.status(400).json({ error: 'La contraseña temporal debe tener al menos 8 caracteres' })

  // 1. Cuenta de acceso. Nace como vendedor sin empresas: no ve nada
  //    hasta que asignar_usuario le da rol y empresas.
  const { data: creado, error: authError } = await supabase.auth.admin.createUser({
    email: email.trim().toLowerCase(),
    password,
    email_confirm: true,
    user_metadata: { nombre: nombre.trim(), rol: 'vendedor' },
  })
  if (authError) return res.status(400).json({ error: authError.message })

  // 2. Rol y empresas (con las reglas del dueño)
  const { error: rpcError } = await asignar(req, creado.user.id, { nombre, rol, empresas, activo: true })
  if (rpcError) {
    await supabase.auth.admin.deleteUser(creado.user.id)
    return res.status(400).json({ error: rpcError.message })
  }

  res.status(201).json({ id: creado.user.id, email: creado.user.email })
}

export async function updateUsuario(req, res) {
  const { id } = req.params
  const { nombre, rol, empresas, activo = true, password } = req.body
  const invalido = validar(req.body)
  if (invalido) return res.status(400).json({ error: invalido })
  if (password && password.length < 8) return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres' })

  const { error: rpcError } = await asignar(req, id, { nombre, rol, empresas, activo })
  if (rpcError) return res.status(400).json({ error: rpcError.message })

  // Baja: además de marcarlo inactivo, se bloquea su cuenta para que no
  // pueda volver a iniciar sesión. Reactivar la desbloquea.
  const cambiosAuth = { ban_duration: activo ? 'none' : BANEO_INDEFINIDO }
  if (password) cambiosAuth.password = password
  const { error: authError } = await supabase.auth.admin.updateUserById(id, cambiosAuth)
  if (authError) return res.status(400).json({ error: authError.message })

  res.json({ ok: true })
}

// Vendedores activos (nombre e id) para asignar entregas
export async function getVendedores(_req, res) {
  const { data, error } = await supabase
    .from('perfiles')
    .select('id, nombre')
    .eq('rol', 'vendedor')
    .eq('activo', true)
    .order('nombre')
  if (error) return res.status(400).json({ error: error.message })
  res.json(data)
}
