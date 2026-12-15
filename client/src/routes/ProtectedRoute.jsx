import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuthStore } from '../store/auth.store.js';
export function ProtectedRoute() {
  const { initialized, user } = useAuthStore();
  const location = useLocation();
  if (!initialized) return <p role="status">Restoring your session…</p>;
  if (!user)
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: location.pathname + location.search }}
      />
    );
  return <Outlet />;
}
