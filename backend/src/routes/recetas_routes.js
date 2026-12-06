import { Router } from 'express'
import { getRecetas, createReceta, updateReceta, deleteReceta } from '../controllers/recetas_controller.js'
import { authMiddleware } from '../middleware/authMiddleware.js'
import { roleMiddleware } from '../middleware/roleMiddleware.js'

const router = Router()

// Las recetas son confidenciales: solo el dueño de cada empresa
router.use(authMiddleware)
router.use(roleMiddleware('dueno'))

router.get('/', getRecetas)
router.post('/', createReceta)
router.put('/:id', updateReceta)
router.delete('/:id', deleteReceta)

export default router
