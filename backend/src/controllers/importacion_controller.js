import supabase from '../config/supabaseClient.js'

/**
 * POST /api/clientes/importar[?prueba=1]
 * Cuerpo: { rutas: [...], clientes: [...], compartido }  (filas de la plantilla de Excel)
 *
 * Con ?prueba=1 solo valida y marca duplicados (vista previa, no guarda nada).
 * Sin prueba: crea las rutas que falten y los clientes válidos que no estén
 * duplicados, y los asigna a su ruta.
 */

const FRECUENCIAS = ['Semanal', 'Cada 15 días', 'Mensual', 'Otra']
const LOTE = 200

const texto = v => (v === null || v === undefined ? '' : String(v).trim())
const clave = v => texto(v).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
const digitos10 = v => texto(v).replace(/\D/g, '').slice(-10)
const siNo = v => ['si', 'sí', 's', 'yes', 'true', '1', 'x'].includes(clave(v))

// Coordenadas de un link de Google Maps o de un texto "lat, lng".
// Los links cortos (maps.app.goo.gl, share.google) no las traen: se dejan sin ubicación.
export function coordenadasDe(valor) {
  const t = texto(valor)
  if (!t) return null
  const patrones = [
    /@(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/,                 // .../@21.50,-104.89,17z
    /[?&](?:q|query|ll|destination)=(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/,
    /!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/,               // ...!3d21.50!4d-104.89
    /^(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)$/,              // 21.50, -104.89
  ]
  for (const p of patrones) {
    const m = p.exec(t)
    if (m) {
      const lat = Number(m[1]), lng = Number(m[2])
      if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng }
    }
  }
  return null
}

// Crédito: celda vacía = no se toca. "Contado" = 0 días. Límite vacío o "sin límite" = sin tope.
// Devuelve { valor } o { error }; valor undefined significa que no venía.
export function diasCreditoDe(v) {
  const t = clave(v)
  if (!t) return { valor: undefined }
  if (t === 'contado' || t === 'no') return { valor: 0 }
  const n = Number(t.replace(/\s*dias?$/, ''))
  if (!Number.isInteger(n) || n < 0 || n > 120) return { error: `Días de crédito "${texto(v)}" no válidos (0 a 120)` }
  return { valor: n }
}

export function limiteCreditoDe(v) {
  const t = clave(v)
  if (!t) return { valor: undefined }
  if (['sin limite', 'sin tope', 'ilimitado'].includes(t)) return { valor: null }
  const n = Number(t.replace(/[$,\s]|mxn/g, ''))
  if (!Number.isFinite(n) || n < 0) return { error: `Límite de crédito "${texto(v)}" no válido` }
  return { valor: Math.round(n * 100) / 100 }
}

function revisarRutas(filas, vendedores, rutasExistentes) {
  const porNombre = new Map(vendedores.map(v => [clave(v.nombre), v]))
  const existentes = new Map(rutasExistentes.map(r => [clave(r.nombre), r]))
  const vistas = new Set()
  return filas.map((f, i) => {
    const nombre = texto(f.nombre)
    const errores = [], avisos = []
    if (!nombre) errores.push('Falta el nombre de la ruta')
    if (vistas.has(clave(nombre))) errores.push('Ruta repetida en el archivo')
    vistas.add(clave(nombre))
    const frecuencia = texto(f.frecuencia)
    if (frecuencia && !FRECUENCIAS.includes(frecuencia)) avisos.push(`Frecuencia "${frecuencia}" no reconocida; se deja vacía`)
    const vendedor = f.vendedor ? porNombre.get(clave(f.vendedor)) : null
    if (f.vendedor && !vendedor) avisos.push(`No hay un vendedor activo llamado "${texto(f.vendedor)}"; la ruta queda sin vendedor`)
    return {
      fila: f.fila ?? i + 2,
      nombre,
      municipios: texto(f.municipios) || null,
      frecuencia: FRECUENCIAS.includes(frecuencia) ? frecuencia : null,
      dia_visita: texto(f.dia_visita) || null,
      vendedor_id: vendedor?.id ?? null,
      vendedor: vendedor?.nombre ?? null,
      existe: existentes.has(clave(nombre)),
      id: existentes.get(clave(nombre))?.id ?? null,
      errores, avisos,
    }
  })
}

async function revisarClientes(filas, rutasArchivo, rutasExistentes, db, puedeCredito) {
  const rutas = new Set([...rutasArchivo.filter(r => !r.errores.length).map(r => clave(r.nombre)), ...rutasExistentes.map(r => clave(r.nombre))])

  // Teléfonos que ya están en el sistema (todas las empresas)
  const telefonos = [...new Set(filas.map(f => digitos10(f.telefono)).filter(t => t.length === 10))]
  const enSistema = new Set()
  for (let k = 0; k < telefonos.length; k += LOTE) {
    const { data } = await supabase.from('clientes').select('telefono_normalizado')
      .eq('activo', true).in('telefono_normalizado', telefonos.slice(k, k + LOTE))
    for (const c of data ?? []) enSistema.add(c.telefono_normalizado)
  }

  // Los que este usuario puede ver: a esos se les puede actualizar el crédito
  const visibles = new Map()
  const conCredito = puedeCredito
    ? [...new Set(filas.filter(f => texto(f.dias_credito) || texto(f.limite_credito)).map(f => digitos10(f.telefono)).filter(t => enSistema.has(t)))]
    : []
  for (let k = 0; k < conCredito.length; k += LOTE) {
    const { data } = await db.from('clientes').select('id, telefono_normalizado')
      .eq('activo', true).in('telefono_normalizado', conCredito.slice(k, k + LOTE))
    for (const c of data ?? []) visibles.set(c.telefono_normalizado, [...(visibles.get(c.telefono_normalizado) ?? []), c.id])
  }

  const vistosTel = new Map()
  return filas.map((f, i) => {
    const errores = [], avisos = []
    const nombre = texto(f.nombre)
    if (!nombre) errores.push('Falta el nombre del negocio')
    const requiere_factura = siNo(f.requiere_factura)
    if (requiere_factura && (!texto(f.rfc) || !texto(f.razon_social))) errores.push('Requiere factura pero falta RFC o razón social')

    const tel = digitos10(f.telefono)
    if (texto(f.telefono) && tel.length !== 10) avisos.push('Teléfono incompleto')
    let duplicado = null
    if (tel.length === 10) {
      if (enSistema.has(tel)) duplicado = 'Ya existe en el sistema un cliente con este teléfono'
      else if (vistosTel.has(tel)) duplicado = `Mismo teléfono que la fila ${vistosTel.get(tel)}`
      else vistosTel.set(tel, f.fila ?? i + 2)
    }

    const ubicacion = coordenadasDe(f.ubicacion)
    if (texto(f.ubicacion) && !ubicacion) avisos.push('El link no trae coordenadas; fija la ubicación en el mapa')
    if (!texto(f.ubicacion)) avisos.push('Sin ubicación')

    const ruta = texto(f.ruta)
    if (ruta && !rutas.has(clave(ruta))) avisos.push(`La ruta "${ruta}" no existe; el cliente queda sin ruta`)

    // Crédito (solo dueño o administración lo autorizan)
    const credito = {}
    if (texto(f.dias_credito) || texto(f.limite_credito)) {
      if (!puedeCredito) avisos.push('El crédito no se carga: solo el dueño o administración lo autorizan')
      else {
        const dias = diasCreditoDe(f.dias_credito), limite = limiteCreditoDe(f.limite_credito)
        for (const r of [dias, limite]) if (r.error) errores.push(r.error)
        if (dias.valor !== undefined) credito.dias_credito = dias.valor
        if (limite.valor !== undefined) credito.limite_credito = limite.valor
        if (limite.valor !== undefined && !(dias.valor > 0)) avisos.push('Tiene límite pero no días de crédito: queda de contado')
      }
    }
    // Si ya está en el sistema, se le actualiza solo el crédito
    let actualizar = null
    if (duplicado && enSistema.has(tel) && Object.keys(credito).length && !errores.length) {
      actualizar = visibles.get(tel) ?? null
      if (!actualizar) avisos.push('El cliente es privado de la otra empresa: su crédito no se cambia desde aquí')
    }

    return {
      fila: f.fila ?? i + 2,
      datos: {
        nombre,
        nombre_contacto: texto(f.nombre_contacto) || null,
        telefono: texto(f.telefono) || null,
        whatsapp: texto(f.whatsapp) || null,
        direccion: texto(f.direccion) || null,
        municipio: texto(f.municipio) || null,
        latitud: ubicacion?.lat ?? null,
        longitud: ubicacion?.lng ?? null,
        requiere_factura,
        rfc: requiere_factura ? texto(f.rfc).toUpperCase() : null,
        razon_social: requiere_factura ? texto(f.razon_social) : null,
        origen: texto(f.origen) || 'Importación',
        notas: texto(f.notas) || null,
        ...credito,
      },
      credito: Object.keys(credito).length ? credito : null,
      actualizar,
      ruta: rutas.has(clave(ruta)) ? ruta : null,
      duplicado, errores, avisos,
    }
  })
}

export async function importarClientes(req, res) {
  const { rutas: filasRutas = [], clientes: filasClientes = [], compartido } = req.body
  if (!Array.isArray(filasRutas) || !Array.isArray(filasClientes)) return res.status(400).json({ error: 'Formato inválido' })
  if (filasClientes.length > 5000) return res.status(400).json({ error: 'Máximo 5,000 clientes por importación' })

  const db = req.user.supabaseUser
  const [{ data: vendedores }, { data: rutasExistentes }] = await Promise.all([
    supabase.from('perfiles').select('id, nombre').eq('rol', 'vendedor').eq('activo', true),
    db.from('rutas').select('id, nombre').eq('activo', true),
  ])
  const rutas = revisarRutas(filasRutas, vendedores ?? [], rutasExistentes ?? [])
  const puedeCredito = ['dueno', 'administracion'].includes(req.user.perfil.rol)
  const clientes = await revisarClientes(filasClientes, rutas, rutasExistentes ?? [], db, puedeCredito)

  const resumen = {
    rutas_nuevas: rutas.filter(r => !r.errores.length && !r.existe).length,
    clientes_validos: clientes.filter(c => !c.errores.length && !c.duplicado).length,
    clientes_duplicados: clientes.filter(c => c.duplicado).length,
    clientes_con_error: clientes.filter(c => c.errores.length).length,
    creditos_actualizar: clientes.filter(c => c.actualizar).length,
    // Solo de los que sí se importan
    sin_ubicacion: clientes.filter(c => !c.errores.length && !c.duplicado && c.datos.latitud == null).length,
  }

  if (req.query.prueba) return res.json({ resumen, rutas, clientes })

  // 1. Rutas nuevas (las que ya existen se respetan como están)
  const idRuta = new Map((rutasExistentes ?? []).map(r => [clave(r.nombre), r.id]))
  for (const r of rutas.filter(r => !r.errores.length && !r.existe)) {
    const { data, error } = await db.from('rutas')
      .insert([{ nombre: r.nombre, municipios: r.municipios, frecuencia: r.frecuencia, dia_visita: r.dia_visita, vendedor_id: r.vendedor_id }])
      .select('id').single()
    if (error) return res.status(400).json({ error: `Ruta "${r.nombre}": ${error.message}` })
    idRuta.set(clave(r.nombre), data.id)
  }

  // 2. Clientes válidos y no duplicados
  const empresa_id = compartido || !req.empresaId ? null : req.empresaId
  const aCrear = clientes.filter(c => !c.errores.length && !c.duplicado)
  let creados = 0
  for (let k = 0; k < aCrear.length; k += LOTE) {
    const lote = aCrear.slice(k, k + LOTE)
    const { data, error } = await db.from('clientes')
      .insert(lote.map(c => ({ ...c.datos, empresa_id, creado_por: req.user.id })))
      .select('id')
    if (error) return res.status(400).json({ error: `Clientes (filas ${lote[0].fila}–${lote.at(-1).fila}): ${error.message}`, creados })
    creados += data.length

    // 3. Asignación a rutas (mismo orden que el lote)
    const asignaciones = data
      .map((c, j) => ({ ruta_id: idRuta.get(clave(lote[j].ruta)), cliente_id: c.id, orden: k + j }))
      .filter(a => a.ruta_id)
    if (asignaciones.length) {
      const { error: errRutas } = await db.from('ruta_clientes').insert(asignaciones)
      if (errRutas) return res.status(400).json({ error: `Asignación a rutas: ${errRutas.message}`, creados })
    }
  }

  // 4. Crédito de clientes que ya estaban en el sistema
  let creditos = 0
  for (const c of clientes.filter(c => c.actualizar)) {
    const { data, error } = await db.from('clientes').update(c.credito).in('id', c.actualizar).select('id')
    if (error) return res.status(400).json({ error: `Crédito (fila ${c.fila}): ${error.message}`, creados, creditos })
    creditos += data.length ? 1 : 0
  }

  res.status(201).json({ resumen: { ...resumen, clientes_creados: creados, creditos_actualizados: creditos } })
}
