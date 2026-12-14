'use client';
import { useId, type ReactNode } from 'react';
import { cx } from './cx';

/** Casilla grande con texto. `<Casilla marcada={x} onCambio={setX} etiqueta="Devuelve stock" />` */
export function Casilla({
  marcada, onCambio, etiqueta, descripcion, disabled, className,
}: {
  marcada: boolean; onCambio: (v: boolean) => void; etiqueta: ReactNode; descripcion?: ReactNode;
  disabled?: boolean; className?: string;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className={cx('flex min-h-control cursor-pointer items-center gap-3 py-1', disabled && 'cursor-not-allowed opacity-60', className)}>
      <input
        id={id} type="checkbox" checked={marcada} disabled={disabled}
        onChange={(e) => onCambio(e.target.checked)}
        className="h-7 w-7 flex-none cursor-[inherit] accent-marca"
      />
      <span className="flex flex-col">
        <span className="text-base font-medium text-tinta">{etiqueta}</span>
        {descripcion ? <span className="text-[0.95rem] text-suave">{descripcion}</span> : null}
      </span>
    </label>
  );
}
