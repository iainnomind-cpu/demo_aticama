import { Router } from 'express'
import { authMiddleware } from '../middleware/authMiddleware.js'
import { roleMiddleware } from '../middleware/roleMiddleware.js'
import { getSaldos, getEstadoCuenta, registrarAbono, getCargos, resolverCargo } from '../controllers/cobranza_controller.js'

const router = Router()

router.use(authMiddleware)

// Cuentas por cobrar: la oficina consulta y registra pagos
router.get('/saldos', roleMiddleware('dueno', 'administracion', 'operacion'), getSaldos)
router.get('/clientes/:id', roleMiddleware('dueno', 'administracion', 'operacion'), getEstadoCuenta)
router.post('/abonos', roleMiddleware('dueno', 'administracion', 'operacion'), registrarAbono)

// Faltantes de vendedores: el vendedor ve los suyos; dueño y administración los resuelven
router.get('/cargos', roleMiddleware('dueno', 'administracion', 'operacion', 'vendedor'), getCargos)
router.put('/cargos/:id', roleMiddleware('dueno', 'administracion'), resolverCargo)

export default router
