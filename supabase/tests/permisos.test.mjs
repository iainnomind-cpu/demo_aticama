// Uso: npm run test:db
// Prueba las migraciones en un Postgres local (PGlite) con un "auth" mínimo
// que imita a Supabase, y verifica la matriz de permisos.
import { PGlite } from '@electric-sql/pglite'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const MIG = process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations')
const db = new PGlite()

await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function auth.role() returns text language sql stable as
    $$ select case when auth.uid() is null then 'anon' else 'authenticated' end $$;
  grant usage on schema auth to authenticated, anon, service_role;
  grant usage on schema public to authenticated, anon, service_role;
`)

const files = ['001_perfiles.sql', '001e_fix_recursion_perfiles.sql', '001f_fix_grants.sql',
  '002_insumos.sql', '003_productos.sql', '004_recetas.sql', '005_produccion.sql', '006_clientes.sql',
  '007_rutas_entregas.sql', '008_reparacion_maestra.sql', '009_fix_foreign_keys.sql',
  '010_fix_productos_columns.sql', '011_datos_demo.sql',
  // usuarios previos a la migración, con roles viejos
  '__usuarios_viejos__',
  '012_fase0_multiempresa.sql', '013_bitacora.sql', '014_datos_demo_litibu.sql',
  '015_perfiles_visibles_operacion.sql', '016_fase1_clientes_mapa.sql', '017_datos_demo_ubicaciones.sql']

const U = {
  admin: '00000000-0000-0000-0000-00000000000a',
  dist: '00000000-0000-0000-0000-00000000000b',
  luis: '00000000-0000-0000-0000-000000000001',
  conchita: '00000000-0000-0000-0000-000000000002',
  juanluis: '00000000-0000-0000-0000-000000000003',
  planta: '00000000-0000-0000-0000-000000000004',
  nuevo: '00000000-0000-0000-0000-000000000005',
}

for (const f of files) {
  if (f === '__usuarios_viejos__') {
    await db.exec(`
      insert into auth.users values ('${U.admin}','carlos@x','{"nombre":"Carlos","rol":"admin"}');
      insert into auth.users values ('${U.dist}','vendedor@x','{"nombre":"Vendedor","rol":"distribuidor"}');
      insert into auth.users values ('${U.planta}','planta@x','{"nombre":"Planta","rol":"cocina"}');
      grant all on all tables in schema public to authenticated, service_role;
    `)
    continue
  }
  const sql = fs.readFileSync(path.join(MIG, f), 'utf8').replace(/^﻿/, '').replace(/notify pgrst[^;]*;/gi, '')
  try { await db.exec(sql) } catch (e) { console.error(`FALLÓ ${f}:`, e.message); process.exit(1) }
  console.log('ok', f)
}

// Usuarios nuevos (se dan de alta después de la migración)
await db.exec(`
  insert into auth.users values ('${U.luis}','luis@x','{"nombre":"Luis","rol":"dueno"}');
  insert into auth.users values ('${U.conchita}','conchita@x','{"nombre":"Conchita","rol":"administracion"}');
  insert into auth.users values ('${U.juanluis}','juanluis@x','{"nombre":"Juan Luis","rol":"operacion"}');
  insert into auth.users values ('${U.nuevo}','nuevo@x','{"nombre":"Nuevo"}');
  insert into perfil_empresas select '${U.luis}', id from empresas where clave='LITIBU';
  insert into perfil_empresas select '${U.conchita}', id from empresas where clave='LITIBU';
  insert into perfil_empresas select '${U.juanluis}', id from empresas;
`)

async function como(uid, sql, params = []) {
  await db.exec('begin')
  try {
    await db.exec(`set local role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true);`)
    const r = await db.query(sql, params)
    await db.exec('commit')
    return r.rows
  } catch (e) {
    await db.exec('rollback')
    throw e
  }
}
async function falla(uid, sql) {
  try { await como(uid, sql); return null } catch (e) { return e.message }
}

let fallas = 0
function check(nombre, cond, extra = '') {
  console.log(`${cond ? 'PASA ' : 'FALLA'}  ${nombre} ${extra}`)
  if (!cond) fallas++
}
const n = async (uid, sql) => Number((await como(uid, sql))[0].n)

// Roles migrados
const roles = (await db.query(`select nombre, rol from perfiles order by nombre`)).rows
check('roles viejos convertidos', roles.find(r => r.nombre === 'Carlos').rol === 'dueno'
  && roles.find(r => r.nombre === 'Vendedor').rol === 'vendedor'
  && roles.find(r => r.nombre === 'Planta').rol === 'produccion', JSON.stringify(roles))
check('vendedor existente quedó en ambas empresas',
  Number((await db.query(`select count(*) n from perfil_empresas where perfil_id='${U.dist}'`)).rows[0].n) === 2)
check('la segunda empresa se llama Litibú',
  (await db.query(`select nombre from empresas where clave='LITIBU'`)).rows[0]?.nombre === 'Litibú')

// Recetas
check('Carlos ve solo recetas de Aticama', await n(U.admin, 'select count(*) n from recetas') === 2)
check('Luis ve solo recetas de Litibú', await n(U.luis, 'select count(*) n from recetas') === 1)
check('Conchita (administración) no ve recetas', await n(U.conchita, 'select count(*) n from recetas') === 0)
check('Juan Luis (operación) no ve recetas', await n(U.juanluis, 'select count(*) n from recetas') === 0)
check('Planta no ve recetas', await n(U.planta, 'select count(*) n from recetas') === 0)
check('Carlos no ve receta_insumos de Litibú',
  await n(U.admin, `select count(*) n from receta_insumos ri join empresas e on e.id = ri.empresa_id where e.clave='LITIBU'`) === 0)

// Insumos
check('Carlos ve 24 insumos (Aticama)', await n(U.admin, 'select count(*) n from insumos') === 24)
check('Conchita ve 8 insumos (Litibú)', await n(U.conchita, 'select count(*) n from insumos') === 8)
check('Vendedor no ve insumos', await n(U.dist, 'select count(*) n from insumos') === 0)
check('Planta ve insumos de Aticama', await n(U.planta, 'select count(*) n from insumos') === 24)
check('Carlos no puede crear insumo en Litibú', !!await falla(U.admin,
  `insert into insumos (empresa_id, nombre, unidad_medida) select id, 'x', 'KG' from empresas where clave='LITIBU'`))
check('Planta no puede editar insumos', await n(U.planta,
  `with u as (update insumos set stock_actual = 0 returning 1) select count(*) n from u`) === 0)

// Productos
check('Vendedor ve productos de ambas empresas', await n(U.dist,
  'select count(distinct empresa_id) n from productos') === 2)
check('Carlos no puede mover un producto a una marca de Litibú', !!await falla(U.admin,
  `update productos set marca_id = (select id from marcas where nombre='Litibú') where codigo_barras='7501234560010'`))
const prodLitibu = (await db.query(`select id from productos where codigo_barras='7502000000011'`)).rows[0].id
check('Carlos no puede crear receta para producto de Litibú (con el ID directo)', !!await falla(U.admin,
  `insert into recetas (producto_id, nombre) values ('${prodLitibu}', 'robo')`))
check('Carlos no puede leer un producto de Litibú aunque sepa su ID', await n(U.admin,
  `select count(*) n from productos where id = '${prodLitibu}'`) === 0)
check('Luis no puede usar un insumo de Aticama en su receta', !!await falla(U.luis,
  `insert into receta_insumos (receta_id, insumo_id, cantidad_requerida)
   select (select id from recetas limit 1), (select id from insumos where nombre='Ajo pelado'), 1`))

// Clientes
check('Carlos ve sus 12 clientes + 2 compartidos', await n(U.admin, 'select count(*) n from clientes') === 14)
check('Conchita ve solo los 2 compartidos', await n(U.conchita, 'select count(*) n from clientes') === 2)
check('Juan Luis ve todos (14)', await n(U.juanluis, 'select count(*) n from clientes') === 14)
check('Vendedor sin entrega abierta no ve clientes', await n(U.dist, 'select count(*) n from clientes') === 0)

// Entrega con productos de ambas marcas y venta mixta
const ruta = (await db.query(`select id from rutas limit 1`)).rows[0].id
const entrega = (await como(U.juanluis, `insert into entregas (distribuidor_id, ruta_id, estado, abierta_por)
  values ('${U.dist}', '${ruta}', 'EN_RUTA', '${U.juanluis}') returning id`))[0].id
const cliente = (await db.query(`select cliente_id from ruta_clientes where ruta_id = $1 limit 1`, [ruta])).rows[0].cliente_id
check('Vendedor con entrega abierta ve clientes de su ruta', await n(U.dist, 'select count(*) n from clientes') > 0)
await como(U.dist, `insert into ventas (entrega_id, cliente_id, producto_id, cantidad, precio_unitario, total)
  values ('${entrega}', '${cliente}', (select id from productos where codigo_barras='7501234560010'), 2, 65, 130),
         ('${entrega}', '${cliente}', (select id from productos where codigo_barras='7502000000011'), 3, 28, 84)`)
check('Carlos ve solo la línea Aticama de la venta', await n(U.admin, 'select count(*) n from ventas') === 1)
check('Luis ve solo la línea Litibú de la venta', await n(U.luis, 'select count(*) n from ventas') === 1)
check('Juan Luis ve ambas líneas', await n(U.juanluis, 'select count(*) n from ventas') === 2)
check('Vendedor ve ambas líneas de su venta', await n(U.dist, 'select count(*) n from ventas') === 2)
check('Otro vendedor no puede vender en entrega ajena', !!await falla(U.planta,
  `insert into ventas (entrega_id, cliente_id, producto_id, cantidad, precio_unitario, total)
   values ('${entrega}', '${cliente}', (select id from productos where codigo_barras='7501234560010'), 1, 1, 1)`))

// Usuarios
const errVendDueno = await falla(U.admin, `select asignar_usuario('${U.dist}', 'Vendedor', 'dueno',
  array(select id from empresas where clave='ATICAMA'), true)`)
check('Carlos no puede hacer dueño a un vendedor compartido', !!errVendDueno, errVendDueno ?? '')
check('Carlos no puede asignar administración en Litibú', !!await falla(U.admin,
  `select asignar_usuario('${U.nuevo}', 'Nuevo', 'administracion', array(select id from empresas where clave='LITIBU'), true)`))
await como(U.admin, `select asignar_usuario('${U.nuevo}', 'Nuevo vendedor', 'vendedor', array(select id from empresas), true)`)
check('Carlos da de alta un vendedor en ambas empresas',
  Number((await db.query(`select count(*) n from perfil_empresas where perfil_id='${U.nuevo}'`)).rows[0].n) === 2)
check('Carlos no puede darse de baja', !!await falla(U.admin,
  `select asignar_usuario('${U.admin}', 'Carlos', 'dueno', array(select id from empresas where clave='ATICAMA'), false)`))
check('Conchita no puede administrar usuarios', !!await falla(U.conchita,
  `select asignar_usuario('${U.nuevo}', 'x', 'vendedor', array(select id from empresas), true)`))
await como(U.luis, `select asignar_usuario('${U.nuevo}', 'Nuevo vendedor', 'vendedor', array(select id from empresas), false)`)
check('Vendedor dado de baja deja de ver sus empresas', await n(U.nuevo, 'select count(*) n from productos') === 0)
check('Juan Luis (operación) ve el nombre del vendedor', await n(U.juanluis,
  `select count(*) n from perfiles where id = '${U.dist}'`) === 1)
check('Carlos ve las 2 empresas de Juan Luis', await n(U.admin,
  `select count(*) n from perfil_empresas where perfil_id = '${U.juanluis}'`) === 2)
check('Conchita no ve a Carlos (no comparten empresa)', await n(U.conchita,
  `select count(*) n from perfiles where id = '${U.admin}'`) === 0)
check('El vendedor no ve otros perfiles', await n(U.dist, `select count(*) n from perfiles`) === 1)
check('Carlos ve perfiles de su empresa, no a Conchita',
  (await como(U.admin, 'select nombre from perfiles')).every(r => r.nombre !== 'Conchita'))

// Bitácora
await como(U.admin, `update insumos set stock_minimo = 99 where nombre = 'Ajo pelado'`)
await como(U.luis, `update receta_insumos set cantidad_requerida = 41 where cantidad_requerida = 40`)
const bitCarlos = await como(U.admin, `select tabla, usuario_id from bitacora where tabla in ('insumos','receta_insumos') and accion='CAMBIO'`)
check('Bitácora registra el cambio de Carlos con su usuario',
  bitCarlos.some(b => b.tabla === 'insumos' && b.usuario_id === U.admin))
check('Carlos no ve en bitácora el cambio de receta de Litibú', !bitCarlos.some(b => b.tabla === 'receta_insumos'))
check('Luis sí ve su cambio de receta', (await como(U.luis,
  `select 1 from bitacora where tabla='receta_insumos' and accion='CAMBIO'`)).length === 1)
check('Conchita no ve la bitácora', await n(U.conchita, 'select count(*) n from bitacora') === 0)
check('Luis no ve en bitácora usuarios que solo son de Aticama', await n(U.luis,
  `select count(*) n from bitacora where tabla = 'perfiles' and registro_id = '${U.planta}'`) === 0)
check('Luis sí ve en bitácora a usuarios compartidos', await n(U.luis,
  `select count(*) n from bitacora where tabla = 'perfiles' and registro_id = '${U.juanluis}'`) > 0)

// ───────── Fase 1: clientes y mapa ─────────
const nuevoCli = await como(U.dist, `insert into clientes (nombre, telefono, latitud, longitud, creado_por)
  values ('Tienda del vendedor', '+52 (311) 555-0101', 21.5, -104.9, '${U.dist}') returning id, telefono_normalizado`)
check('Fase 1: el vendedor registra un cliente', nuevoCli.length === 1)
check('Fase 1: el teléfono se normaliza a 10 dígitos', nuevoCli[0]?.telefono_normalizado === '3115550101', nuevoCli[0]?.telefono_normalizado)
check('Fase 1: el vendedor ve el cliente que registró', await n(U.dist,
  `select count(*) n from clientes where id = '${nuevoCli[0]?.id}'`) === 1)
check('Fase 1: el vendedor no puede registrar a nombre de otro', !!await falla(U.dist,
  `insert into clientes (nombre, creado_por) values ('x', '${U.juanluis}')`))
check('Fase 1: producción no registra clientes', !!await falla(U.planta,
  `insert into clientes (nombre, creado_por) values ('x', '${U.planta}')`))
check('Fase 1: el vendedor corrige la ubicación de su cliente', await n(U.dist,
  `with u as (update clientes set latitud = 21.51 where id = '${nuevoCli[0]?.id}' returning 1) select count(*) n from u`) === 1)
check('Fase 1: el vendedor no edita clientes que no registró', await n(U.dist,
  `with u as (update clientes set notas = 'x' where creado_por is distinct from '${U.dist}' returning 1) select count(*) n from u`) === 0)
const norte = `(select r.id from rutas r where exists (select 1 from ruta_clientes rc where rc.ruta_id = r.id)
  and not exists (select 1 from entregas e where e.ruta_id = r.id) order by r.nombre limit 1)`
const antesNorte = await n(U.dist, `select count(*) n from clientes c join ruta_clientes rc on rc.cliente_id = c.id where rc.ruta_id = ${norte}`)
await db.exec(`update rutas set vendedor_id = '${U.dist}' where id = ${norte}`)
const despuesNorte = await n(U.dist, `select count(*) n from clientes c join ruta_clientes rc on rc.cliente_id = c.id where rc.ruta_id = ${norte}`)
check('Fase 1: el vendedor ve los clientes de la ruta que tiene asignada', antesNorte === 0 && despuesNorte > 0, `${antesNorte} → ${despuesNorte}`)
check('Fase 1: búsqueda por cercanía solo para el servidor', !!await falla(U.juanluis,
  `select * from clientes_cercanos(21.5, -104.9, 50)`))
const cerca = (await db.query(`select * from clientes_cercanos(21.5068, -104.8952, 50)`)).rows
check('Fase 1: encuentra al cliente a menos de 50 m', cerca.length === 1 && Number(cerca[0].distancia_m) < 50, JSON.stringify(cerca))

console.log(fallas ? `\n${fallas} prueba(s) fallaron` : '\nTodas las pruebas pasaron')
process.exit(fallas ? 1 : 0)
