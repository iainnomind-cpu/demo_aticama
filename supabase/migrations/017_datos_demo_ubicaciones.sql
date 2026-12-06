-- ============================================================
-- DATOS DEMO: ubicaciones aproximadas de los clientes de prueba
-- y datos de las rutas demo, para ver el mapa con pines.
-- Ejecutar DESPUÉS de 016. Solo afecta a clientes/rutas demo.
-- ============================================================

begin;

update clientes c set latitud = u.lat, longitud = u.lng, municipio = u.municipio
from (values
  ('Marisquería El Farol',        21.5068, -104.8952, 'Tepic'),
  ('Taquería Los Compadres',      21.4431, -104.9003, 'Xalisco'),
  ('Restaurant El Rincón Marino', 21.5124, -104.8711, 'Tepic'),
  ('Mariscos La Playa',           21.5398, -105.2851, 'San Blas'),
  ('Cocina Don Chava',            21.2361, -104.9006, 'Compostela'),
  ('Pescadería y Mariscos Lety',  21.5021, -104.8889, 'Tepic'),
  ('Sabor a Mar Restaurant',      23.2329, -106.4222, 'Mazatlán'),
  ('Cenaduría La Güera',          21.5187, -104.8790, 'Tepic'),
  ('Hotel Boutique Nayar',        20.6998, -105.2949, 'Bahía de Banderas'),
  ('Mariscos El Camarón Gigante', 21.2620, -104.8853, 'Compostela'),
  ('Lonchería Doña Cuca',         21.4987, -104.8967, 'Tepic'),
  ('Camaronería El Pacífico',     21.4945, -104.8801, 'Tepic'),
  ('Abarrotes Doña Juanita',      21.8111, -105.2081, 'Santiago Ixcuintla'),
  ('Mini súper El Cuernito',      21.5409, -105.2862, 'San Blas')
) as u(nombre, lat, lng, municipio)
where c.nombre = u.nombre and c.latitud is null;

update rutas r set color = u.color, frecuencia = u.frecuencia, dia_visita = u.dia, municipios = u.municipios
from (values
  ('Ruta Tepic Centro',          '#0d9488', 'Semanal',      'Lunes',     'Tepic, Xalisco'),
  ('Ruta Tepic Norte',           '#2563eb', 'Semanal',      'Martes',    'Tepic'),
  ('Ruta San Blas – Compostela', '#d97706', 'Cada 15 días', 'Miércoles', 'San Blas, Compostela'),
  ('Ruta Nuevo Vallarta',        '#db2777', 'Cada 15 días', 'Jueves',    'Bahía de Banderas')
) as u(nombre, color, frecuencia, dia, municipios)
where r.nombre = u.nombre;

commit;
