import { Router } from 'express'
import { authMiddleware } from '../middleware/authMiddleware.js'
import { roleMiddleware } from '../middleware/roleMiddleware.js'
import {
  getProveedores, createProveedor, updateProveedor, deleteProveedor, getEstadoProveedor,
  getSugerida, getOrdenes, crearOrden, marcarEnviada, cancelarOrden,
  getRecepciones, registrarRecepcion, registrarPago,
} from '../controllers/compras_controller.js'

const router = Router()

// Compras: Carlos en Aticama, Conchita (administración) en Litibú
router.use(authMiddleware, roleMiddleware('dueno', 'administracion'))

router.get('/proveedores', getProveedores)
router.post('/proveedores', createProveedor)
router.put('/proveedores/:id', updateProveedor)
router.delete('/proveedores/:id', deleteProveedor)
router.get('/proveedores/:id/estado', getEstadoProveedor)

router.get('/sugerida', getSugerida)
router.get('/ordenes', getOrdenes)
router.post('/ordenes', crearOrden)
router.post('/ordenes/:id/enviada', marcarEnviada)
router.post('/ordenes/:id/cancelar', cancelarOrden)

router.get('/recepciones', getRecepciones)
router.post('/recepciones', registrarRecepcion)
router.post('/pagos', registrarPago)

export default router
