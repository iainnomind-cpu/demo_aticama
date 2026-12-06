import { Router } from 'express'
import {
  getClientes, createCliente, updateCliente, deleteCliente,
  buscarDuplicados, subirFoto, getResumen,
} from '../controllers/clientes_controller.js'
import { importarClientes } from '../controllers/importacion_controller.js'
import { authMiddleware } from '../middleware/authMiddleware.js'
import { roleMiddleware } from '../middleware/roleMiddleware.js'

const router = Router()

router.use(authMiddleware)

const CON_CLIENTES = ['dueno', 'administracion', 'operacion', 'vendedor']

// El vendedor ve los que registró y los de sus rutas (RLS)
router.get('/', roleMiddleware(...CON_CLIENTES), getClientes)
router.get('/:id/resumen', roleMiddleware(...CON_CLIENTES), getResumen)

// Alta rápida en campo: también el vendedor
router.post('/duplicados', roleMiddleware(...CON_CLIENTES), buscarDuplicados)
router.post('/importar', roleMiddleware('dueno', 'operacion'), importarClientes)
router.post('/', roleMiddleware(...CON_CLIENTES), createCliente)
router.post('/:id/foto', roleMiddleware(...CON_CLIENTES), subirFoto)
// El vendedor solo puede corregir los clientes que él registró (RLS)
router.put('/:id', roleMiddleware(...CON_CLIENTES), updateCliente)
router.delete('/:id', roleMiddleware('dueno', 'administracion', 'operacion'), deleteCliente)

export default router
