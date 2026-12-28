import { useLayoutEffect, useRef } from 'react';

export function Modal({ role = 'dialog', labelledBy, describedBy, initialFocus, onCancel, small, children }) {
  const ref = useRef(null);

  useLayoutEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    dialog.showModal();
    initialFocus.current?.focus();
    return () => {
      dialog.close();
      if (opener?.isConnected && opener !== document.body) opener.focus();
      else document.getElementById('main-content')?.focus();
    };
  }, [initialFocus]);

  function wrapTab(event) {
    if (event.key !== 'Tab') return;
    const controls = [...ref.current.querySelectorAll('button:enabled, input:enabled, select:enabled, textarea:enabled, a[href]')]
      .filter((el) => el.tabIndex >= 0 && el.getClientRects().length);
    const first = controls[0];
    const last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <dialog ref={ref} role={role} aria-modal="true" aria-labelledby={labelledBy}
      aria-describedby={describedBy} className="modal-backdrop" onKeyDown={wrapTab}
      onCancel={(event) => { event.preventDefault(); onCancel(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <div className={small ? 'modal-panel modal-panel--sm' : 'modal-panel'}>{children}</div>
    </dialog>
  );
}
