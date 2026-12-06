// ============================================================
// Supabase local para desarrollo y pruebas (sin Docker)
//
// Imita lo que usa la app de Supabase:
//   /auth/v1     → inicio de sesión, usuario actual y administración de usuarios
//   /rest/v1     → consultas tipo PostgREST (select con relaciones, filtros,
//                  insert/upsert/update/delete y rpc), aplicando las mismas
//                  reglas RLS de las migraciones
//   /storage/v1  → subir archivos, firmar URLs y descargarlas (solo servidor)
// La base de datos es PGlite (Postgres en memoria) con las migraciones
// del proyecto y usuarios de prueba. Todo se reinicia al apagarlo.
//
// SOLO PARA DESARROLLO LOCAL: las contraseñas se guardan en claro y los
// tokens no van firmados.
// ============================================================
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const MIGRACIONES = path.join(AQUI, '..', '..', 'supabase', 'migrations')
export const PUERTO = Number(process.env.SUPABASE_LOCAL_PORT || 54321)

// ---------- Tokens (formato JWT, sin firma) ----------
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = payload => `${b64({ alg: 'none', typ: 'JWT' })}.${b64(payload)}.local`
function leerToken(t) {
  try { return JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()) } catch { return null }
}
export const ANON_KEY = jwt({ iss: 'supabase-local', role: 'anon' })
export const SERVICE_KEY = jwt({ iss: 'supabase-local', role: 'service_role' })

// Usuarios de prueba (ver README.md)
export const USUARIOS_PRUEBA = [
  { email: 'carlos@aticama.test',    nombre: 'Carlos',          rol: 'dueno',          empresas: ['ATICAMA'] },
  { email: 'luis@litibu.test',       nombre: 'Luis',            rol: 'dueno',          empresas: ['LITIBU'] },
  { email: 'conchita@litibu.test',   nombre: 'Conchita',        rol: 'administracion', empresas: ['LITIBU'] },
  { email: 'juanluis@mcl.test',      nombre: 'Juan Luis',       rol: 'operacion',      empresas: ['ATICAMA', 'LITIBU'] },
  { email: 'vendedor1@mcl.test',     nombre: 'Vendedor Ruta 1', rol: 'vendedor',       empresas: ['ATICAMA', 'LITIBU'] },
  { email: 'planta@aticama.test',    nombre: 'Planta Aticama',  rol: 'produccion',     empresas: ['ATICAMA'] },
]
export const PASSWORD_PRUEBA = 'Prueba123'

const MIGRACIONES_A_CORRER = [
  '001_perfiles.sql', '001e_fix_recursion_perfiles.sql', '001f_fix_grants.sql',
  '002_insumos.sql', '003_productos.sql', '004_recetas.sql', '005_produccion.sql',
  '006_clientes.sql', '007_rutas_entregas.sql', '008_reparacion_maestra.sql',
  '009_fix_foreign_keys.sql', '010_fix_productos_columns.sql', '011_datos_demo.sql',
]

// ---------- Base de datos ----------
export async function crearBase({ silencioso = false } = {}) {
  const db = new PGlite()
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema storage;
    create table storage.buckets (id text primary key, name text not null, public boolean not null default false);
    create table storage.objects (
      bucket_id text not null references storage.buckets(id),
      name text not null,
      content bytea,
      content_type text,
      created_at timestamptz not null default now(),
      primary key (bucket_id, name)
    );
    create schema auth;
    create table auth.users (
      id uuid primary key default gen_random_uuid(),
      email text unique not null,
      encrypted_password text,
      raw_user_meta_data jsonb default '{}',
      banned_until timestamptz,
      created_at timestamptz not null default now()
    );
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.role() returns text language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon') $$;
    grant usage on schema auth to authenticated, anon, service_role;
    grant usage on schema public to authenticated, anon, service_role;
  `)

  const leer = f => fs.readFileSync(path.join(MIGRACIONES, f), 'utf8')
    .replace(/^\uFEFF/, '').replace(/notify pgrst[^;]*;/gi, '')

  for (const f of MIGRACIONES_A_CORRER) await db.exec(leer(f))
  // Un usuario "admin" previo a la Fase 0, como el que existe en producción
  await db.exec(`
    insert into auth.users (email, encrypted_password, raw_user_meta_data)
    values ('admin@aticama.test', '${PASSWORD_PRUEBA}', '{"nombre":"Admin anterior","rol":"admin"}');
    grant all on all tables in schema public to authenticated, service_role;
  `)
  // Migraciones posteriores (todas las que existan después de 011)
  const posteriores = fs.readdirSync(MIGRACIONES)
    .filter(f => /^\d{3}_.*\.sql$/.test(f) && f > '012')
    .sort()
  for (const f of posteriores) await db.exec(leer(f))

  for (const u of USUARIOS_PRUEBA) {
    const { rows } = await db.query(
      `insert into auth.users (email, encrypted_password, raw_user_meta_data) values ($1, $2, $3) returning id`,
      [u.email, PASSWORD_PRUEBA, JSON.stringify({ nombre: u.nombre, rol: u.rol })])
    await db.query(
      `insert into perfil_empresas (perfil_id, empresa_id) select $1, id from empresas where clave = any($2::text[])`,
      [rows[0].id, u.empresas])
  }
  if (!silencioso) console.log(`[supabase-local] migraciones: ${MIGRACIONES_A_CORRER.length + posteriores.length}, usuarios de prueba: ${USUARIOS_PRUEBA.length}`)
  return db
}

// ---------- Metadatos del esquema (relaciones para los "embeds") ----------
async function leerEsquema(db) {
  const { rows: fks } = await db.query(`
    select c.conname,
           cl.relname as tabla,
           (select array_agg(a.attname order by k.ord) from unnest(c.conkey) with ordinality k(n, ord)
              join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n) as cols,
           ref.relname as reftabla,
           (select array_agg(a.attname order by k.ord) from unnest(c.confkey) with ordinality k(n, ord)
              join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.n) as refcols
    from pg_constraint c
    join pg_class cl on cl.oid = c.conrelid
    join pg_class ref on ref.oid = c.confrelid
    join pg_namespace n on n.oid = cl.relnamespace
    where c.contype = 'f' and n.nspname = 'public'`)
  const { rows: unicos } = await db.query(`
    select cl.relname as tabla, c.contype,
           (select array_agg(a.attname) from unnest(c.conkey) k(n)
              join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n) as cols
    from pg_constraint c
    join pg_class cl on cl.oid = c.conrelid
    join pg_namespace n on n.oid = cl.relnamespace
    where c.contype in ('p', 'u') and n.nspname = 'public'`)
  const { rows: columnas } = await db.query(`
    select c.relname as tabla, a.attname as col, format_type(a.atttypid, a.atttypmod) as tipo
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped`)
  const tipos = {}
  for (const c of columnas) tipos[`${c.tabla}.${c.col}`] = c.tipo
  const pk = {}
  const unicaCol = new Set()
  for (const u of unicos) {
    if (u.contype === 'p') pk[u.tabla] = u.cols
    if (u.cols.length === 1) unicaCol.add(`${u.tabla}.${u.cols[0]}`)
  }
  return { fks, pk, unicaCol, tipos }
}

// ---------- Errores con forma PostgREST ----------
class ErrorApi extends Error {
  constructor(status, code, message, details = null, hint = null) {
    super(message); this.status = status; this.body = { code, message, details, hint }
  }
}
function errorPg(e, rol) {
  const status = e.code === '42501' ? (rol === 'anon' ? 401 : 403)
    : ['23505', '23503'].includes(e.code) ? 409 : 400
  return new ErrorApi(status, e.code ?? 'XX000', e.message, e.detail ?? null, e.hint ?? null)
}

const q = id => {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(id)) throw new ErrorApi(400, 'PGRST100', `Identificador inválido: ${id}`)
  return `"${id}"`
}

// ---------- select=... con relaciones ----------
function partirNivelSuperior(s, sep = ',') {
  const partes = []; let prof = 0, cur = '', comillas = false
  for (const ch of s) {
    if (ch === '"') comillas = !comillas
    if (!comillas && ch === '(') prof++
    if (!comillas && ch === ')') prof--
    if (!comillas && prof === 0 && ch === sep) { partes.push(cur); cur = ''; continue }
    cur += ch
  }
  if (cur) partes.push(cur)
  return partes.map(p => p.trim()).filter(Boolean)
}

function parsearSelect(s) {
  return partirNivelSuperior((s || '*').replace(/\s+/g, '')).map(item => {
    if (item === '*') return { tipo: 'todo' }
    const m = item.match(/^(?:(\w+):)?(\w+)(?:!(\w+))?\((.*)\)$/s)
    if (m) return { tipo: 'rel', alias: m[1], rel: m[2], pista: m[3], hijos: parsearSelect(m[4]) }
    const c = item.match(/^(?:(\w+):)?(\w+)(?:::\w+)?$/)
    if (!c) throw new ErrorApi(400, 'PGRST100', `No se entiende el select: ${item}`)
    return { tipo: 'col', alias: c[1], nombre: c[2] }
  })
}

function exprObjeto(tabla, alias, items, ctx) {
  const todo = items.some(i => i.tipo === 'todo')
  const pares = []
  for (const i of items) {
    if (i.tipo === 'col') pares.push(`'${i.alias ?? i.nombre}', ${alias}.${q(i.nombre)}`)
    if (i.tipo === 'rel') pares.push(`'${i.alias ?? i.rel}', ${exprRelacion(tabla, alias, i, ctx)}`)
  }
  const base = todo ? `to_jsonb(${alias})` : `'{}'::jsonb`
  if (!pares.length) return base
  // jsonb_build_object acepta hasta 100 argumentos
  const trozos = []
  for (let k = 0; k < pares.length; k += 50) trozos.push(`jsonb_build_object(${pares.slice(k, k + 50).join(', ')})`)
  return [base, ...trozos].join(' || ')
}

function exprRelacion(padre, aliasPadre, item, ctx) {
  const { fks, unicaCol } = ctx.esquema
  const coincide = fk => !item.pista || fk.cols[0] === item.pista || fk.conname === item.pista
  const muchosAUno = fks.filter(fk => fk.tabla === padre && fk.reftabla === item.rel && coincide(fk))
  const unoAMuchos = fks.filter(fk => fk.tabla === item.rel && fk.reftabla === padre && coincide(fk))
  const a = `t${ctx.n++}`
  const obj = () => exprObjeto(item.rel, a, item.hijos, ctx)

  if (muchosAUno.length === 1 && unoAMuchos.length === 0 || (muchosAUno.length === 1 && item.pista)) {
    const fk = muchosAUno[0]
    const cond = fk.cols.map((c, k) => `${a}.${q(fk.refcols[k])} = ${aliasPadre}.${q(c)}`).join(' and ')
    return `(select ${obj()} from public.${q(item.rel)} ${a} where ${cond})`
  }
  if (unoAMuchos.length === 1 && muchosAUno.length === 0 || (unoAMuchos.length === 1 && item.pista)) {
    const fk = unoAMuchos[0]
    const cond = fk.cols.map((c, k) => `${a}.${q(c)} = ${aliasPadre}.${q(fk.refcols[k])}`).join(' and ')
    // Si la llave foránea es única, PostgREST devuelve un objeto (uno a uno)
    if (fk.cols.length === 1 && unicaCol.has(`${fk.tabla}.${fk.cols[0]}`)) {
      return `(select ${obj()} from public.${q(item.rel)} ${a} where ${cond} limit 1)`
    }
    return `coalesce((select jsonb_agg(${obj()}) from public.${q(item.rel)} ${a} where ${cond}), '[]'::jsonb)`
  }
  if (muchosAUno.length + unoAMuchos.length > 1) {
    throw new ErrorApi(300, 'PGRST201', `Hay más de una relación entre '${padre}' y '${item.rel}'`, null,
      `Usa '${item.rel}!<columna>' para elegir una`)
  }
  throw new ErrorApi(400, 'PGRST200', `No se encontró relación entre '${padre}' y '${item.rel}' en el esquema`)
}

// ---------- Filtros ----------
const OPS = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'like', ilike: 'ilike' }

// Los valores llegan como texto; se convierten al tipo de la columna en SQL
function condicion(alias, col, expr, params, tipo = 'text') {
  const p = () => `($${params.length}::text)::${tipo}`
  let negar = false
  if (expr.startsWith('not.')) { negar = true; expr = expr.slice(4) }
  const punto = expr.indexOf('.')
  if (punto < 0) throw new ErrorApi(400, 'PGRST100', `Filtro inválido: ${col}=${expr}`)
  const op = expr.slice(0, punto), val = expr.slice(punto + 1)
  const c = `${alias}.${q(col)}`
  let sql
  if (op === 'is') {
    if (!['null', 'true', 'false'].includes(val)) throw new ErrorApi(400, 'PGRST100', `Valor inválido para is: ${val}`)
    sql = `${c} is ${val}`
  } else if (op === 'in') {
    const valores = partirNivelSuperior(val.replace(/^\(|\)$/g, '')).map(v => v.replace(/^"|"$/g, ''))
    if (!valores.length) sql = 'false'
    else sql = `${c} in (${valores.map(v => { params.push(v); return p() }).join(', ')})`
  } else if (op.endsWith('like')) {
    params.push(val.replace(/\*/g, '%'))
    sql = `${c}::text ${OPS[op]} $${params.length}::text`
  } else if (OPS[op]) {
    params.push(val)
    sql = `${c} ${OPS[op]} ${p()}`
  } else {
    throw new ErrorApi(400, 'PGRST100', `Operador no soportado: ${op}`)
  }
  return negar ? `not (${sql})` : sql
}

function condicionesDeUrl(alias, url, params, tabla, esquema) {
  const tipo = col => esquema.tipos[`${tabla}.${col}`] ?? 'text'
  const conds = []
  for (const [k, v] of url.searchParams) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue
    if (k === 'or' || k === 'and') {
      const partes = partirNivelSuperior(v.replace(/^\(|\)$/g, '')).map(p => {
        const punto = p.indexOf('.')
        const col = p.slice(0, punto)
        return condicion(alias, col, p.slice(punto + 1), params, tipo(col))
      })
      conds.push(`(${partes.join(k === 'or' ? ' or ' : ' and ')})`)
    } else {
      conds.push(condicion(alias, k, v, params, tipo(k)))
    }
  }
  return conds
}

function ordenDeUrl(alias, url) {
  const o = url.searchParams.get('order')
  if (!o) return ''
  return ' order by ' + o.split(',').map(parte => {
    const [col, ...mods] = parte.split('.')
    const dir = mods.includes('desc') ? 'desc' : 'asc'
    const nulos = mods.includes('nullsfirst') ? ' nulls first' : mods.includes('nullslast') ? ' nulls last' : ''
    return `${alias}.${q(col)} ${dir}${nulos}`
  }).join(', ')
}

// ---------- Servidor ----------
export async function iniciar({ puerto = PUERTO, silencioso = false } = {}) {
  const db = await crearBase({ silencioso })
  const esquema = await leerEsquema(db)

  // PGlite tiene una sola conexión: las peticiones se atienden en fila
  let fila = Promise.resolve()
  const enFila = fn => { const p = fila.then(fn, fn); fila = p.catch(() => {}); return p }

  // Ejecuta fn dentro de una transacción con el rol y usuario del token
  function comoUsuario(ctx, fn) {
    return enFila(async () => {
      await db.exec('begin')
      try {
        if (ctx.rol === 'authenticated') {
          await db.exec('set local role authenticated')
          await db.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', 'authenticated', true)`, [ctx.sub])
        } else if (ctx.rol === 'anon') {
          await db.exec('set local role anon')
        } // service_role: superusuario, sin RLS
        const r = await fn()
        await db.exec('commit')
        return r
      } catch (e) {
        await db.exec('rollback')
        throw e instanceof ErrorApi ? e : errorPg(e, ctx.rol)
      }
    })
  }

  function contexto(req) {
    const h = req.headers.authorization
    const token = h?.startsWith('Bearer ') ? h.slice(7) : req.headers.apikey
    const p = token && leerToken(token)
    if (!p) return { rol: 'anon' }
    if (p.role === 'service_role') return { rol: 'service' }
    if (p.role === 'authenticated' && p.sub && (!p.exp || p.exp * 1000 > Date.now())) return { rol: 'authenticated', sub: p.sub }
    return { rol: 'anon', tokenInvalido: p.role === 'authenticated' }
  }

  // ----- /rest/v1 -----
  async function seleccionar(tabla, url, extraConds = [], extraParams = []) {
    const ctx = { esquema, n: 1 }
    const params = [...extraParams]
    const obj = exprObjeto(tabla, 't0', parsearSelect(url.searchParams.get('select')), ctx)
    const conds = [...extraConds, ...condicionesDeUrl('t0', url, params, tabla, esquema)]
    let sql = `select ${obj} as r from public.${q(tabla)} t0`
    if (conds.length) sql += ` where ${conds.join(' and ')}`
    sql += ordenDeUrl('t0', url)
    if (url.searchParams.get('limit')) sql += ` limit ${Number(url.searchParams.get('limit'))}`
    if (url.searchParams.get('offset')) sql += ` offset ${Number(url.searchParams.get('offset'))}`
    const { rows } = await db.query(sql, params)
    return rows.map(r => r.r)
  }

  async function porLlave(tabla, url, filas) {
    const llave = esquema.pk[tabla]
    if (!llave || !filas.length) return filas
    const params = []
    const cond = `(${filas.map(f => '(' + llave.map(c => { params.push(f[c]); return `t0.${q(c)} = $${params.length}` }).join(' and ') + ')').join(' or ')})`
    const sinFiltros = new URL(url); for (const k of [...sinFiltros.searchParams.keys()]) if (k !== 'select') sinFiltros.searchParams.delete(k)
    return seleccionar(tabla, sinFiltros, [cond], params)
  }

  const valorPg = v => (v !== null && typeof v === 'object') ? JSON.stringify(v) : v

  async function rest(req, url, cuerpo) {
    const ctx = contexto(req)
    if (ctx.tokenInvalido) throw new ErrorApi(401, 'PGRST301', 'JWT expired')
    const partes = url.pathname.replace(/^\/rest\/v1\/?/, '').split('/')
    const quiereObjeto = (req.headers.accept || '').includes('vnd.pgrst.object')
    const prefer = req.headers.prefer || ''
    const representar = prefer.includes('return=representation')

    let resultado
    if (partes[0] === 'rpc') {
      resultado = await comoUsuario(ctx, () => rpc(partes[1], cuerpo || {}))
      return { status: 200, body: resultado }
    }
    const tabla = partes[0]
    q(tabla)

    if (req.method === 'GET') {
      resultado = await comoUsuario(ctx, () => seleccionar(tabla, url))
    } else if (req.method === 'POST') {
      const filas = Array.isArray(cuerpo) ? cuerpo : [cuerpo]
      resultado = await comoUsuario(ctx, async () => {
        const cols = [...new Set(filas.flatMap(f => Object.keys(f)))]
        const params = []
        const valores = filas.map(f => '(' + cols.map(c => {
          if (!(c in f)) return 'default'
          params.push(valorPg(f[c])); return `$${params.length}`
        }).join(', ') + ')').join(', ')
        let sql = `insert into public.${q(tabla)} (${cols.map(q).join(', ')}) values ${valores}`
        const conflicto = url.searchParams.get('on_conflict')
        if (conflicto) {
          const cc = conflicto.split(',')
          const set = cols.filter(c => !cc.includes(c)).map(c => `${q(c)} = excluded.${q(c)}`)
          sql += ` on conflict (${cc.map(q).join(', ')}) ` + (prefer.includes('ignore-duplicates') || !set.length ? 'do nothing' : `do update set ${set.join(', ')}`)
        }
        const { rows } = await db.query(sql + ' returning *', params)
        return representar ? porLlave(tabla, url, rows) : null
      })
    } else if (req.method === 'PATCH') {
      resultado = await comoUsuario(ctx, async () => {
        const params = []
        const set = Object.entries(cuerpo || {}).map(([c, v]) => { params.push(valorPg(v)); return `${q(c)} = $${params.length}` })
        if (!set.length) throw new ErrorApi(400, 'PGRST102', 'No hay columnas para actualizar')
        const conds = condicionesDeUrl('t0', url, params, tabla, esquema)
        const sql = `update public.${q(tabla)} t0 set ${set.join(', ')}${conds.length ? ' where ' + conds.join(' and ') : ''} returning t0.*`
        const { rows } = await db.query(sql, params)
        return representar ? porLlave(tabla, url, rows) : null
      })
    } else if (req.method === 'DELETE') {
      resultado = await comoUsuario(ctx, async () => {
        const params = []
        const conds = condicionesDeUrl('t0', url, params, tabla, esquema)
        const { rows } = await db.query(`delete from public.${q(tabla)} t0${conds.length ? ' where ' + conds.join(' and ') : ''} returning t0.*`, params)
        return representar ? rows : null
      })
    } else {
      throw new ErrorApi(405, 'PGRST000', 'Método no soportado')
    }

    if (resultado === null) return { status: 201, body: null }
    if (quiereObjeto) {
      if (resultado.length !== 1) {
        throw new ErrorApi(406, 'PGRST116', 'JSON object requested, multiple (or no) rows returned',
          `The result contains ${resultado.length} rows`)
      }
      return { status: 200, body: resultado[0] }
    }
    return { status: req.method === 'POST' ? 201 : 200, body: resultado }
  }

  async function rpc(nombre, args) {
    const { rows } = await db.query(`
      select p.proargnames as nombres, array(select format_type(t, null) from unnest(p.proargtypes) t) as tipos,
             format_type(p.prorettype, null) as retorno, p.proretset as conjunto
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = $1`, [nombre])
    if (!rows.length) throw new ErrorApi(404, 'PGRST202', `No existe la función public.${nombre}`)
    const { nombres = [], tipos, retorno, conjunto } = rows[0]
    const params = []
    const argsSql = (nombres ?? []).filter(n => n in args).map(n => {
      const tipo = tipos[nombres.indexOf(n)]
      let v = args[n]
      if (/^jsonb?$/.test(tipo)) v = JSON.stringify(v)
      else if (Array.isArray(v)) v = '{' + v.map(x => `"${String(x).replace(/["\\]/g, '\\$&')}"`).join(',') + '}'
      else v = valorPg(v)
      params.push(v)
      return `${q(n)} => $${params.length}::${tipo}`
    })
    const llamada = `public.${q(nombre)}(${argsSql.join(', ')})`
    if (retorno === 'void') { await db.query(`select ${llamada}`, params); return null }
    // Funciones que devuelven varias filas: PostgREST responde con un arreglo
    if (conjunto) {
      const r = await db.query(`select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) as r from ${llamada} x`, params)
      return r.rows[0].r
    }
    const r = await db.query(`select to_jsonb(${llamada}) as r`, params)
    return r.rows[0]?.r ?? null
  }

  // ----- /auth/v1 -----
  async function usuarioPorId(id) {
    const { rows } = await enFila(() => db.query(`select * from auth.users where id = $1`, [id]))
    return rows[0]
  }
  const formaUsuario = u => ({
    id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email,
    email_confirmed_at: u.created_at, user_metadata: u.raw_user_meta_data ?? {}, app_metadata: { provider: 'email' },
    banned_until: u.banned_until, created_at: u.created_at, updated_at: u.created_at,
  })
  const baneado = u => u.banned_until && new Date(u.banned_until) > new Date()
  function sesion(u) {
    const expira = Math.floor(Date.now() / 1000) + 3600
    return {
      access_token: jwt({ sub: u.id, role: 'authenticated', email: u.email, exp: expira, aud: 'authenticated' }),
      token_type: 'bearer', expires_in: 3600, expires_at: expira,
      refresh_token: `r.${u.id}`, user: formaUsuario(u),
    }
  }
  const errorAuth = (status, msg, code = 'invalid_credentials') => new ErrorApi(status, code, msg)

  async function auth(req, url, cuerpo) {
    const ruta = url.pathname.replace(/^\/auth\/v1/, '')
    const ctx = contexto(req)

    if (ruta === '/token' && req.method === 'POST') {
      const tipo = url.searchParams.get('grant_type')
      let u
      if (tipo === 'password') {
        const { rows } = await enFila(() => db.query(`select * from auth.users where lower(email) = lower($1)`, [cuerpo?.email ?? '']))
        u = rows[0]
        if (!u || u.encrypted_password !== cuerpo?.password) throw errorAuth(400, 'Invalid login credentials')
      } else if (tipo === 'refresh_token') {
        u = await usuarioPorId(String(cuerpo?.refresh_token ?? '').replace(/^r\./, ''))
        if (!u) throw errorAuth(400, 'Invalid Refresh Token', 'refresh_token_not_found')
      } else {
        throw errorAuth(400, 'grant_type no soportado', 'validation_failed')
      }
      if (baneado(u)) throw errorAuth(400, 'User is banned', 'user_banned')
      return { status: 200, body: sesion(u) }
    }

    if (ruta === '/user' && req.method === 'GET') {
      if (ctx.rol !== 'authenticated') throw errorAuth(401, 'invalid JWT', 'bad_jwt')
      const u = await usuarioPorId(ctx.sub)
      if (!u) throw errorAuth(401, 'User not found', 'user_not_found')
      return { status: 200, body: formaUsuario(u) }
    }

    if (ruta === '/logout') return { status: 204, body: null }

    if (ruta.startsWith('/admin/users')) {
      if (ctx.rol !== 'service') throw errorAuth(403, 'User not allowed', 'not_admin')
      const id = ruta.split('/')[3]
      if (!id && req.method === 'POST') {
        try {
          const { rows } = await enFila(() => db.query(
            `insert into auth.users (email, encrypted_password, raw_user_meta_data) values (lower($1), $2, $3) returning *`,
            [cuerpo.email, cuerpo.password, JSON.stringify(cuerpo.user_metadata ?? {})]))
          return { status: 200, body: formaUsuario(rows[0]) }
        } catch (e) {
          if (e.code === '23505') throw errorAuth(422, 'A user with this email address has already been registered', 'email_exists')
          throw e
        }
      }
      const u = id && await usuarioPorId(id)
      if (!u) throw errorAuth(404, 'User not found', 'user_not_found')
      if (req.method === 'GET') return { status: 200, body: formaUsuario(u) }
      if (req.method === 'PUT') {
        let hasta = u.banned_until
        if (cuerpo.ban_duration === 'none') hasta = null
        else if (cuerpo.ban_duration) {
          const horas = parseInt(cuerpo.ban_duration, 10)
          hasta = new Date(Date.now() + horas * 3600 * 1000).toISOString()
        }
        const { rows } = await enFila(() => db.query(
          `update auth.users set banned_until = $2, encrypted_password = coalesce($3, encrypted_password) where id = $1 returning *`,
          [id, hasta, cuerpo.password ?? null]))
        return { status: 200, body: formaUsuario(rows[0]) }
      }
      if (req.method === 'DELETE') {
        await enFila(() => db.query(`delete from auth.users where id = $1`, [id]))
        return { status: 200, body: {} }
      }
    }
    throw errorAuth(404, `Ruta de auth no soportada: ${req.method} ${ruta}`, 'not_found')
  }

  // ----- /storage/v1 (solo lo que usa el backend con service role) -----
  const firma = (bucket, ruta, exp) => Buffer.from(`${bucket}/${ruta}|${exp}`).toString('base64url')

  async function storage(req, url, crudo) {
    const ctx = contexto(req)
    const partes = url.pathname.replace(/^\/storage\/v1\/object\/?/, '').split('/').map(decodeURIComponent)

    // Descarga con URL firmada: GET /object/sign/<bucket>/<ruta>?token=...
    if (req.method === 'GET' && partes[0] === 'sign') {
      const [, bucket, ...resto] = partes
      const ruta = resto.join('/')
      const [firmado, exp] = Buffer.from(url.searchParams.get('token') ?? '', 'base64url').toString().split('|')
      if (firmado !== `${bucket}/${ruta}` || Number(exp) < Date.now()) throw new ErrorApi(400, 'InvalidJWT', 'Token inválido o vencido')
      const { rows } = await enFila(() => db.query(`select content, content_type from storage.objects where bucket_id = $1 and name = $2`, [bucket, ruta]))
      if (!rows.length) throw new ErrorApi(404, 'not_found', 'Object not found')
      return { status: 200, crudo: Buffer.from(rows[0].content), tipo: rows[0].content_type }
    }

    if (ctx.rol !== 'service') throw new ErrorApi(403, 'Unauthorized', 'Solo el servidor maneja archivos en el modo local')

    // Firmar: POST /object/sign/<bucket>/<ruta>  { expiresIn }
    if (req.method === 'POST' && partes[0] === 'sign') {
      const [, bucket, ...resto] = partes
      const ruta = resto.join('/')
      const segundos = Number(JSON.parse(crudo.toString() || '{}').expiresIn ?? 60)
      const token = firma(bucket, ruta, Date.now() + segundos * 1000)
      return { status: 200, body: { signedURL: `/object/sign/${bucket}/${ruta}?token=${token}` } }
    }

    // Subir: POST /object/<bucket>/<ruta>  (cuerpo = el archivo)
    if (req.method === 'POST' || req.method === 'PUT') {
      const [bucket, ...resto] = partes
      const ruta = resto.join('/')
      const { rows: b } = await enFila(() => db.query(`select 1 from storage.buckets where id = $1`, [bucket]))
      if (!b.length) throw new ErrorApi(404, 'Bucket not found', 'Bucket not found')
      const reemplazar = req.headers['x-upsert'] === 'true'
      try {
        await enFila(() => db.query(
          `insert into storage.objects (bucket_id, name, content, content_type) values ($1, $2, $3, $4)
           ${reemplazar ? 'on conflict (bucket_id, name) do update set content = excluded.content, content_type = excluded.content_type' : ''}`,
          [bucket, ruta, new Uint8Array(crudo), req.headers['content-type'] ?? 'application/octet-stream']))
      } catch (e) {
        if (e.code === '23505') throw new ErrorApi(409, 'Duplicate', 'The resource already exists')
        throw e
      }
      return { status: 200, body: { Id: ruta, Key: `${bucket}/${ruta}` } }
    }

    // Borrar: DELETE /object/<bucket>  { prefixes: [...] }
    if (req.method === 'DELETE') {
      const [bucket] = partes
      const rutas = JSON.parse(crudo.toString() || '{}').prefixes ?? []
      await enFila(() => db.query(`delete from storage.objects where bucket_id = $1 and name = any($2::text[])`, [bucket, rutas]))
      return { status: 200, body: rutas.map(name => ({ name, bucket_id: bucket })) }
    }
    throw new ErrorApi(404, 'not_found', 'Ruta de storage no soportada')
  }

  // ----- HTTP -----
  const servidor = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*')
    res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] || '*')
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS')
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range')
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end() }

    const trozos = []
    for await (const trozo of req) trozos.push(trozo)
    const crudo = Buffer.concat(trozos)
    const url = new URL(req.url, `http://localhost:${puerto}`)
    try {
      if (url.pathname.startsWith('/storage/v1')) {
        const r = await storage(req, url, crudo)
        if (r.crudo) { res.writeHead(r.status, { 'Content-Type': r.tipo }); return res.end(r.crudo) }
        res.writeHead(r.status, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify(r.body))
      }
      const cuerpo = crudo.length ? JSON.parse(crudo.toString()) : null
      const r = url.pathname.startsWith('/auth/v1') ? await auth(req, url, cuerpo)
        : url.pathname.startsWith('/rest/v1') ? await rest(req, url, cuerpo)
        : { status: 404, body: { message: 'No encontrado' } }
      res.writeHead(r.status, { 'Content-Type': 'application/json' })
      res.end(r.body === null && r.status === 204 ? undefined : JSON.stringify(r.body))
    } catch (e) {
      const err = e instanceof ErrorApi ? e : new ErrorApi(500, 'XX000', e.message)
      if (!silencioso) console.log(`[supabase-local] ${req.method} ${url.pathname}${url.search} → ${err.status} ${err.body.message}`)
      const body = url.pathname.startsWith('/auth/v1')
        ? { code: err.status, error_code: err.body.code, msg: err.body.message }
        : err.body
      res.writeHead(err.status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }
  })

  await new Promise(ok => servidor.listen(puerto, ok))
  if (!silencioso) console.log(`[supabase-local] escuchando en http://localhost:${puerto}`)
  return { servidor, db, cerrar: () => new Promise(ok => servidor.close(ok)) }
}

// Ejecución directa: node scripts/supabase-local/server.mjs
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  iniciar().catch(e => { console.error(e); process.exit(1) })
}
