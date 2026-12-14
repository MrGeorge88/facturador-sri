'use client';
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Boton } from './Boton';
import { cx } from './cx';

/**
 * Confirmación dentro de la página (no emergente), con el verbo explícito en el botón.
 * Muéstrela donde estaba la acción: `{pidiendo && <Confirmacion verbo="Anular venta" mensaje="…" onConfirmar={…} onCancelar={…} />}`
 * Foco inicial en "Cancelar" para evitar confirmar por error; Esc cancela.
 */
export function Confirmacion({
  titulo, mensaje, verbo, textoCancelar = 'No, volver', peligro = false, cargando = false, onConfirmar, onCancelar, className,
}: {
  titulo?: ReactNode; mensaje: ReactNode;
  /** Verbo de la acción, tal cual dirá el botón: "Anular venta", "Aplicar conteo". */
  verbo: string;
  textoCancelar?: string; peligro?: boolean; cargando?: boolean;
  onConfirmar: () => void; onCancelar: () => void; className?: string;
}) {
  const cancelar = useRef<HTMLButtonElement>(null);
  const caja = useRef<HTMLDivElement>(null);
  useEffect(() => {
    caja.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    cancelar.current?.focus({ preventScroll: true });
  }, []);
  const teclas = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onCancelar(); } };
  return (
    <div
      ref={caja} role="alertdialog" aria-label={typeof titulo === 'string' ? titulo : verbo} onKeyDown={teclas}
      className={cx('rounded-xl border-2 bg-white p-4 sm:p-5', peligro ? 'border-peligro bg-peligro-claro/40' : 'border-aviso bg-aviso-claro/50', className)}
    >
      {titulo ? <p className="mb-1 font-display text-xl font-bold uppercase tracking-wide text-tinta">{titulo}</p> : null}
      <div className="text-lg text-tinta">{mensaje}</div>
      <div className="mt-4 flex flex-wrap gap-3">
        <Boton variante={peligro ? 'peligro' : 'primario'} cargando={cargando} onClick={onConfirmar}>{verbo}</Boton>
        <Boton ref={cancelar} variante="secundario" onClick={onCancelar} disabled={cargando}>{textoCancelar}</Boton>
      </div>
    </div>
  );
}
