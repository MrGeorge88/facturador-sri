'use client';
import type { KeyboardEvent, ReactNode } from 'react';
import { cx } from './cx';
import { Cargando } from './Cargando';
import { Vacio } from './Vacio';

export interface Columna<T> {
  clave: string;
  titulo: string;
  /** Cómo pintar la celda; por defecto muestra fila[clave]. */
  render?: (fila: T, indice: number) => ReactNode;
  alinear?: 'izq' | 'der' | 'centro';
  /** Cifras tabulares (importes, cantidades). Alinea a la derecha si no se indica otra cosa. */
  numerica?: boolean;
  /** En el teléfono es el título de la tarjeta (sin etiqueta, más grande). Use una sola. */
  principal?: boolean;
  /** No se muestra en el teléfono. */
  ocultarMovil?: boolean;
  /** Ancho CSS opcional en escritorio (ej. "120px"). */
  ancho?: string;
}

/**
 * Tabla responsive: en pantallas de 640 px o más es tabla; abajo cada fila se vuelve una tarjeta
 * con "etiqueta: valor". `<Tabla columnas={cols} filas={items} idFila={(f) => f.id} onFila={abrir} />`
 */
export function Tabla<T>({
  columnas, filas, idFila, onFila, cargando = false, vacio, filaResaltada, className,
}: {
  columnas: Columna<T>[];
  filas: T[];
  idFila: (fila: T) => string | number;
  /** Si se da, la fila completa es pulsable (también con Enter). */
  onFila?: (fila: T) => void;
  cargando?: boolean;
  /** Contenido cuando no hay filas (por defecto "Sin resultados"). */
  vacio?: ReactNode;
  /** Pinta la fila con fondo de aviso (por ejemplo, stock bajo). */
  filaResaltada?: (fila: T) => boolean;
  className?: string;
}) {
  if (cargando) return <Cargando />;
  if (filas.length === 0) return <>{vacio ?? <Vacio titulo="Sin resultados" />}</>;

  const alinear = (c: Columna<T>) => {
    const a = c.alinear ?? (c.numerica ? 'der' : 'izq');
    return a === 'der' ? 'sm:text-right' : a === 'centro' ? 'sm:text-center' : 'sm:text-left';
  };
  const teclas = (e: KeyboardEvent, f: T) => {
    if (onFila && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onFila(f); }
  };

  return (
    <div className={cx('overflow-x-auto rounded-xl sm:border sm:border-borde', className)}>
      <table className="w-full border-collapse text-base max-sm:block">
        <thead className="max-sm:hidden">
          <tr className="bg-fondo-suave text-sm uppercase tracking-wide text-suave">
            {columnas.map((c) => (
              <th key={c.clave} scope="col" style={c.ancho ? { width: c.ancho } : undefined}
                className={cx('border-b border-borde px-4 py-3 font-semibold', alinear(c))}>
                {c.titulo}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="max-sm:block max-sm:space-y-3">
          {filas.map((f, i) => (
            <tr
              key={idFila(f)}
              tabIndex={onFila ? 0 : undefined}
              onClick={onFila ? () => onFila(f) : undefined}
              onKeyDown={onFila ? (e) => teclas(e, f) : undefined}
              className={cx(
                'border-b border-borde last:border-b-0',
                'max-sm:block max-sm:rounded-xl max-sm:border-2 max-sm:border-borde max-sm:bg-white max-sm:p-3 max-sm:last:border-b-2',
                onFila && 'cursor-pointer hover:bg-fondo-suave',
                filaResaltada?.(f) && 'bg-aviso-claro hover:bg-aviso-claro',
              )}
            >
              {columnas.map((c) => {
                const contenido = c.render ? c.render(f, i) : String((f as Record<string, unknown>)[c.clave] ?? '—');
                return (
                  <td
                    key={c.clave}
                    className={cx(
                      'px-4 py-3 align-middle sm:py-3.5', alinear(c), c.numerica && 'tabular-nums',
                      c.ocultarMovil && 'max-sm:hidden',
                      c.principal
                        ? 'max-sm:block max-sm:px-0 max-sm:pb-2 max-sm:pt-0 max-sm:text-lg max-sm:font-semibold'
                        : 'max-sm:flex max-sm:items-baseline max-sm:justify-between max-sm:gap-4 max-sm:px-0 max-sm:py-1 max-sm:text-right',
                    )}
                  >
                    {c.principal ? null : <span className="font-medium text-suave sm:hidden max-sm:text-left">{c.titulo}</span>}
                    <span className={c.principal ? undefined : 'max-sm:min-w-0'}>{contenido}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
