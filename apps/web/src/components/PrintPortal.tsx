import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { fitSheetToPage } from './TimetableSheet';

/**
 * Renders `children` into a body-level #print-root, opens the browser print dialog once the
 * sheets (and the seal image) are ready, then calls `onDone`. Screen UI is hidden only while printing.
 */
export function PrintPortal({ children, onDone }: { children: ReactNode; onDone: () => void }) {
  const [host] = useState(() => {
    const el = document.createElement('div');
    el.id = 'print-root';
    return el;
  });

  useEffect(() => {
    document.body.appendChild(host);
    document.body.classList.add('printing');
    let cancelled = false;
    const finish = () => {
      document.body.classList.remove('printing');
      onDone();
    };
    window.addEventListener('afterprint', finish, { once: true });
    // Wait for the seal to load (not decode(): the root is display:none on screen), then print.
    const loaded = (img: HTMLImageElement) =>
      img.complete
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            img.addEventListener('load', () => resolve(), { once: true });
            img.addEventListener('error', () => resolve(), { once: true });
          });
    // The Thai font and the seal make each sheet taller: measure again once both are in, then print,
    // so every timetable stays on one page.
    void Promise.all([...[...host.querySelectorAll('img')].map(loaded), document.fonts?.ready]).then(() => {
      if (cancelled) return;
      host.querySelectorAll<HTMLElement>('.tt-sheet').forEach(fitSheetToPage);
      setTimeout(() => !cancelled && window.print(), 50);
    });
    return () => {
      cancelled = true;
      window.removeEventListener('afterprint', finish);
      document.body.classList.remove('printing');
      host.remove();
    };
  }, [host, onDone]);

  return createPortal(children, host);
}
