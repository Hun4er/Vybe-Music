import { useState, useId } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Modal } from '../../components/common/Modal.jsx';

export function Field({ label, type = 'text', hint, ...props }) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  return (
    <div className="account-field">
      <label htmlFor={id}>{label}</label>
      <div className="field-control">
        <input
          id={id}
          type={type === 'password' && visible ? 'text' : type}
          aria-describedby={hint ? id + '-hint' : undefined}
          {...props}
        />
        {type === 'password' && (
          <button
            type="button"
            className="icon-button"
            aria-label={(visible ? 'Hide ' : 'Show ') + label.toLowerCase()}
            onClick={() => setVisible(!visible)}
          >
            {visible ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        )}
      </div>
      {hint && (
        <p className="caption" id={id + '-hint'}>
          {hint}
        </p>
      )}
    </div>
  );
}
export function Feedback({ error, notice }) {
  return (
    <>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="form-notice" role="status">
          {notice}
        </p>
      )}
    </>
  );
}
export function PageHeading({ title, children, action }) {
  return (
    <header className="account-heading">
      <div>
        <h1>{title}</h1>
        {children && <p>{children}</p>}
      </div>
      {action}
    </header>
  );
}
export function Pagination({ data, setPage }) {
  if (!data || (data.total <= data.limit && data.page <= 1)) return null;
  return (
    <nav className="account-actions" aria-label="Pagination">
      <button
        className="btn btn-secondary"
        disabled={data.page <= 1}
        onClick={() => setPage(data.page - 1)}
      >
        Previous page
      </button>
      <span>Page {data.page}</span>
      <button
        className="btn btn-secondary"
        disabled={!data.hasMore}
        onClick={() => setPage(data.page + 1)}
      >
        Next page
      </button>
    </nav>
  );
}
export function ConfirmDialog({ title, children, onClose, onConfirm }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Modal title={title} onClose={() => !busy && onClose()}>
      <p>{children}</p>
      <Feedback error={error} />
      <div className="modal-actions">
        <button className="btn btn-secondary" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn btn-primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onConfirm();
              onClose();
            } catch {
              setError('Unable to complete this action. Please try again.');
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Working…' : 'Confirm'}
        </button>
      </div>
    </Modal>
  );
}
