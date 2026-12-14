'use client';
import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from './cx';

export interface OpcionChip<T extends string | number = string> {
  valor: T;
  etiqueta: ReactNode;
  deshabilitada?: boolean;
}

/**
 * Selección única en botones grandes (método de pago, margen, filtros). Flechas ← → cambian la opción.
 * `<Chips etiqueta="Margen" opciones={[{valor:30,etiqueta:'30%'}]} valor={m} onCambio={setM} />`
 */
export function Chips<T extends string | number = string>({
  opciones, valor, onCambio, etiqueta, bloque = false, className,
}: {
  opciones: OpcionChip<T>[]; valor: T | null; onCambio: (v: T) => void;
  /** Nombre accesible del grupo. */
  etiqueta?: string; bloque?: boolean; className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const mover = (i: number, d: number) => {
    const n = opciones.length;
    for (let k = 1; k <= n; k++) {
      const j = (i + d * k + n * k) % n;
      if (!opciones[j].deshabilitada) { onCambio(opciones[j].valor); refs.current[j]?.focus(); return; }
    }
  };
  const teclas = (e: KeyboardEvent, i: number) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); mover(i, 1); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); mover(i, -1); }
  };
  const idxSel = opciones.findIndex((o) => o.valor === valor);
  return (
    <div role="radiogroup" aria-label={etiqueta} className={cx('flex flex-wrap gap-2', className)}>
      {opciones.map((o, i) => {
        const sel = o.valor === valor;
        return (
          <button
            key={String(o.valor)} ref={(el) => { refs.current[i] = el; }}
            type="button" role="radio" aria-checked={sel} disabled={o.deshabilitada}
            tabIndex={sel || (idxSel < 0 && i === 0) ? 0 : -1}
            onClick={() => onCambio(o.valor)} onKeyDown={(e) => teclas(e, i)}
            className={cx(
              'min-h-control rounded-lg border-2 px-5 text-base font-semibold transition-colors disabled:opacity-50',
              bloque && 'flex-1',
              sel ? 'border-marca bg-marca text-white' : 'border-borde-fuerte bg-white text-tinta hover:border-tinta hover:bg-fondo-suave',
            )}
          >
            {o.etiqueta}
          </button>
        );
      })}
    </div>
  );
}
