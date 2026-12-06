// Levanta todo el sistema en local, sin Supabase en la nube ni Docker:
//   Supabase local (PGlite) :54321  →  backend Express :3000  →  Vite :5173
// Uso: npm run dev:local   (usuarios de prueba en scripts/supabase-local/README.md)
import { spawn } from 'node:child_process'
import { iniciar, ANON_KEY, SERVICE_KEY, PUERTO } from './supabase-local/server.mjs'

await iniciar()

const env = {
  ...process.env,
  SUPABASE_URL: `http://localhost:${PUERTO}`,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  VITE_SUPABASE_URL: `http://localhost:${PUERTO}`,
  VITE_SUPABASE_ANON_KEY: ANON_KEY,
  PORT: '3000',
}

const hijos = [
  spawn(process.execPath, ['backend/server.js'], { env, stdio: 'inherit' }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', '5173', '--strictPort'], { env, stdio: 'inherit' }),
]

function apagar() {
  for (const h of hijos) h.kill()
  process.exit(0)
}
process.on('SIGINT', apagar)
process.on('SIGTERM', apagar)
for (const h of hijos) h.on('exit', code => { if (code) { console.error(`Un proceso terminó con código ${code}`); apagar() } })
