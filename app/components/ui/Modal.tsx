import React, { createContext, useContext, useEffect, useEffectEvent, useId, useRef } from 'react';

const ModalTitleId = createContext<string | undefined>(undefined);
const openDialogs: HTMLElement[] = [];
let previousOverflow = '';

const focusable = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), summary';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  children: React.ReactNode;
  title?: string; // For backward compatibility
  maxWidth?: string;
  style?: React.CSSProperties;
}

export function Modal({ isOpen, onClose, title, maxWidth, style, children }: ModalProps) {
  const titleId = useId();
  const container = useRef<HTMLDivElement>(null);
  const close = useEffectEvent(onClose);

  useEffect(() => {
    const dialog = container.current;
    if (!isOpen || !dialog) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    if (openDialogs.length === 0) {
      previousOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    openDialogs.push(dialog);
    dialog.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (!dialog || openDialogs.at(-1) !== dialog) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
      if (event.key !== 'Tab') return;
      const controls = Array.from(dialog.querySelectorAll<HTMLElement>(focusable))
        .filter(element => element.tabIndex >= 0 && !element.matches(':disabled') && element.getClientRects().length > 0);
      const first = controls[0];
      const last = controls.at(-1);
      const active = document.activeElement;
      if (!first || !last) {
        event.preventDefault();
      } else if (event.shiftKey && (active === first || active === dialog || !dialog.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      const wasTop = openDialogs.at(-1) === dialog;
      const index = openDialogs.indexOf(dialog);
      if (index !== -1) openDialogs.splice(index, 1);
      if (openDialogs.length === 0) document.body.style.overflow = previousOverflow;
      if (!wasTop) return;
      const next = openDialogs.at(-1);
      if (opener?.isConnected && (!next || next.contains(opener))) opener.focus();
      else next?.focus();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const containerStyle = {
    ...(maxWidth ? { maxWidth } : {}),
    ...(style || {})
  };

  return (
    <ModalTitleId.Provider value={titleId}>
      <div className="modal-overlay">
        <div ref={container} className="modal-container" role="dialog" aria-modal="true" aria-labelledby={titleId}
          tabIndex={-1} style={containerStyle}>
          {title ? (
            <>
              <ModalHeader title={title} onClose={onClose} />
              <ModalBody>{children}</ModalBody>
            </>
          ) : children}
        </div>
      </div>
    </ModalTitleId.Provider>
  );
}

interface ModalHeaderProps {
  title: string;
  onClose?: () => void;
}

export function ModalHeader({ title, onClose }: ModalHeaderProps) {
  const titleId = useContext(ModalTitleId);
  return (
    <div className="modal-header">
      <h2 id={titleId}>{title}</h2>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          className="modal-close-btn"
          aria-label="Đóng"
        >
          <span className="material-icons-round" style={{ fontSize: '20px' }}>close</span>
        </button>
      )}
    </div>
  );
}

interface ModalBodyProps {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}

export function ModalBody({ children, className = '', style }: ModalBodyProps) {
  return (
    <div className={`modal-body ${className}`} style={style}>
      {children}
    </div>
  );
}

interface ModalFooterProps {
  children: React.ReactNode;
}

export function ModalFooter({ children }: ModalFooterProps) {
  return (
    <div className="modal-footer">
      {children}
    </div>
  );
}
