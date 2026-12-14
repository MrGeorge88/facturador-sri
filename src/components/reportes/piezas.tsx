'use client';
// Piezas pequeñas compartidas por los reportes.
import type { ReactNode } from 'react';
import { Boton, Campo, Chips, Pildora, cx, type EstadoPildora } from '../ui';
import { fechaHora } from '../../lib/formato';
import { estadoSri } from '../../lib/sriEstado';
import { ETIQUETAS_PERIODO, errorDePeriodo, etiquetaPeriodo, type IdPeriodo, type Periodo } from './periodo';

export const ETIQUETA_METODO: Record<string, string> = {
  efectivo: 'Efectivo', transferencia: 'Transferencia', tarjeta: 'Tarjeta', credito: 'Crédito',
};
export const etiquetaMetodo = (m: string) => ETIQUETA_METODO[m] ?? m;

export const textoSri = (s: string, ambiente?: number | null) => estadoSri(s, ambiente).corto;
export const PildoraSri = ({ estado, ambiente }: { estado: string; ambiente?: number | null }) => (
  <Pildora estado={estadoSri(estado, ambiente).tono}>{estadoSri(estado, ambiente).corto}</Pildora>
);
export const PildoraEstado = ({ estado }: { estado: string }) => (
  <Pildora estado={estado === 'emitida' ? 'ok' : 'neutro'}>{estado === 'emitida' ? 'Emitida' : 'Anulada'}</Pildora>
);

/** Número destacado con su etiqueta. */
export function Cifra({ etiqueta, children, nota, grande = false, className }: {
  etiqueta: string; children: ReactNode; nota?: ReactNode; grande?: boolean; className?: string;
}) {
  return (
    <div className={cx('min-w-0 rounded-xl border border-borde bg-white p-4', className)}>
      <p className="text-base font-medium text-suave">{etiqueta}</p>
      {/* break-all: una cifra muy larga (millones) baja de línea en vez de salirse de la tarjeta en 390 px */}
      <p className={cx('mt-1 break-all tabular-nums text-tinta', grande ? 'text-3xl font-bold' : 'text-2xl font-bold')}>{children}</p>
      {nota ? <p className="mt-1 text-sm text-suave">{nota}</p> : null}
    </div>
  );
}

/** Etiqueta clara del período que se está viendo. */
export const EtiquetaPeriodo = ({ p }: { p: { desde: string; hasta: string } }) => (
  <p className="text-lg font-semibold text-tinta" data-testid="etiqueta-periodo">{etiquetaPeriodo(p)}</p>
);

export function SelectorPeriodo({ periodo, onCambio }: { periodo: Periodo; onCambio: (id: IdPeriodo, rango?: { desde: string; hasta: string }) => void }) {
  const ids: IdPeriodo[] = ['hoy', 'ayer', 'semana', 'mes', 'mes_pasado', 'rango'];
  const err = periodo.id === 'rango' ? errorDePeriodo(periodo) : null;
  return (
    <div className="space-y-3">
      <Chips etiqueta="Período" valor={periodo.id} onCambio={(id) => onCambio(id, id === 'rango' ? { desde: periodo.desde, hasta: periodo.hasta } : undefined)}
        opciones={ids.map((id) => ({ valor: id, etiqueta: ETIQUETAS_PERIODO[id] }))} />
      {periodo.id === 'rango' ? (
        <div className="grid max-w-xl gap-3 sm:grid-cols-2">
          <Campo label="Desde" type="date" value={periodo.desde} max={periodo.hasta || undefined}
            onChange={(e) => onCambio('rango', { desde: e.target.value, hasta: periodo.hasta })} />
          <Campo label="Hasta" type="date" value={periodo.hasta} min={periodo.desde || undefined}
            onChange={(e) => onCambio('rango', { desde: periodo.desde, hasta: e.target.value })} error={err ?? undefined} />
        </div>
      ) : null}
    </div>
  );
}

export function Paginador({ pagina, total, tam, onCambio }: { pagina: number; total: number; tam: number; onCambio: (p: number) => void }) {
  const paginas = Math.max(1, Math.ceil(total / tam));
  if (total <= tam) return null;
  const desde = pagina * tam + 1;
  const hasta = Math.min(total, (pagina + 1) * tam);
  return (
    <nav className="mt-4 flex flex-wrap items-center justify-between gap-3" aria-label="Páginas">
      <p className="text-base text-suave" data-testid="paginador-texto">Mostrando {desde} a {hasta} de {total}</p>
      <div className="flex items-center gap-2">
        <Boton variante="secundario" disabled={pagina === 0} onClick={() => onCambio(pagina - 1)}>Anterior</Boton>
        <span className="px-2 text-base tabular-nums">Página {pagina + 1} de {paginas}</span>
        <Boton variante="secundario" disabled={pagina >= paginas - 1} onClick={() => onCambio(pagina + 1)}>Siguiente</Boton>
      </div>
    </nav>
  );
}

export const fechaDoc = (f: string) => fechaHora(f);

/** Mensaje de error de carga con botón para reintentar. */
export function ErrorCarga({ mensaje, onReintentar }: { mensaje: string; onReintentar: () => void }) {
  return (
    <div role="alert" className="rounded-xl border-2 border-peligro bg-peligro-claro p-4">
      <p className="text-lg font-semibold text-peligro-oscuro">No se pudo cargar</p>
      <p className="mt-1 text-base text-tinta">{mensaje}</p>
      <Boton className="mt-3" variante="secundario" onClick={onReintentar}>Intentar de nuevo</Boton>
    </div>
  );
}
