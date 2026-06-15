import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuthStore } from './lib/auth';
import { Shell } from './components/Shell';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { Queue } from './pages/Queue';
import { CreateRepair } from './pages/CreateRepair';
import { RoDetail } from './pages/RoDetail';
import { RailDemo } from './pages/RailDemo';
import { DeviceLoans } from './pages/DeviceLoans';
import { Warehouse } from './pages/Warehouse';
import { Admin } from './pages/Admin';
import { Audit } from './pages/Audit';
import { ReportsPage } from './pages/Reports';

export function App() {
  const user = useAuthStore((s) => s.user);
  if (!user) {
    return (
      <Routes>
        <Route path="*" element={<Login />} />
      </Routes>
    );
  }
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route path="/" element={<Dashboard />} />
        <Route path="/queue" element={<Queue />} />
        <Route path="/repairs/new" element={<CreateRepair />} />
        <Route path="/repairs/:id" element={<RoDetail />} />
        <Route path="/rail-demo" element={<RailDemo />} />
        <Route path="/loans" element={<DeviceLoans />} />
        <Route path="/warehouse" element={<Warehouse />} />
        <Route path="/admin" element={<Admin />} />
        <Route path="/audit" element={<Audit />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
