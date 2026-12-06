import { Router } from 'express'
import { authMiddleware } from '../middleware/authMiddleware.js'
import { roleMiddleware } from '../middleware/roleMiddleware.js'
import { getLotes, getTrazabilidad, bajaLote } from '../controllers/lotes_controller.js'

const router = Router()

router.use(authMiddleware)
// Operación los consulta para cargar camionetas; planta para producir
router.get('/', roleMiddleware('dueno', 'administracion', 'operacion', 'produccion'), getLotes)
router.get('/:id/trazabilidad', roleMiddleware('dueno', 'administracion'), getTrazabilidad)
router.post('/:id/baja', roleMiddleware('dueno', 'administracion'), bajaLote)

export default router
