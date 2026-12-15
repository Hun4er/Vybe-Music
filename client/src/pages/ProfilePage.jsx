import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { UserRound } from 'lucide-react';
import { useAuthStore } from '../store/auth.store.js';
import { userService } from '../services/user.service.js';
import { authService } from '../services/auth.service.js';
import { apiMessage } from '../services/api.js';
import { PageHeading, Field, Feedback } from '../features/common/AccountUI.jsx';
export function ProfilePage() {
  const user = useAuthStore((state) => state.user);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  return (
    <div className="account-page">
      <PageHeading title="Your profile">Your own corner of VYBE.</PageHeading>
      <section className="account-panel profile-panel">
        <div className="profile-avatar">
          <UserRound size={42} />
        </div>
        <form
          className="account-form"
          onSubmit={async (event) => {
            event.preventDefault();
            const displayName = new FormData(event.currentTarget)
              .get('displayName')
              .trim();
            setBusy(true);
            setError('');
            setNotice('');
            try {
              const updated = await userService.update({ displayName });
              useAuthStore.setState({ user: updated });
              setNotice('Profile saved.');
            } catch (error) {
              setError(apiMessage(error));
            } finally {
              setBusy(false);
            }
          }}
        >
          <h2>Profile details</h2>
          <Field
            label="Display name"
            name="displayName"
            required
            maxLength={80}
            defaultValue={user.displayName}
          />
          <Field
            label="Email address"
            type="email"
            value={user.email}
            readOnly
            hint="Email changes and email verification are not available yet."
          />
          <Feedback error={error} notice={notice} />
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save profile'}
          </button>
        </form>
      </section>
      <section className="account-panel account-actions">
        <Link className="btn btn-secondary" to="/settings">
          Listening preferences
        </Link>
        <Link className="btn btn-secondary" to="/history">
          Listening history
        </Link>
        <button
          className="btn btn-secondary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await authService.logout();
              navigate('/');
            } catch (error) {
              setError(apiMessage(error));
            } finally {
              setBusy(false);
            }
          }}
        >
          Sign out
        </button>
      </section>
    </div>
  );
}
