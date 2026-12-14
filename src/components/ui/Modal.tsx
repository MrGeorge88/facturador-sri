'use client';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from './cx';
import { Icono } from './Icono';

const ANCHOS = { sm: 'sm:max-w-sm', md: 'sm:max-w-lg', lg: 'sm:max-w-2xl', xl: 'sm:max-w-4xl' } as const;
const FOCALIZABLES =
  'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

let bloqueos = 0;
// Ventanas abiertas, de la más vieja a la más nueva: Esc cierra solo la de arriba.
const pila: number[] = [];
let siguienteId = 1;
function bloquearFondo(bloquear: boolean) {
  bloqueos += bloquear ? 1 : -1;
  document.body.style.overflow = bloqueos > 0 ? 'hidden' : '';
}

/**
 * Ventana modal accesible: atrapa el foco, Esc cierra, devuelve el foco al cerrar.
 * `modo="auto"` = centrada en escritorio y hoja inferior en teléfono ("hoja" siempre abajo, "centro" siempre centrada).
 * `<Modal abierto={ver} onCerrar={() => setVer(false)} titulo="Cobrar" pie={<Boton>Facturar</Boton>}>…</Modal>`
 */
export function Modal({
  abierto, onCerrar, titulo, children, pie, ancho = 'md', modo = 'auto', cerrarAlClicFuera = true,
}: {
  abierto: boolean; onCerrar: () => void; titulo: ReactNode; children: ReactNode; pie?: ReactNode;
  ancho?: keyof typeof ANCHOS; modo?: 'auto' | 'centro' | 'hoja'; cerrarAlClicFuera?: boolean;
}) {
  const [montado, setMontado] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const idTitulo = useId();
  const alCerrar = useRef(onCerrar);
  alCerrar.current = onCerrar;
  useEffect(() => setMontado(true), []);

  // Esc cierra aunque el foco se haya perdido (p. ej. desapareció el botón que lo tenía y quedó en <body>).
  // Se escucha en el documento; si un control de adentro ya usó la tecla (preventDefault o
  // stopPropagation, como el Buscador al borrar el texto), no se cierra.
  useEffect(() => {
    if (!abierto) return;
    const id = siguienteId++;
    pila.push(id);
    const tecla = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || pila[pila.length - 1] !== id) return;
      e.preventDefault();
      alCerrar.current();
    };
    document.addEventListener('keydown', tecla);
    return () => {
      document.removeEventListener('keydown', tecla);
      const i = pila.indexOf(id);
      if (i >= 0) pila.splice(i, 1);
    };
  }, [abierto]);

  useEffect(() => {
    if (!abierto) return;
    const previo = document.activeElement as HTMLElement | null;
    bloquearFondo(true);
    const t = setTimeout(() => {
      const el = panel.current;
      if (!el) return;
      const campo = el.querySelector<HTMLElement>('[data-foco-inicial],input:not([disabled]),select:not([disabled]),textarea:not([disabled])');
      (campo ?? el).focus();
    }, 30);
    return () => {
      clearTimeout(t);
      bloquearFondo(false);
      previo?.focus?.();
    };
  }, [abierto]);

  if (!montado || !abierto) return null;

  const teclas = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab') return;
    const el = panel.current;
    if (!el) return;
    const lista = [...el.querySelectorAll<HTMLElement>(FOCALIZABLES)].filter((x) => x.offsetParent !== null || x === document.activeElement);
    if (lista.length === 0) { e.preventDefault(); el.focus(); return; }
    const primero = lista[0];
    const ultimo = lista[lista.length - 1];
    const activo = document.activeElement;
    if (e.shiftKey && (activo === primero || activo === el)) { e.preventDefault(); ultimo.focus(); }
    else if (!e.shiftKey && activo === ultimo) { e.preventDefault(); primero.focus(); }
  };

  const posicion = modo === 'centro' ? 'items-center p-4' : modo === 'hoja' ? 'items-end' : 'items-end sm:items-center sm:p-4';
  const forma = modo === 'centro' ? 'rounded-2xl' : modo === 'hoja' ? 'rounded-t-2xl' : 'rounded-t-2xl sm:rounded-2xl';

  return createPortal(
    <div className={cx('fixed inset-0 z-50 flex justify-center', posicion)} onKeyDown={teclas}>
      <div className="absolute inset-0 animate-aparecer bg-tinta/55" aria-hidden="true" onClick={cerrarAlClicFuera ? onCerrar : undefined} />
      <div
        ref={panel} role="dialog" aria-modal="true" aria-labelledby={idTitulo} tabIndex={-1}
        className={cx('relative flex max-h-[92dvh] w-full animate-subir flex-col bg-white shadow-elevada outline-none', forma, ANCHOS[ancho])}
      >
        <header className="flex items-start justify-between gap-3 border-b border-borde px-5 py-4">
          <h2 id={idTitulo} className="font-display text-2xl font-extrabold uppercase leading-tight tracking-wide text-tinta">{titulo}</h2>
          <button
            type="button" onClick={onCerrar} aria-label="Cerrar"
            className="-mr-2 -mt-1 flex h-12 w-12 flex-none items-center justify-center rounded-lg text-suave hover:bg-fondo-hundido hover:text-tinta"
          >
            <Icono nombre="cerrar" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {pie ? (
          <footer
            className="flex flex-wrap items-center justify-end gap-3 border-t border-borde px-5 pt-4"
            style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))' }}
          >
            {pie}
          </footer>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
