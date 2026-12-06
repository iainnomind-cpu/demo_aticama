/**
 * Cliente HTTP central del frontend.
 * Lee el token de sesión directamente desde el cliente de Supabase.
 */
import supabase from '../lib/supabase'

const API_URL = import.meta.env.VITE_API_URL || '/api'

// Empresa elegida en el selector del menú (Aticama / Litibú). Sin valor = todas.
export const EMPRESA_KEY = 'empresaActiva'

function empresaActiva() {
  try { return localStorage.getItem(EMPRESA_KEY) } catch { return null }
}

async function request(path, options = {}) {
  // Obtener el token directamente del cliente Supabase (forma correcta)
  const { data: { session } } = await supabase.auth.getSession()
  const token = session?.access_token ?? null
  const empresa = empresaActiva()

  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(empresa ? { 'X-Empresa-Id': empresa } : {}),
    ...options.headers,
  }

  let res
  try {
    res = await fetch(`${API_URL}${path}`, { ...options, headers })
  } catch {
    // Sin red: quien llama decide si lo guarda para después (venta en ruta)
    const err = new Error('Sin conexión. Revisa tu señal.')
    err.sinConexion = true
    throw err
  }
  
  let data;
  try {
    data = await res.json()
  } catch (err) {
    // Si falla el parseo, probablemente el backend no está corriendo (Vite devuelve HTML/vacío)
    const e = new Error('No se pudo conectar con el servidor.')
    e.sinConexion = res.status >= 500 || res.status === 0
    throw e
  }

  if (!res.ok) {
    const e = new Error(data?.error || 'Error desconocido del servidor')
    e.status = res.status
    throw e
  }
  return data
}

export const api = {
  get: (path) => request(path),
  post: (path, body) => request(path, { method: 'POST', body: JSON.stringify(body) }),
  put: (path, body) => request(path, { method: 'PUT', body: JSON.stringify(body) }),
  delete: (path) => request(path, { method: 'DELETE' }),
}
