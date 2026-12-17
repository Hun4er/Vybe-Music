import { Pencil, Bookmark, X } from 'lucide-react';
import { Button } from '../common/Button.jsx';
import { EmotionalProgression } from './EmotionalProgression.jsx';
import { useSessionStore } from '../../store/sessionStore.js';
import { useUiStore } from '../../store/uiStore.js';
import { useAuthStore } from '../../store/auth.store.js';
import { useNavigate } from 'react-router-dom';
export function SessionHeader() {
  const { name, saved, save, status, busy, persisted, isSupportedSeed } =
    useSessionStore();
  const user = useAuthStore((state) => state.user);
  const navigate = useNavigate();
  async function persist() {
    if (!user) {
      navigate('/login', { state: { from: '/session' } });
      return;
    }
    if (!persisted && !(await useSessionStore.getState().createPersistent()))
      return;
    await useSessionStore.getState().save();
    navigate('/session/' + useSessionStore.getState().id, { replace: true });
  }
  const openModal = useUiStore((state) => state.openModal);
  return (
    <header className="session-header">
      <div>
        <p className="caption">
          {isSupportedSeed
            ? 'Live session · Algorithm-driven recommendations'
            : 'Illustrative session · Sample recommendations'}
        </p>
        <h1>{name}</h1>
        <EmotionalProgression />
      </div>
      <div className="session-actions">
        <Button
          disabled={busy || status === 'ended'}
          onClick={() => openModal('rename')}
        >
          <Pencil size={15} />
          Rename
        </Button>
        <Button
          disabled={busy || saved || status === 'ended'}
          onClick={persisted ? save : persist}
        >
          <Bookmark size={15} />
          {saved ? 'Session saved' : 'Save session'}
        </Button>
        <Button
          disabled={busy || status === 'ended'}
          onClick={() => openModal('end')}
        >
          <X size={16} />
          End session
        </Button>
      </div>
      {saved && (
        <p className="caption save-notice" role="status">
          Saved to your private library.
        </p>
      )}
    </header>
  );
}
