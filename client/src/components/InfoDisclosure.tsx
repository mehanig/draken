import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Info } from 'lucide-react';
import './InfoDisclosure.css';

/** Inline "i" icon. Place it inside an `.info-row` next to the line it explains; its text opens as a panel below that row. */
export function InfoDisclosure({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null), [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (ref.current && !ref.current.contains(event.target as Node)) ref.current.open = false; };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  return <details ref={ref} className="info-disclosure" onToggle={event => setOpen(event.currentTarget.open)} onKeyDown={event => {
    if (event.key === 'Escape' && event.currentTarget.open) {
      event.preventDefault(); event.stopPropagation(); event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
    }
  }}>
    <summary aria-label={label} title={label}><Info size={18} aria-hidden="true" /></summary>
    <div className="info-content">{children}</div>
  </details>;
}
