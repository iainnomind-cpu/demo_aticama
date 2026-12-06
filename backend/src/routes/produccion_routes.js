import { Router } from 'express'
import {
  getProducciones, registrarProduccion, getOrdenes, crearOrden, cerrarOrden, cancelarOrden,
} from '../controllers/produccion_controller.js'
import { authMiddleware } from '../middleware/authMiddleware.js'
import { roleMiddleware } from '../middleware/roleMiddleware.js'

const router = Router()

router.use(authMiddleware)
router.get('/', roleMiddleware('dueno', 'administracion', 'produccion'), getProducciones)
// Producir directo y crear órdenes usa la receta: solo el dueño
router.post('/', roleMiddleware('dueno'), registrarProduccion)

// Órdenes: el dueño las manda, planta las cierra con lo que salió
router.get('/ordenes', roleMiddleware('dueno', 'administracion', 'produccion'), getOrdenes)
router.post('/ordenes', roleMiddleware('dueno'), crearOrden)
router.post('/ordenes/:id/cerrar', roleMiddleware('dueno', 'produccion'), cerrarOrden)
router.post('/ordenes/:id/cancelar', roleMiddleware('dueno'), cancelarOrden)

export default router
