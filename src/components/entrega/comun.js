// Utilidades compartidas por las pantallas de la ruta
export const dinero = n => (Number(n) < 0 ? '−$' : '$') + Math.abs(Number(n || 0)).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export const disponibleDe = d =>
  Number(d.cantidad_asignada) - Number(d.cantidad_vendida) - Number(d.cantidad_devuelta) - Number(d.cantidad_merma ?? 0)

// Lo que está en la cola del celular y todavía no llega al servidor también
// cuenta: así el vendedor no vende dos veces la misma pieza sin señal.
export function inventarioLocal(entrega, cola) {
  const disp = Object.fromEntries((entrega.entrega_detalle ?? []).map(d => [d.productos.id, disponibleDe(d)]))
  for (const item of cola) {
    if (item.entregaId !== entrega.id) continue
    if (item.ruta.endsWith('/pedidos')) {
      for (const l of item.cuerpo.lineas) disp[l.producto_id] = (disp[l.producto_id] ?? 0) - Number(l.cantidad)
    } else if (item.ruta.endsWith('/incidencias') && item.cuerpo.origen === 'camioneta') {
      disp[item.cuerpo.producto_id] = (disp[item.cuerpo.producto_id] ?? 0) - Number(item.cuerpo.cantidad)
    }
  }
  return disp
}

export function clientesDeRuta(entrega) {
  return (entrega.rutas?.ruta_clientes ?? []).map(rc => rc.clientes).filter(Boolean)
    .sort((a, b) => a.nombre.localeCompare(b.nombre))
}

export function nombreEmpresa(perfil, id) {
  return perfil?.empresas?.find(e => e.id === id)?.nombre ?? ''
}

// Ubicación rápida para dejar constancia de dónde se vendió (no bloquea la venta)
export function ubicacionRapida(ms = 4000) {
  return new Promise(resolve => {
    if (!navigator.geolocation) return resolve(null)
    const t = setTimeout(() => resolve(null), ms)
    navigator.geolocation.getCurrentPosition(
      p => { clearTimeout(t); resolve({ latitud: p.coords.latitude, longitud: p.coords.longitude }) },
      () => { clearTimeout(t); resolve(null) },
      { enableHighAccuracy: false, timeout: ms, maximumAge: 120000 },
    )
  })
}
