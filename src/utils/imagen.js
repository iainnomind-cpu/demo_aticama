// Reduce la foto en el teléfono antes de subirla (~100–200 KB en lugar de varios MB)
// para no llenar el almacenamiento del plan gratuito ni gastar datos del vendedor.
export async function comprimirImagen(archivo, ladoMaximo = 1024, calidad = 0.72) {
  const url = URL.createObjectURL(archivo)
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image()
      i.onload = () => resolve(i)
      i.onerror = () => reject(new Error('No se pudo leer la foto'))
      i.src = url
    })
    const escala = Math.min(1, ladoMaximo / Math.max(img.width, img.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(img.width * escala)
    canvas.height = Math.round(img.height * escala)
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', calidad)
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function ubicacionActual() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Este dispositivo no permite obtener la ubicación'))
    navigator.geolocation.getCurrentPosition(
      p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, precision: Math.round(p.coords.accuracy) }),
      e => reject(new Error(e.code === 1
        ? 'No diste permiso de ubicación. Actívalo en el navegador o coloca el pin a mano.'
        : 'No se pudo obtener la ubicación. Intenta de nuevo o coloca el pin a mano.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
    )
  })
}
