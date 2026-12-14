'use client';
import { forwardRef, useEffect, useRef, useState, type InputHTMLAttributes, type KeyboardEvent } from 'react';
import { cx } from './cx';
import { Icono } from './Icono';

export interface BuscadorProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onKeyDown' | 'type'> {
  valor: string;
  onCambio: (texto: string) => void;
  /** Flecha abajo (+1) o arriba (-1): mueva la fila resaltada de su lista. */
  onFlecha?: (direccion: 1 | -1) => void;
  /** Enter: elija la fila resaltada. */
  onEnter?: () => void;
  /** Esc con el campo vacío. (Esc con texto solo lo borra.) */
  onEscape?: () => void;
  autoEnfocar?: boolean;
}

/**
 * Campo de búsqueda grande con botón de borrar. Esc borra; ↑ ↓ y Enter se avisan por callbacks.
 * `<Buscador valor={q} onCambio={setQ} placeholder="Código o nombre" autoEnfocar {...lista.props} />`
 */
export const Buscador = forwardRef<HTMLInputElement, BuscadorProps>(function Buscador(
  { valor, onCambio, onFlecha, onEnter, onEscape, autoEnfocar, className, placeholder = 'Buscar…', ...resto },
  ref,
) {
  const interno = useRef<HTMLInputElement | null>(null);
  const poner = (el: HTMLInputElement | null) => {
    interno.current = el;
    if (typeof ref === 'function') ref(el);
    else if (ref) ref.current = el;
  };
  useEffect(() => { if (autoEnfocar) interno.current?.focus(); }, [autoEnfocar]);

  const teclas = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); onFlecha?.(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); onFlecha?.(-1); }
    else if (e.key === 'Enter') { if (onEnter) { e.preventDefault(); onEnter(); } }
    else if (e.key === 'Escape') {
      if (valor) { e.preventDefault(); onCambio(''); } else onEscape?.();
    }
  };

  return (
    <div className={cx('relative', className)}>
      <Icono nombre="buscar" tam={26} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-suave" />
      <input
        ref={poner} type="text" role="searchbox" inputMode="search" enterKeyHint="search"
        autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
        value={valor} placeholder={placeholder} onChange={(e) => onCambio(e.target.value)} onKeyDown={teclas}
        className="min-h-control-lg w-full rounded-xl border-2 border-borde-fuerte bg-white pr-14 text-xl text-tinta placeholder:text-tenue focus:border-tinta"
        style={{ paddingLeft: '3.25rem' }}
        {...resto}
      />
      {valor ? (
        <button
          type="button" aria-label="Borrar búsqueda"
          onClick={() => { onCambio(''); interno.current?.focus(); }}
          className="absolute right-1.5 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-lg text-suave hover:bg-fondo-hundido hover:text-tinta"
        >
          <Icono nombre="cerrar" />
        </button>
      ) : null}
    </div>
  );
});

/**
 * Resaltado por teclado para la lista de resultados bajo un Buscador.
 * `const lista = useNavegacionLista(res.length, (i) => agregar(res[i]), texto)` →
 * `lista.indice` es la fila activa; `<Buscador {...lista.props} />`. El índice vuelve a 0 cuando cambia `reiniciarCon`.
 */
export function useNavegacionLista(total: number, onElegir: (indice: number) => void, reiniciarCon?: unknown) {
  const [indice, setIndice] = useState(0);
  useEffect(() => setIndice(0), [reiniciarCon]);
  const idx = total === 0 ? -1 : Math.min(indice, total - 1);
  return {
    indice: idx,
    setIndice,
    props: {
      onFlecha: (d: 1 | -1) => setIndice((i) => (total === 0 ? 0 : (Math.min(i, total - 1) + d + total) % total)),
      onEnter: () => { if (idx >= 0) onElegir(idx); },
    },
  };
}
