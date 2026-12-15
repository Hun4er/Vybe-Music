import { Link, useLocation } from 'react-router-dom';
import { EmptyState } from '../components/common/States.jsx';
const labels = {
  '/search': 'Search',
  '/queue': 'Upcoming music',
  '/library': 'Saved music',
  '/history': 'Listening history',
  '/settings': 'Settings',
};
export function Placeholder() {
  const { pathname, search } = useLocation();
  const query = new URLSearchParams(search).get('q');
  return (
    <EmptyState
      title={labels[pathname] || 'Page not found'}
      message={
        labels[pathname]
          ? `${query ? 'Search for “' + query + '”. ' : ''}This page is a Phase 1 placeholder. Live functionality is not available yet.`
          : 'This address doesn’t lead to a listening space.'
      }
      action={
        <Link to="/" className="btn btn-primary">
          Back to Discover
        </Link>
      }
    />
  );
}
