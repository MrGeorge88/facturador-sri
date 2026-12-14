import type { ReactNode } from 'react';
import { cx } from './cx';
import { Icono, type NombreIcono } from './Icono';

/** Estado vacío. `<Vacio titulo="Sin cuentas abiertas" texto="Abra una desde Clientes." accion={<Boton …/>} />` */
export function Vacio({
  titulo, texto, icono = 'info', accion, className,
}: { titulo: ReactNode; texto?: ReactNode; icono?: NombreIcono; accion?: ReactNode; className?: string }) {
  return (
    <div className={cx('flex flex-col items-center gap-3 px-4 py-12 text-center', className)}>
      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-fondo-hundido text-suave">
        <Icono nombre={icono} tam={32} />
      </span>
      <p className="font-display text-2xl font-bold uppercase tracking-wide text-tinta">{titulo}</p>
      {texto ? <p className="max-w-md text-lg text-suave">{texto}</p> : null}
      {accion ? <div className="mt-2">{accion}</div> : null}
    </div>
  );
}
