import { AppRoutes } from './routes/AppRoutes.jsx';
import { ErrorBoundary } from './components/common/ErrorBoundary.jsx';
import { useEffect } from 'react';
import { authService } from './services/auth.service.js';
export default function App() {
  useEffect(() => {
    authService.initialize();
  }, []);
  return (
    <ErrorBoundary>
      <AppRoutes />
    </ErrorBoundary>
  );
}
