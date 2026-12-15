import { Music2, CircleAlert } from 'lucide-react';
import { Button } from './Button.jsx';
export function EmptyState({ title = 'Nothing here yet', message, action }) {
  return (
    <div className="state-panel">
      <Music2 aria-hidden="true" />
      <h2>{title}</h2>
      <p>{message}</p>
      {action}
    </div>
  );
}
export function ErrorState({ message = 'Something went wrong.', onRetry }) {
  return (
    <div className="state-panel" role="alert">
      <CircleAlert aria-hidden="true" />
      <h2>Something needs attention</h2>
      <p>{message}</p>
      {onRetry && <Button onClick={onRetry}>Try again</Button>}
    </div>
  );
}
export function LoadingSkeleton() {
  return (
    <div role="status" aria-label="Loading" className="skeleton">
      <span className="sr-only">Loading…</span>
    </div>
  );
}
