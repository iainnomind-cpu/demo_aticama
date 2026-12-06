/**
 * Middleware de control de roles.
 * Roles: dueno, administracion, operacion, produccion, vendedor
 * Uso: roleMiddleware('dueno', 'administracion')
 */
export function roleMiddleware(...rolesPermitidos) {
  return (req, res, next) => {
    const rol = req.user?.perfil?.rol
    if (!rol || !rolesPermitidos.includes(rol)) {
      return res.status(403).json({ error: 'Acceso denegado para este rol' })
    }
    next()
  }
}

/**
 * Empresa en la que se crea un registro privado (insumo, marca, etc.).
 * Responde 400 y devuelve null si el usuario tiene varias empresas y no eligió una.
 */
export function empresaParaCrear(req, res) {
  if (req.empresaId) return req.empresaId
  res.status(400).json({ error: 'Elige la empresa (Aticama o Litibú) antes de crear este registro' })
  return null
}

/** Aplica el filtro de la empresa activa a una consulta, si hay una elegida. */
export function filtrarEmpresa(query, req, columna = 'empresa_id') {
  return req.empresaId ? query.eq(columna, req.empresaId) : query
}
