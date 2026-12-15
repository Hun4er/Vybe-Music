import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuthStore } from '../store/auth.store.js';
import { safeDestination } from '../utils/safeDestination.js';
export function GuestRoute() {
  const { initialized, user } = useAuthStore();
  const location = useLocation();
  if (!initialized) return <p role="status">Restoring your session…</p>;
  return user ? (
    <Navigate to={safeDestination(location.state?.from)} replace />
  ) : (
    <Outlet />
  );
}
