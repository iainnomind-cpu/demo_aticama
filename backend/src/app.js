import express from 'express'
import cors from 'cors'
import authRoutes from './routes/auth_routes.js'
import insumosRoutes from './routes/insumos_routes.js'
import productosRoutes from './routes/productos_routes.js'
import recetasRoutes from './routes/recetas_routes.js'
import produccionRoutes from './routes/produccion_routes.js'
import clientesRoutes from './routes/clientes_routes.js'
import rutasRoutes from './routes/rutas_routes.js'
import entregasRoutes from './routes/entregas_routes.js'
import usuariosRoutes from './routes/usuarios_routes.js'
import empresasRoutes from './routes/empresas_routes.js'
import alertasRoutes from './routes/alertas_routes.js'
import cobranzaRoutes from './routes/cobranza_routes.js'
import lotesRoutes from './routes/lotes_routes.js'
import comprasRoutes from './routes/compras_routes.js'
import visitasRoutes from './routes/visitas_routes.js'
import reportesRoutes from './routes/reportes_routes.js'

const app = express()

app.use(cors())
// Las fotos de fachada llegan comprimidas en base64 (~200 KB); 3 MB da margen
app.use(express.json({ limit: '3mb' }))

// Health check
app.get('/api/health', (_req, res) => res.json({ ok: true }))

// Rutas de dominio
app.use('/api/auth', authRoutes)
app.use('/api/insumos', insumosRoutes)
app.use('/api/productos', productosRoutes)
app.use('/api/recetas', recetasRoutes)
app.use('/api/produccion', produccionRoutes)
app.use('/api/clientes', clientesRoutes)
app.use('/api/rutas', rutasRoutes)
app.use('/api/alertas', alertasRoutes)
app.use('/api/cobranza', cobranzaRoutes)
app.use('/api/lotes', lotesRoutes)
app.use('/api/compras', comprasRoutes)
app.use('/api/visitas', visitasRoutes)
app.use('/api/reportes', reportesRoutes)
app.use('/api/entregas', entregasRoutes)
app.use('/api/usuarios', usuariosRoutes)
app.use('/api/empresas', empresasRoutes)

// Manejador de errores global
app.use((err, _req, res, _next) => {
  console.error(err)
  res.status(500).json({ error: 'Error interno del servidor' })
})

export default app
