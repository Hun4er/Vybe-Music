import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../store/auth.store.js';
import { userService } from '../services/user.service.js';
import { authService } from '../services/auth.service.js';
import { apiMessage } from '../services/api.js';
import {
  PageHeading,
  Field,
  Feedback,
  ConfirmDialog,
} from '../features/common/AccountUI.jsx';
export function SettingsPage() {
  const user = useAuthStore((state) => state.user);
  const navigate = useNavigate();
  const [preferences, setPreferences] = useState(user.preferences);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const toggle = (key, value) =>
    setPreferences((current) => ({
      ...current,
      [key]: current[key].includes(value)
        ? current[key].filter((item) => item !== value)
        : [...current[key], value],
    }));
  async function run(task, message) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await task();
      setNotice(message);
    } catch (error) {
      setError(apiMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="account-page">
      <PageHeading title="Settings">
        Your listening preferences and account security.
      </PageHeading>
      <Feedback error={error} notice={notice} />
      <form
        className="account-form"
        onSubmit={(event) => {
          event.preventDefault();
          run(async () => {
            const saved = await userService.updatePreferences(preferences);
            useAuthStore.setState({ user: { ...user, preferences: saved } });
          }, 'Preferences saved for future recommendations.');
        }}
      >
        <div className="settings-grid">
          <section className="account-panel">
            <h2>Listening preferences</h2>
            <p className="secondary">
              Stored for future use. No trained recommendation engine is active.
            </p>
            {Object.entries({
              languages: ['English', 'Hindi', 'Spanish', 'Japanese', 'French'],
              moods: ['Warm', 'Dreamy', 'Peaceful', 'Reflective', 'Focused'],
              genres: ['Ambient', 'Electronic', 'Acoustic', 'Indie', 'Lo-fi'],
            }).map(([key, values]) => (
              <fieldset key={key}>
                <legend>{key[0].toUpperCase() + key.slice(1)}</legend>
                <div className="preference-chips">
                  {[...new Set([...values, ...preferences[key]])].map(
                    (value) => (
                      <button
                        type="button"
                        key={value}
                        aria-pressed={preferences[key].includes(value)}
                        onClick={() => toggle(key, value)}
                      >
                        {value}
                      </button>
                    ),
                  )}
                </div>
              </fieldset>
            ))}
          </section>
          <section className="account-panel">
            <h2>Session default</h2>
            <fieldset>
              <legend className="caption">
                Your preferred recommendation mode
              </legend>
              {[
                [
                  'stay',
                  'Stay in the Vibe',
                  'Maintain the musical atmosphere.',
                ],
                [
                  'deeper',
                  'Go Deeper',
                  'Explore a more immersive feeling, not necessarily a sadder one.',
                ],
              ].map(([value, label, description]) => (
                <label className="mode-choice" key={value}>
                  <input
                    type="radio"
                    name="defaultMode"
                    value={value}
                    checked={preferences.defaultMode === value}
                    onChange={() =>
                      setPreferences({ ...preferences, defaultMode: value })
                    }
                  />
                  <span>
                    <strong>{label}</strong>
                    <small>{description}</small>
                  </span>
                </label>
              ))}
            </fieldset>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={preferences.allowExplicit}
                onChange={(event) =>
                  setPreferences({
                    ...preferences,
                    allowExplicit: event.target.checked,
                  })
                }
              />
              Allow explicit content when provider filtering becomes available
            </label>
          </section>
        </div>
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save preferences'}
        </button>
      </form>
      <section className="account-panel">
        <h2>Security &amp; password</h2>
        <form
          className="account-form"
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const body = Object.fromEntries(new FormData(form));
            if (body.password !== body.confirmPassword) {
              setError('Passwords must match.');
              return;
            }
            run(async () => {
              await userService.changePassword(body);
              form.reset();
            }, 'Password updated. Other refresh sessions have been revoked.');
          }}
        >
          <div className="password-grid">
            <Field
              label="Current password"
              name="currentPassword"
              type="password"
              required
              autoComplete="current-password"
            />
            <Field
              label="New password"
              name="password"
              type="password"
              required
              minLength={12}
              maxLength={128}
              autoComplete="new-password"
              hint="12–128 characters"
            />
            <Field
              label="Confirm new password"
              name="confirmPassword"
              type="password"
              required
              minLength={12}
              maxLength={128}
              autoComplete="new-password"
            />
          </div>
          <div className="account-actions">
            <button className="btn btn-primary" disabled={busy}>
              Update password
            </button>
            <button
              className="btn btn-secondary"
              type="button"
              onClick={() => setConfirm(true)}
            >
              Log out of all sessions
            </button>
          </div>
        </form>
        <p className="caption">
          Previously issued access tokens may remain valid for up to 15 minutes
          after revocation.
        </p>
      </section>
      {confirm && (
        <ConfirmDialog
          title="Log out of all sessions?"
          onClose={() => setConfirm(false)}
          onConfirm={async () => {
            await authService.logout(true);
            navigate('/login');
          }}
        >
          You will need to sign in again on each browser.
        </ConfirmDialog>
      )}
    </div>
  );
}
