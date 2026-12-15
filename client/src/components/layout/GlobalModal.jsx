import { useState } from 'react';
import { useUiStore } from '../../store/uiStore.js';
import { useSessionStore } from '../../store/sessionStore.js';
import { usePlayerStore } from '../../store/playerStore.js';
import { Modal } from '../common/Modal.jsx';
import { Button } from '../common/Button.jsx';
import { Feedback } from '../../features/common/AccountUI.jsx';
export function GlobalModal() {
  const { modal, closeModal } = useUiStore();
  const session = useSessionStore();
  if (!modal) return null;
  if (modal === 'rename')
    return (
      <RenameDialog
        name={session.name}
        onClose={closeModal}
        onSave={session.rename}
        busy={session.busy}
        error={session.error}
      />
    );
  if (modal === 'end')
    return (
      <Modal title="End this session?" onClose={closeModal}>
        <p>
          This session will end. Saved sessions can be resumed from your
          library.
        </p>
        <Feedback error={session.error} />
        <div className="modal-actions">
          <Button onClick={closeModal}>Keep listening</Button>
          <Button
            variant="primary"
            disabled={session.busy}
            onClick={async () => {
              const result = await session.end();
              if (result === false) return;
              usePlayerStore.getState().pause();
              closeModal();
            }}
          >
            End session
          </Button>
        </div>
      </Modal>
    );
  return (
    <Modal
      title={modal === 'profile' ? 'Your listening space' : 'All quiet for now'}
      onClose={closeModal}
    >
      <p>
        {modal === 'profile'
          ? 'Profiles and sign-in are not available in this Phase 1 research prototype.'
          : 'Notifications are a placeholder in Phase 1.'}
      </p>
      <Button onClick={closeModal}>Got it</Button>
    </Modal>
  );
}
function RenameDialog({ name, onClose, onSave, busy, error }) {
  const [value, setValue] = useState(name);
  return (
    <Modal title="Rename session" onClose={onClose}>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (value.trim()) {
            const result = await onSave(value);
            if (result === false) return;
            onClose();
          }
        }}
      >
        <label htmlFor="session-name">Session name</label>
        <input
          id="session-name"
          value={value}
          maxLength={60}
          required
          onChange={(event) => setValue(event.target.value)}
        />
        <p className="caption">
          Signed-in sessions persist in your private library. Guest exploration
          stays in memory.
        </p>
        <div className="modal-actions">
          <Button onClick={onClose}>Cancel</Button>
          <button
            className="btn btn-primary"
            type="submit"
            disabled={busy || !value.trim()}
          >
            Save name
          </button>
        </div>
        <Feedback error={error} />
      </form>
    </Modal>
  );
}
