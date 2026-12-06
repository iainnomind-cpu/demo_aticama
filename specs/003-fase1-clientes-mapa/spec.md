# Fase 1 — Clientes y mapa

## Objetivo
Tener la cartera de clientes ubicada en un mapa, organizada por rutas con vendedor asignado,
y que el vendedor pueda dar de alta clientes en campo.

## Alcance
- Clientes: contacto, WhatsApp, municipio, latitud/longitud, foto de fachada, origen, notas.
  `telefono_normalizado` (últimos 10 dígitos) para detectar duplicados.
- Alta rápida en 3 pasos desde el celular: datos, ubicación GPS, foto (comprimida en el navegador,
  bucket privado `fachadas`, servida con URL firmada).
- Detección de duplicados por teléfono y por cercanía (< 50 m). Si el duplicado es privado de la otra
  empresa, se avisa sin mostrar sus datos.
- Rutas con vendedor, frecuencia, día de visita, municipios y color. Asignar/quitar clientes desde el mapa.
- Mapa: Google Maps (`VITE_GOOGLE_MAPS_API_KEY`); sin llave, mapa SVG de respaldo con zoom y arrastre.
- Importación desde la plantilla de Excel con vista previa: lee coordenadas de links largos de Google Maps,
  marca duplicados (en el archivo y contra el sistema), crea rutas y busca al vendedor por nombre.
- El vendedor ve los clientes que registró, los de sus rutas y los de sus entregas abiertas; solo edita los suyos.

## Decisiones del cliente
- Stock mínimo de insumos en kilos.
- Clientes de Puerto Vallarta y Guadalajara van en ruta propia.

## Pendiente (datos reales del Excel del cliente)
- Links cortos (`share.google`, `maps.app.goo.gl`) no traen coordenadas: resolverlos o geocodificar la dirección.
- Unificar municipios (27 formas escritas), revisar duplicados probables y el origen de 11 clientes sin origen.
- Insumos: separar la presentación de compra (bulto de 10 kg) de la unidad base.

## Migraciones
`016_fase1_clientes_mapa.sql`, `017_datos_demo_ubicaciones.sql`.
