import { useState } from 'react';
import { Modal } from '../../components/common/Modal.jsx';
import { Field, Feedback } from '../common/AccountUI.jsx';
import { apiMessage } from '../../services/api.js';
export function PlaylistForm({ playlist, onClose, onSave }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Modal
      title={playlist ? 'Edit playlist' : 'Create playlist'}
      onClose={() => !busy && onClose()}
    >
      <form
        className="account-form"
        onSubmit={async (event) => {
          event.preventDefault();
          const body = Object.fromEntries(new FormData(event.currentTarget));
          setBusy(true);
          try {
            await onSave(body);
            onClose();
          } catch (error) {
            setError(apiMessage(error));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field
          label="Playlist name"
          name="name"
          required
          maxLength={100}
          defaultValue={playlist?.name || ''}
        />
        <Field
          label="Description"
          name="description"
          maxLength={1000}
          defaultValue={playlist?.description || ''}
        />
        <p className="caption">Only you can access this playlist.</p>
        <Feedback error={error} />
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Saving…' : playlist ? 'Save playlist' : 'Create playlist'}
        </button>
      </form>
    </Modal>
  );
}
