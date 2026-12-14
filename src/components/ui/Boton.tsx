'use client';
import Link from 'next/link';
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cx } from './cx';
import { Icono, type NombreIcono } from './Icono';

export type VarianteBoton = 'primario' | 'secundario' | 'peligro' | 'fantasma';
export type TamanoBoton = 'md' | 'lg' | 'xl';

export interface BotonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  variante?: VarianteBoton;
  /** md = 48 px, lg = 56 px, xl = 64 px (acción principal de la pantalla). */
  tamano?: TamanoBoton;
  /** Muestra un indicador y bloquea el botón mientras trabaja. */
  cargando?: boolean;
  icono?: NombreIcono;
  /** Ocupa todo el ancho disponible. */
  bloque?: boolean;
  /** Si se da, se pinta como enlace de Next con el mismo aspecto. */
  href?: string;
  children?: ReactNode;
}

const VARIANTES: Record<VarianteBoton, string> = {
  primario: 'bg-marca text-white hover:bg-marca-oscuro border-2 border-marca hover:border-marca-oscuro',
  secundario: 'bg-white text-tinta border-2 border-borde-fuerte hover:bg-fondo-suave hover:border-tinta',
  peligro: 'bg-white text-peligro border-2 border-peligro hover:bg-peligro hover:text-white',
  fantasma: 'bg-transparent text-tinta border-2 border-transparent hover:bg-fondo-hundido',
};
const TAMANOS: Record<TamanoBoton, string> = {
  md: 'min-h-control px-5 text-base',
  lg: 'min-h-control-lg px-6 text-lg',
  xl: 'min-h-control-xl px-8 text-xl',
};

function Giro() {
  return <span className="inline-block h-5 w-5 animate-girar rounded-full border-[3px] border-current border-t-transparent" aria-hidden="true" />;
}

/** Botón grande. `<Boton variante="primario" cargando={guardando} onClick={…}>Facturar</Boton>` */
export const Boton = forwardRef<HTMLButtonElement, BotonProps>(function Boton(
  { variante = 'primario', tamano = 'md', cargando = false, icono, bloque = false, href, className, children, disabled, type = 'button', ...resto },
  ref,
) {
  const clases = cx(
    'inline-flex items-center justify-center gap-2 rounded-lg font-semibold leading-tight select-none transition-colors',
    'disabled:opacity-50 disabled:cursor-not-allowed aria-disabled:opacity-50',
    VARIANTES[variante], TAMANOS[tamano], bloque && 'w-full', className,
  );
  const contenido = (
    <>
      {cargando ? <Giro /> : icono ? <Icono nombre={icono} tam={tamano === 'xl' ? 28 : 22} /> : null}
      {children}
    </>
  );
  if (href && !disabled) {
    return <Link href={href} className={clases}>{contenido}</Link>;
  }
  return (
    <button ref={ref} type={type} disabled={disabled || cargando} aria-busy={cargando || undefined} className={clases} {...resto}>
      {contenido}
    </button>
  );
});
