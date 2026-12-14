import type { ReactNode } from 'react';
import { cx } from './cx';
import { Icono } from './Icono';

export type EstadoPildora = 'ok' | 'aviso' | 'peligro' | 'neutro';

const ESTILOS: Record<EstadoPildora, string> = {
  ok: 'bg-ok-claro text-ok-oscuro',
  aviso: 'bg-aviso-claro text-aviso-oscuro',
  peligro: 'bg-peligro-claro text-peligro-oscuro',
  neutro: 'bg-fondo-hundido text-suave',
};

/** Etiqueta de estado. `<Pildora estado="ok">Autorizada</Pildora>` (el texto siempre dice el estado; el color solo refuerza). */
export function Pildora({ estado = 'neutro', children, className }: { estado?: EstadoPildora; children: ReactNode; className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-3 py-1 text-[0.95rem] font-semibold leading-tight', ESTILOS[estado], className)}>
      {estado === 'ok' ? <Icono nombre="check" tam={16} /> : estado === 'aviso' || estado === 'peligro' ? <Icono nombre="alerta" tam={16} /> : null}
      {children}
    </span>
  );
}
