import { Router } from 'express'
import { getMarcas, createMarca, getProductos, createProducto, updateProducto, deleteProducto, getEscalas, guardarEscalas } from '../controllers/productos_controller.js'
import { authMiddleware } from '../middleware/authMiddleware.js'
import { roleMiddleware } from '../middleware/roleMiddleware.js'

const router = Router()

router.use(authMiddleware)

// Todos leen el catálogo de sus empresas (el vendedor lo necesita para vender)
router.get('/marcas', getMarcas)
router.get('/escalas', getEscalas)
router.get('/', getProductos)

// Catálogo y precios: dueño y administración
router.post('/marcas', roleMiddleware('dueno', 'administracion'), createMarca)
router.post('/', roleMiddleware('dueno', 'administracion'), createProducto)
router.put('/escalas', roleMiddleware('dueno', 'administracion'), guardarEscalas)
router.put('/:id', roleMiddleware('dueno', 'administracion'), updateProducto)
router.delete('/:id', roleMiddleware('dueno', 'administracion'), deleteProducto)

export default router
