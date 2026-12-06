import { Router } from 'express'
import { getEmpresas, getBitacora } from '../controllers/empresas_controller.js'
import { authMiddleware } from '../middleware/authMiddleware.js'
import { roleMiddleware } from '../middleware/roleMiddleware.js'

const router = Router()

router.use(authMiddleware)

router.get('/', getEmpresas)
router.get('/bitacora', roleMiddleware('dueno'), getBitacora)

export default router
