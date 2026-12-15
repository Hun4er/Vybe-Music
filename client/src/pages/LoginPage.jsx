import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AudioLines } from 'lucide-react';
import { Field, Feedback } from '../features/common/AccountUI.jsx';
import { authService } from '../services/auth.service.js';
import { apiMessage } from '../services/api.js';
import { safeDestination } from '../utils/safeDestination.js';

export function LoginPage({ registration = false }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    if (registration && body.password !== body.confirmPassword) {
      setError('Passwords must match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await authService[registration ? 'register' : 'login'](body);
      navigate(safeDestination(location.state?.from), { replace: true });
    } catch (error) {
      setError(apiMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth-page">
      <section className="auth-card">
        <Link to="/" className="auth-brand">
          <span className="brand-mark">
            <AudioLines />
          </span>
          VYBE
        </Link>
        <div>
          <h1>{registration ? 'Create your account' : 'Welcome back'}</h1>
          <p>
            {registration
              ? 'A listening space that belongs to you.'
              : 'Sign in to continue your listening sessions.'}
          </p>
        </div>
        <form className="account-form" onSubmit={submit}>
          {registration && (
            <Field
              label="Display name"
              name="displayName"
              autoComplete="nickname"
              required
              maxLength={80}
            />
          )}
          <Field
            label="Email address"
            name="email"
            type="email"
            autoComplete="email"
            required
            maxLength={254}
          />
          <Field
            label="Password"
            name="password"
            type="password"
            autoComplete={registration ? 'new-password' : 'current-password'}
            required
            minLength={registration ? 12 : undefined}
            maxLength={128}
            hint={
              registration
                ? 'Use 12–128 characters. Long passphrases are welcome.'
                : undefined
            }
          />
          {registration && (
            <Field
              label="Confirm password"
              name="confirmPassword"
              type="password"
              autoComplete="new-password"
              required
              minLength={12}
              maxLength={128}
            />
          )}
          <Feedback error={error} />
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy
              ? 'Please wait…'
              : registration
                ? 'Create account'
                : 'Sign in'}
          </button>
        </form>
        <p className="auth-switch">
          {registration ? 'Already have an account? ' : 'New to VYBE? '}
          <Link
            to={registration ? '/login' : '/register'}
            state={location.state}
          >
            {registration ? 'Sign in' : 'Create an account'}
          </Link>
        </p>
        <Link className="caption" to="/">
          Continue exploring without an account
        </Link>
      </section>
    </main>
  );
}
