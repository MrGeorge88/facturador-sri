'use client';
import { useEstadoSync } from '../../lib/datos';
import { numero } from '../../lib/formato';
import { Tarjeta } from '../ui/Tarjeta';

/** Se muestra solo la primera vez en un equipo: descarga del catálogo con progreso. */
export function CargaInicial() {
  const e = useEstadoSync();
  const p = e.progreso;
  const pct = p && p.total ? Math.min(100, Math.round((p.cargados / p.total) * 100)) : null;
  const nombre = p?.tabla === 'clientes' ? 'clientes' : p?.tabla === 'costos' ? 'costos' : 'productos';
  return (
    <div className="mx-auto mt-8 max-w-xl">
      <Tarjeta titulo="Preparando el catálogo">
        <div role="status" aria-live="polite" className="flex flex-col gap-4">
          <p className="text-lg text-suave">Estamos guardando los productos en este equipo para que la búsqueda sea instantánea. Solo pasa la primera vez.</p>
          <div className="h-4 overflow-hidden rounded-full bg-fondo-hundido" aria-hidden="true">
            <div className={pct === null ? 'h-full w-1/3 animate-pulse rounded-full bg-marca' : 'h-full rounded-full bg-marca transition-[width]'} style={pct === null ? undefined : { width: `${pct}%` }} />
          </div>
          <p className="text-lg font-semibold tabular-nums">
            {p ? `${numero(p.cargados, 0)}${p.total ? ` de ${numero(p.total, 0)}` : ''} ${nombre}` : 'Conectando…'}
          </p>
        </div>
      </Tarjeta>
    </div>
  );
}
