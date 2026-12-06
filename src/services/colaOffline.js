// Cola de envíos para trabajar sin señal.
// Ventas, cobros e incidencias se guardan en el celular y se mandan solos al
// recuperar la conexión. Cada envío lleva su folio (pedido_id / id_local), así
// que si se manda dos veces el servidor no lo duplica.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { api } from './apiClient'

const CLAVE = 'cola_envios_v1'
const oyentes = new Set()
let enviando = false

function leer() {
  try { return JSON.parse(localStorage.getItem(CLAVE) ?? '[]') } catch { return [] }
}
let cache = leer()

function guardar(lista) {
  cache = lista
  localStorage.setItem(CLAVE, JSON.stringify(lista))
  oyentes.forEach(fn => fn())
}

export function pendientes() {
  return cache
}

/**
 * Manda ahora si hay señal; si no, lo guarda para después.
 * Devuelve { enviado: true, data } o { enviado: false } (quedó en cola).
 * Un error del servidor (datos inválidos) se lanza: no tiene caso reintentarlo.
 * encolar: va directo a la cola (para que no se adelante a algo que sigue pendiente).
 */
export async function enviarOGuardar({ ruta, cuerpo, descripcion, entregaId, encolar = false }) {
  if (!encolar && navigator.onLine !== false) {
    try {
      const data = await api.post(ruta, cuerpo)
      return { enviado: true, data }
    } catch (e) {
      if (!e.sinConexion) throw e
    }
  }
  guardar([...cache, { id: crypto.randomUUID(), ruta, cuerpo, descripcion, entregaId, creado: new Date().toISOString(), error: null }])
  return { enviado: false }
}

/** Intenta mandar todo lo pendiente, en orden. */
export async function sincronizar() {
  if (enviando || cache.length === 0) return
  enviando = true
  try {
    for (const item of [...cache]) {
      try {
        await api.post(item.ruta, item.cuerpo)
        guardar(cache.filter(x => x.id !== item.id))
      } catch (e) {
        if (e.sinConexion) break // sigue sin señal: se reintenta después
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

// Reintentos automáticos: al volver la señal y cada 30 segundos
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => sincronizar())
  setInterval(() => { if (navigator.onLine !== false) sincronizar() }, 30000)
  window.addEventListener('storage', e => { if (e.key === CLAVE) { cache = leer(); oyentes.forEach(fn => fn()) } })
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
