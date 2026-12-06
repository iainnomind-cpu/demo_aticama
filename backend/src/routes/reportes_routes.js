import { Router } from 'express'
import { authMiddleware } from '../middleware/authMiddleware.js'
import { roleMiddleware } from '../middleware/roleMiddleware.js'
import { getReportes } from '../controllers/reportes_controller.js'

const router = Router()

// Reportes de los socios: cada quien ve los de su empresa
router.use(authMiddleware, roleMiddleware('dueno', 'administracion'))
router.get('/', getReportes)

export default router
