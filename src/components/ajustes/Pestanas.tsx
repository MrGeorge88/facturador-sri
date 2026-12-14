'use client';
import { useRef, type KeyboardEvent } from 'react';
import { cx } from '@/components/ui';

export interface PestanaDef { id: string; titulo: string }

/** Pestañas de la pantalla de Ajustes (en teléfono se desplazan de lado). */
export function Pestanas({ pestanas, activa, onCambio }: { pestanas: PestanaDef[]; activa: string; onCambio: (id: string) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const teclas = (e: KeyboardEvent, i: number) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const j = (i + d + pestanas.length) % pestanas.length;
    onCambio(pestanas[j].id);
    refs.current[j]?.focus();
  };
  return (
    <div role="tablist" aria-label="Secciones de ajustes" className="-mx-4 mb-5 flex gap-1 overflow-x-auto border-b border-borde px-4 sm:mx-0 sm:px-0">
      {pestanas.map((p, i) => {
        const sel = p.id === activa;
        return (
          <button
            key={p.id} ref={(el) => { refs.current[i] = el; }} role="tab" id={`pest-${p.id}`} aria-selected={sel} aria-controls={`panel-${p.id}`}
            tabIndex={sel ? 0 : -1} type="button" onClick={() => onCambio(p.id)} onKeyDown={(e) => teclas(e, i)}
            className={cx(
              'min-h-control flex-none whitespace-nowrap border-b-4 px-4 font-display text-lg font-bold uppercase tracking-wide transition-colors',
              sel ? 'border-marca text-marca' : 'border-transparent text-suave hover:text-tinta',
            )}
          >
            {p.titulo}
          </button>
        );
      })}
    </div>
  );
}
