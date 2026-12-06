# Fase 2 — Venta en ruta, crédito y corte por empresa

## Objetivo
Que el vendedor venda, cobre y reporte merma desde el celular aunque no tenga señal,
con precios de mayoreo configurables por empresa, crédito controlado y un corte que
separa el dinero de Aticama y el de Litibú.

## Alcance
- **Pedido**: varias líneas, un cliente, contado o crédito. El precio lo calcula el servidor
  (`src/utils/precios.js`, compartido con el celular); se ignora el precio que manda el celular.
  Orden: precio de distribuidor → mayoreo fijo del producto (si el pedido llega a sus cajas mínimas)
  → esquema de la empresa (% sobre menudeo) → menudeo. Las cajas se cuentan sobre todo el pedido, por empresa.
- **Esquema de mayoreo** por empresa (`escalas_mayoreo`): "desde N cajas, X % menos". Lo editan dueño y
  administración desde Productos → Mayoreo. A más cajas el descuento no puede bajar.
- **Sin señal**: ventas, cobros e incidencias se guardan en el celular (`cola_envios_v1`) con llave única
  (`pedido_id`, `id_local`) y se envían solos al volver la señal; reenviar no duplica. La entrega y el
  perfil quedan guardados para abrir la app sin red; el service worker guarda solo la aplicación.
- **Crédito** en las dos empresas: `dias_credito` (0 = solo contado) y `limite_credito` por cliente.
  No se vende a crédito con saldo vencido ni pasando el límite. Solo dueño o administración lo autorizan.
  Sucursales con `cliente_padre_id`.
  También se carga desde el Excel: columnas opcionales "Días de crédito" y "Límite de crédito"
  (acepta "contado", "30 días", "$5,000", "sin límite"). Si el cliente ya existe (mismo teléfono) solo se
  le actualiza el crédito; el privado de la otra empresa no se toca. Si importa Operación, se ignoran.
- **Cobranza**: abonos en ruta o en oficina; pagan primero lo más viejo. Página Cobranza con saldos,
  estado de cuenta y faltantes de vendedores (pagado / perdonado por dueño o administración).
- **Incidencias**: dañado o caducado, en camioneta o recogido en tienda, con foto (bucket `incidencias`).
  En el corte se aceptan o rechazan; sin foto se propone rechazar.
- **Corte por empresa**: contado + cobros = lo que debe entregar cada empresa. Faltante de efectivo,
  producto no devuelto y merma de camioneta rechazada quedan en `cargos_vendedor`.
  Solo cierra quien pertenece a todas las empresas que lleva la camioneta (Operación).
- Menú lateral responsivo para celular.

## Decisiones del cliente
- Crédito en Aticama y en Litibú.
- El mayoreo se configura desde el sistema, por empresa.

## Pendiente
- Esquema real de mayoreo de Carlos (hoy hay uno de ejemplo: 10 cajas → 10 %).
- Días y límite de crédito reales por cliente.

## Migraciones
`018_fase2_ventas_credito.sql`.
