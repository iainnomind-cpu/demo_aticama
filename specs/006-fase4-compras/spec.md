# Fase 4 — Compras, proveedores y cuentas por pagar

## Objetivo
Dejar de hacer compras de pánico y de meter mercancía editando la existencia a mano:
saber qué comprar, pedirlo al proveedor, registrar lo que realmente llegó y cuánto se le debe
a cada proveedor (el chilero).

## Alcance
- **Proveedores** (`proveedores`, migración `020`): privados de cada empresa, con contacto,
  WhatsApp y días de crédito (0 = contado). Baja lógica; no se da de baja a quien se le debe.
- **Insumo**: proveedor habitual y presentación de compra ("Bulto de 25 kg" = 25 kg).
- **Lista sugerida** (Compras → Por comprar): insumos en su mínimo, agrupados por proveedor.
  Sugiere llegar al doble del mínimo, en presentaciones completas, descontando lo que ya viene
  en órdenes abiertas (`src/utils/compras.js`). Un clic la vuelve orden de compra.
- **Orden de compra** (`ordenes_compra`, `orden_compra_lineas`): folio por empresa; se manda por
  WhatsApp con un mensaje sin precios. Estados: por llegar, llegó una parte, recibida, cancelada.
  Si llegó una parte se puede cerrar con lo recibido.
- **Recepción** (`recepciones`, `recepcion_lineas`): contra una orden o directa (el chilero llega
  con la mercancía). Por renglón: cantidad, precio y caducidad opcional. Al guardar:
  sube la existencia, se crea el lote (materia prima e intermedios; el empaque solo si trae caducidad),
  se actualiza el **costo promedio ponderado** (así el costo de las recetas queda al día) y queda el
  movimiento de entrada. Fecha atrasada permitida, futura no.
- **Cuentas por pagar**: una recepción a crédito vence a fecha + días (los del proveedor o los que se
  capturen). Los pagos (`pagos_proveedor`) se aplican a la nota más vieja. Proveedores muestra lo que se
  debe, lo vencido, notas por pagar y movimientos con saldo.
- **Alertas**: la campana avisa pagos que vencen en 7 días o ya vencidos (dueño y administración).
- **Trazabilidad**: el lote de materia prima dice a qué proveedor se compró, nota, quién recibió y precio.

## Quién ve qué
| | Dueño | Administración | Operación | Planta | Vendedor |
|---|---|---|---|---|---|
| Compras y proveedores | ✓ | ✓ | — | — | — |
| Pagos por vencer en la campana | ✓ | ✓ | — | — | — |

Responsables: Carlos en Aticama y Conchita en Litibú.

## Pendiente del cliente
- Proveedores reales con sus días de crédito (hoy hay 3 de ejemplo por empresa).
- Presentación de compra real de cada insumo.
- Saldo que hoy se le debe al chilero, para capturarlo como nota inicial.
- Si planta debe poder registrar lo que llega (hoy solo dueño y administración).
