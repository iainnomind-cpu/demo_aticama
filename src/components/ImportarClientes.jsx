import { useState } from 'react'
import readXlsxFile, { readSheetNames } from 'read-excel-file'
import { api } from '../services/apiClient'
import { useAuth } from '../contexts/AuthContext'
import { leerPlantilla } from '../utils/plantillaExcel'

export default function ImportarClientes({ onCerrar, onImportado }) {
  const { perfil, empresaActiva, tieneRol } = useAuth()
  const puedeCredito = tieneRol('dueno', 'administracion')
  const unaEmpresa = (perfil?.empresas?.length ?? 0) === 1 || !!empresaActiva
  const [archivo, setArchivo] = useState(null) // { rutas, clientes, nombre }
  const [revision, setRevision] = useState(null)
  const [compartido, setCompartido] = useState(true)
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState(null)
  const [resultado, setResultado] = useState(null)

  async function leer(e) {
    const f = e.target.files?.[0]
    if (!f) return
    setOcupado(true); setError(null); setRevision(null)
    try {
      const datos = { nombre: f.name, ...(await leerPlantilla(f, readXlsxFile, readSheetNames)) }
      setArchivo(datos)
      setRevision(await api.post('/clientes/importar?prueba=1', { rutas: datos.rutas, clientes: datos.clientes }))
    } catch (err) { setError(err.message) }
    finally { setOcupado(false); e.target.value = '' }
  }

  async function importar() {
    setOcupado(true); setError(null)
    try {
      const r = await api.post('/clientes/importar', { rutas: archivo.rutas, clientes: archivo.clientes, compartido: compartido || !unaEmpresa })
      setResultado(r.resumen)
    } catch (err) { setError(err.message) }
    finally { setOcupado(false) }
  }

  const res = revision?.resumen

  return (
    <div className="fixed inset-0 z-40 bg-black/30 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="imp-titulo">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
          <div>
            <h2 id="imp-titulo" className="font-semibold text-gray-900">Importar clientes y rutas</h2>
            <p className="text-xs text-gray-400">Plantilla de Excel de Innomind · hojas "Clientes" y "Rutas"</p>
          </div>
          <button onClick={onCerrar} className="btn-icon" aria-label="Cerrar">✕</button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {error && <p className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</p>}

          {resultado ? (
            <div className="text-center py-10">
              <p className="text-lg font-semibold text-gray-900">Importación terminada</p>
              <p className="text-sm text-gray-500 mt-2">
                {resultado.clientes_creados} clientes y {resultado.rutas_nuevas} rutas nuevas.
                {resultado.creditos_actualizados > 0 && ` Crédito actualizado a ${resultado.creditos_actualizados} clientes que ya existían.`}
                {resultado.sin_ubicacion > 0 && ` ${resultado.sin_ubicacion} quedaron sin ubicación: fíjala desde el Mapa.`}
              </p>
            </div>
          ) : (
            <>
              {!res && (
                <p className="text-xs text-gray-500">
                  Opcional: agrega a la hoja "Clientes" las columnas <b>Días de crédito</b> (0 o "contado" = solo contado, máximo 120)
                  y <b>Límite de crédito</b> (vacío = sin tope).
                  {puedeCredito ? ' Si el cliente ya existe (mismo teléfono), solo se le actualiza el crédito.' : ' Solo el dueño o administración pueden cargarlas.'}
                </p>
              )}
              <label className="flex items-center justify-center gap-2 border-2 border-dashed border-gray-200 rounded-xl py-6 cursor-pointer hover:border-teal-400 text-sm text-gray-500">
                {ocupado && !revision ? 'Leyendo archivo…' : archivo ? `${archivo.nombre} · elegir otro archivo` : 'Elige el archivo de Excel (.xlsx)'}
                <input type="file" accept=".xlsx" className="sr-only" onChange={leer} />
              </label>

              {res && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <Dato valor={res.clientes_validos} texto="clientes se importarán" color="text-teal-700" />
                    <Dato valor={res.clientes_duplicados} texto="duplicados (se omiten)" color="text-amber-700" />
                    <Dato valor={res.clientes_con_error} texto="con errores (se omiten)" color="text-red-600" />
                    <Dato valor={res.rutas_nuevas} texto="rutas nuevas" color="text-gray-800" />
                  </div>
                  {res.creditos_actualizar > 0 && (
                    <p className="text-sm text-sky-800 bg-sky-50 rounded-lg px-3 py-2">
                      A {res.creditos_actualizar} clientes que ya existen se les actualizará el crédito.
                    </p>
                  )}

                  {revision.rutas.length > 0 && (
                    <Tabla titulo="Rutas" filas={revision.rutas.map(r => ({
                      fila: r.fila, nombre: r.nombre, detalle: [r.vendedor && `Vendedor: ${r.vendedor}`, r.frecuencia, r.dia_visita].filter(Boolean).join(' · '),
                      estado: r.errores.length ? 'error' : r.existe ? 'existe' : 'nuevo', notas: [...r.errores, ...r.avisos],
                    }))} />
                  )}
                  <Tabla titulo="Clientes" filas={revision.clientes.map(c => ({
                    fila: c.fila, nombre: c.datos.nombre || '(sin nombre)',
                    detalle: [c.datos.telefono, c.datos.municipio, c.ruta, textoCredito(c.credito)].filter(Boolean).join(' · '),
                    estado: c.errores.length ? 'error' : c.actualizar ? 'credito' : c.duplicado ? 'duplicado' : 'nuevo',
                    notas: [...c.errores, ...(c.duplicado ? [c.duplicado] : []), ...c.avisos],
                  }))} />
                </>
              )}
            </>
          )}
        </div>

        <div className="px-6 py-4 border-t border-gray-100 flex items-center gap-3">
          {!resultado && res && unaEmpresa && (
            <label className="flex items-center gap-2 text-sm text-gray-600 mr-auto">
              <input type="checkbox" className="accent-teal-600" checked={compartido} onChange={e => setCompartido(e.target.checked)} />
              Compartidos con ambas empresas
            </label>
          )}
          <button onClick={resultado ? onImportado : onCerrar}
            className={`btn-secondary ${!res || resultado || !unaEmpresa ? 'ml-auto' : ''}`}>
            {resultado ? 'Listo' : 'Cancelar'}
          </button>
          {!resultado && res && (
            <button onClick={importar} disabled={ocupado || (!res.clientes_validos && !res.rutas_nuevas && !res.creditos_actualizar)} className="btn-primary">
              {ocupado ? 'Importando…' : res.clientes_validos || !res.creditos_actualizar ? `Importar ${res.clientes_validos} clientes` : `Actualizar ${res.creditos_actualizar} créditos`}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function textoCredito(c) {
  if (!c) return null
  const dias = c.dias_credito === undefined ? null : c.dias_credito > 0 ? `Crédito ${c.dias_credito} días` : 'Solo contado'
  const limite = c.limite_credito === undefined ? null : c.limite_credito === null ? 'sin tope' : `hasta $${Number(c.limite_credito).toLocaleString('es-MX')}`
  return [dias, limite].filter(Boolean).join(', ')
}

function Dato({ valor, texto, color }) {
  return (
    <div className="bg-gray-50 rounded-xl px-4 py-3">
      <p className={`text-2xl font-bold ${color}`}>{valor}</p>
      <p className="text-xs text-gray-500">{texto}</p>
    </div>
  )
}

const ESTADOS = {
  nuevo: ['Se importa', 'bg-teal-50 text-teal-700'],
  existe: ['Ya existe', 'bg-gray-100 text-gray-600'],
  duplicado: ['Duplicado', 'bg-amber-50 text-amber-700'],
  credito: ['Actualiza crédito', 'bg-sky-50 text-sky-700'],
  error: ['Error', 'bg-red-50 text-red-600'],
}

function Tabla({ titulo, filas }) {
  return (
    <div>
      <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">{titulo} ({filas.length})</p>
      <div className="border border-gray-100 rounded-xl overflow-hidden max-h-72 overflow-y-auto">
        <table className="min-w-full text-sm">
          <tbody className="divide-y divide-gray-50">
            {filas.map(f => (
              <tr key={f.fila} className="align-top">
                <td className="px-3 py-2 text-xs text-gray-400 w-12">#{f.fila}</td>
                <td className="px-3 py-2">
                  <p className="font-medium text-gray-800">{f.nombre}</p>
                  {f.detalle && <p className="text-xs text-gray-400">{f.detalle}</p>}
                  {f.notas.map(n => <p key={n} className="text-xs text-gray-500">· {n}</p>)}
                </td>
                <td className="px-3 py-2 text-right">
                  <span className={`inline-block text-xs font-medium px-2 py-0.5 rounded ${ESTADOS[f.estado][1]}`}>{ESTADOS[f.estado][0]}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
