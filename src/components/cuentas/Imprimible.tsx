'use client';
// Zona de impresión para tickets de 80 mm. Mientras `nodo` no sea null se monta una copia del contenido
// directamente en <body> (oculta en pantalla) y se llama a window.print(). Las reglas @media print están
// acotadas: solo existen mientras este componente está montado y solo esconden lo que NO es la zona.
import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const CSS = `
.zona-imp-cuentas { display: none; }
@media print {
  @page { size: 80mm auto; margin: 3mm; }
  body > *:not(.zona-imp-cuentas) { display: none !important; }
  html, body { background: #fff !important; height: auto !important; overflow: visible !important; }
  .zona-imp-cuentas { display: block !important; width: 74mm; color: #000; background: #fff;
    font-family: 'Courier New', monospace; font-size: 11.5px; line-height: 1.35; }
  .zona-imp-cuentas * { color: #000 !important; }
}
`;

export function Imprimible({ nodo, onTerminar }: { nodo: ReactNode | null; onTerminar: () => void }) {
  useEffect(() => {
    if (nodo === null) return;
    const fin = () => onTerminar();
    window.addEventListener('afterprint', fin, { once: true });
    const t = setTimeout(() => { try { window.print(); } catch { /* sin impresora */ } }, 60);
    // Respaldo: algunos navegadores no avisan afterprint.
    const r = setTimeout(fin, 120_000);
    return () => { clearTimeout(t); clearTimeout(r); window.removeEventListener('afterprint', fin); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodo]);
  if (nodo === null || typeof document === 'undefined') return null;
  return createPortal(
    <div className="zona-imp-cuentas" data-testid="zona-impresion">
      <style>{CSS}</style>
      {nodo}
    </div>,
    document.body,
  );
}
