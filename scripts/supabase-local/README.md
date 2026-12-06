# Supabase local (desarrollo y pruebas)

Imita las partes de Supabase que usa el sistema (inicio de sesión, administración
de usuarios, la API de datos con las reglas RLS y el almacenamiento de fotos)
sobre PGlite, un Postgres en memoria. No necesita Docker ni conexión a la nube.
Los datos se reinician cada vez que se apaga.

**Solo para desarrollo local.** No guarda contraseñas cifradas ni firma los tokens.

## Comandos

```bash
npm run dev:local   # sistema completo en http://localhost:5173
npm run test:db     # reglas de permisos de la base de datos
npm run test:api    # todos los módulos de punta a punta, con cada rol
```

## Usuarios de prueba

Contraseña de todos: `Prueba123`

| Correo | Rol | Empresas |
|---|---|---|
| carlos@aticama.test | Dueño | Aticama |
| luis@litibu.test | Dueño | Litibú |
| conchita@litibu.test | Administración | Litibú |
| juanluis@mcl.test | Operación | Aticama y Litibú |
| vendedor1@mcl.test | Vendedor | Aticama y Litibú |
| planta@aticama.test | Producción | Aticama |
| admin@aticama.test | Dueño (usuario "admin" anterior a la Fase 0) | Aticama |

## Qué no cubre

Es una imitación, no Supabase: soporta lo que usa la app hoy (select con
relaciones, filtros eq/neq/gt/lt/in/is/like/or, orden, límite, insert, upsert,
update, delete, rpc y archivos con URL firmada). Si una función nueva usa algo
más, hay que agregarlo aquí. Antes de publicar, las migraciones se prueban
también en un proyecto real de Supabase.
