// Lectura de la plantilla de Excel de Innomind (hojas "Clientes" y "Rutas").
// Recibe las funciones de read-excel-file para poder usarse en el navegador
// y en las pruebas de Node con la misma lógica.

// Encabezados de la plantilla (se comparan sin acentos, asteriscos ni signos)
const COLUMNAS_CLIENTES = [
  ['base de origen', 'origen'], ['nombre del negocio', 'nombre'], ['nombre de contacto', 'nombre_contacto'],
  ['telefono', 'telefono'], ['whatsapp', 'whatsapp'], ['direccion', 'direccion'], ['municipio', 'municipio'],
  ['ubicacion', 'ubicacion'], ['ruta', 'ruta'], ['requiere factura', 'requiere_factura'], ['rfc', 'rfc'],
  ['razon social', 'razon_social'], ['notas', 'notas'],
  // Opcionales: si el archivo las trae, el dueño carga el crédito de una vez
  ['dias de credito', 'dias_credito'], ['limite de credito', 'limite_credito'],
]
const COLUMNAS_RUTAS = [
  ['nombre de la ruta', 'nombre'], ['municipios', 'municipios'], ['frecuencia', 'frecuencia'],
  ['dia de visita', 'dia_visita'], ['distribuidor', 'vendedor'], ['vendedor', 'vendedor'],
]

const normal = v => String(v ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[*¿?]/g, '').trim()

// Convierte una hoja en objetos usando la fila de encabezados (la busca, no asume la posición)
function filasDeHoja(filas, columnas, encabezadoClave) {
  const iEnc = filas.findIndex(f => f.some(c => normal(c).startsWith(encabezadoClave)))
  if (iEnc < 0) return null
  const indices = filas[iEnc].map(c => columnas.find(([k]) => normal(c).startsWith(k))?.[1] ?? null)
  return filas.slice(iEnc + 1)
    .map((f, i) => {
      const o = { fila: iEnc + i + 2 }
      indices.forEach((campo, j) => {
        if (campo && f[j] != null && String(f[j]).trim() !== '' && o[campo] == null) o[campo] = String(f[j]).trim()
      })
      return o
    })
    .filter(o => Object.keys(o).length > 1)
}

// La fila de ejemplo de la plantilla no se importa
const esEjemploCliente = c => c.nombre === 'Abarrotes Lupita' && c.nombre_contacto === 'Guadalupe Ramírez'
const esEjemploRuta = r => r.nombre === 'Ruta Norte' && r.vendedor === 'Luis Hernández'

export async function leerPlantilla(archivo, readXlsxFile, readSheetNames) {
  const hojas = await readSheetNames(archivo)
  const hojaClientes = hojas.find(h => normal(h) === 'clientes')
  const hojaRutas = hojas.find(h => normal(h) === 'rutas')
  if (!hojaClientes && !hojaRutas) throw new Error('El archivo no tiene hojas "Clientes" ni "Rutas". Usa la plantilla de Innomind.')

  const clientes = hojaClientes ? filasDeHoja(await readXlsxFile(archivo, { sheet: hojaClientes }), COLUMNAS_CLIENTES, 'nombre del negocio') : []
  const rutas = hojaRutas ? filasDeHoja(await readXlsxFile(archivo, { sheet: hojaRutas }), COLUMNAS_RUTAS, 'nombre de la ruta') : []
  if (clientes === null || rutas === null) throw new Error('No se encontró la fila de encabezados. Usa la plantilla sin cambiar los títulos.')

  const datos = { clientes: clientes.filter(c => !esEjemploCliente(c)), rutas: rutas.filter(r => !esEjemploRuta(r)) }
  if (!datos.clientes.length && !datos.rutas.length) throw new Error('La plantilla no tiene filas para importar.')
  return datos
}
