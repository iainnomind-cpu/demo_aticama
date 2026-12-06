// Nombre para mostrar: distingue presentaciones del mismo producto (180 ml / 50 ml)
export function nombreProducto(p) {
  if (!p) return '?'
  return p.presentacion ? `${p.nombre} ${p.presentacion}` : p.nombre
}
