'use client';
import { useId, type ReactNode, type SelectHTMLAttributes } from 'react';
import { cx } from './cx';
import { CLASE_CONTROL, EnvoltorioCampo, claseBorde } from './Campo';
import { Icono } from './Icono';

export interface OpcionSelector<T extends string | number = string> {
  valor: T;
  etiqueta: string;
  deshabilitada?: boolean;
}

export interface SelectorProps<T extends string | number = string>
  extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'> {
  label?: ReactNode;
  ayuda?: ReactNode;
  error?: ReactNode;
  requerido?: boolean;
  opciones: OpcionSelector<T>[];
  valor: T | '' | null;
  onCambio: (valor: T) => void;
  /** Texto de la opción vacía (si se da, se agrega al inicio). */
  placeholder?: string;
  claseContenedor?: string;
}

/** Lista desplegable. `<Selector label="Método" opciones={[{valor:'efectivo',etiqueta:'Efectivo'}]} valor={m} onCambio={setM} />` */
export function Selector<T extends string | number = string>({
  label, ayuda, error, requerido, opciones, valor, onCambio, placeholder, claseContenedor, className, id: idProp, ...resto
}: SelectorProps<T>) {
  const auto = useId();
  const id = idProp ?? auto;
  return (
    <EnvoltorioCampo id={id} label={label} ayuda={ayuda} error={error} requerido={requerido} className={claseContenedor}>
      <div className="relative">
        <select
          id={id} value={valor ?? ''} aria-invalid={error ? true : undefined}
          onChange={(e) => {
            const o = opciones.find((x) => String(x.valor) === e.target.value);
            if (o) onCambio(o.valor);
          }}
          className={cx(CLASE_CONTROL, claseBorde(Boolean(error)), 'appearance-none pr-11', className)}
          {...resto}
        >
          {placeholder ? <option value="" disabled>{placeholder}</option> : null}
          {opciones.map((o) => (
            <option key={String(o.valor)} value={String(o.valor)} disabled={o.deshabilitada}>{o.etiqueta}</option>
          ))}
        </select>
        <Icono nombre="abajo" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-suave" />
      </div>
    </EnvoltorioCampo>
  );
}
