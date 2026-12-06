import { Router } from 'express'
import { getRutas, createRuta, updateRuta, asignarClientes, deleteRuta } from '../controllers/rutas_controller.js'
import { authMiddleware } from '../middleware/authMiddleware.js'
import { roleMiddleware } from '../middleware/roleMiddleware.js'

const router = Router()

router.use(authMiddleware)

// Las rutas son compartidas entre las dos empresas
router.get('/', roleMiddleware('dueno', 'administracion', 'operacion', 'vendedor'), getRutas)

router.post('/', roleMiddleware('dueno', 'operacion'), createRuta)
router.put('/:id', roleMiddleware('dueno', 'operacion'), updateRuta)
router.post('/:id/clientes', roleMiddleware('dueno', 'operacion'), asignarClientes)
router.delete('/:id', roleMiddleware('dueno', 'operacion'), deleteRuta)

export default router
