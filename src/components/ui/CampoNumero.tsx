'use client';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { leerNumero, redondear } from '../../lib/formato';
import { cx } from './cx';
import { CLASE_CONTROL, EnvoltorioCampo, claseBorde } from './Campo';

export interface CampoNumeroProps {
  label?: ReactNode;
  ayuda?: ReactNode;
  error?: ReactNode;
  requerido?: boolean;
  /** Valor numérico (null = vacío). */
  valor: number | null;
  onCambio: (valor: number | null) => void;
  /** Decimales permitidos (2 por defecto; 0 para cantidades enteras). */
  decimales?: number;
  /** true (por defecto) muestra siempre los decimales: 12.50. false muestra 12.5. */
  fijo?: boolean;
  min?: number;
  max?: number;
  /** "$" por defecto para dinero; pase '' para cantidades. */
  prefijo?: string;
  sufijo?: string;
  placeholder?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  id?: string;
  className?: string;
  claseContenedor?: string;
  /** Se llama al pulsar Enter dentro del campo. */
  onEnter?: () => void;
}

/**
 * Dinero o cantidad. Acepta coma o punto al tipear ("12,50" = "12.50").
 * `<CampoNumero label="Precio" valor={precio} onCambio={setPrecio} />` ·
 * `<CampoNumero label="Cantidad" prefijo="" decimales={2} fijo={false} valor={q} onCambio={setQ} />`
 */
export function CampoNumero({
  label, ayuda, error, requerido, valor, onCambio, decimales = 2, fijo = true, min, max,
  prefijo = '$', sufijo, placeholder, disabled, autoFocus, id: idProp, className, claseContenedor, onEnter,
}: CampoNumeroProps) {
  const auto = useId();
  const id = idProp ?? auto;
  const dar = (v: number | null) => (v === null ? '' : fijo ? v.toFixed(decimales) : String(redondear(v, decimales)));
  const [texto, setTexto] = useState(dar(valor));
  const enfocado = useRef(false);

  useEffect(() => {
    // Si el valor cambió desde afuera (o no se está tipeando), reflejarlo.
    if (!enfocado.current || leerNumero(texto) !== valor) setTexto(dar(valor));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valor]);

  const cambiar = (t: string) => {
    if (!/^[\d.,\-$\s]*$/.test(t)) return;
    setTexto(t);
    onCambio(t.trim() === '' ? null : leerNumero(t));
  };
  const salir = () => {
    enfocado.current = false;
    let v = leerNumero(texto);
    if (v !== null) {
      v = redondear(v, decimales);
      if (min !== undefined && v < min) v = min;
      if (max !== undefined && v > max) v = max;
      if (v !== valor) onCambio(v);
    }
    setTexto(dar(v));
  };
  const teclas = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && onEnter) { e.preventDefault(); onEnter(); }
  };

  return (
    <EnvoltorioCampo id={id} label={label} ayuda={ayuda} error={error} requerido={requerido} className={claseContenedor}>
      <div className="relative">
        {prefijo ? <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center font-semibold text-suave">{prefijo}</span> : null}
        <input
          id={id} type="text" inputMode={decimales > 0 ? 'decimal' : 'numeric'} autoComplete="off"
          value={texto} placeholder={placeholder} disabled={disabled} autoFocus={autoFocus}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : ayuda ? `${id}-ayuda` : undefined}
          onChange={(e) => cambiar(e.target.value)}
          onFocus={(e) => { enfocado.current = true; e.currentTarget.select(); }}
          onBlur={salir} onKeyDown={teclas}
          className={cx(CLASE_CONTROL, claseBorde(Boolean(error)), 'tabular-nums', prefijo && 'pl-9', sufijo && 'pr-12', className)}
        />
        {sufijo ? <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-suave">{sufijo}</span> : null}
      </div>
    </EnvoltorioCampo>
  );
}
