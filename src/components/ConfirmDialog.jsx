import { useRef } from 'react';

import { Modal } from './Modal.jsx';

export function ConfirmDialog({ open, title, message, confirmLabel = 'Delete', onConfirm, onCancel }) {
  const cancelRef = useRef(null);

  if (!open) return null;

  return (
    <Modal small role="alertdialog" labelledBy="confirm-dialog-title" describedBy="confirm-dialog-desc"
      initialFocus={cancelRef} onCancel={onCancel}>
      <h2 id="confirm-dialog-title" className="modal-title">
        {title}
      </h2>
      <p id="confirm-dialog-desc" className="modal-desc">
        {message}
      </p>
      <div className="modal-actions">
        <button type="button" ref={cancelRef} className="btn btn-secondary" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="btn btn-danger" onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
