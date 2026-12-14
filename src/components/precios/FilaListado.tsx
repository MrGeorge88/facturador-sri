import type { ReactNode } from 'react';
import { cx } from '../ui';

/** Fila tocable de una lista de artículos: código y nombre a la izquierda, cifras a la derecha. */
export function FilaListado({
  codigo, nombre, detalle, derecha, onClick, testid, etiqueta,
}: { codigo: string; nombre: string; detalle?: ReactNode; derecha?: ReactNode; onClick?: () => void; testid?: string; etiqueta?: string }) {
  const contenido = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block font-display text-xl font-bold leading-tight tracking-wide text-tinta [overflow-wrap:anywhere]">{codigo}</span>
        <span className="block text-base text-tinta">{nombre}</span>
        {detalle ? <span className="mt-0.5 block text-[0.95rem] text-suave tabular-nums">{detalle}</span> : null}
      </span>
      {derecha ? <span className="flex flex-none flex-col items-end gap-1 text-right">{derecha}</span> : null}
    </>
  );
  const clase = 'flex w-full items-start justify-between gap-3 px-4 py-3 text-left';
  return onClick ? (
    <li data-testid={testid}>
      <button type="button" onClick={onClick} aria-label={etiqueta} className={cx(clase, 'min-h-control hover:bg-fondo-suave')}>{contenido}</button>
    </li>
  ) : (
    <li data-testid={testid} className={clase}>{contenido}</li>
  );
}

export function ListaTarjeta({ children, testid }: { children: ReactNode; testid?: string }) {
  return <ul data-testid={testid} className="divide-y divide-borde overflow-hidden rounded-xl border border-borde bg-white">{children}</ul>;
}
