# Fase 3 — Lotes, caducidad, órdenes de producción e intermedios

## Objetivo
Saber de qué producción salió cada pieza, cuándo caduca y a qué cliente llegó; que planta
produzca con órdenes sin ver la fórmula, y medir cuánto rinde realmente cada receta.

## Alcance
- **Lote automático** (`lotes`, migración `019`): cada producción crea su lote. Código
  `{3 letras de la empresa}-{AAMMDD}-{NN}` (ej. `ATI-261206-02`) y caducidad = fecha + `vida_util_dias`
  del producto o del insumo intermedio. Fechas en hora de México (`hoyMX`).
- **Stock sin lote**: lo que ya existía o se ajusta a mano es `stock_actual − Σ lotes`. Sale primero
  (es lo más viejo); después los lotes por caducidad, el más próximo primero (FEFO, `src/utils/lotes.js`).
  Lo caducado nunca sale.
- **Carga de camioneta**: al armar la entrega se muestra "Sale de: sin lote (144) · lote X (6, cad. …)";
  el servidor asigna igual (`entrega_lotes`). En el corte lo devuelto regresa a los últimos lotes cargados.
  El vendedor ve el código de los lotes que lleva.
- **Órdenes para planta** (`ordenes_produccion`, `orden_insumos`): el dueño manda la orden (receta ×
  número de lotes); planta ve solo lo que hay que surtir, nunca la receta ni costos, y la termina con
  "¿Cuánto salió?". El rendimiento (salió / esperado) queda por producción y por receta.
  El dueño también puede registrar directo "Ya se produjo".
- **Intermedios**: una receta puede producir un insumo (pasta de chile en tanque, 0.25 = un cuarto).
  El intermedio tiene su lote y caducidad y se consume por FEFO en otras recetas.
- **Tipo de insumo**: materia prima, empaque (envase, tapa, etiqueta, film, caja…) o intermedio.
- **Trazabilidad** (Lotes → Ver a dónde fue): cómo se hizo, consumos y lotes de intermedio usados
  (cantidades solo para el dueño: dejan ver la fórmula), camionetas, clientes que compraron
  ("posible" si la camioneta llevaba más de un lote de ese producto) y bajas.
- **Baja de lote** (dueño / administración) con motivo; queda en movimientos y trazabilidad.
- **Alertas**: la campana avisa "Lote X caduca en N días" (15 días antes) y caducados con existencia.

## Quién ve qué
| | Dueño | Administración | Operación | Planta | Vendedor |
|---|---|---|---|---|---|
| Lotes | ✓ | ✓ | ✓ | ✓ | solo los que lleva |
| Trazabilidad | ✓ con cantidades | ✓ sin cantidades | — | — | — |
| Mandar / cancelar orden | ✓ | — | — | — | — |
| Terminar orden | ✓ | — | — | ✓ | — |

## Pendiente
- Vida útil real de cada producto (hoy 180 días de ejemplo).
- Lotes de materia prima comprada: llegan con la recepción de compras (Fase 4).
