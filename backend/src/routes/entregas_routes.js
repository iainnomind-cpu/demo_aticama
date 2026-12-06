import { Router } from 'express'
import { getEntregas, getEntregaById, createEntrega, registrarVenta, registrarPedido, registrarAbonoRuta, registrarIncidencia, cerrarEntrega } from '../controllers/entregas_controller.js'
import { authMiddleware } from '../middleware/authMiddleware.js'
import { roleMiddleware } from '../middleware/roleMiddleware.js'

const router = Router()

router.use(authMiddleware)

// El vendedor ve sus entregas; dueño, administración y operación ven todas (RLS)
router.get('/', roleMiddleware('dueno', 'administracion', 'operacion', 'vendedor'), getEntregas)
router.get('/:id', roleMiddleware('dueno', 'administracion', 'operacion', 'vendedor'), getEntregaById)

// El vendedor registra la venta en su entrega
router.post('/:id/ventas', roleMiddleware('vendedor', 'dueno', 'operacion'), registrarVenta)
router.post('/:id/pedidos', roleMiddleware('vendedor', 'dueno', 'operacion'), registrarPedido)
router.post('/:id/abonos', roleMiddleware('vendedor', 'dueno', 'operacion'), registrarAbonoRuta)
router.post('/:id/incidencias', roleMiddleware('vendedor', 'dueno', 'operacion'), registrarIncidencia)

// Abren y cierran rutas (cargan la camioneta y cobran el dinero)
router.post('/', roleMiddleware('dueno', 'administracion', 'operacion'), createEntrega)
router.post('/:id/cerrar', roleMiddleware('dueno', 'administracion', 'operacion'), cerrarEntrega)

export default router
