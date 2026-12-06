// Prueba de punta a punta: backend Express real + Supabase local (PGlite).
// Recorre cada módulo con cada rol. Uso: npm run test:api
import { createClient } from '@supabase/supabase-js'
import { iniciar, ANON_KEY, SERVICE_KEY, PASSWORD_PRUEBA } from '../../scripts/supabase-local/server.mjs'

// Fuera del rango de puertos temporales de Windows (49152+) para no chocar con conexiones viejas
const PUERTO_DB = 44399
const PUERTO_API = 3999
process.env.SUPABASE_URL = `http://localhost:${PUERTO_DB}`
process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY

const local = await iniciar({ puerto: PUERTO_DB, silencioso: true })
const { default: app } = await import('../../backend/src/app.js')
const api = await new Promise(ok => { const s = app.listen(PUERTO_API, () => ok(s)) })

let fallas = 0, total = 0
function check(nombre, cond, extra = '') {
  total++
  if (!cond) fallas++
  console.log(`${cond ? 'PASA ' : 'FALLA'}  ${nombre}${!cond && extra ? `  → ${extra}` : ''}`)
}

async function sesion(email, password = PASSWORD_PRUEBA) {
  const sb = createClient(process.env.SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data, error } = await sb.auth.signInWithPassword({ email, password })
  if (error) return { error: error.message }
  const token = data.session.access_token
  const llamar = async (metodo, ruta, cuerpo, empresa) => {
    const r = await fetch(`http://localhost:${PUERTO_API}/api${ruta}`, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(empresa ? { 'X-Empresa-Id': empresa } : {}) },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    })
    let body = null
    try { body = await r.json() } catch {}
    return { status: r.status, body }
  }
  return { sb, token, get: (r, e) => llamar('GET', r, null, e), post: (r, b, e) => llamar('POST', r, b, e), put: (r, b, e) => llamar('PUT', r, b, e), del: (r, e) => llamar('DELETE', r, null, e) }
}

try {
  // ───────── Autenticación ─────────
  const carlos = await sesion('carlos@aticama.test')
  const luis = await sesion('luis@litibu.test')
  const conchita = await sesion('conchita@litibu.test')
  const juanluis = await sesion('juanluis@mcl.test')
  const vendedor = await sesion('vendedor1@mcl.test')
  const planta = await sesion('planta@aticama.test')
  const admin = await sesion('admin@aticama.test')
  check('Todos los usuarios de prueba inician sesión', [carlos, luis, conchita, juanluis, vendedor, planta, admin].every(s => !s.error))
  check('Contraseña incorrecta es rechazada', !!(await sesion('carlos@aticama.test', 'mala')).error)

  const me = await carlos.get('/auth/me')
  check('/auth/me devuelve rol y empresa', me.body?.user?.rol === 'dueno' && me.body.user.empresas?.[0]?.clave === 'ATICAMA', JSON.stringify(me.body))
  const meAdmin = await admin.get('/auth/me')
  check('Usuario "admin" previo quedó como dueño de Aticama', meAdmin.body?.user?.rol === 'dueno' && meAdmin.body.user.empresas?.length === 1, JSON.stringify(meAdmin.body))

  // Perfil desde el navegador (AuthContext lo lee directo de Supabase)
  const { data: perfilFront, error: perfilErr } = await juanluis.sb.from('perfiles')
    .select('id, nombre, rol, activo, perfil_empresas (empresas (id, clave, nombre))').eq('id', (await juanluis.sb.auth.getUser()).data.user.id).single()
  check('El navegador lee el perfil con sus 2 empresas', !perfilErr && perfilFront?.perfil_empresas?.length === 2, perfilErr?.message)

  const empresas = (await carlos.get('/empresas')).body
  const ATICAMA = empresas.find(e => e.clave === 'ATICAMA')?.id
  const LITIBU = empresas.find(e => e.clave === 'LITIBU')?.id
  check('Empresas: Aticama y Litibú, marca la propia', empresas.length === 2 && empresas.find(e => e.id === LITIBU)?.nombre === 'Litibú'
    && empresas.find(e => e.id === ATICAMA).mia && !empresas.find(e => e.id === LITIBU).mia)

  // ───────── Insumos ─────────
  let r = await carlos.get('/insumos')
  check('Insumos: Carlos ve los 24 de Aticama', r.status === 200 && r.body.length === 24, `${r.status} ${r.body?.length}`)
  check('Insumos: Conchita ve los 9 de Litibú', (await conchita.get('/insumos')).body?.length === 9)
  r = await planta.get('/insumos')
  check('Insumos: Planta los ve sin costo', r.status === 200 && r.body.length === 24 && !('costo_unitario' in r.body[0]))
  check('Insumos: el vendedor no tiene acceso', (await vendedor.get('/insumos')).status === 403)
  r = await carlos.post('/insumos', { nombre: 'Chile de árbol', unidad_medida: 'kg', stock_actual: 5, stock_minimo: 3, costo_unitario: 120 })
  check('Insumos: Carlos crea un insumo', r.status === 201 && r.body.empresa_id === ATICAMA, JSON.stringify(r.body))
  const chile = r.body
  r = await carlos.put(`/insumos/${chile.id}`, { ...chile, stock_actual: 2, empresa_id: LITIBU })
  check('Insumos: Carlos lo edita y no puede moverlo a Litibú', r.status === 200 && r.body.stock_actual == 2 && r.body.empresa_id === ATICAMA, JSON.stringify(r.body))
  r = await carlos.get('/insumos/alertas')
  check('Insumos: la alerta de stock bajo lo incluye', r.body?.some(i => i.id === chile.id))
  check('Insumos: Planta no puede crear', (await planta.post('/insumos', { nombre: 'x', unidad_medida: 'kg' })).status === 403)
  check('Insumos: Operación no puede crear', (await juanluis.post('/insumos', { nombre: 'x', unidad_medida: 'kg' })).status === 403)
  r = await carlos.del(`/insumos/${chile.id}`)
  check('Insumos: baja lógica', r.status === 200 && !(await carlos.get('/insumos')).body.some(i => i.id === chile.id))

  // ───────── Productos y precios ─────────
  r = await carlos.get('/productos')
  check('Productos: Carlos ve solo Aticama', r.status === 200 && r.body.length > 0 && r.body.every(p => p.empresa_id === ATICAMA))
  r = await vendedor.get('/productos')
  check('Productos: el vendedor ve las dos marcas', new Set(r.body?.map(p => p.empresa_id)).size === 2)
  r = await luis.get('/productos')
  const salsaRoja = r.body?.find(p => p.codigo_barras === '7502000000011')
  check('Productos: trae precios de mayoreo y distribuidor', salsaRoja?.producto_precios?.length === 2, JSON.stringify(salsaRoja?.producto_precios))
  const marcasLuis = (await luis.get('/productos/marcas')).body
  check('Marcas: Luis ve solo las de Litibú', marcasLuis.length > 0 && marcasLuis.every(m => m.empresa_id === LITIBU))
  r = await luis.post('/productos', {
    marca_id: marcasLuis[0].id, nombre: 'Salsa habanero', presentacion: '180 ml', piezas_por_caja: 24, codigo_barras: '',
    precio_venta: 30, stock_actual: 50, stock_minimo: 10,
    precios: [{ tipo: 'mayoreo', precio: 27, cajas_minimas: 10 }, { tipo: 'distribuidor', precio: '' }],
  })
  check('Productos: Luis crea producto con precio de mayoreo', r.status === 201 && r.body.empresa_id === LITIBU, JSON.stringify(r.body))
  const habanero = r.body
  r = await luis.put(`/productos/${habanero.id}`, { nombre: 'Salsa habanero', marca_id: marcasLuis[0].id, precio_venta: 31, precios: [{ tipo: 'mayoreo', precio: '' }, { tipo: 'distribuidor', precio: 24 }] })
  const habanero2 = (await luis.get('/productos')).body.find(p => p.id === habanero.id)
  check('Productos: editar precios (quita mayoreo, agrega distribuidor)', r.status === 200 && habanero2.producto_precios.length === 1 && habanero2.producto_precios[0].tipo === 'distribuidor', JSON.stringify(habanero2?.producto_precios))
  check('Productos: Carlos no puede crear en una marca de Litibú', (await carlos.post('/productos', { marca_id: marcasLuis[0].id, nombre: 'x', precio_venta: 1 })).status === 400)
  check('Productos: el vendedor no puede editar', (await vendedor.put(`/productos/${habanero.id}`, { precio_venta: 1 })).status === 403)
  r = await conchita.post('/productos/marcas', { nombre: 'Litibú Gourmet' })
  check('Marcas: Administración crea marca en su empresa', r.status === 201 && r.body.empresa_id === LITIBU, JSON.stringify(r.body))
  check('Marcas: Operación no puede crear', (await juanluis.post('/productos/marcas', { nombre: 'x' })).status === 403)

  // ───────── Recetas ─────────
  r = await carlos.get('/recetas')
  check('Recetas: Carlos ve sus 2', r.status === 200 && r.body.length === 2)
  check('Recetas: Luis ve su 1', (await luis.get('/recetas')).body?.length === 1)
  check('Recetas: Administración no tiene acceso', (await conchita.get('/recetas')).status === 403)
  check('Recetas: Planta no tiene acceso', (await planta.get('/recetas')).status === 403)
  const insumosLuis = (await luis.get('/insumos')).body
  const pasta = insumosLuis.find(i => i.nombre.startsWith('Pasta de chile'))
  const botella = insumosLuis.find(i => i.nombre === 'Botella 180 ml')
  r = await luis.post('/recetas', {
    producto_id: habanero.id, nombre: 'Habanero 1/4 tanque', descripcion: '', rendimiento: 100,
    insumos_detalle: [{ insumo_id: pasta.id, cantidad_requerida: 10 }, { insumo_id: botella.id, cantidad_requerida: 100 }],
  })
  check('Recetas: Luis crea una receta', r.status === 201, JSON.stringify(r.body))
  const recetaHab = r.body
  r = await luis.put(`/recetas/${recetaHab?.id}`, {
    nombre: 'Habanero 1/4 tanque (v2)', descripcion: 'ajuste', rendimiento: 120,
    insumos_detalle: [{ insumo_id: pasta.id, cantidad_requerida: 12 }, { insumo_id: botella.id, cantidad_requerida: 120 }],
  })
  const recetaEditada = (await luis.get('/recetas')).body.find(x => x.id === recetaHab?.id)
  check('Recetas: Luis edita cantidades y rendimiento', r.status === 200 && recetaEditada?.rendimiento == 120 &&
    recetaEditada.receta_insumos.find(ri => ri.insumos.id === pasta.id)?.cantidad_requerida == 12, `${r.status} ${JSON.stringify(r.body)}`)
  const ajo = (await carlos.get('/insumos')).body.find(i => i.nombre === 'Ajo pelado')
  r = await luis.post('/recetas', { producto_id: habanero.id, nombre: 'robo', rendimiento: 1, insumos_detalle: [{ insumo_id: ajo.id, cantidad_requerida: 1 }] })
  check('Recetas: no se puede usar un insumo de otra empresa', r.status === 400)
  check('Recetas: la receta fallida no queda a medias', !(await luis.get('/recetas')).body.some(x => x.nombre === 'robo'))

  // ───────── Producción ─────────
  const stockPastaAntes = Number(pasta.stock_actual)
  r = await luis.post('/produccion', { receta_id: recetaHab.id, multiplicador: 2, notas: 'prueba' })
  check('Producción: Luis produce 2 lotes', r.status === 201, JSON.stringify(r.body))
  const pastaDespues = (await luis.get('/insumos')).body.find(i => i.id === pasta.id)
  check('Producción: descuenta insumos (2 × 12 kg)', Number(pastaDespues.stock_actual) === stockPastaAntes - 24, `${stockPastaAntes} → ${pastaDespues.stock_actual}`)
  const habaneroProd = (await luis.get('/productos')).body.find(p => p.id === habanero.id)
  check('Producción: suma producto terminado (50 + 240)', Number(habaneroProd.stock_actual) === 290, habaneroProd.stock_actual)
  r = await luis.post('/produccion', { receta_id: recetaHab.id, multiplicador: 1000 })
  check('Producción: bloquea si no alcanzan insumos y dice cuál falta', r.status === 400 && /Pasta de chile/.test(r.body?.error), r.body?.error)
  check('Producción: Carlos no puede producir con receta de Litibú', (await carlos.post('/produccion', { receta_id: recetaHab.id, multiplicador: 1 })).status === 400)
  r = await luis.get('/produccion')
  check('Producción: historial con costo para el dueño', r.status === 200 && r.body.length === 1 && 'costo_total' in r.body[0])
  r = await planta.get('/produccion')
  check('Producción: Planta ve historial de Aticama sin costos', r.status === 200 && r.body.length === 0)
  check('Producción: Planta no puede registrar', (await planta.post('/produccion', { receta_id: recetaHab.id, multiplicador: 1 })).status === 403)

  // ───────── Clientes ─────────
  r = await juanluis.post('/clientes', { nombre: 'Tienda La Esperanza', telefono: '311 000 1111', direccion: 'Tepic', requiere_factura: false })
  check('Clientes: Operación (2 empresas) crea cliente compartido', r.status === 201 && r.body.empresa_id === null, JSON.stringify(r.body))
  const esperanza = r.body
  r = await carlos.post('/clientes', { nombre: 'Abarrotes Carlos', requiere_factura: false })
  check('Clientes: Carlos crea cliente de Aticama', r.status === 201 && r.body.empresa_id === ATICAMA)
  const deCarlos = r.body
  check('Clientes: Conchita no ve el cliente privado de Aticama', !(await conchita.get('/clientes')).body.some(c => c.id === deCarlos.id))
  check('Clientes: Conchita sí ve el compartido', (await conchita.get('/clientes')).body.some(c => c.id === esperanza.id))
  check('Clientes: rechaza factura sin RFC', (await juanluis.post('/clientes', { nombre: 'Factura sin RFC', requiere_factura: true })).status === 400)
  r = await juanluis.put(`/clientes/${esperanza.id}`, { nombre: 'Tienda La Esperanza', requiere_factura: false, compartido: false }, ATICAMA)
  check('Clientes: Operación lo deja solo en Aticama', r.status === 200 && r.body.empresa_id === ATICAMA, JSON.stringify(r.body))
  r = await carlos.put(`/clientes/${esperanza.id}`, { nombre: 'Tienda La Esperanza', requiere_factura: false, compartido: true })
  check('Clientes: el dueño lo vuelve a compartir', r.status === 200 && r.body.empresa_id === null)
  check('Clientes: el vendedor sin entrega ni ruta no ve clientes', (await vendedor.get('/clientes')).body?.length === 0)
  check('Clientes: Producción no puede crear', (await planta.post('/clientes', { nombre: 'x' })).status === 403)

  // ───────── Rutas ─────────
  r = await juanluis.post('/rutas', { nombre: 'Ruta Prueba', clientes: [esperanza.id, deCarlos.id] })
  check('Rutas: Operación crea ruta con clientes', r.status === 201, JSON.stringify(r.body))
  const ruta = r.body
  r = await juanluis.get('/rutas')
  const rutaLeida = r.body?.find(x => x.id === ruta.id)
  check('Rutas: la ruta trae sus 2 clientes', rutaLeida?.ruta_clientes?.length === 2 && rutaLeida.ruta_clientes.every(rc => rc.clientes?.nombre), JSON.stringify(rutaLeida?.ruta_clientes))
  check('Rutas: Administración no puede crear', (await conchita.post('/rutas', { nombre: 'x' })).status === 403)

  // ───────── Fase 1: alta rápida, duplicados, fotos, mapa y rutas ─────────
  const vendedorId1 = (await vendedor.sb.auth.getUser()).data.user.id
  r = await vendedor.post('/clientes', { nombre: 'Abarrotes El Güero', telefono: '311 777 8899', latitud: 21.4900, longitud: -104.8700, nombre_contacto: 'Don Güero' })
  check('F1: el vendedor da de alta un cliente en campo', r.status === 201 && r.body.empresa_id === null && r.body.creado_por === vendedorId1, JSON.stringify(r.body))
  const guero = r.body
  check('F1: el vendedor ve el cliente que registró', (await vendedor.get('/clientes')).body?.some(c => c.id === guero.id))
  r = await vendedor.post('/clientes/duplicados', { telefono: '+52 (311) 777-8899' })
  check('F1: detecta duplicado por teléfono con otro formato', r.body?.length === 1 && r.body[0].id === guero.id && r.body[0].motivos.includes('telefono'), JSON.stringify(r.body))
  r = await vendedor.post('/clientes/duplicados', { latitud: 21.49015, longitud: -104.87005 })
  check('F1: detecta duplicado por cercanía (< 50 m)', r.body?.length === 1 && r.body[0].distancia_m < 50, JSON.stringify(r.body))
  r = await vendedor.post('/clientes/duplicados', { latitud: 21.4950, longitud: -104.8700 })
  check('F1: no marca duplicado a más de 50 m', r.body?.length === 0, JSON.stringify(r.body))
  r = await vendedor.post('/clientes/duplicados', { telefono: '311 777 8899', excluir_id: guero.id })
  check('F1: al editar no se marca a sí mismo', r.body?.length === 0)
  await luis.post('/clientes', { nombre: 'Cliente privado Litibú', telefono: '311 000 2222' })
  r = await carlos.post('/clientes/duplicados', { telefono: '3110002222' })
  check('F1: el duplicado privado de otra empresa se avisa sin datos', r.body?.length === 1 && r.body[0].oculto === true && !r.body[0].nombre, JSON.stringify(r.body))
  check('F1: nombre vacío es rechazado', (await vendedor.post('/clientes', { nombre: '  ' })).status === 400)
  check('F1: ubicación inválida es rechazada', (await vendedor.post('/clientes', { nombre: 'x', latitud: 200, longitud: 0 })).status === 400)

  // Imagen JPEG mínima válida (1×1)
  const jpeg1x1 = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA='
  r = await vendedor.post(`/clientes/${guero.id}/foto`, { imagen: jpeg1x1 })
  check('F1: el vendedor sube la foto de fachada', r.status === 201 && r.body.foto_path?.startsWith(guero.id), JSON.stringify(r.body))
  r = await vendedor.get(`/clientes/${guero.id}/resumen`)
  check('F1: la ficha trae URL temporal de la foto', r.status === 200 && !!r.body.foto_url, JSON.stringify(r.body))
  const foto = r.body.foto_url && await fetch(r.body.foto_url)
  check('F1: la URL de la foto descarga la imagen', foto?.status === 200 && foto.headers.get('content-type') === 'image/jpeg')
  check('F1: la foto debe ser imagen', (await vendedor.post(`/clientes/${guero.id}/foto`, { imagen: 'data:text/plain;base64,aG9sYQ==' })).status === 400)
  r = await vendedor.post(`/clientes/${esperanza.id}/foto`, { imagen: jpeg1x1 })
  check('F1: el vendedor no cambia la foto de un cliente que no registró', r.status === 404 || r.status === 403, `${r.status}`)
  r = await vendedor.put(`/clientes/${guero.id}`, { latitud: 21.4901, longitud: -104.8702 })
  check('F1: el vendedor corrige la ubicación sin borrar otros datos', r.status === 200 && r.body.nombre_contacto === 'Don Güero' && Number(r.body.latitud) === 21.4901, JSON.stringify(r.body))
  check('F1: el vendedor no edita clientes ajenos', (await vendedor.put(`/clientes/${deCarlos.id}`, { notas: 'x' })).status === 400)

  r = await juanluis.post('/rutas', { nombre: 'Ruta Mapa', vendedor_id: vendedorId1, frecuencia: 'Semanal', dia_visita: 'Viernes', color: '#7c3aed', clientes: [guero.id] })
  check('F1: Operación crea ruta con vendedor, frecuencia y color', r.status === 201, JSON.stringify(r.body))
  const rutaMapa = r.body
  check('F1: no se repiten nombres de ruta', (await juanluis.post('/rutas', { nombre: 'Ruta Mapa' })).status === 400)
  check('F1: no se asigna una ruta a alguien que no es vendedor',
    (await juanluis.post('/rutas', { nombre: 'Ruta X', vendedor_id: (await planta.sb.auth.getUser()).data.user.id })).status === 400)
  r = await juanluis.post(`/rutas/${rutaMapa.id}/clientes`, { agregar: [esperanza.id, deCarlos.id], quitar: [] })
  check('F1: asigna clientes a la ruta desde el mapa', r.status === 200)
  check('F1: el vendedor ve los clientes de su ruta asignada', (await vendedor.get('/clientes')).body?.some(c => c.id === deCarlos.id))
  r = await juanluis.get('/rutas')
  const rm = r.body.find(x => x.id === rutaMapa.id)
  check('F1: la ruta trae vendedor y 3 clientes con ubicación', rm?.vendedor?.nombre === 'Vendedor Ruta 1' && rm.ruta_clientes.length === 3 && rm.ruta_clientes.some(rc => rc.clientes.latitud != null), JSON.stringify(rm?.vendedor))
  await juanluis.post(`/rutas/${rutaMapa.id}/clientes`, { quitar: [deCarlos.id] })
  check('F1: quita clientes de la ruta', (await juanluis.get('/rutas')).body.find(x => x.id === rutaMapa.id).ruta_clientes.length === 2)
  r = await juanluis.put(`/rutas/${rutaMapa.id}`, { color: '#dc2626', vendedor_id: null })
  check('F1: cambia color y quita el vendedor de la ruta', r.status === 200 && (await juanluis.get('/rutas')).body.find(x => x.id === rutaMapa.id).vendedor === null)
  r = await juanluis.get('/clientes')
  check('F1: cada cliente trae sus rutas para colorear el mapa', r.body.find(c => c.id === guero.id)?.rutas?.[0]?.color === '#dc2626')

  // Importación desde la plantilla de Excel
  const archivo = {
    rutas: [
      { fila: 2, nombre: 'Ruta Importada', municipios: 'Tepic', frecuencia: 'Cada 15 días', dia_visita: 'Lunes', vendedor: 'vendedor ruta 1' },
      { fila: 3, nombre: 'Ruta Sin Vendedor', vendedor: 'Fulano' },
    ],
    clientes: [
      { fila: 2, origen: 'Carlos', nombre: 'Importado Uno', telefono: '311-111-0001', ubicacion: 'https://www.google.com/maps/place/x/@21.5100,-104.8900,17z', ruta: 'Ruta Importada' },
      { fila: 3, origen: 'Socio', nombre: 'Importado Dos', telefono: '3111110001', ruta: 'Ruta Importada' },
      { fila: 4, origen: 'Socio', nombre: '', telefono: '3111110003' },
      { fila: 5, origen: 'Socio', nombre: 'Ya existe', telefono: '311 777 8899' },
      { fila: 6, origen: 'Carlos', nombre: 'Con factura sin RFC', requiere_factura: 'Sí' },
      { fila: 7, origen: 'Carlos', nombre: 'Link corto', ubicacion: 'https://maps.app.goo.gl/abc', ruta: 'Ruta Fantasma' },
    ],
  }
  r = await juanluis.post('/clientes/importar?prueba=1', archivo)
  const prev = r.body
  check('F1: vista previa sin guardar', r.status === 200 && prev.resumen.clientes_validos === 2 && prev.resumen.clientes_duplicados === 2 && prev.resumen.clientes_con_error === 2, JSON.stringify(prev?.resumen))
  // Se importan "Importado Uno" (con coordenadas) y "Link corto" (sin); el duplicado sin ubicación no cuenta
  check('F1: "sin ubicación" cuenta solo los que se importan', prev.resumen.sin_ubicacion === 1, JSON.stringify(prev?.resumen))
  check('F1: lee coordenadas del link de Google Maps', prev.clientes[0].datos.latitud === 21.51 && prev.clientes[0].datos.longitud === -104.89)
  check('F1: marca duplicado dentro del archivo y contra el sistema',
    /fila 2/.test(prev.clientes[1].duplicado) && /sistema/.test(prev.clientes[3].duplicado))
  check('F1: avisa del link corto y de la ruta inexistente', prev.clientes[5].avisos.some(a => /coordenadas/.test(a)) && prev.clientes[5].avisos.some(a => /no existe/.test(a)))
  check('F1: encuentra al vendedor por nombre sin importar mayúsculas', prev.rutas[0].vendedor_id === vendedorId1 && prev.rutas[1].avisos.length === 1)
  check('F1: la vista previa no guardó nada', !(await juanluis.get('/clientes')).body.some(c => c.nombre === 'Importado Uno'))
  r = await juanluis.post('/clientes/importar', archivo)
  check('F1: importa 2 clientes y 2 rutas nuevas', r.status === 201 && r.body.resumen.clientes_creados === 2 && r.body.resumen.rutas_nuevas === 2, JSON.stringify(r.body))
  const rImp = (await juanluis.get('/rutas')).body.find(x => x.nombre === 'Ruta Importada')
  check('F1: el cliente importado queda en su ruta con vendedor', rImp?.ruta_clientes.length === 1 && rImp.vendedor?.id === vendedorId1)
  const imp = (await juanluis.get('/clientes')).body.find(c => c.nombre === 'Importado Uno')
  check('F1: el cliente importado trae origen y queda compartido', imp?.origen === 'Carlos' && imp.empresa_id === null)
  check('F1: Administración no importa', (await conchita.post('/clientes/importar?prueba=1', archivo)).status === 403)

  // Crédito desde el Excel
  const archivoCredito = {
    rutas: [],
    clientes: [
      { fila: 2, nombre: 'Crédito Nuevo', telefono: '311 555 0101', dias_credito: '15', limite_credito: '$5,000' },
      { fila: 3, nombre: 'Güero otra vez', telefono: '3117778899', dias_credito: '30 días', limite_credito: 'sin límite' },
      { fila: 4, nombre: 'Privado ajeno', telefono: '3110002222', dias_credito: '15' },
      { fila: 5, nombre: 'Días malos', telefono: '311 555 0102', dias_credito: '200' },
      { fila: 6, nombre: 'Solo límite', telefono: '311 555 0103', limite_credito: '1000' },
    ],
  }
  r = await juanluis.post('/clientes/importar?prueba=1', archivoCredito)
  check('Importar crédito: Operación recibe aviso y no se carga',
    r.status === 200 && r.body.clientes[0].credito === null && r.body.clientes[0].avisos.some(a => /dueño o administración/.test(a)) && r.body.resumen.creditos_actualizar === 0, JSON.stringify(r.body?.clientes?.[0]))
  r = await carlos.post('/clientes/importar?prueba=1', archivoCredito)
  const pc = r.body?.clientes ?? []
  check('Importar crédito: lee días y límite con formato ($5,000)', pc[0]?.credito?.dias_credito === 15 && pc[0]?.credito?.limite_credito === 5000, JSON.stringify(pc[0]))
  check('Importar crédito: cliente existente solo actualiza su crédito', pc[1]?.actualizar?.includes(guero.id) && pc[1].credito.limite_credito === null && pc[1].credito.dias_credito === 30, JSON.stringify(pc[1]))
  check('Importar crédito: no toca al privado de la otra empresa', !pc[2]?.actualizar && pc[2]?.avisos.some(a => /otra empresa/.test(a)), JSON.stringify(pc[2]))
  check('Importar crédito: rechaza más de 120 días', pc[3]?.errores.some(e => /120/.test(e)), JSON.stringify(pc[3]))
  check('Importar crédito: límite sin días avisa que queda de contado', pc[4]?.avisos.some(a => /contado/.test(a)), JSON.stringify(pc[4]))
  check('Importar crédito: resumen cuenta 1 crédito por actualizar', r.body?.resumen?.creditos_actualizar === 1 && r.body.resumen.clientes_validos === 2, JSON.stringify(r.body?.resumen))
  r = await carlos.post('/clientes/importar', archivoCredito)
  check('Importar crédito: importa y actualiza', r.status === 201 && r.body.resumen.clientes_creados === 2 && r.body.resumen.creditos_actualizados === 1, JSON.stringify(r.body))
  const listaCarlos = (await carlos.get('/clientes')).body ?? []
  const nuevoCred = listaCarlos.find(c => c.nombre === 'Crédito Nuevo')
  const gueroCred = listaCarlos.find(c => c.id === guero.id)
  check('Importar crédito: el nuevo queda con 15 días y $5,000', nuevoCred?.dias_credito === 15 && Number(nuevoCred.limite_credito) === 5000, JSON.stringify(nuevoCred))
  check('Importar crédito: el existente queda con 30 días sin tope y conserva su nombre', gueroCred?.dias_credito === 30 && gueroCred.limite_credito === null && gueroCred.nombre === 'Abarrotes El Güero', JSON.stringify(gueroCred))
  const privLuis = (await luis.get('/clientes')).body?.find(c => c.nombre === 'Cliente privado Litibú')
  check('Importar crédito: el privado de Litibú sigue sin crédito', privLuis && !(privLuis.dias_credito > 0), JSON.stringify(privLuis))

  // ───────── Usuarios ─────────
  r = await carlos.get('/usuarios')
  check('Usuarios: Carlos ve a la gente de Aticama con correo', r.status === 200 && r.body.some(u => u.email === 'planta@aticama.test') && !r.body.some(u => u.email === 'conchita@litibu.test'))
  check('Usuarios: a Juan Luis se le ven sus 2 empresas', r.body.find(u => u.email === 'juanluis@mcl.test')?.empresas?.length === 2)
  r = await carlos.post('/usuarios', { email: 'vendedor2.aticama@test.com', password: 'Temporal123', nombre: 'Vendedor 2', rol: 'vendedor', empresas: [ATICAMA, LITIBU] })
  check('Usuarios: Carlos crea vendedor en ambas empresas', r.status === 201, JSON.stringify(r.body))
  const v2id = r.body?.id
  const v2 = await sesion('vendedor2.aticama@test.com', 'Temporal123')
  check('Usuarios: el nuevo vendedor puede entrar', !v2.error, v2.error)
  r = await carlos.post('/usuarios', { email: 'vendedor2.aticama@test.com', password: 'Temporal123', nombre: 'dup', rol: 'vendedor', empresas: [ATICAMA] })
  check('Usuarios: correo repetido es rechazado', r.status === 400)
  r = await carlos.post('/usuarios', { email: 'admin.litibu@test.com', password: 'Temporal123', nombre: 'x', rol: 'administracion', empresas: [LITIBU] })
  check('Usuarios: Carlos no puede crear Administración en Litibú', r.status === 400)
  check('Usuarios: el intento fallido no deja cuenta creada', !!(await sesion('admin.litibu@test.com', 'Temporal123')).error)
  r = await juanluis.get('/usuarios/vendedores')
  check('Usuarios: lista de vendedores para entregas', r.status === 200 && r.body.length === 2, JSON.stringify(r.body))
  check('Usuarios: Operación no administra usuarios', (await juanluis.get('/usuarios')).status === 403)

  // ───────── Entregas, ventas y corte ─────────
  const vendedorId = vendedorId1
  const prodAticama = (await carlos.get('/productos')).body.find(p => p.codigo_barras === '7501234560010')
  r = await juanluis.post('/entregas', {
    distribuidor_id: vendedorId, ruta_id: ruta.id,
    detalles: [{ producto_id: prodAticama.id, cantidad_asignada: 10 }, { producto_id: habanero.id, cantidad_asignada: 20 }],
  })
  check('Entregas: Operación abre entrega con las dos marcas', r.status === 201, JSON.stringify(r.body))
  const entrega = r.body
  check('Entregas: no se puede asignar a alguien que no es vendedor',
    (await juanluis.post('/entregas', { distribuidor_id: (await planta.sb.auth.getUser()).data.user.id, ruta_id: ruta.id, detalles: [{ producto_id: prodAticama.id, cantidad_asignada: 1 }] })).status === 400)
  const stockAticamaTrasCarga = (await carlos.get('/productos')).body.find(p => p.id === prodAticama.id).stock_actual
  check('Entregas: la carga descuenta del almacén', Number(stockAticamaTrasCarga) === Number(prodAticama.stock_actual) - 10)
  check('Entregas: el vendedor ve su entrega', (await vendedor.get('/entregas')).body?.some(e => e.id === entrega.id))
  check('Entregas: Operación ve el nombre del vendedor', (await juanluis.get('/entregas')).body?.find(e => e.id === entrega.id)?.perfiles?.nombre === 'Vendedor Ruta 1')
  check('Entregas: otro vendedor no la ve', !(await v2.get('/entregas')).body?.some(e => e.id === entrega.id))
  r = await vendedor.get(`/entregas/${entrega.id}`)
  check('Entregas: el detalle trae clientes de la ruta', r.body?.rutas?.ruta_clientes?.length === 2, JSON.stringify(r.body?.rutas))
  const visiblesVendedor = (await vendedor.get('/clientes')).body ?? []
  check('Clientes: con entrega abierta el vendedor ve los clientes de su ruta', [esperanza.id, deCarlos.id].every(id => visiblesVendedor.some(c => c.id === id)))

  r = await vendedor.post(`/entregas/${entrega.id}/ventas`, { cliente_id: esperanza.id, producto_id: prodAticama.id, cantidad: 3, precio_unitario: 65 })
  check('Ventas: el vendedor vende producto Aticama', r.status === 201, JSON.stringify(r.body))
  r = await vendedor.post(`/entregas/${entrega.id}/ventas`, { cliente_id: esperanza.id, producto_id: habanero.id, cantidad: 5, precio_unitario: 31 })
  check('Ventas: y producto Litibú', r.status === 201, JSON.stringify(r.body))
  r = await vendedor.post(`/entregas/${entrega.id}/ventas`, { cliente_id: esperanza.id, producto_id: prodAticama.id, cantidad: 50, precio_unitario: 65 })
  check('Ventas: no puede vender más de lo que trae', r.status === 400)
  r = await v2.post(`/entregas/${entrega.id}/ventas`, { cliente_id: esperanza.id, producto_id: prodAticama.id, cantidad: 1, precio_unitario: 65 })
  check('Ventas: otro vendedor no puede vender en esta entrega', r.status >= 400)
  r = await vendedor.get(`/entregas/${entrega.id}`)
  const detAticama = r.body.entrega_detalle.find(d => d.productos.id === prodAticama.id)
  check('Ventas: se descuenta de la camioneta', Number(detAticama?.cantidad_vendida) === 3, JSON.stringify(detAticama))
  check('Ventas: el vendedor ve sus 2 ventas', r.body.ventas?.length === 2)
  check('Ventas: Carlos solo ve la venta de Aticama', (await carlos.get(`/entregas/${entrega.id}`)).body?.ventas?.length === 1)
  check('Ventas: Luis solo ve la de Litibú', (await luis.get(`/entregas/${entrega.id}`)).body?.ventas?.length === 1)

  check('Corte: el vendedor no puede cerrar', (await vendedor.post(`/entregas/${entrega.id}/cerrar`, { efectivo_entregado: 0 })).status === 403)
  r = await juanluis.post(`/entregas/${entrega.id}/cerrar`, {
    devoluciones: [{ producto_id: prodAticama.id, cantidad_devuelta: 7 }, { producto_id: habanero.id, cantidad_devuelta: 15 }],
    efectivo_entregado: 330, notas_cierre: '',
  })
  // Esperado: 3 × 65 + 5 × 31 = 350 → faltan 20
  check('Corte: calcula la diferencia (faltan $20)', r.status === 200 && Number(r.body.corte?.diferencia) === -20, JSON.stringify(r.body))
  const stockFinal = (await carlos.get('/productos')).body.find(p => p.id === prodAticama.id).stock_actual
  check('Corte: la devolución regresa al almacén', Number(stockFinal) === Number(prodAticama.stock_actual) - 3, `${prodAticama.stock_actual} → ${stockFinal}`)
  r = await juanluis.get(`/entregas/${entrega.id}`)
  const corte = Array.isArray(r.body.cortes_ruta) ? r.body.cortes_ruta[0] : r.body.cortes_ruta
  check('Corte: el detalle de la entrega trae el corte', r.body.estado === 'CERRADA' && Number(corte?.diferencia) === -20, JSON.stringify(r.body.cortes_ruta))
  check('Corte: no se puede cerrar dos veces', (await juanluis.post(`/entregas/${entrega.id}/cerrar`, { efectivo_entregado: 0 })).status === 400)

  // ───────── Fase 2: mayoreo, crédito, pedidos, incidencias y corte por empresa ─────────
  r = await carlos.get('/productos/escalas')
  check('F2: Aticama trae su esquema de mayoreo demo (10 cajas → 10 %)', r.status === 200 && r.body.length === 1 && r.body[0].cajas_minimas === 10, JSON.stringify(r.body))
  r = await carlos.put('/productos/escalas', { escalas: [{ cajas_minimas: 10, descuento_pct: 12 }, { cajas_minimas: 5, descuento_pct: 5 }] })
  check('F2: Carlos configura 2 escalas de mayoreo', r.status === 200 && r.body.length === 2 && r.body.every(e => e.empresa_id === ATICAMA), JSON.stringify(r.body))
  check('F2: a más cajas no puede haber menos descuento', (await carlos.put('/productos/escalas', { escalas: [{ cajas_minimas: 5, descuento_pct: 10 }, { cajas_minimas: 10, descuento_pct: 5 }] })).status === 400)
  check('F2: el vendedor no configura mayoreo', (await vendedor.put('/productos/escalas', { escalas: [] })).status === 403)
  r = await luis.get('/productos/escalas')
  check('F2: Luis solo ve el esquema de Litibú', r.body?.length === 1 && r.body[0].empresa_id === LITIBU)

  await carlos.put(`/productos/${prodAticama.id}`, { piezas_por_caja: 12 })
  r = await juanluis.post('/clientes', { nombre: 'Distribuidora Costa', tipo_cliente: 'distribuidor', compartido: true })
  const distribuidora = r.body
  await juanluis.post(`/rutas/${ruta.id}/clientes`, { agregar: [distribuidora.id], quitar: [] })
  r = await juanluis.put(`/clientes/${esperanza.id}`, { dias_credito: 30, limite_credito: 99999 })
  check('F2: Operación no puede dar crédito', r.status === 403 && /crédito/.test(r.body.error), JSON.stringify(r.body))

  r = await juanluis.post('/entregas', {
    distribuidor_id: vendedorId1, ruta_id: ruta.id,
    detalles: [{ producto_id: prodAticama.id, cantidad_asignada: 100 }, { producto_id: habanero.id, cantidad_asignada: 280 }],
  })
  check('F2: Operación abre una segunda entrega', r.status === 201, JSON.stringify(r.body))
  const ent2 = r.body
  const stockAtiAntes = Number((await carlos.get('/productos')).body.find(p => p.id === prodAticama.id).stock_actual)

  r = await vendedor.get(`/entregas/${ent2.id}`)
  check('F2: el vendedor recibe precios, escalas y clientes para trabajar sin señal',
    r.status === 200 && r.body.escalas.length === 3 && r.body.entrega_detalle.every(d => d.productos.piezas_por_caja && d.productos.empresa_id)
    && r.body.rutas.ruta_clientes.some(rc => rc.clientes.tipo_cliente === 'distribuidor'), JSON.stringify(r.body?.escalas))

  const pedA = crypto.randomUUID()
  const cuerpoA = { pedido_id: pedA, cliente_id: esperanza.id, forma_pago: 'contado', lineas: [{ producto_id: prodAticama.id, cantidad: 60 }, { producto_id: habanero.id, cantidad: 24 }], latitud: 21.5, longitud: -104.9 }
  r = await vendedor.post(`/entregas/${ent2.id}/pedidos`, cuerpoA)
  // 60 pzas = 5 cajas de Aticama → 5 % (61.75); 24 pzas = 1 caja de Litibú → menudeo
  check('F2: pedido con escala de mayoreo por empresa', r.status === 201 && r.body.total === 4449
    && r.body.lineas.find(l => l.producto_id === prodAticama.id).precio_unitario === 61.75
    && r.body.lineas.find(l => l.producto_id === habanero.id).tipo_precio === 'menudeo', JSON.stringify(r.body))
  r = await vendedor.post(`/entregas/${ent2.id}/pedidos`, cuerpoA)
  check('F2: reenviar el mismo pedido (sin señal) no lo duplica', r.status === 200 && r.body.duplicado === true && r.body.total === 4449, JSON.stringify(r.body))
  r = await vendedor.get(`/entregas/${ent2.id}`)
  check('F2: la camioneta descontó una sola vez', Number(r.body.entrega_detalle.find(d => d.productos.id === prodAticama.id).cantidad_vendida) === 60)
  check('F2: la venta guarda dónde se hizo', r.body.ventas.some(v => v.pedido_id === pedA))

  r = await vendedor.post(`/entregas/${ent2.id}/pedidos`, { pedido_id: crypto.randomUUID(), cliente_id: distribuidora.id, lineas: [{ producto_id: habanero.id, cantidad: 240 }] })
  check('F2: al distribuidor se le cobra su precio aunque llegue a mayoreo', r.status === 201 && r.body.lineas[0].precio_unitario === 24 && r.body.total === 5760, JSON.stringify(r.body))
  r = await vendedor.post(`/entregas/${ent2.id}/pedidos`, { pedido_id: crypto.randomUUID(), cliente_id: esperanza.id, lineas: [{ producto_id: prodAticama.id, cantidad: 1, precio_unitario: 1 }] , forma_pago: 'credito' })
  check('F2: sin crédito autorizado no se fía', r.status === 400 && /crédito/.test(r.body.error), r.body?.error)

  r = await carlos.put(`/clientes/${esperanza.id}`, { dias_credito: 15, limite_credito: 1000 })
  check('F2: el dueño autoriza crédito (15 días, $1,000)', r.status === 200 && r.body.dias_credito === 15 && Number(r.body.limite_credito) === 1000, JSON.stringify(r.body))
  check('F2: días de crédito fuera de rango', (await carlos.put(`/clientes/${esperanza.id}`, { dias_credito: 500 })).status === 400)
  r = await vendedor.post(`/entregas/${ent2.id}/pedidos`, { pedido_id: crypto.randomUUID(), cliente_id: esperanza.id, forma_pago: 'credito', lineas: [{ producto_id: prodAticama.id, cantidad: 10, precio_unitario: 1 }] })
  const hoyMas15 = new Date(Date.now() + 15 * 864e5).toISOString().slice(0, 10)
  check('F2: venta a crédito con vencimiento y precio del servidor', r.status === 201 && r.body.total === 650 && r.body.vence_en === hoyMas15, JSON.stringify(r.body))
  r = await vendedor.post(`/entregas/${ent2.id}/pedidos`, { pedido_id: crypto.randomUUID(), cliente_id: esperanza.id, forma_pago: 'credito', lineas: [{ producto_id: prodAticama.id, cantidad: 6 }] })
  check('F2: no se rebasa el límite de crédito', r.status === 400 && /límite/.test(r.body.error), r.body?.error)
  r = await vendedor.get(`/entregas/${ent2.id}`)
  check('F2: el vendedor ve el saldo del cliente', r.body.saldos?.[esperanza.id]?.[ATICAMA]?.saldo === 650, JSON.stringify(r.body.saldos))

  r = await vendedor.post(`/entregas/${ent2.id}/abonos`, { pedido_id: crypto.randomUUID(), cliente_id: esperanza.id, empresa_id: ATICAMA, monto: 200 })
  check('F2: el vendedor cobra un abono en ruta', r.status === 201 && r.body.entrega_id === ent2.id, JSON.stringify(r.body))
  check('F2: no se cobra más de lo que se debe', (await vendedor.post(`/entregas/${ent2.id}/abonos`, { pedido_id: crypto.randomUUID(), cliente_id: esperanza.id, empresa_id: ATICAMA, monto: 9999 })).status === 400)

  const incFoto = crypto.randomUUID()
  r = await vendedor.post(`/entregas/${ent2.id}/incidencias`, { id_local: incFoto, producto_id: prodAticama.id, cantidad: 2, tipo: 'danado', origen: 'camioneta', foto: jpeg1x1 })
  check('F2: reporta producto dañado con foto', r.status === 201 && r.body.foto_path && r.body.empresa_id === ATICAMA, JSON.stringify(r.body))
  check('F2: reenviar la incidencia no la duplica', (await vendedor.post(`/entregas/${ent2.id}/incidencias`, { id_local: incFoto, producto_id: prodAticama.id, cantidad: 2, tipo: 'danado' })).body?.duplicado === true)
  r = await vendedor.post(`/entregas/${ent2.id}/incidencias`, { id_local: crypto.randomUUID(), producto_id: habanero.id, cantidad: 3, tipo: 'caducado', origen: 'camioneta' })
  check('F2: reporta caducado sin foto', r.status === 201)
  r = await vendedor.post(`/entregas/${ent2.id}/incidencias`, { id_local: crypto.randomUUID(), producto_id: habanero.id, cantidad: 1, tipo: 'caducado', origen: 'tienda', cliente_id: esperanza.id })
  check('F2: recoge caducado en una tienda', r.status === 201)
  check('F2: caducado de tienda pide la tienda', (await vendedor.post(`/entregas/${ent2.id}/incidencias`, { id_local: crypto.randomUUID(), producto_id: habanero.id, cantidad: 1, tipo: 'caducado', origen: 'tienda' })).status === 400)
  r = await vendedor.get(`/entregas/${ent2.id}`)
  const detAti2 = r.body.entrega_detalle.find(d => d.productos.id === prodAticama.id)
  const detHab2 = r.body.entrega_detalle.find(d => d.productos.id === habanero.id)
  check('F2: la merma sale de la camioneta (solo la de camioneta)', Number(detAti2.cantidad_merma) === 2 && Number(detHab2.cantidad_merma) === 3, `${detAti2.cantidad_merma} ${detHab2.cantidad_merma}`)
  check('F2: la ficha trae la foto de evidencia', r.body.incidencias.find(i => i.foto_path)?.foto_url, JSON.stringify(r.body.incidencias?.[0]))
  // Quedan 100 − 70 − 2 = 28 de Aticama
  check('F2: no vende lo que se reportó como merma', (await vendedor.post(`/entregas/${ent2.id}/pedidos`, { pedido_id: crypto.randomUUID(), cliente_id: esperanza.id, lineas: [{ producto_id: prodAticama.id, cantidad: 29 }] })).status === 400)

  check('F2: Carlos no puede cerrar una ruta que lleva producto de Litibú', (await carlos.post(`/entregas/${ent2.id}/cerrar`, { efectivo_entregado: 0 })).status === 403)
  // Corte por empresa: Aticama esperaba 3,705 + 200 de abono; Litibú 744 + 5,760
  r = await juanluis.post(`/entregas/${ent2.id}/cerrar`, {
    devoluciones: [{ producto_id: prodAticama.id, cantidad_devuelta: 26 }, { producto_id: habanero.id, cantidad_devuelta: 13 }],
    efectivo_por_empresa: { [ATICAMA]: 3905, [LITIBU]: 6500 },
  })
  const bloques = r.body.corte?.detalle_empresas ?? []
  const bAti = bloques.find(b => b.empresa_id === ATICAMA), bLit = bloques.find(b => b.empresa_id === LITIBU)
  check('F2: corte separado por empresa', r.status === 200 && bAti?.esperado === 3905 && bAti.ventas_credito === 650 && bAti.diferencia === 0
    && bLit?.esperado === 6504 && bLit.diferencia === -4, JSON.stringify(bloques))
  check('F2: genera los faltantes del vendedor', r.body.cargos?.length === 3
    && r.body.cargos.some(c => c.empresa_id === ATICAMA && c.monto === 130 && /No devolvió 2/.test(c.concepto))
    && r.body.cargos.some(c => c.empresa_id === LITIBU && c.monto === 93 && /sin evidencia/.test(c.concepto))
    && r.body.cargos.some(c => c.empresa_id === LITIBU && c.monto === 4), JSON.stringify(r.body.cargos))
  check('F2: la devolución regresa al almacén', Number((await carlos.get('/productos')).body.find(p => p.id === prodAticama.id).stock_actual) === stockAtiAntes + 26)
  r = await carlos.get(`/entregas/${ent2.id}`)
  check('F2: Carlos solo ve el corte de Aticama', r.body.cortes_ruta?.detalle_empresas?.length === 1 && r.body.cortes_ruta.detalle_empresas[0].empresa_id === ATICAMA)
  check('F2: con foto se acepta, sin foto se rechaza', r.body.incidencias.find(i => i.foto_path)?.estado === 'aceptada')
  check('F2: Operación ve el corte de las dos', (await juanluis.get(`/entregas/${ent2.id}`)).body.cortes_ruta?.detalle_empresas?.length === 2)

  // Cobranza
  r = await carlos.get('/cobranza/saldos')
  const saldoEsp = r.body?.find(s => s.cliente_id === esperanza.id)
  check('F2: cuentas por cobrar de Aticama (650 − 200)', r.status === 200 && saldoEsp?.saldo === 450 && saldoEsp.vencido === 0, JSON.stringify(r.body))
  check('F2: Litibú no ve la cuenta de Aticama', !(await conchita.get('/cobranza/saldos')).body?.some(s => s.cliente_id === esperanza.id))
  r = await carlos.post('/cobranza/abonos', { cliente_id: esperanza.id, monto: 100, notas: 'Transferencia' })
  check('F2: Carlos registra un pago en oficina', r.status === 201 && r.body.empresa_id === ATICAMA, JSON.stringify(r.body))
  check('F2: no se registra un pago mayor al saldo', (await carlos.post('/cobranza/abonos', { cliente_id: esperanza.id, monto: 351 })).status === 400)
  r = await carlos.get(`/cobranza/clientes/${esperanza.id}`)
  check('F2: estado de cuenta con venta y 2 abonos', r.body?.cuentas?.[0]?.saldo === 350 && r.body.cuentas[0].movimientos.length === 3, JSON.stringify(r.body?.cuentas))
  check('F2: el vendedor no ve cuentas por cobrar', (await vendedor.get('/cobranza/saldos')).status === 403)

  r = await vendedor.get('/cobranza/cargos')
  check('F2: el vendedor ve sus faltantes de la entrega (3)', r.status === 200 && r.body.filter(c => c.entrega_id === ent2.id).length === 3, JSON.stringify(r.body?.length))
  r = await carlos.get('/cobranza/cargos')
  const cargoAti = r.body?.find(c => c.entrega_id === ent2.id)
  check('F2: Carlos solo ve faltantes de Aticama', r.body?.length > 0 && r.body.every(c => c.empresa_id === ATICAMA) && r.body.filter(c => c.entrega_id === ent2.id).length === 1)
  check('F2: Operación no resuelve faltantes', (await juanluis.put(`/cobranza/cargos/${cargoAti.id}`, { estado: 'pagado' })).status === 403)
  check('F2: Luis no resuelve faltantes de Aticama', (await luis.put(`/cobranza/cargos/${cargoAti.id}`, { estado: 'pagado' })).status === 404)
  r = await carlos.put(`/cobranza/cargos/${cargoAti.id}`, { estado: 'pagado', notas: 'Descontado de nómina' })
  check('F2: Carlos marca el faltante como pagado', r.status === 200 && r.body.estado === 'pagado' && r.body.resuelto_por)

  r = await juanluis.put(`/clientes/${guero.id}`, { cliente_padre_id: esperanza.id })
  check('F2: un cliente se registra como sucursal de otro', r.status === 200 && r.body.cliente_padre_id === esperanza.id)

  const { estadoDeCuenta, precioUnitario } = await import('../../src/utils/precios.js')
  const edc = estadoDeCuenta([{ total: 100, created_at: '2026-01-01', vence_en: '2026-01-31' }, { total: 50, created_at: '2026-03-01', vence_en: '2099-01-01' }], [{ monto: 60 }], new Date('2026-04-01'))
  check('F2: los abonos pagan primero lo más viejo y se calcula lo vencido', edc.saldo === 90 && edc.vencido === 40, JSON.stringify(edc))
  check('F2: precio fijo de mayoreo del producto gana a la escala',
    precioUnitario({ producto: { precio_venta: 30, empresa_id: 'e', producto_precios: [{ tipo: 'mayoreo', precio: 25, cajas_minimas: 10 }] }, cajasPedido: 12, escalas: [{ empresa_id: 'e', cajas_minimas: 10, descuento_pct: 50 }] }).precio === 25)

  // ───────── Baja de usuario ─────────
  r = await carlos.put(`/usuarios/${v2id}`, { nombre: 'Vendedor 2', rol: 'vendedor', empresas: [ATICAMA, LITIBU], activo: false })
  check('Usuarios: Carlos da de baja al vendedor 2', r.status === 200, JSON.stringify(r.body))
  check('Usuarios: su sesión abierta queda bloqueada al instante', (await v2.get('/entregas')).status === 403)
  check('Usuarios: ya no puede iniciar sesión', !!(await sesion('vendedor2.aticama@test.com', 'Temporal123')).error)
  r = await carlos.put(`/usuarios/${v2id}`, { nombre: 'Vendedor 2', rol: 'vendedor', empresas: [ATICAMA, LITIBU], activo: true })
  check('Usuarios: reactivarlo le devuelve el acceso', r.status === 200 && !(await sesion('vendedor2.aticama@test.com', 'Temporal123')).error)

  // ───────── Alertas (campanita) y capacidad de producción ─────────
  r = await carlos.get('/alertas')
  check('Alertas: el dueño ve insumos y productos de su empresa', r.status === 200 && r.body.every(x => x.empresa === 'Aticama'), JSON.stringify(r.body?.slice(0, 2)))
  const pimienta = (await carlos.get('/insumos')).body[0]
  await carlos.put(`/insumos/${pimienta.id}`, { ...pimienta, stock_actual: 0, stock_minimo: 5 })
  r = await carlos.get('/alertas')
  check('Alertas: un insumo agotado sale primero', r.body?.[0]?.id === pimienta.id && r.body[0].agotado === true, JSON.stringify(r.body?.[0]))
  await carlos.put(`/insumos/${pimienta.id}`, { ...pimienta, stock_actual: 5, stock_minimo: 5 })
  check('Alertas: en el mínimo exacto también avisa', (await carlos.get('/alertas')).body?.some(x => x.id === pimienta.id && !x.agotado))
  r = await planta.get('/alertas')
  check('Alertas: Planta ve insumos sin costos', r.status === 200 && r.body.some(x => x.tipo === 'insumo') && r.body.every(x => !('costo_unitario' in x)))
  r = await juanluis.get('/alertas')
  check('Alertas: Operación solo ve producto terminado', r.status === 200 && r.body.every(x => x.tipo === 'producto'))
  check('Alertas: Luis no ve las de Aticama', !(await luis.get('/alertas')).body?.some(x => x.id === pimienta.id))
  check('Alertas: el vendedor no tiene campanita', (await vendedor.get('/alertas')).status === 403)

  const { capacidadReceta } = await import('../../src/utils/produccion.js')
  const recetaCap = (await luis.get('/recetas')).body.find(x => x.id === recetaHab.id)
  const cap = capacidadReceta(recetaCap)
  const pastaHoy = Number(recetaCap.receta_insumos.find(ri => ri.insumos.id === pasta.id).insumos.stock_actual)
  const botellaHoy = Number(recetaCap.receta_insumos.find(ri => ri.insumos.id === botella.id).insumos.stock_actual)
  const esperado = Math.floor(Math.min(pastaHoy / 12, botellaHoy / 120) * 100) / 100
  check('Capacidad: lotes = el insumo que menos alcanza', cap.lotes === esperado && cap.piezas === Math.floor(esperado * 120), JSON.stringify(cap))
  r = await luis.post('/produccion', { receta_id: recetaHab.id, multiplicador: cap.lotes })
  check('Capacidad: producir el máximo calculado sí pasa', r.status === 201, JSON.stringify(r.body))
  const capDespues = capacidadReceta((await luis.get('/recetas')).body.find(x => x.id === recetaHab.id))
  check('Capacidad: después ya no alcanza para un lote completo', capDespues.lotes < 1, JSON.stringify(capDespues))
  check('Capacidad: receta sin insumos no calcula', capacidadReceta({ rendimiento: 10, receta_insumos: [] }) === null)
  check('Capacidad: fracciones de lote (¼ de tanque)', capacidadReceta({ rendimiento: 100, receta_insumos: [{ cantidad_requerida: 40, insumos: { stock_actual: 10 } }] }).lotes === 0.25)

  // ───────── Fase 3: lotes, caducidad, órdenes de planta e intermedios ─────────
  const { asignarFEFO, repartirDevolucion, estadoLote, hoyMX } = await import('../../src/utils/lotes.js')
  const fefo = asignarFEFO([
    { id: 'b', codigo: 'B', caduca_en: '2027-03-01', cantidad_disponible: 10 },
    { id: 'a', codigo: 'A', caduca_en: '2027-01-01', cantidad_disponible: 5 },
    { id: 'x', codigo: 'X', caduca_en: '2020-01-01', cantidad_disponible: 7 },
  ], 12, 25, '2026-12-06')
  check('F3: FEFO saca lo sin lote, luego lo que caduca antes, nunca lo caducado',
    JSON.stringify(fefo.asignacion.map(a => [a.lote_id, a.cantidad])) === '[[null,3],["a",5],["b",4]]' && fefo.caducadas === 7 && fefo.faltan === 0, JSON.stringify(fefo))
  check('F3: FEFO dice cuánto falta', asignarFEFO([], 5, 3).faltan === 2)
  check('F3: lo devuelto regresa a los últimos lotes cargados',
    JSON.stringify(repartirDevolucion([{ id: 1, cantidad: 3, orden: 0 }, { id: 2, cantidad: 5, orden: 1 }, { id: 3, cantidad: 4, orden: 2 }], 6)) === '[{"id":3,"devuelta":4},{"id":2,"devuelta":2},{"id":1,"devuelta":0}]')
  check('F3: estado del lote', estadoLote({ caduca_en: '2026-12-10' }, '2026-12-06') === 'por_caducar'
    && estadoLote({ caduca_en: '2026-12-05' }, '2026-12-06') === 'caducado' && estadoLote({ caduca_en: null }) === 'sin_caducidad')
  const enDias = n => new Date(Date.parse(hoyMX()) + n * 86400000).toISOString().slice(0, 10)

  // Catálogo de prueba de Aticama: chile → pasta (intermedio) → salsa
  r = await carlos.post('/insumos', { nombre: 'Chile F3', unidad_medida: 'kg', stock_actual: 100, stock_minimo: 0, costo_unitario: 20 })
  const chileF3 = r.body
  check('F3: insumo nuevo es materia prima por omisión', r.status === 201 && chileF3.categoria === 'materia_prima', JSON.stringify(r.body))
  r = await carlos.post('/insumos', { nombre: 'Pasta F3', unidad_medida: 'kg', stock_actual: 0, stock_minimo: 0, costo_unitario: 0, categoria: 'intermedio', vida_util_dias: 10 })
  const pastaF3 = r.body
  check('F3: insumo intermedio con vida útil', r.status === 201 && pastaF3.categoria === 'intermedio' && pastaF3.vida_util_dias === 10, JSON.stringify(r.body))
  r = await carlos.post('/productos', { marca_id: prodAticama.marca_id, nombre: 'Salsa F3', precio_venta: 50, stock_actual: 0, stock_minimo: 0, vida_util_dias: 12 })
  const salsaF3 = r.body
  check('F3: producto con vida útil', r.status === 201 && salsaF3.vida_util_dias === 12, JSON.stringify(r.body))

  r = await carlos.post('/recetas', { insumo_id: pastaF3.id, nombre: 'Pasta F3 (50 kg de chile)', rendimiento: 40, insumos_detalle: [{ insumo_id: chileF3.id, cantidad_requerida: 50 }] })
  check('F3: receta que produce un intermedio', r.status === 201 && r.body.insumo_id === pastaF3.id && !r.body.producto_id, JSON.stringify(r.body))
  const recetaPasta = r.body
  r = await carlos.post('/recetas', { insumo_id: pastaF3.id, nombre: 'circular', rendimiento: 1, insumos_detalle: [{ insumo_id: pastaF3.id, cantidad_requerida: 1 }] })
  check('F3: un intermedio no puede ser ingrediente de sí mismo', r.status === 400)
  check('F3: la receta debe producir algo', (await carlos.post('/recetas', { nombre: 'nada', rendimiento: 1, insumos_detalle: [{ insumo_id: chileF3.id, cantidad_requerida: 1 }] })).status === 400)
  r = await carlos.post('/recetas', { producto_id: salsaF3.id, nombre: 'Salsa F3', rendimiento: 100, insumos_detalle: [{ insumo_id: pastaF3.id, cantidad_requerida: 10 }] })
  const recetaSalsa = r.body
  check('F3: Carlos ve la receta del intermedio con su nombre', (await carlos.get('/recetas')).body.find(x => x.id === recetaPasta.id)?.intermedio?.nombre === 'Pasta F3')

  // Orden a planta
  r = await carlos.post('/produccion/ordenes', { receta_id: recetaPasta.id, multiplicador: 1, notas: 'tanque 1' })
  const ordenPasta = r.body
  check('F3: el dueño manda una orden a planta', r.status === 201 && ordenPasta.folio >= 1 && Number(ordenPasta.cantidad_esperada) === 40 && ordenPasta.faltantes.length === 0, JSON.stringify(r.body))
  check('F3: Planta no puede crear órdenes', (await planta.post('/produccion/ordenes', { receta_id: recetaPasta.id, multiplicador: 1 })).status === 403)
  r = await planta.get('/produccion/ordenes?estado=pendiente')
  const vistaPlanta = r.body?.find(o => o.id === ordenPasta.id)
  check('F3: Planta ve qué surtir sin ver la receta', r.status === 200 && vistaPlanta?.orden_insumos?.[0]?.insumos?.nombre === 'Chile F3'
    && Number(vistaPlanta.orden_insumos[0].cantidad) === 50 && !('receta_insumos' in vistaPlanta), JSON.stringify(vistaPlanta))
  check('F3: Litibú no ve órdenes de Aticama', !(await luis.get('/produccion/ordenes')).body?.some(o => o.id === ordenPasta.id))
  r = await planta.post(`/produccion/ordenes/${ordenPasta.id}/cerrar`, { cantidad_real: 38, notas: 'se quemó un poco' })
  const lotePasta = r.body?.lote
  check('F3: Planta cierra la orden y se crea el lote', r.status === 200 && /^ATI-\d{6}-\d{2}$/.test(lotePasta?.codigo ?? '') && Number(lotePasta.cantidad_disponible) === 38, JSON.stringify(r.body))
  check('F3: caducidad = fecha + vida útil del intermedio', lotePasta?.caduca_en === enDias(10), `${lotePasta?.caduca_en} vs ${enDias(10)}`)
  check('F3: Planta no ve costos al cerrar', r.body?.produccion && !('costo_total' in r.body.produccion))
  check('F3: no se cierra dos veces', (await planta.post(`/produccion/ordenes/${ordenPasta.id}/cerrar`, {})).status === 409)
  let insF3 = (await carlos.get('/insumos')).body
  check('F3: descuenta el chile y suma la pasta real', Number(insF3.find(i => i.id === chileF3.id).stock_actual) === 50 && Number(insF3.find(i => i.id === pastaF3.id).stock_actual) === 38)
  r = await carlos.get('/produccion')
  const prodPasta = r.body.find(p => p.orden_id === ordenPasta.id)
  check('F3: la producción guarda esperado contra real', Number(prodPasta?.cantidad_esperada) === 40 && Number(prodPasta.cantidad_producida) === 38 && prodPasta.ordenes_produccion?.folio === ordenPasta.folio, JSON.stringify(prodPasta))

  // Orden que no alcanza: se manda, pero no se puede cerrar
  r = await carlos.post('/produccion/ordenes', { receta_id: recetaPasta.id, multiplicador: 10 })
  const ordenGrande = r.body
  check('F3: la orden avisa si hoy no alcanza', r.status === 201 && ordenGrande.faltantes.length === 1 && /Chile F3/.test(ordenGrande.faltantes[0]), JSON.stringify(r.body))
  r = await planta.post(`/produccion/ordenes/${ordenGrande.id}/cerrar`, {})
  check('F3: sin insumos no se cierra y sigue pendiente', r.status === 400
    && (await carlos.get('/produccion/ordenes?estado=pendiente')).body.some(o => o.id === ordenGrande.id), JSON.stringify(r.body))
  check('F3: Planta no cancela órdenes', (await planta.post(`/produccion/ordenes/${ordenGrande.id}/cancelar`, {})).status === 403)
  r = await carlos.post(`/produccion/ordenes/${ordenGrande.id}/cancelar`, {})
  check('F3: el dueño cancela la orden', r.status === 200 && (await carlos.get('/produccion/ordenes?estado=cancelada')).body.some(o => o.id === ordenGrande.id))

  // El intermedio se consume de su lote al producir la salsa
  r = await carlos.post('/produccion', { receta_id: recetaSalsa.id, multiplicador: 2, cantidad_real: '' })
  const loteSalsa = r.body?.lote
  check('F3: producción directa crea el lote de la salsa', r.status === 201 && Number(r.body.cantidad_producida) === 200 && loteSalsa?.caduca_en === enDias(12), JSON.stringify(r.body))
  r = await carlos.get('/lotes?articulo=insumo')
  check('F3: la pasta salió de su lote', Number(r.body.find(l => l.id === lotePasta.id)?.cantidad_disponible) === 18, JSON.stringify(r.body?.map(l => [l.codigo, l.cantidad_disponible])))
  r = await carlos.get(`/lotes/${loteSalsa.id}/trazabilidad`)
  check('F3: trazabilidad hacia atrás: qué lote de pasta lleva la salsa', r.status === 200 && r.body.consumos.some(c => c.insumo === 'Pasta F3' && c.lote?.id === lotePasta.id && c.cantidad === 20), JSON.stringify(r.body?.consumos))
  r = await carlos.get(`/lotes/${lotePasta.id}/trazabilidad`)
  check('F3: trazabilidad hacia adelante: en qué salsa se usó la pasta', r.body?.usos?.some(u => u.lotes.some(l => l.id === loteSalsa.id) && u.cantidad === 20), JSON.stringify(r.body?.usos))
  check('F3: Planta no ve trazabilidad', (await planta.get(`/lotes/${loteSalsa.id}/trazabilidad`)).status === 403)
  check('F3: Litibú no ve lotes de Aticama', (await luis.get(`/lotes/${loteSalsa.id}/trazabilidad`)).status === 404
    && !(await luis.get('/lotes')).body.some(l => l.id === loteSalsa.id))
  const loteHab = (await luis.get('/lotes?articulo=producto')).body.find(l => l.producto_id === habanero.id)
  r = await conchita.get(`/lotes/${loteHab?.id}/trazabilidad`)
  check('F3: Administración ve con qué se hizo pero no cuánto (la fórmula es del dueño)', r.status === 200 && r.body.consumos.length > 0 && r.body.consumos.every(c => !('cantidad' in c)), JSON.stringify(r.body?.consumos))
  check('F3: el dueño sí ve las cantidades', (await luis.get(`/lotes/${loteHab?.id}/trazabilidad`)).body?.consumos?.every(c => c.cantidad > 0))

  // Alertas de caducidad (los dos lotes caducan en ≤ 15 días)
  r = await carlos.get('/alertas')
  check('F3: el dueño ve lotes por caducar (producto e intermedio)', r.body?.some(a => a.tipo === 'lote' && a.id === loteSalsa.id && a.dias === 12)
    && r.body.some(a => a.tipo === 'lote' && a.id === lotePasta.id), JSON.stringify(r.body?.filter(a => a.tipo === 'lote')))
  r = await juanluis.get('/alertas')
  check('F3: Operación ve el lote de producto, no el del intermedio', r.body?.some(a => a.id === loteSalsa.id) && !r.body.some(a => a.id === lotePasta.id))
  check('F3: Planta ve el lote del intermedio', (await planta.get('/alertas')).body?.some(a => a.id === lotePasta.id))

  // Camioneta por lote: primero el stock sin lote, luego el que caduca antes
  await carlos.put(`/productos/${salsaF3.id}`, { stock_actual: 210 })
  r = await juanluis.post('/entregas', { distribuidor_id: vendedorId1, ruta_id: ruta.id, detalles: [{ producto_id: salsaF3.id, cantidad_asignada: 150 }] })
  const ent3 = r.body
  check('F3: la carga sale primero sin lote y luego del lote', r.status === 201
    && JSON.stringify(ent3.lotes.map(l => [l.lote_id, l.cantidad])) === JSON.stringify([[null, 10], [loteSalsa.id, 140]]), JSON.stringify(r.body?.lotes))
  r = await juanluis.get('/lotes?articulo=producto')
  const loteEnRuta = r.body.find(l => l.id === loteSalsa.id)
  check('F3: el lote muestra lo que va en ruta', Number(loteEnRuta?.cantidad_disponible) === 60 && loteEnRuta.en_ruta === 140, JSON.stringify(loteEnRuta))
  r = await vendedor.get(`/entregas/${ent3.id}`)
  check('F3: el vendedor ve qué lotes lleva', r.body?.entrega_lotes?.some(l => l.lotes?.codigo === loteSalsa.codigo && Number(l.cantidad) === 140), JSON.stringify(r.body?.entrega_lotes))
  check('F3: no deja cargar más de lo que hay', (await juanluis.post('/entregas', { confirmar_otra_abierta: true, distribuidor_id: vendedorId1, ruta_id: ruta.id, detalles: [{ producto_id: salsaF3.id, cantidad_asignada: 61 }] })).status === 400)
  r = await vendedor.post(`/entregas/${ent3.id}/pedidos`, { pedido_id: crypto.randomUUID(), cliente_id: esperanza.id, forma_pago: 'contado', lineas: [{ producto_id: salsaF3.id, cantidad: 100 }] })
  const totalF3 = r.body?.total
  check('F3: se vende de la camioneta', r.status === 201, JSON.stringify(r.body))
  r = await juanluis.post(`/entregas/${ent3.id}/cerrar`, { devoluciones: [{ producto_id: salsaF3.id, cantidad_devuelta: 50 }], efectivo_por_empresa: { [ATICAMA]: totalF3 } })
  check('F3: se cierra la ruta', r.status === 200, JSON.stringify(r.body))
  r = await carlos.get('/lotes?articulo=producto')
  check('F3: lo devuelto regresa a su lote', Number(r.body.find(l => l.id === loteSalsa.id)?.cantidad_disponible) === 110)
  r = await carlos.get(`/lotes/${loteSalsa.id}/trazabilidad`)
  const traza = r.body
  check('F3: trazabilidad hacia adelante: camioneta y lo que regresó', traza?.camionetas?.[0]?.cantidad === 140 && traza.camionetas[0].devuelta === 50 && traza.camionetas[0].ruta === ruta.nombre, JSON.stringify(traza?.camionetas))
  check('F3: trazabilidad: clientes que compraron (posible, la camioneta también llevaba stock sin lote)',
    traza?.clientes?.some(c => c.id === esperanza.id && c.cantidad === 100 && c.seguro === false), JSON.stringify(traza?.clientes))

  // Baja de un lote
  check('F3: la baja pide motivo', (await carlos.post(`/lotes/${loteSalsa.id}/baja`, { cantidad: 5 })).status === 400)
  check('F3: no da de baja más de lo que hay', (await carlos.post(`/lotes/${loteSalsa.id}/baja`, { cantidad: 111, motivo: 'x' })).status === 400)
  check('F3: Operación no da de baja', (await juanluis.post(`/lotes/${loteSalsa.id}/baja`, { cantidad: 1, motivo: 'x' })).status === 403)
  const stockSalsaAntes = Number((await carlos.get('/productos')).body.find(p => p.id === salsaF3.id).stock_actual)
  r = await carlos.post(`/lotes/${loteSalsa.id}/baja`, { cantidad: 10, motivo: 'Envase golpeado' })
  check('F3: baja del lote descuenta lote y almacén', r.status === 200 && Number(r.body.cantidad_disponible) === 100
    && Number((await carlos.get('/productos')).body.find(p => p.id === salsaF3.id).stock_actual) === stockSalsaAntes - 10, JSON.stringify(r.body))
  check('F3: la baja queda en la trazabilidad', (await carlos.get(`/lotes/${loteSalsa.id}/trazabilidad`)).body?.bajas?.some(b => /Envase golpeado/.test(b.notas)))

  // ───────── Fase 4: compras, proveedores y cuentas por pagar ─────────
  const { cantidadSugerida, costoPromedio, sumarDias, mensajeOrdenCompra, enlaceWhatsApp } = await import('../../src/utils/compras.js')
  check('F4: sugerida sin presentación: hasta el doble del mínimo', cantidadSugerida({ stock_actual: 3, stock_minimo: 5 }) === 7)
  check('F4: sugerida descuenta lo que viene en camino', cantidadSugerida({ stock_actual: 3, stock_minimo: 5 }, 7) === 0)
  check('F4: sugerida redondea a bultos completos', cantidadSugerida({ stock_actual: 10, stock_minimo: 20, contenido_compra: 25 }) === 50)
  check('F4: costo promedio ponderado', costoPromedio(10, 50, 50, 62) === 60)
  check('F4: costo promedio sin existencia = precio de compra', costoPromedio(0, 50, 10, 70) === 70)
  check('F4: vencimiento = fecha + días de crédito', sumarDias('2026-12-20', 30) === '2027-01-19')
  const texto = mensajeOrdenCompra({ folio: 7, empresa: 'Litibú', proveedor: { contacto: 'Ramón' }, lineas: [{ nombre: 'Chile pachanga', cantidad: 1000, unidad: 'KG' }, { nombre: 'Sal', cantidad: 50, unidad: 'KG', presentacion_compra: 'Bulto de 25 kg', contenido_compra: 25 }] })
  check('F4: mensaje de WhatsApp con folio, cantidades y bultos, sin precios', /Pedido #7/.test(texto) && /Chile pachanga: 1,000 kg/.test(texto) && /2 × Bulto de 25 kg/.test(texto) && !/\$/.test(texto), texto)
  check('F4: enlace de WhatsApp con lada de México', enlaceWhatsApp('311 000 1122', 'hola') === 'https://wa.me/523110001122?text=hola')

  r = await carlos.get('/compras/proveedores')
  check('F4: Carlos ve los 3 proveedores de Aticama', r.status === 200 && r.body.length === 3 && r.body.every(p => p.empresa_id === ATICAMA), `${r.status} ${JSON.stringify(r.body)}`)
  r = await conchita.get('/compras/proveedores')
  const chilero = r.body?.find(p => p.nombre === 'Chilero Don Ramón')
  check('F4: Conchita ve los de Litibú, con el chilero a 30 días', r.status === 200 && r.body.length === 3 && chilero?.dias_credito === 30)
  check('F4: Planta no entra a compras', (await planta.get('/compras/proveedores')).status === 403)
  check('F4: Operación no entra a compras', (await juanluis.get('/compras/sugerida')).status === 403)
  check('F4: el vendedor no entra a compras', (await vendedor.get('/compras/ordenes')).status === 403)
  r = await carlos.post('/compras/proveedores', { nombre: 'Proveedor F4', contacto: 'Lalo', telefono: '311 000 1122', dias_credito: 10 })
  const provF4 = r.body
  check('F4: Carlos da de alta un proveedor', r.status === 201 && provF4.empresa_id === ATICAMA && provF4.telefono === '3110001122', JSON.stringify(r.body))
  check('F4: no repite el nombre del proveedor', (await carlos.post('/compras/proveedores', { nombre: 'proveedor f4' })).status === 400)
  check('F4: días de crédito de 0 a 180', (await carlos.post('/compras/proveedores', { nombre: 'Otro', dias_credito: 500 })).status === 400)
  check('F4: Conchita no edita proveedores de Aticama', (await conchita.put(`/compras/proveedores/${provF4.id}`, { dias_credito: 1 })).status === 404)

  r = await carlos.post('/insumos', { nombre: 'Chile F4', unidad_medida: 'KG', stock_actual: 10, stock_minimo: 20, costo_unitario: 50, proveedor_id: provF4.id, presentacion_compra: 'Costal de 25 kg', contenido_compra: 25 })
  const chileF4 = r.body
  check('F4: insumo con proveedor habitual y presentación de compra', r.status === 201 && chileF4.proveedor_id === provF4.id && Number(chileF4.contenido_compra) === 25, JSON.stringify(r.body))
  check('F4: el insumo no acepta un proveedor de otra empresa', (await carlos.post('/insumos', { nombre: 'Y', unidad_medida: 'KG', proveedor_id: chilero.id })).status === 400)

  r = await carlos.get('/compras/sugerida')
  let lineaF4 = r.body?.find(g => g.proveedor?.id === provF4.id)?.lineas.find(l => l.insumo_id === chileF4.id)
  check('F4: lista sugerida por proveedor, en costales completos', r.status === 200 && lineaF4?.cantidad === 50 && lineaF4.precio_unitario === 50, JSON.stringify(lineaF4))
  check('F4: la lista sugerida es solo de su empresa', r.body.every(g => g.empresa_id === ATICAMA))

  r = await carlos.post('/compras/ordenes', { proveedor_id: provF4.id, lineas: [{ insumo_id: chileF4.id, cantidad: 50, precio_unitario: 50 }], notas: 'Entregar en planta' })
  const ocF4 = r.body
  check('F4: la lista se vuelve orden de compra con folio', r.status === 201 && ocF4.folio === 1 && ocF4.estado === 'abierta' && ocF4.total === 2500, JSON.stringify(r.body))
  check('F4: la orden no acepta insumos de otra empresa', (await carlos.post('/compras/ordenes', { proveedor_id: provF4.id, lineas: [{ insumo_id: pasta.id, cantidad: 1 }] })).status === 400)
  check('F4: la orden necesita insumos', (await carlos.post('/compras/ordenes', { proveedor_id: provF4.id, lineas: [] })).status === 400)
  r = await carlos.get('/compras/sugerida')
  lineaF4 = r.body?.find(g => g.proveedor?.id === provF4.id)?.lineas.find(l => l.insumo_id === chileF4.id)
  check('F4: lo ya pedido no se vuelve a sugerir', lineaF4?.cantidad === 0 && lineaF4.en_camino === 50, JSON.stringify(lineaF4))
  check('F4: la orden se marca como enviada', !!(await carlos.post(`/compras/ordenes/${ocF4.id}/enviada`)).body?.enviada_en)
  check('F4: Conchita no ve las órdenes de Aticama', !(await conchita.get('/compras/ordenes')).body.some(o => o.id === ocF4.id))
  check('F4: órdenes pendientes', (await carlos.get('/compras/ordenes?estado=pendientes')).body?.some(o => o.id === ocF4.id))

  // Recepción contra la orden, en dos entregas
  const lineaOC = ocF4.orden_compra_lineas[0]
  const hoyF4 = hoyMX()
  const caducaF4 = sumarDias(hoyF4, 90)
  const recibir = (s, b) => s.post('/compras/recepciones', b)
  check('F4: a crédito pide días si el proveedor no da', (await recibir(carlos, { proveedor_id: provF4.id, forma_pago: 'credito', dias_credito: 0, lineas: [{ insumo_id: chileF4.id, cantidad: 1, precio_unitario: 1 }] })).status === 400)
  check('F4: no acepta fecha futura', (await recibir(carlos, { proveedor_id: provF4.id, forma_pago: 'contado', fecha: sumarDias(hoyF4, 2), lineas: [{ insumo_id: chileF4.id, cantidad: 1, precio_unitario: 1 }] })).status === 400)
  check('F4: la caducidad debe ser posterior', (await recibir(carlos, { proveedor_id: provF4.id, forma_pago: 'contado', lineas: [{ insumo_id: chileF4.id, cantidad: 1, precio_unitario: 1, caduca_en: hoyF4 }] })).status === 400)
  check('F4: pide el precio de lo recibido', (await recibir(carlos, { proveedor_id: provF4.id, forma_pago: 'contado', lineas: [{ insumo_id: chileF4.id, cantidad: 1 }] })).status === 400)
  r = await recibir(carlos, { proveedor_id: provF4.id, orden_id: ocF4.id, forma_pago: 'credito', factura: 'A-101', lineas: [{ insumo_id: chileF4.id, orden_linea_id: lineaOC.id, cantidad: 25, precio_unitario: 62, caduca_en: caducaF4 }] })
  const rec1 = r.body
  check('F4: recepción parcial contra la orden, a 10 días', r.status === 201 && rec1.estado_orden === 'parcial' && rec1.total === 1550 && rec1.vence_en === sumarDias(hoyF4, 10), JSON.stringify(r.body))
  check('F4: la recepción crea el lote con su caducidad', /^ATI-/.test(rec1.lineas?.[0]?.lote?.codigo ?? '') && rec1.lineas[0].lote.caduca_en === caducaF4, JSON.stringify(rec1.lineas))
  let chileAhora = (await carlos.get('/insumos')).body.find(i => i.id === chileF4.id)
  check('F4: sube el inventario y el costo promedio', Number(chileAhora.stock_actual) === 35 && Math.abs(Number(chileAhora.costo_unitario) - 58.5714) < 0.001, JSON.stringify(chileAhora))
  r = await recibir(carlos, { proveedor_id: provF4.id, orden_id: ocF4.id, forma_pago: 'contado', lineas: [{ insumo_id: chileF4.id, orden_linea_id: lineaOC.id, cantidad: 25, precio_unitario: 62 }] })
  check('F4: con lo que faltaba la orden queda recibida', r.status === 201 && r.body.estado_orden === 'recibida', JSON.stringify(r.body))
  check('F4: no se recibe contra una orden cerrada', (await recibir(carlos, { proveedor_id: provF4.id, orden_id: ocF4.id, forma_pago: 'contado', lineas: [{ insumo_id: chileF4.id, cantidad: 1, precio_unitario: 1 }] })).status === 409)
  r = await carlos.get(`/lotes/${rec1.lineas[0].lote.id}/trazabilidad`)
  check('F4: el lote comprado dice a quién se compró', r.status === 200 && r.body.compra?.proveedor === 'Proveedor F4' && r.body.compra.factura === 'A-101' && r.body.compra.precio_unitario === 62, JSON.stringify(r.body?.compra))
  const botellaAti = (await carlos.get('/insumos')).body.find(i => i.nombre === 'Botella PET 500ml')
  const envases = (await carlos.get('/compras/proveedores')).body.find(p => p.nombre === 'Envases del Pacífico')
  r = await recibir(carlos, { proveedor_id: envases.id, forma_pago: 'contado', lineas: [{ insumo_id: botellaAti.id, cantidad: 200, precio_unitario: 3.5 }] })
  check('F4: el empaque sin caducidad entra sin lote', r.status === 201 && r.body.lineas[0].lote === null, JSON.stringify(r.body))

  // Orden que no llegó
  r = await carlos.post('/compras/ordenes', { proveedor_id: envases.id, lineas: [{ insumo_id: botellaAti.id, cantidad: 100, precio_unitario: 3.5 }] })
  check('F4: se cancela una orden que no llegó', (await carlos.post(`/compras/ordenes/${r.body.id}/cancelar`)).body?.estado === 'cancelada')
  check('F4: no se cancela dos veces', (await carlos.post(`/compras/ordenes/${r.body.id}/cancelar`)).status === 409)

  // El chilero de Litibú: llega sin orden, a crédito, y se le va abonando
  const pachanga = (await conchita.get('/insumos')).body.find(i => i.nombre === 'Chile pachanga')
  r = await recibir(conchita, { proveedor_id: chilero.id, forma_pago: 'credito', factura: 'R-1', lineas: [{ insumo_id: pachanga.id, cantidad: 1000, precio_unitario: 12 }] })
  check('F4: Conchita recibe una tonelada del chilero sin orden, a 30 días', r.status === 201 && r.body.total === 12000 && r.body.vence_en === sumarDias(hoyF4, 30) && !!r.body.lineas[0].lote, JSON.stringify(r.body))
  check('F4: Carlos no recibe con el proveedor de Litibú', (await recibir(carlos, { proveedor_id: chilero.id, forma_pago: 'contado', lineas: [{ insumo_id: pachanga.id, cantidad: 1, precio_unitario: 1 }] })).status === 400)
  r = await recibir(conchita, { proveedor_id: chilero.id, forma_pago: 'credito', fecha: sumarDias(hoyF4, -40), factura: 'R-0', lineas: [{ insumo_id: pachanga.id, cantidad: 500, precio_unitario: 11 }] })
  check('F4: se puede capturar una nota atrasada', r.status === 201 && r.body.vence_en === sumarDias(hoyF4, -10))
  let chileroAhora = (await conchita.get('/compras/proveedores')).body.find(p => p.id === chilero.id)
  check('F4: saldo y vencido con el chilero', chileroAhora.saldo === 17500 && chileroAhora.vencido === 5500 && chileroAhora.vence_primero === sumarDias(hoyF4, -10), JSON.stringify(chileroAhora))
  r = await conchita.get('/alertas')
  check('F4: la campana avisa del pago vencido', r.body?.some(a => a.tipo === 'pago' && a.proveedor_id === chilero.id && a.vencido && a.monto === 5500), JSON.stringify(r.body?.filter(a => a.tipo === 'pago')))
  check('F4: Planta no ve pagos a proveedores', !(await planta.get('/alertas')).body.some(a => a.tipo === 'pago'))
  check('F4: no se paga más de lo que se debe', (await conchita.post('/compras/pagos', { proveedor_id: chilero.id, monto: 20000 })).status === 400)
  r = await conchita.post('/compras/pagos', { proveedor_id: chilero.id, monto: 6000, metodo: 'Transferencia', referencia: 'SPEI 123' })
  chileroAhora = (await conchita.get('/compras/proveedores')).body.find(p => p.id === chilero.id)
  check('F4: el pago se aplica a la compra más vieja', r.status === 201 && chileroAhora.saldo === 11500 && chileroAhora.vencido === 0, JSON.stringify(chileroAhora))
  check('F4: ya no hay alerta de pago vencido', !(await conchita.get('/alertas')).body.some(a => a.tipo === 'pago'))
  r = await conchita.get(`/compras/proveedores/${chilero.id}/estado`)
  check('F4: estado de cuenta del chilero', r.status === 200 && r.body.saldo === 11500 && r.body.movimientos.length === 3 && r.body.movimientos[0].saldo === 11500
    && r.body.compras.find(c => c.factura === 'R-0')?.resta === 0 && r.body.compras.find(c => c.factura === 'R-1')?.resta === 11500, JSON.stringify(r.body))
  check('F4: Carlos no ve la cuenta del chilero', (await carlos.get(`/compras/proveedores/${chilero.id}/estado`)).status === 404)
  check('F4: no se da de baja a quien se le debe', (await conchita.del(`/compras/proveedores/${chilero.id}`)).status === 400)
  r = await carlos.post('/compras/proveedores', { nombre: 'Proveedor de paso' })
  check('F4: baja lógica de proveedor', (await carlos.del(`/compras/proveedores/${r.body.id}`)).status === 200
    && !(await carlos.get('/compras/proveedores')).body.some(p => p.id === r.body.id))
  check('F4: recepciones de su empresa', (await carlos.get('/compras/recepciones')).body?.every(x => x.empresas?.nombre === 'Aticama'))

  // ───────── Fase 5: visitas, jornada, posventa y reportes ─────────
  const { procesarLectura, resumirJornada, ESTADO_INICIAL, distanciaM, duracion } = await import('../../src/utils/visitas.js')
  const tiendaF5 = { id: 'c1', latitud: 21.5, longitud: -104.9 }
  const otraF5 = { id: 'c2', latitud: 21.51, longitud: -104.9 }
  const tF5 = s => new Date(Date.parse('2026-12-07T15:00:00Z') + s * 1000).toISOString()
  const cercaF5 = s => ({ lat: 21.5002, lng: -104.9, precision: 15, momento: tF5(s) })   // ~22 m
  const medioF5 = s => ({ lat: 21.5009, lng: -104.9, precision: 15, momento: tF5(s) })   // ~100 m
  const lejosF5 = s => ({ lat: 21.505, lng: -104.9, precision: 15, momento: tF5(s) })    // ~556 m
  let estF5 = ESTADO_INICIAL, nF5 = 0, ev
  const pasoF5 = l => { const x = procesarLectura(estF5, l, [tiendaF5, otraF5], () => `v${++nF5}`); estF5 = x.estado; return x.eventos }
  check('F5: distancia en metros', Math.abs(distanciaM({ lat: 21.5, lng: -104.9 }, { lat: 21.5009, lng: -104.9 }) - 100) < 1)
  check('F5: pasar enfrente no es visita', pasoF5(cercaF5(0)).length === 0 && pasoF5(cercaF5(30)).length === 0 && pasoF5(lejosF5(40)).length === 0 && !estF5.abierta && !estF5.candidato)
  pasoF5(cercaF5(100))
  ev = pasoF5(cercaF5(170))
  check('F5: llegada tras un minuto, con la hora en que llegó', ev.length === 1 && ev[0].tipo === 'llegada' && ev[0].momento === tF5(100) && ev[0].cliente_id === 'c1', JSON.stringify(ev))
  check('F5: lectura imprecisa se ignora', pasoF5({ lat: 21.6, lng: -104.9, precision: 500, momento: tF5(200) }).length === 0 && !!estF5.abierta)
  check('F5: el GPS que brinca no cierra la visita', pasoF5(medioF5(300)).length === 0 && !!estF5.saliendo && pasoF5(cercaF5(310)).length === 0 && !estF5.saliendo)
  pasoF5(medioF5(400))
  ev = pasoF5(medioF5(440))
  check('F5: salida confirmada con la hora en que se empezó a alejar', ev.length === 1 && ev[0].tipo === 'salida' && ev[0].momento === tF5(400) && ev[0].id_local === 'v1' && !estF5.abierta, JSON.stringify(ev))
  pasoF5(cercaF5(1000)); pasoF5(cercaF5(1070))
  ev = pasoF5(cercaF5(2270))
  check('F5: con la app cerrada, la salida es la última vez que se le vio y empieza otra visita', ev.length === 1 && ev[0].momento === tF5(1070) && estF5.candidato?.desde === tF5(2270), JSON.stringify(ev))
  pasoF5(cercaF5(2340))
  ev = pasoF5(lejosF5(2350))
  check('F5: muy lejos sale de inmediato', ev.length === 1 && ev[0].tipo === 'salida' && ev[0].momento === tF5(2350))

  const rj = resumirJornada({
    visitas: [
      { cliente_id: 'a', llegada: '2026-12-07T15:00:00Z', salida: '2026-12-07T15:20:00Z' },
      { cliente_id: 'b', llegada: '2026-12-07T15:50:00Z', salida: '2026-12-07T16:00:00Z' },
      { cliente_id: 'x', llegada: '2026-12-08T01:30:00Z', salida: null },
    ],
    ventas: [{ cliente_id: 'a', momento: '2026-12-07T15:10:00Z', total: 100 }, { cliente_id: 'd', momento: '2026-12-07T17:00:00Z', total: 50 }],
    planeados: ['a', 'b', 'c'],
    horario: { inicio: '07:00', fin: '19:00' },
  })
  check('F5: jornada: tiempo en tiendas, muertos y fuera de horario', rj.minutos_en_tiendas === 30 && rj.minutos_promedio === 15 && rj.minutos_muertos === 600
    && rj.muertos[0].minutos === 30 && rj.fuera_de_horario === 1 && rj.inicio === '2026-12-07T15:00:00Z' && rj.fin === '2026-12-08T01:30:00Z', JSON.stringify(rj))
  check('F5: jornada: visitados contra planeados', rj.visitados === 4 && rj.visitados_de_ruta === 2 && rj.fuera_de_ruta === 2
    && JSON.stringify(rj.sin_visitar) === '["c"]' && rj.con_venta === 2 && rj.total_ventas === 150, JSON.stringify(rj))
  check('F5: duración legible', duracion(65) === '1 h 05 min' && duracion(12) === '12 min')

  // En la API
  await carlos.put(`/clientes/${esperanza.id}`, { nombre: 'Tienda La Esperanza', requiere_factura: false, compartido: true, latitud: 21.5, longitud: -104.9 })
  r = await juanluis.post('/entregas', { distribuidor_id: vendedorId1, ruta_id: ruta.id, detalles: [{ producto_id: prodAticama.id, cantidad_asignada: 10 }, { producto_id: habanero.id, cantidad_asignada: 10 }] })
  check('F5: se abre una entrega para la jornada', r.status === 201, JSON.stringify(r.body))
  const ent5 = r.body
  const idVisita = crypto.randomUUID()
  const llegadaF5 = new Date(Date.now() - 20 * 60000).toISOString()
  const eventoF5 = { entrega_id: ent5.id, tipo: 'llegada', id_local: idVisita, cliente_id: esperanza.id, momento: llegadaF5, lat: 21.5002, lng: -104.9, precision: 12 }
  r = await vendedor.post('/visitas/eventos', eventoF5)
  check('F5: el celular registra la llegada y su distancia al pin', r.status === 201 && Number(r.body.distancia_m) === 22 && r.body.vendedor_id === vendedorId1, JSON.stringify(r.body))
  const visitaF5 = r.body
  r = await vendedor.post('/visitas/eventos', eventoF5)
  check('F5: reenviar la llegada (sin señal) no la duplica', r.status === 200 && r.body.id === visitaF5.id)
  check('F5: otro vendedor no registra visitas en esta entrega', (await v2.post('/visitas/eventos', { ...eventoF5, id_local: crypto.randomUUID() })).status === 403)
  check('F5: Operación no registra visitas por el vendedor', (await juanluis.post('/visitas/eventos', { ...eventoF5, id_local: crypto.randomUUID() })).status === 403)
  check('F5: no acepta horas en el futuro', (await vendedor.post('/visitas/eventos', { ...eventoF5, id_local: crypto.randomUUID(), momento: new Date(Date.now() + 3600000).toISOString() })).status === 400)
  check('F5: no acepta salida sin llegada', (await vendedor.post('/visitas/eventos', { entrega_id: ent5.id, tipo: 'salida', id_local: crypto.randomUUID(), cliente_id: esperanza.id, momento: new Date().toISOString() })).status === 404)
  const salidaF5 = new Date(Date.parse(llegadaF5) + 15 * 60000).toISOString()
  r = await vendedor.post('/visitas/eventos', { entrega_id: ent5.id, tipo: 'salida', id_local: idVisita, cliente_id: esperanza.id, momento: salidaF5 })
  check('F5: registra la salida', r.status === 200 && Date.parse(r.body.salida) === Date.parse(salidaF5), JSON.stringify(r.body))
  r = await vendedor.post('/visitas/eventos', { entrega_id: ent5.id, tipo: 'salida', id_local: idVisita, cliente_id: esperanza.id, momento: new Date().toISOString() })
  check('F5: reenviar la salida no la cambia', r.status === 200 && Date.parse(r.body.salida) === Date.parse(salidaF5))
  const { data: visitasVend } = await vendedor.sb.from('visitas').select('id')
  const { data: visitasV2 } = await v2.sb.from('visitas').select('id')
  check('F5: el vendedor lee sus visitas; otro vendedor no', visitasVend?.some(v => v.id === visitaF5.id) && !visitasV2?.some(v => v.id === visitaF5.id))

  r = await vendedor.post(`/entregas/${ent5.id}/pedidos`, { pedido_id: crypto.randomUUID(), cliente_id: esperanza.id, forma_pago: 'contado', lineas: [{ producto_id: prodAticama.id, cantidad: 2 }, { producto_id: habanero.id, cantidad: 3 }] })
  check('F5: vende en la visita', r.status === 201, JSON.stringify(r.body))
  const pedDist = crypto.randomUUID()
  r = await vendedor.post(`/entregas/${ent5.id}/pedidos`, { pedido_id: pedDist, cliente_id: distribuidora.id, forma_pago: 'contado', lineas: [{ producto_id: prodAticama.id, cantidad: 1 }] })
  check('F5: venta a la distribuidora', r.status === 201, JSON.stringify(r.body))
  // La venta a la distribuidora fue hace 20 días
  const servicio = createClient(process.env.SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } })
  const hace20 = new Date(Date.now() - 20 * 86400000).toISOString()
  await servicio.from('ventas').update({ created_at: hace20, registrada_en: hace20 }).eq('pedido_id', pedDist)

  r = await juanluis.get('/visitas/jornadas')
  const jorF5 = r.body?.jornadas?.find(j => j.entrega_id === ent5.id)
  check('F5: Operación ve la jornada del vendedor', r.status === 200 && jorF5?.vendedor === 'Vendedor Ruta 1' && jorF5.visitas === 1 && jorF5.minutos_en_tiendas === 15
    && jorF5.con_venta === 1 && jorF5.detalle[0]?.vendio === true && jorF5.detalle[0].gps === true, JSON.stringify(jorF5))
  check('F5: jornada: clientes de la ruta sin visitar', jorF5?.sin_visitar.some(c => c.id === distribuidora.id && c.nombre === 'Distribuidora Costa') && !jorF5.sin_visitar.some(c => c.id === esperanza.id), JSON.stringify(jorF5?.sin_visitar))
  const totalJuanluis = jorF5?.total_ventas
  const jorCarlos = (await carlos.get('/visitas/jornadas')).body?.jornadas?.find(j => j.entrega_id === ent5.id)
  const jorLuis = (await luis.get('/visitas/jornadas')).body?.jornadas?.find(j => j.entrega_id === ent5.id)
  check('F5: en la jornada cada dueño ve solo el dinero de su empresa', jorCarlos && jorLuis && jorCarlos.total_ventas > 0 && jorLuis.total_ventas > 0
    && Math.abs(jorCarlos.total_ventas + jorLuis.total_ventas - totalJuanluis) < 0.01, `${jorCarlos?.total_ventas} + ${jorLuis?.total_ventas} = ${totalJuanluis}`)
  check('F5: jornada de otro día', (await juanluis.get('/visitas/jornadas?fecha=2020-01-01')).body?.jornadas?.length === 0)
  check('F5: el vendedor y planta no ven jornadas', (await vendedor.get('/visitas/jornadas')).status === 403 && (await planta.get('/visitas/jornadas')).status === 403)

  r = await juanluis.get('/visitas/sin-visitar?dias=1')
  check('F5: clientes sin visitar: no sale el visitado; sale el que nunca se ha visitado', r.status === 200 && !r.body.clientes.some(c => c.id === esperanza.id)
    && r.body.clientes.some(c => c.id === deCarlos.id && c.ultimo_contacto === null && c.rutas.includes(ruta.nombre)), JSON.stringify(r.body?.clientes?.slice(0, 3)))
  check('F5: sin visitar: primero los que nunca se han visitado', r.body.dias === 1 && r.body.clientes[0]?.dias === null && r.body.clientes.every((c, i, a) => i === 0 || c.dias === null || a[i - 1].dias === null || a[i - 1].dias >= c.dias))

  r = await carlos.get('/visitas/posventa?dias=15')
  const postDist = r.body?.clientes?.find(c => c.id === distribuidora.id)
  check('F5: posventa: la distribuidora compró hace 20 días', r.status === 200 && postDist?.dias === 20 && postDist.ultimo_pedido.some(t => t.includes(prodAticama.nombre)) && postDist.empresas.includes('Aticama'), JSON.stringify(postDist))
  check('F5: posventa: no sale quien compró hoy', !r.body?.clientes?.some(c => c.id === esperanza.id))
  check('F5: posventa: Luis no ve compras de Aticama', !(await luis.get('/visitas/posventa?dias=15')).body?.clientes?.some(c => c.id === distribuidora.id && c.empresas.includes('Aticama')))
  check('F5: posventa: el vendedor no tiene acceso', (await vendedor.get('/visitas/posventa')).status === 403)

  r = await carlos.get('/reportes')
  const repC = r.body
  check('F5: reportes de Carlos: solo Aticama', r.status === 200 && repC.totales.ventas > 0 && repC.por_producto.length > 0 && repC.por_producto.every(p => p.empresa === 'Aticama')
    && JSON.stringify(repC.empresas) === '["Aticama"]', JSON.stringify(repC?.por_producto?.slice(0, 3)))
  check('F5: reportes: por día, 30 días con ceros', repC.por_dia.length === 30 && Math.abs(repC.por_dia.reduce((s, d) => s + d.total, 0) - repC.totales.ventas) < 0.01)
  check('F5: reportes: mapa por cliente con piezas por producto', repC.mapa.some(p => p.cliente_id === esperanza.id && p.latitud === 21.5 && p.productos[prodAticama.id] > 0), JSON.stringify(repC.mapa))
  const rendVend = repC.por_vendedor.find(v => v.vendedor === 'Vendedor Ruta 1')
  check('F5: reportes: rendimiento del vendedor con visitas', rendVend?.visitas >= 1 && rendVend.visitas_con_venta >= 1 && rendVend.minutos_promedio === 15 && rendVend.total > 0, JSON.stringify(rendVend))
  check('F5: reportes: por ruta y municipio', repC.por_ruta.some(x => x.ruta === ruta.nombre && x.total > 0) && repC.por_municipio.length > 0)
  check('F5: reportes: merma aceptada y efectivo de los cortes', repC.merma.aceptada > 0 && repC.merma.por_producto.length > 0 && repC.efectivo.cortes >= 1 && repC.efectivo.esperado > 0, JSON.stringify({ merma: repC.merma, ef: repC.efectivo }))
  check('F5: reportes: cartera de Aticama', repC.cartera.saldo >= 0 && repC.cartera.mayores.every(m => m.empresa === 'Aticama'), JSON.stringify(repC.cartera))
  r = await luis.get('/reportes')
  check('F5: reportes de Luis: solo Litibú', r.status === 200 && r.body.por_producto.every(p => p.empresa === 'Litibú') && !r.body.mapa.some(p => p.productos[prodAticama.id]), JSON.stringify(r.body?.por_producto?.slice(0, 3)))
  r = await carlos.get('/reportes?desde=2020-01-31&hasta=2020-01-01')
  check('F5: reportes de un periodo sin ventas (fechas al revés se acomodan)', r.status === 200 && r.body.totales.ventas === 0 && r.body.por_dia.length === 31 && r.body.desde === '2020-01-01')
  check('F5: Operación y vendedor no ven reportes', (await juanluis.get('/reportes')).status === 403 && (await vendedor.get('/reportes')).status === 403)

  // ───────── Correcciones de la revisión ─────────
  // 1. Nadie escribe directo en ventas, entregas ni cortes; el crédito solo lo cambian dueño o administración
  let d1 = await vendedor.sb.from('ventas').insert([{ entrega_id: ent5.id, cliente_id: esperanza.id, producto_id: prodAticama.id, cantidad: 500, precio_unitario: 0.01, total: 5, forma_pago: 'credito' }]).select()
  check('Rev: el vendedor no mete ventas directo a la base', !!d1.error || !d1.data?.length, JSON.stringify(d1.data))
  d1 = await carlos.sb.from('entregas').update({ distribuidor_id: v2id }).eq('id', ent5.id).select('id')
  check('Rev: el dueño no cambia entregas directo', !!d1.error || !d1.data?.length, JSON.stringify(d1.data))
  d1 = await juanluis.sb.from('cortes_ruta').update({ diferencia: 0 }).neq('id', '00000000-0000-0000-0000-000000000000').select('id')
  check('Rev: Operación no cambia cortes directo', !!d1.error || !d1.data?.length, JSON.stringify(d1.data))
  d1 = await juanluis.sb.from('clientes').update({ dias_credito: 90, limite_credito: 999999 }).eq('id', distribuidora.id).select('dias_credito')
  check('Rev: Operación no da crédito directo en la base', !!d1.error || !d1.data?.length, JSON.stringify(d1.data))
  d1 = await juanluis.sb.from('clientes').update({ notas: 'Abre a las 8' }).eq('id', distribuidora.id).select('notas')
  check('Rev: Operación sí edita otros datos del cliente', !d1.error && d1.data?.[0]?.notas === 'Abre a las 8', d1.error?.message)
  d1 = await carlos.sb.from('clientes').update({ dias_credito: 15 }).eq('id', distribuidora.id).select('dias_credito')
  check('Rev: el dueño sí da crédito', !d1.error && d1.data?.[0]?.dias_credito === 15, d1.error?.message)

  // 2. Fechas en hora de México
  const cargoHoy = [{ total: 100, created_at: '2026-11-06T12:00:00Z', vence_en: '2026-12-06' }]
  check('Rev: a las 8 pm lo que vence hoy no está vencido', estadoDeCuenta(cargoHoy, [], new Date('2026-12-07T02:00:00Z')).vencido === 0)
  check('Rev: al día siguiente sí está vencido', estadoDeCuenta(cargoHoy, [], new Date('2026-12-07T07:00:00Z')).vencido === 100)
  r = await vendedor.post(`/entregas/${ent5.id}/pedidos`, { pedido_id: crypto.randomUUID(), cliente_id: esperanza.id, forma_pago: 'credito', lineas: [{ producto_id: prodAticama.id, cantidad: 1 }] })
  const diasEsperanza = (await carlos.get('/clientes')).body.find(c => c.id === esperanza.id).dias_credito
  check('Rev: la venta a crédito vence contando desde hoy en México', r.status === 201 && diasEsperanza > 0 && r.body.vence_en === sumarDias(hoyMX(), diasEsperanza), JSON.stringify(r.body))

  // 3. Existencias: sin repetidos, sin negativos y sin pisarse
  const stockRev = Number((await carlos.get('/productos')).body.find(p => p.id === prodAticama.id).stock_actual)
  r = await juanluis.post('/entregas', { confirmar_otra_abierta: true, distribuidor_id: vendedorId1, ruta_id: ruta.id, detalles: [{ producto_id: prodAticama.id, cantidad_asignada: 1 }, { producto_id: prodAticama.id, cantidad_asignada: 1 }] })
  check('Rev: no se carga dos veces el mismo producto', r.status === 400 && /repetido/.test(r.body.error), JSON.stringify(r.body))
  check('Rev: el almacén no se movió', Number((await carlos.get('/productos')).body.find(p => p.id === prodAticama.id).stock_actual) === stockRev)
  r = await juanluis.post('/entregas', { distribuidor_id: vendedorId1, ruta_id: ruta.id, detalles: [{ producto_id: prodAticama.id, cantidad_asignada: 4 }] })
  check('Rev: avisa si el vendedor tiene otra ruta sin cerrar', r.status === 409 && /sin cerrar/.test(r.body.error) && !!r.body.entrega_abierta, JSON.stringify(r.body))
  check('Rev: y no movió el almacén', Number((await carlos.get('/productos')).body.find(p => p.id === prodAticama.id).stock_actual) === stockRev)
  r = await juanluis.post('/entregas', { confirmar_otra_abierta: true, distribuidor_id: vendedorId1, ruta_id: ruta.id, detalles: [{ producto_id: prodAticama.id, cantidad_asignada: 4 }] })
  const entRev = r.body
  const dosPedidos = await Promise.all([1, 2].map(() => vendedor.post(`/entregas/${entRev.id}/pedidos`, { pedido_id: crypto.randomUUID(), cliente_id: esperanza.id, forma_pago: 'contado', lineas: [{ producto_id: prodAticama.id, cantidad: 3 }] })))
  const vendidoRev = Number((await vendedor.get(`/entregas/${entRev.id}`)).body.entrega_detalle[0].cantidad_vendida)
  check('Rev: dos ventas al mismo tiempo no venden más de lo que trae la camioneta', dosPedidos.filter(x => x.status === 201).length === 1 && vendidoRev === 3, JSON.stringify(dosPedidos.map(x => [x.status, x.body?.error])) + ` vendido ${vendidoRev}`)
  const pedidoDoble = { pedido_id: crypto.randomUUID(), cliente_id: esperanza.id, forma_pago: 'contado', lineas: [{ producto_id: prodAticama.id, cantidad: 1 }] }
  const reenvios = await Promise.all([1, 2].map(() => vendedor.post(`/entregas/${entRev.id}/pedidos`, pedidoDoble)))
  check('Rev: el mismo pedido enviado dos veces a la vez se guarda una sola vez', reenvios.some(x => x.status === 201) && reenvios.every(x => x.status === 201 || x.body?.duplicado)
    && Number((await vendedor.get(`/entregas/${entRev.id}`)).body.entrega_detalle[0].cantidad_vendida) === 4, JSON.stringify(reenvios.map(x => x.status)))
  await carlos.put(`/productos/${prodAticama.id}`, { stock_actual: stockRev - 4 + 7 })
  const { data: ajusteRev } = await carlos.sb.from('movimientos_inventario').select('tipo_movimiento, cantidad, notas').eq('entidad_id', prodAticama.id).eq('tipo_movimiento', 'AJUSTE')
  check('Rev: corregir la existencia a mano deja el ajuste', ajusteRev?.some(m => Number(m.cantidad) === 7), JSON.stringify(ajusteRev))

  // 5. Crédito dado sin señal: no se pierde, queda marcado
  await carlos.put(`/clientes/${esperanza.id}`, { limite_credito: 0.01 })
  const fiado = { cliente_id: esperanza.id, forma_pago: 'credito', lineas: [{ producto_id: prodAticama.id, cantidad: 1 }] }
  r = await vendedor.post(`/entregas/${ent5.id}/pedidos`, { ...fiado, pedido_id: crypto.randomUUID() })
  check('Rev: con señal, rebasar el límite detiene la venta', r.status === 400 && /límite/.test(r.body.error), JSON.stringify(r.body))
  const ayer = new Date(Date.now() - 86400000).toISOString()
  r = await vendedor.post(`/entregas/${ent5.id}/pedidos`, { ...fiado, pedido_id: crypto.randomUUID(), sin_senal: true, registrada_en: ayer })
  check('Rev: sin señal se guarda, marcada para revisar', r.status === 201 && /^Vendida sin señal: Rebasa/.test(r.body.credito_excepcion ?? ''), JSON.stringify(r.body))
  check('Rev: el vencimiento cuenta desde el día de la venta', r.body.vence_en === sumarDias(hoyMX(new Date(ayer)), Number(esperanza.dias_credito ?? 15)) || r.body.vence_en === sumarDias(hoyMX(new Date(ayer)), 15), r.body.vence_en)
  check('Rev: la oficina ve la marca en la entrega', (await juanluis.get(`/entregas/${ent5.id}`)).body.ventas?.some(v => /sin señal/.test(v.credito_excepcion ?? '')))
  await carlos.put(`/clientes/${esperanza.id}`, { limite_credito: 1000 })

  // 4. Todo o nada: cierre de ruta y producción
  const stockAntesCierre = Number((await carlos.get('/productos')).body.find(p => p.id === prodAticama.id).stock_actual)
  r = await vendedor.get(`/entregas/${ent5.id}`)
  const enCamioneta5 = r.body.entrega_detalle.filter(d => d.productos).map(d => ({ producto_id: d.productos.id, disp: Number(d.cantidad_asignada) - Number(d.cantidad_vendida) - Number(d.cantidad_devuelta) - Number(d.cantidad_merma) }))
  r = await juanluis.post(`/entregas/${ent5.id}/cerrar`, { devoluciones: enCamioneta5.map(d => ({ producto_id: d.producto_id, cantidad_devuelta: d.disp + 1 })), efectivo_entregado: 0 })
  check('Rev: un cierre con devolución inválida se rechaza', r.status === 400 && /Devolución inválida/.test(r.body.error), JSON.stringify(r.body))
  r = await vendedor.get(`/entregas/${ent5.id}`)
  check('Rev: y la ruta sigue en ruta, sin cambios', r.body.estado === 'EN_RUTA' && !r.body.cortes_ruta
    && Number((await carlos.get('/productos')).body.find(p => p.id === prodAticama.id).stock_actual) === stockAntesCierre, r.body.estado)
  const cierreDoble = { devoluciones: enCamioneta5.map(d => ({ producto_id: d.producto_id, cantidad_devuelta: d.disp })), efectivo_entregado: 0 }
  const dosCierres = await Promise.all([juanluis.post(`/entregas/${ent5.id}/cerrar`, cierreDoble), juanluis.post(`/entregas/${ent5.id}/cerrar`, cierreDoble)])
  const devAticama = enCamioneta5.find(d => d.producto_id === prodAticama.id)?.disp ?? 0
  check('Rev: dos cierres al mismo tiempo: uno entra y el otro se rechaza', dosCierres.filter(x => x.status === 200).length === 1 && dosCierres.some(x => x.status === 409 || x.status === 400), JSON.stringify(dosCierres.map(x => [x.status, x.body?.error])))
  check('Rev: la devolución regresa una sola vez al almacén', Number((await carlos.get('/productos')).body.find(p => p.id === prodAticama.id).stock_actual) === stockAntesCierre + devAticama)
  check('Rev: no se vende en una ruta cerrada', (await vendedor.post(`/entregas/${ent5.id}/pedidos`, { pedido_id: crypto.randomUUID(), cliente_id: esperanza.id, lineas: [{ producto_id: prodAticama.id, cantidad: 1 }] })).status === 400)

  const insRev = async () => { const l = (await carlos.get('/insumos')).body; return { chile: Number(l.find(i => i.id === chileF3.id).stock_actual), pasta: Number(l.find(i => i.id === pastaF3.id).stock_actual) } }
  if ((await insRev()).chile < 60) await carlos.put(`/insumos/${chileF3.id}`, { stock_actual: (await insRev()).chile + 100 })
  r = await carlos.post('/produccion/ordenes', { receta_id: recetaPasta.id, multiplicador: 1 })
  const ordenRev = r.body
  const antesRev = await insRev()
  const dosOrdenes = await Promise.all([planta.post(`/produccion/ordenes/${ordenRev.id}/cerrar`, {}), carlos.post(`/produccion/ordenes/${ordenRev.id}/cerrar`, {})])
  const despuesRev = await insRev()
  check('Rev: una orden cerrada por dos personas a la vez produce una sola vez', dosOrdenes.filter(x => x.status === 200).length === 1 && dosOrdenes.some(x => x.status === 409)
    && antesRev.chile - despuesRev.chile === 50 && despuesRev.pasta - antesRev.pasta === 40, JSON.stringify(dosOrdenes.map(x => [x.status, x.body?.error])) + ` ${JSON.stringify(antesRev)} → ${JSON.stringify(despuesRev)}`)

  // ───────── Bitácora ─────────
  r = await carlos.get('/empresas/bitacora')
  check('Bitácora: Carlos ve cambios con nombre de quien los hizo', r.status === 200 && r.body.some(b => b.tabla === 'insumos' && b.usuario === 'Carlos'), JSON.stringify(r.body?.slice(0, 2)))
  check('Bitácora: Carlos no ve cambios de recetas de Litibú', !r.body.some(b => b.tabla === 'recetas' && b.despues?.nombre?.startsWith('Habanero')))
  r = await luis.get('/empresas/bitacora?tabla=receta_insumos')
  check('Bitácora: Luis ve los cambios de su receta', r.status === 200 && r.body.length > 0)
  check('Bitácora: Administración no tiene acceso', (await conchita.get('/empresas/bitacora')).status === 403)
} catch (e) {
  fallas++
  console.error('ERROR INESPERADO:', e)
} finally {
  api.close()
  await local.cerrar()
}

console.log(`\n${total - fallas}/${total} pruebas pasaron`)
process.exit(fallas ? 1 : 0)
