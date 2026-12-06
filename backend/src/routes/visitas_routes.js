import { Router } from 'express'
import { authMiddleware } from '../middleware/authMiddleware.js'
import { roleMiddleware } from '../middleware/roleMiddleware.js'
import { registrarEvento, getJornadas, getSinVisitar, getPosventa } from '../controllers/visitas_controller.js'

const router = Router()
router.use(authMiddleware)

// El celular del vendedor marca llegada y salida (se valida que la entrega sea suya)
router.post('/eventos', registrarEvento)

// Oficina: jornada de cada vendedor, clientes desatendidos y posventa
const oficina = roleMiddleware('dueno', 'administracion', 'operacion')
router.get('/jornadas', oficina, getJornadas)
router.get('/sin-visitar', oficina, getSinVisitar)
router.get('/posventa', oficina, getPosventa)

export default router
