import { createContext, useContext, useEffect, useState } from 'react'
import supabase from '../lib/supabase'
import { EMPRESA_KEY } from '../services/apiClient'
import { setUsuarioCola } from '../services/colaOffline'

// Lo que el celular guarda para trabajar sin señal (datos de la ruta, perfil,
// visita en curso). Se borra al salir para que quien entre después no lo vea.
const GUARDADOS = /^(entrega_cache_|perfil_cache_|visita_abierta_)/

function borrarGuardados() {
  try {
    Object.keys(localStorage).filter(k => GUARDADOS.test(k)).forEach(k => localStorage.removeItem(k))
  } catch { /* sin almacenamiento */ }
}

const AuthContext = createContext(null)

function leerEmpresaGuardada() {
  try { return localStorage.getItem(EMPRESA_KEY) } catch { return null }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [perfil, setPerfil] = useState(null)
  const [loading, setLoading] = useState(true)
  // null = "todas mis empresas"
  const [empresaActiva, setEmpresaActivaState] = useState(leerEmpresaGuardada)

  useEffect(() => {
    // Recuperar sesión inicial
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      setUsuarioCola(session?.user?.id ?? null)
      if (session) {
        setUser(session.user)
        await fetchPerfil(session.user.id)
      }
      setLoading(false)
    })

    // Suscribirse a cambios de sesión
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      setUser(session?.user ?? null)
      setUsuarioCola(session?.user?.id ?? null)
      if (session?.user) {
        await fetchPerfil(session.user.id)
      } else {
        setPerfil(null)
      }
    })

    return () => subscription.unsubscribe()
  }, [])

  async function fetchPerfil(userId) {
    const cacheKey = `perfil_cache_${userId}`
    const { data, error } = await supabase
      .from('perfiles')
      .select('id, nombre, rol, activo, perfil_empresas (empresas (id, clave, nombre))')
      .eq('id', userId)
      .single()
    if (!data) {
      // Sin señal (el vendedor en la sierra): se usa el último perfil guardado
      // para que pueda seguir vendiendo; el servidor valida todo al sincronizar
      const sinRed = navigator.onLine === false || /fetch|network|Failed/i.test(error?.message ?? '')
      const guardado = sinRed ? JSON.parse(localStorage.getItem(cacheKey) ?? 'null') : null
      setPerfil(guardado)
      if (!sinRed) localStorage.removeItem(cacheKey)
      return
    }

    const { perfil_empresas, ...resto } = data
    const empresas = (perfil_empresas ?? []).map(pe => pe.empresas).filter(Boolean)
    setPerfil({ ...resto, empresas })
    try { localStorage.setItem(cacheKey, JSON.stringify({ ...resto, empresas })) } catch { /* lleno */ }

    // Con una sola empresa no hay nada que elegir; una elección vieja que ya
    // no le corresponde se descarta
    const guardada = leerEmpresaGuardada()
    if (empresas.length === 1) setEmpresaActiva(empresas[0].id)
    else if (guardada && !empresas.some(e => e.id === guardada)) setEmpresaActiva(null)
  }

  function setEmpresaActiva(id) {
    try {
      if (id) localStorage.setItem(EMPRESA_KEY, id)
      else localStorage.removeItem(EMPRESA_KEY)
    } catch { /* sin almacenamiento: se queda solo en memoria */ }
    setEmpresaActivaState(id)
  }

  async function login(email, password) {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) throw error
  }

  async function logout() {
    setEmpresaActiva(null)
    setUsuarioCola(null)
    borrarGuardados()
    await supabase.auth.signOut()
    // Una pantalla abierta pudo guardar algo mientras se cerraba la sesión
    borrarGuardados()
  }

  const tieneRol = (...roles) => roles.includes(perfil?.rol)

  return (
    <AuthContext.Provider value={{ user, perfil, loading, login, logout, empresaActiva, setEmpresaActiva, tieneRol }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
