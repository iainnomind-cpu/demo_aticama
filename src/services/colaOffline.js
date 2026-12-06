// Cola de envíos para trabajar sin señal.
// Ventas, cobros e incidencias se guardan en el celular y se mandan solos al
// recuperar la conexión. Cada envío lleva su folio (pedido_id / id_local), así
// que si se manda dos veces el servidor no lo duplica.
// Cada envío es de quien lo hizo: si otra persona entra en el mismo celular,
// no se manda con su sesión ni lo ve.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { api } from './apiClient'

const CLAVE = 'cola_envios_v1'
const oyentes = new Set()
let enviando = false
let usuario = null // quien tiene la sesión abierta

function leer() {
  try { return JSON.parse(localStorage.getItem(CLAVE) ?? '[]') } catch { return [] }
}
let cache = leer()
let propios = []

function filtrar() {
  // Los de antes de guardar el usuario se quedan con quien entre
  propios = usuario ? cache.filter(x => !x.usuario || x.usuario === usuario) : []
  oyentes.forEach(fn => fn())
}
filtrar()

function guardar(lista) {
  cache = lista
  try { localStorage.setItem(CLAVE, JSON.stringify(lista)) } catch { /* lleno */ }
  filtrar()
}

/** Lo llama la sesión al entrar y salir. */
export function setUsuarioCola(id) {
  if (id === usuario) return
  usuario = id ?? null
  filtrar()
  if (usuario) sincronizar()
}

/** Envíos pendientes de quien tiene la sesión. */
export function pendientes() {
  return propios
}

/**
 * Manda ahora si hay señal; si no, lo guarda para después.
 * Devuelve { enviado: true, data } o { enviado: false } (quedó en cola).
 * Un error del servidor (datos inválidos) se lanza: no tiene caso reintentarlo.
 * encolar: va directo a la cola (para que no se adelante a algo que sigue pendiente).
 */
export async function enviarOGuardar({ ruta, cuerpo, descripcion, entregaId, encolar = false, meta = null }) {
  if (!encolar && navigator.onLine !== false) {
    try {
      const data = await api.post(ruta, cuerpo)
      return { enviado: true, data }
    } catch (e) {
      if (!e.sinConexion) throw e
    }
  }
  // sin_senal: el servidor sabe que se hizo sin poder consultarle (p. ej. el crédito)
  guardar([...cache, {
    id: crypto.randomUUID(), usuario, ruta, cuerpo: { ...cuerpo, sin_senal: true }, descripcion, entregaId, meta,
    creado: new Date().toISOString(), error: null,
  }])
  return { enviado: false }
}

/** Intenta mandar todo lo pendiente, en orden. */
export async function sincronizar() {
  if (enviando || propios.length === 0) return
  enviando = true
  try {
    for (const item of [...propios]) {
      if (item.error) continue // rechazado: espera a que lo revise el vendedor
      try {
        await api.post(item.ruta, item.cuerpo)
        guardar(cache.filter(x => x.id !== item.id))
      } catch (e) {
        // Sin señal, sesión vencida o servidor caído: se reintenta después
        if (e.sinConexion || e.status === 401 || e.status >= 500) break
        // El servidor lo rechazó (p. ej. ya no hay producto): se deja marcado para revisarlo
        guardar(cache.map(x => x.id === item.id ? { ...x, error: e.message } : x))
      }
    }
  } finally {
    enviando = false
  }
}

export function descartar(id) {
  guardar(cache.filter(x => x.id !== id))
}

/** Vuelve a intentar uno que se rechazó (p. ej. después de que la oficina lo arregló). */
export function reintentar(id) {
  guardar(cache.map(x => x.id === id ? { ...x, error: null } : x))
  return sincronizar()
}

// Reintentos automáticos: al volver la señal y cada 30 segundos
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => sincronizar())
  setInterval(() => { if (navigator.onLine !== false) sincronizar() }, 30000)
  window.addEventListener('storage', e => { if (e.key === CLAVE) { cache = leer(); filtrar() } })
}

function suscribir(fn) {
  oyentes.add(fn)
  return () => oyentes.delete(fn)
}

/** Lista de envíos pendientes (se actualiza sola). */
export function useCola() {
  return useSyncExternalStore(suscribir, pendientes)
}

/** true/false según haya señal. */
export function useEnLinea() {
  const [enLinea, setEnLinea] = useState(navigator.onLine !== false)
  useEffect(() => {
    const on = () => setEnLinea(true), off = () => setEnLinea(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  return enLinea
}
