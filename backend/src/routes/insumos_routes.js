import { Router } from 'express'
import { getInsumos, createInsumo, updateInsumo, deleteInsumo, getAlertas } from '../controllers/insumos_controller.js'
import { authMiddleware } from '../middleware/authMiddleware.js'
import { roleMiddleware } from '../middleware/roleMiddleware.js'

const router = Router()

router.use(authMiddleware)

// Producción consulta; dueño y administración editan
router.get('/alertas', roleMiddleware('dueno', 'administracion', 'produccion'), getAlertas)
router.get('/', roleMiddleware('dueno', 'administracion', 'produccion'), getInsumos)
router.post('/', roleMiddleware('dueno', 'administracion'), createInsumo)
router.put('/:id', roleMiddleware('dueno', 'administracion'), updateInsumo)
router.delete('/:id', roleMiddleware('dueno', 'administracion'), deleteInsumo)

export default router
