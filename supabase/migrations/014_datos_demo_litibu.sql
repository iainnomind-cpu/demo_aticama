-- ============================================================
-- DATOS DEMO - Litibú (segunda empresa)
-- Ejecutar en el SQL Editor de Supabase DESPUÉS de 012 y 013
-- Sirve para mostrar la separación "juntos pero no revueltos".
-- Las recetas son ficticias. NO correr en producción con datos reales.
-- ============================================================

begin;

-- Marcas reales de cada empresa
insert into marcas (nombre, empresa_id)
select 'Aticama', id from empresas where clave = 'ATICAMA'
on conflict (empresa_id, nombre) do nothing;

insert into marcas (nombre, empresa_id)
select 'Litibú', id from empresas where clave = 'LITIBU'
on conflict (empresa_id, nombre) do nothing;

-- Insumos de Litibú
insert into insumos (empresa_id, nombre, unidad_medida, stock_actual, stock_minimo, costo_unitario)
select e.id, i.nombre, i.unidad, i.stock, i.minimo, i.costo
from empresas e,
  (values
    ('Pasta de chile (pachanga)', 'KG', 180.0, 60, 38.00),
    ('Vinagre de caña',           'LT',  90.0, 30, 22.00),
    ('Colorante verde',           'KG',   0.8,  1, 260.00),
    ('Sal refinada',              'KG',  40.0, 10,  9.00),
    ('Botella 180 ml',            'PZA', 900, 300,  2.90),
    ('Botella 50 ml',             'PZA', 400, 200,  1.80),
    ('Especiero 90 g',            'PZA', 150, 100,  3.40),
    ('Playo para cajas',          'ROL',   1,   2, 110.00)
  ) as i(nombre, unidad, stock, minimo, costo)
where e.clave = 'LITIBU'
  and not exists (select 1 from insumos x where x.empresa_id = e.id and x.nombre = i.nombre);

-- Productos de Litibú
insert into productos (marca_id, nombre, presentacion, piezas_por_caja, codigo_barras, precio_venta, stock_actual, stock_minimo)
select m.id, p.nombre, p.presentacion, p.caja, p.codigo, p.precio, p.stock, p.minimo
from marcas m
join empresas e on e.id = m.empresa_id and e.clave = 'LITIBU',
  (values
    ('Salsa picante roja',  '180 ml', 24, '7502000000011', 28.00, 240, 48),
    ('Salsa picante verde', '180 ml', 24, '7502000000028', 28.00,  36, 48),
    ('Salsa picante roja',  '50 ml',  48, '7502000000035', 12.00, 300, 96),
    ('Salsa negra',         '180 ml', 24, '7502000000042', 32.00,  60, 24),
    ('Especiero',           '90 g',   12, '7502000000059', 45.00,  40, 12)
  ) as p(nombre, presentacion, caja, codigo, precio, stock, minimo)
where m.nombre = 'Litibú'
on conflict (codigo_barras) do nothing;

-- Precio de mayoreo desde 10 cajas y de distribuidor
insert into producto_precios (producto_id, tipo, precio, cajas_minimas)
select p.id, 'mayoreo', round(p.precio_venta * 0.9, 2), 10
from productos p join empresas e on e.id = p.empresa_id and e.clave = 'LITIBU'
on conflict (producto_id, tipo) do nothing;

insert into producto_precios (producto_id, tipo, precio, cajas_minimas)
select p.id, 'distribuidor', round(p.precio_venta * 0.8, 2), 0
from productos p join empresas e on e.id = p.empresa_id and e.clave = 'LITIBU'
on conflict (producto_id, tipo) do nothing;

-- Receta ficticia por lote (1/4 de tanque)
insert into recetas (producto_id, nombre, descripcion, rendimiento)
select p.id, 'Salsa roja 180 ml — 1/4 de tanque', 'Receta demo (ficticia)', 400
from productos p
where p.codigo_barras = '7502000000011'
  and not exists (select 1 from recetas r where r.producto_id = p.id);

insert into receta_insumos (receta_id, insumo_id, cantidad_requerida)
select r.id, i.id, x.cantidad
from recetas r
join productos p on p.id = r.producto_id and p.codigo_barras = '7502000000011'
join (values
  ('Pasta de chile (pachanga)', 40.0),
  ('Vinagre de caña',           25.0),
  ('Sal refinada',               2.5),
  ('Botella 180 ml',           400.0)
) as x(nombre, cantidad) on true
join insumos i on i.nombre = x.nombre and i.empresa_id = r.empresa_id
where not exists (select 1 from receta_insumos ri where ri.receta_id = r.id);

-- Un par de clientes compartidos (los visita el mismo vendedor con ambas marcas)
insert into clientes (nombre, direccion, telefono, requiere_factura, empresa_id)
select c.nombre, c.direccion, c.telefono, false, null
from (values
  ('Abarrotes Doña Juanita', 'Calle Hidalgo 45, Santiago Ixcuintla', '323 111 2233'),
  ('Mini súper El Cuernito', 'Av. Juárez 210, San Blas',             '323 444 5566')
) as c(nombre, direccion, telefono)
where not exists (select 1 from clientes x where x.nombre = c.nombre);

commit;
