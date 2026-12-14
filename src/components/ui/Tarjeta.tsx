import type { ElementType, ReactNode } from 'react';
import { cx } from './cx';

const REALCE = {
  ok: 'border-l-ok', aviso: 'border-l-aviso', peligro: 'border-l-peligro', marca: 'border-l-marca',
} as const;

/** Contenedor con borde. `<Tarjeta titulo="Cliente" acciones={<Boton …/>} realce="aviso">…</Tarjeta>` */
export function Tarjeta({
  titulo, acciones, realce, relleno = 'md', as: Etiqueta = 'section', className, children,
}: {
  titulo?: ReactNode; acciones?: ReactNode; realce?: keyof typeof REALCE;
  relleno?: 'md' | 'ninguno'; as?: ElementType; className?: string; children?: ReactNode;
}) {
  return (
    <Etiqueta className={cx('rounded-xl border border-borde bg-white shadow-tarjeta', realce && `border-l-[6px] ${REALCE[realce]}`, className)}>
      {titulo || acciones ? (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-borde px-4 py-3 sm:px-5">
          {titulo ? <h2 className="font-display text-xl font-bold uppercase tracking-wide text-tinta">{titulo}</h2> : <span />}
          {acciones ? <div className="flex flex-wrap items-center gap-2">{acciones}</div> : null}
        </header>
      ) : null}
      <div className={relleno === 'md' ? 'p-4 sm:p-5' : undefined}>{children}</div>
    </Etiqueta>
  );
}
