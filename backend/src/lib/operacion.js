import supabase from '../config/supabaseClient.js'

// Operaciones todo-o-nada (función aplicar_operacion de la base).
// El controlador valida y arma la lista de cambios; la base los aplica en
// una sola transacción. Los ajustes de existencia son relativos y las
// restricciones de la base impiden quedar en negativo, aunque dos personas
// muevan el mismo producto al mismo tiempo.

export class ErrorOperacion extends Error {
  constructor(mensaje, status = 400) {
    super(mensaje)
    this.status = status
  }
}

/** Alta de una o varias filas. Conviene mandar el id ya generado para referenciarlo. */
export const insertar = (tabla, filas) => ({ op: 'insertar', tabla, filas })

/** columna = columna + delta (negativo para descontar) */
export const ajustar = (tabla, columna, id, delta) => ({ op: 'ajustar', tabla, columna, id, delta: Number(delta) })

/**
 * Cambia una fila. Si se da `donde`, solo cambia si la fila sigue así
 * (p. ej. { estado: 'EN_RUTA' }); si no cambió nada, se cancela todo con `mensaje`.
 */
export const actualizar = (tabla, id, cambios, { donde, mensaje, exigir = true } = {}) =>
  ({ op: 'actualizar', tabla, id, cambios, donde, mensaje, exigir })

function traducir(error) {
  const m = error?.message ?? 'No se pudo guardar'
  if (m.startsWith('CONFLICTO: ')) return new ErrorOperacion(m.slice(11).replace(/^./, c => c.toUpperCase()), 409)
  if (/stock_actual_check/.test(m)) return new ErrorOperacion('No alcanza la existencia: otro movimiento la acaba de usar. Revisa y vuelve a intentar.', 409)
  if (/cantidad_disponible_check/.test(m)) return new ErrorOperacion('No alcanza el lote: otro movimiento lo acaba de usar. Revisa y vuelve a intentar.', 409)
  if (/entrega_detalle_no_excede/.test(m)) return new ErrorOperacion('Ya no hay suficiente producto en la camioneta.', 409)
  if (/entrega_lotes_no_excede/.test(m)) return new ErrorOperacion('La devolución no cuadra con lo que se cargó.', 409)
  if (/duplicate key|unique/i.test(m)) return new ErrorOperacion('Ya estaba registrado.', 409)
  return new ErrorOperacion(m, 400)
}

/** Aplica la lista de cambios. Devuelve las filas insertadas: [{ tabla, fila }]. */
export async function aplicar(ops) {
  const { data, error } = await supabase.rpc('aplicar_operacion', { p_ops: ops })
  if (error) throw traducir(error)
  return data ?? []
}

/** Primera fila insertada de una tabla */
export const insertada = (resultado, tabla) => resultado.find(r => r.tabla === tabla)?.fila ?? null

/** Responde el error de una operación (o lo vuelve a lanzar si es otro) */
export function responderError(res, e) {
  if (e instanceof ErrorOperacion) return res.status(e.status).json({ error: e.message })
  throw e
}

/**
 * Cambio de existencia hecho a mano desde el catálogo: deja el movimiento de
 * ajuste para que se sepa quién y cuánto (lo producido, comprado y vendido ya deja el suyo).
 */
export async function registrarAjusteManual({ entidad_tipo, entidad_id, antes, despues, usuario_id }) {
  const delta = Math.round((Number(despues) - Number(antes)) * 10000) / 10000
  if (!delta) return
  await supabase.from('movimientos_inventario').insert([{
    tipo_movimiento: 'AJUSTE', entidad_tipo, entidad_id, cantidad: delta, usuario_id,
    notas: `Ajuste manual: de ${Number(antes)} a ${Number(despues)}`,
  }])
}
