import { Router } from 'express'
import { authMiddleware } from '../middleware/authMiddleware.js'
import { roleMiddleware } from '../middleware/roleMiddleware.js'
import { getAlertas } from '../controllers/alertas_controller.js'

const router = Router()

router.use(authMiddleware)
router.get('/', roleMiddleware('dueno', 'administracion', 'operacion', 'produccion'), getAlertas)

export default router
