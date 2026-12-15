import { Link } from 'react-router-dom';
import { QueuePanel } from '../features/queue/QueuePanel.jsx';
import { PageHeading } from '../features/common/AccountUI.jsx';

export function QueuePage() {
  return (
    <div className="account-page queue-page">
      <PageHeading
        title="Playback queue"
        action={
          <Link className="btn btn-secondary" to="/search">
            Discover tracks
          </Link>
        }
      >
        User-controlled listening queue. Manage track order, shuffle, and repeat
        behavior.
      </PageHeading>
      <div className="account-panel">
        <QueuePanel />
      </div>
    </div>
  );
}
