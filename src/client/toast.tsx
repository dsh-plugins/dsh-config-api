import * as React from 'react';
import { createPortal } from 'react-dom';

const TOAST_CSS = `
.dshc-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2000;display:inline-flex;align-items:center;gap:8px;max-width:min(92vw,480px);padding:8px 14px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2,#8885);background:var(--dsw-alias-bg-layer-2,Canvas);color:var(--dsw-alias-label-primary,CanvasText);box-shadow:var(--dsw-elevation-panel,0 8px 24px #0003);font:13px/1.4 system-ui}
`;

export function ConfigToast({
  text,
  success,
  onDone,
}: {
  text: string;
  success: boolean;
  onDone(): void;
}): React.ReactElement | null {
  const latest = React.useRef(onDone);
  latest.current = onDone;

  React.useEffect(() => {
    const timer = setTimeout(() => latest.current(), 2400);
    return () => clearTimeout(timer);
  }, []);

  const node = (
    <div className="dshc-toast" role="status" aria-live="polite">
      <style>{TOAST_CSS}</style>
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        style={{
          flex: 'none',
          color: success
            ? 'var(--dsw-alias-state-success-primary,#2e7d32)'
            : 'var(--dsw-alias-state-error-primary,#d33)',
        }}
      >
        <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.5" />
        <path
          d={success ? 'm5 8 2 2 4-4' : 'M8 4.5v4M8 11h.01'}
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span>{text}</span>
    </div>
  );

  if (typeof document === 'undefined' || !document.body) {
    return node;
  }
  return createPortal(node, document.body);
}
