import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import ProtectedRoute from './components/ProtectedRoute'
import AppLayout, { NAV_ROL } from './components/AppLayout'

import LoginPage from './pages/LoginPage'
import DashboardPage from './pages/DashboardPage'
import InsumosPage from './pages/InsumosPage'
import ProductosPage from './pages/ProductosPage'
import RecetasPage from './pages/RecetasPage'
import ProduccionPage from './pages/ProduccionPage'
import ClientesPage from './pages/ClientesPage'
import RutasPage from './pages/RutasPage'
import EntregasPage from './pages/EntregasPage'
import EntregaDetallePage from './pages/EntregaDetallePage'
import UsuariosPage from './pages/UsuariosPage'
import BitacoraPage from './pages/BitacoraPage'
import MapaPage from './pages/MapaPage'
import CobranzaPage from './pages/CobranzaPage'
import LotesPage from './pages/LotesPage'
import ComprasPage from './pages/ComprasPage'
import ProveedoresPage from './pages/ProveedoresPage'
import VisitasPage from './pages/VisitasPage'
import ReportesPage from './pages/ReportesPage'

// Si el rol no tiene el módulo, regresa al inicio (la API también lo bloquea)
function ConPermiso({ modulo, children }) {
  const { perfil } = useAuth()
  if (modulo && perfil && !(NAV_ROL[perfil.rol] ?? []).includes(modulo)) return <Navigate to="/" replace />
  return children
}

// HOC: Protege la ruta Y la envuelve en AppLayout
function PrivatePage({ element, modulo }) {
  return (
    <ProtectedRoute>
      <AppLayout>
        <ConPermiso modulo={modulo}>{element}</ConPermiso>
      </AppLayout>
    </ProtectedRoute>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />

          <Route path="/"           element={<PrivatePage element={<DashboardPage />} />} />
          <Route path="/insumos"    element={<PrivatePage modulo="insumos"    element={<InsumosPage />} />} />
          <Route path="/productos"  element={<PrivatePage modulo="productos"  element={<ProductosPage />} />} />
          <Route path="/recetas"    element={<PrivatePage modulo="recetas"    element={<RecetasPage />} />} />
          <Route path="/produccion" element={<PrivatePage modulo="produccion" element={<ProduccionPage />} />} />
          <Route path="/lotes"      element={<PrivatePage modulo="lotes"      element={<LotesPage />} />} />
          <Route path="/compras"    element={<PrivatePage modulo="compras"    element={<ComprasPage />} />} />
          <Route path="/proveedores" element={<PrivatePage modulo="proveedores" element={<ProveedoresPage />} />} />
          <Route path="/visitas"    element={<PrivatePage modulo="visitas"    element={<VisitasPage />} />} />
          <Route path="/reportes"   element={<PrivatePage modulo="reportes"   element={<ReportesPage />} />} />
          <Route path="/clientes"   element={<PrivatePage modulo="clientes"   element={<ClientesPage />} />} />
          <Route path="/mapa"       element={<PrivatePage modulo="mapa"       element={<MapaPage />} />} />
          <Route path="/rutas"      element={<PrivatePage modulo="rutas"      element={<RutasPage />} />} />
          <Route path="/entregas"   element={<PrivatePage modulo="entregas"   element={<EntregasPage />} />} />
          <Route path="/entregas/:id" element={<PrivatePage modulo="entregas" element={<EntregaDetallePage />} />} />
          <Route path="/cobranza"   element={<PrivatePage modulo="cobranza"   element={<CobranzaPage />} />} />
          <Route path="/usuarios"   element={<PrivatePage modulo="usuarios"   element={<UsuariosPage />} />} />
          <Route path="/bitacora"   element={<PrivatePage modulo="bitacora"   element={<BitacoraPage />} />} />

          {/* Catch-all */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  )
}
