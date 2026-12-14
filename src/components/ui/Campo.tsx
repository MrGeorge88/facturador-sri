'use client';
import {
  forwardRef, useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes,
} from 'react';
import { cx } from './cx';

/** Etiqueta + control + ayuda + error. Lo usan Campo, CampoNumero y Selector. */
export function EnvoltorioCampo({
  id, label, ayuda, error, requerido, className, children,
}: {
  id: string; label?: ReactNode; ayuda?: ReactNode; error?: ReactNode; requerido?: boolean;
  className?: string; children: ReactNode;
}) {
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      {label ? (
        <label htmlFor={id} className="text-base font-semibold text-tinta">
          {label}
          {requerido ? <span className="text-marca" aria-hidden="true"> *</span> : null}
        </label>
      ) : null}
      {children}
      {error ? <p id={`${id}-error`} role="alert" className="text-base font-medium text-peligro">{error}</p> : null}
      {ayuda && !error ? <p id={`${id}-ayuda`} className="text-[0.95rem] text-suave">{ayuda}</p> : null}
    </div>
  );
}

export const CLASE_CONTROL =
  'w-full min-h-control rounded-lg border-2 bg-white px-4 text-base text-tinta placeholder:text-tenue ' +
  'disabled:bg-fondo-hundido disabled:text-suave';
export const claseBorde = (error: boolean) => (error ? 'border-peligro' : 'border-borde-fuerte focus:border-tinta');

export interface CampoProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'prefix'> {
  label?: ReactNode;
  ayuda?: ReactNode;
  error?: ReactNode;
  requerido?: boolean;
  /** Texto fijo a la izquierda dentro del campo (por ejemplo "$"). */
  prefijo?: string;
  sufijo?: string;
  /** Si se da, el campo es un área de texto de ese número de líneas. */
  lineas?: number;
  claseContenedor?: string;
}

/** Campo de texto con etiqueta, ayuda y error. `<Campo label="Correo" type="email" error={e} />` */
export const Campo = forwardRef<HTMLInputElement & HTMLTextAreaElement, CampoProps>(function Campo(
  { label, ayuda, error, requerido, prefijo, sufijo, lineas, claseContenedor, className, id: idProp, ...resto },
  ref,
) {
  const auto = useId();
  const id = idProp ?? auto;
  const descr = error ? `${id}-error` : ayuda ? `${id}-ayuda` : undefined;
  const comunes = {
    id, 'aria-invalid': error ? true : undefined, 'aria-describedby': descr, 'aria-required': requerido || undefined,
  };
  const claseInput = cx(CLASE_CONTROL, claseBorde(Boolean(error)), prefijo && 'pl-9', sufijo && 'pr-12', className);
  return (
    <EnvoltorioCampo id={id} label={label} ayuda={ayuda} error={error} requerido={requerido} className={claseContenedor}>
      <div className="relative">
        {prefijo ? <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center font-semibold text-suave">{prefijo}</span> : null}
        {lineas ? (
          <textarea
            ref={ref} rows={lineas} className={cx(claseInput, 'py-3')} {...comunes}
            {...(resto as unknown as TextareaHTMLAttributes<HTMLTextAreaElement>)}
          />
        ) : (
          <input ref={ref} className={claseInput} {...comunes} {...resto} />
        )}
        {sufijo ? <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-suave">{sufijo}</span> : null}
      </div>
    </EnvoltorioCampo>
  );
});
