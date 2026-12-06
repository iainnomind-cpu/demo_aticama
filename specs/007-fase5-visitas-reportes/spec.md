# Fase 5 — Visitas, jornada del vendedor y reportes

## Objetivo
Saber qué hace cada vendedor en la calle (a qué tiendas fue, cuánto tiempo, cuánto tiempo
muerto, a quién no visitó) y darle a cada socio sus números: qué se vende, dónde, qué ruta
y qué vendedor rinden, cuánta merma hay, quién debe y cuánto efectivo entregaron.

## Alcance
- **Visitas automáticas** (`visitas`, migración `021`): con la app abierta en una entrega en ruta,
  el celular del vendedor sigue el GPS (`src/utils/visitas.js`, `src/components/entrega/VisitasRuta.jsx`).
  - Llegada: a 50 m o menos del pin de un cliente de la ruta durante 1 minuto (pasar enfrente no cuenta).
    La hora es la de la primera lectura cerca.
  - Salida: más de 80 m durante 30 s, o más de 240 m de golpe. Si la app estuvo cerrada más de 15 min,
    la salida es la última vez que se le vio cerca.
  - Lecturas con precisión peor a 100 m se ignoran.
  - Solo se guardan llegada y salida (no el recorrido). Sin señal, van a la cola del celular y la salida
    nunca se adelanta a su llegada. Reenviar no duplica (`id_local`).
  - El servidor valida que la entrega sea del vendedor, que la hora no sea futura y calcula la distancia al pin.
  - Aviso en la entrega: "En *tienda* desde las HH:MM", o "Activa la ubicación".
  - El resumen de la entrega lista las visitas con su duración y si hubo venta.
- **Jornada** (Visitas → Jornadas): por día y por camioneta: inicio y fin, clientes de la ruta visitados
  contra planeados, visitas con venta, tiempo en tiendas, tiempo muerto entre tiendas, eventos fuera de horario
  (horario por empresa, por omisión 07:00 a 19:00) y clientes fuera de ruta. Una venta sin visita registrada
  cuenta como visitado ("venta sin GPS"). Cada socio ve solo el dinero de su empresa.
- **Clientes sin visitar** (Visitas → Sin visitar): sin visita ni venta en 15, 30, 60 o 90 días, o nunca;
  con su ruta, vendedor y botones de llamar y WhatsApp.
- **Posventa** (Visitas → Posventa): clientes cuya última compra fue hace N días o más (últimos 6 meses),
  con lo que llevaron, para llamarles o mandarles WhatsApp.
- **Reportes** (`/reportes`), por periodo (7, 30, 90 días, este mes u otro), solo de las empresas del usuario:
  - Ventas, piezas, ticket promedio, contado y crédito; ventas por día, producto y municipio.
  - Mapa "qué se vende dónde": una burbuja por tienda, tamaño según piezas, color del producto que más se lleva;
    o un solo producto.
  - Rendimiento por vendedor y por ruta: vendido, salidas, visitas, visitas con venta, tiempo por visita y venta por visita.
  - Merma aceptada (con evidencia) y la cargada al vendedor, por producto y como % de las ventas.
  - Cartera al día: saldo, vencido y clientes que más deben.
  - Efectivo de los cortes del periodo (debían entregar, entregaron, diferencia) y faltantes pendientes por vendedor.

## Quién ve qué
| | Dueño | Administración | Operación | Planta | Vendedor |
|---|---|---|---|---|---|
| Registrar visitas (su entrega) | — | — | — | — | ✓ |
| Jornadas, sin visitar, posventa | ✓ | ✓ | ✓ | — | — |
| Reportes | ✓ (su empresa) | ✓ (su empresa) | — | — | — |

Operación ve las jornadas de las dos empresas (rutas y vendedores son compartidos).

## Límites conocidos
- La detección funciona con la app abierta en la entrega. Con la pantalla apagada el navegador deja de leer
  el GPS; esas visitas se ven como "venta sin GPS" o no aparecen.
- Clientes sin pin no generan visitas (el aviso lo indica).

## Pendiente del cliente
- Horario de trabajo real de cada empresa (hoy 07:00 a 19:00).
- Si 50 m sirve para las tiendas del centro, donde están pegadas.
- Cada cuántos días un cliente se considera "sin visitar" y cuándo llamar de posventa.
- Texto de los mensajes de WhatsApp de posventa.
