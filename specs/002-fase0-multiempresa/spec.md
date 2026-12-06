# Fase 0 — Multiempresa, roles y bitácora

## Objetivo
Un solo sistema para dos empresas, **Aticama** (dueño Carlos) y **Litibú** (dueños Luis y Miguel).
Comparten rutas, clientes y vendedores; recetas, insumos, producción y compras son privados de cada una.

## Alcance
- Tabla `empresas` (ATICAMA, LITIBU) y `perfil_empresas` (un usuario puede pertenecer a ambas).
- `empresa_id` en insumos, productos, marcas, recetas, producción, ventas; se hereda por trigger.
- Clientes con `empresa_id` nulo = compartidos entre las dos empresas.
- Roles: `dueno`, `administracion`, `operacion`, `produccion`, `vendedor`.
  Migración de roles viejos: admin→dueno, compras→administracion, ventas→operacion, cocina→produccion, distribuidor→vendedor.
- Roles compartidos (operación, vendedor) pueden estar en ambas empresas; los privados solo en la propia.
- Productos: presentación, piezas por caja y precios de mayoreo/distribuidor (`producto_precios`, con cajas mínimas).
- Bitácora automática por trigger en tablas clave; el dueño ve la de su empresa.
- Alta, edición y baja de usuarios (RPC `asignar_usuario`); la baja bloquea la sesión al instante.
- Selector de empresa activa en el frontend (header `X-Empresa-Id`).

## Permisos (resumen)
| Módulo | Dueño | Administración | Operación | Producción | Vendedor |
|---|---|---|---|---|---|
| Insumos | CRUD | CRUD | — | lectura sin costos | — |
| Recetas | CRUD | — | — | — | — |
| Producción | registra, ve costos | — | — | historial sin costos | — |
| Productos/precios | CRUD | CRUD | lectura | lectura | lectura ambas marcas |
| Clientes / Rutas / Entregas | todo | lectura | CRUD, corte | — | sus entregas y ventas |
| Usuarios / Bitácora | sí | — | — | — | — |

## Migraciones
`012_fase0_multiempresa.sql`, `013_bitacora.sql`, `014_datos_demo_litibu.sql`, `015_perfiles_visibles_operacion.sql`.

## Verificación
`npm run test:db` (RLS) y `npm run test:api` (punta a punta, todos los roles).
