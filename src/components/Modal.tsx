import {useEffect, useRef} from 'react';
import type {ReactNode} from 'react';
import {Icon} from './Icon.tsx';

interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}

export function Modal({open, title, onClose, children}: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      dialog.scrollTop = 0;
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, title]);

  return (
    <dialog id="modal" ref={ref} aria-labelledby="modalTitle" onClose={onClose}
      onClick={e => {
        if (e.target !== e.currentTarget) return;
        const box = e.currentTarget.getBoundingClientRect();
        if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) onClose();
      }}>
      <div className="modal-head">
        <h2 id="modalTitle">{title}</h2>
        <button id="dismiss" aria-label="关闭" onClick={onClose}><Icon name="close"/></button>
      </div>
      <div id="content">{children}</div>
    </dialog>
  );
}
