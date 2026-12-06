import { Router } from 'express'
import { getUsuarios, createUsuario, updateUsuario, getVendedores } from '../controllers/usuarios_controller.js'
import { authMiddleware } from '../middleware/authMiddleware.js'
import { roleMiddleware } from '../middleware/roleMiddleware.js'

const router = Router()

router.use(authMiddleware)

// Lista corta para asignar entregas
router.get('/vendedores', roleMiddleware('dueno', 'administracion', 'operacion'), getVendedores)

router.get('/', roleMiddleware('dueno'), getUsuarios)
router.post('/', roleMiddleware('dueno'), createUsuario)
router.put('/:id', roleMiddleware('dueno'), updateUsuario)

export default router
