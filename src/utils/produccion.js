// Cuánto se puede producir de una receta con las existencias actuales.
// Igual que el Excel de Carlos: manda el insumo que alcanza para menos lotes.
export function capacidadReceta(receta) {
  const insumos = (receta?.receta_insumos ?? []).filter(ri => Number(ri.cantidad_requerida) > 0 && ri.insumos)
  if (insumos.length === 0) return null

  let limitante = null
  let lotes = Infinity
  for (const ri of insumos) {
    const alcanza = Math.max(0, Number(ri.insumos.stock_actual) || 0) / Number(ri.cantidad_requerida)
    if (alcanza < lotes) { lotes = alcanza; limitante = ri.insumos }
  }

  // Se redondea hacia abajo a centésimos (sirve para ¼ o ½ de tanque)
  const lotesMax = Math.floor(lotes * 100 + 1e-9) / 100
  return {
    lotes: lotesMax,
    piezas: Math.floor(lotesMax * Number(receta.rendimiento || 0) + 1e-9),
    limitante,
  }
}
