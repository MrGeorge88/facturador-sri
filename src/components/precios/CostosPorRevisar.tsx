'use client';
import { useMemo } from 'react';
import { cantidad, dinero } from '../../lib/formato';
import { Boton, Pildora, Tarjeta } from '../ui';
import { ConfirmarCosto } from './ConfirmarCosto';
import type { FilaProducto } from './calculos';
import { useMas } from './datos';

const FUENTE: Record<string, string> = { compra: 'compra', kohinor: 'Kohinor', estimado: 'estimado', manual: 'manual' };

/** Artículos con stock cuyo costo no es confiable (o no existe), de más a menos plata parada. Se confirman ahí mismo. */
export function CostosPorRevisar({ filas, onAbrir }: { filas: FilaProducto[]; onAbrir: (id: number) => void }) {
  const lista = useMemo(
    () => filas.filter((f) => f.p.stock > 0 && (f.costo === null || f.estimado))
      .map((f) => ({ f, valor: f.p.stock * (f.costo ?? f.p.precio) }))
      .sort((a, b) => b.valor - a.valor),
    [filas],
  );
  const { visibles, hayMas, faltan, verMas } = useMas(lista, 15);
  const total = lista.reduce((s, x) => s + x.valor, 0);
  return (
    <Tarjeta titulo={`Costos por revisar (${lista.length})`}>
      <p className="mb-4 text-base text-suave">
        Artículos con stock cuyo costo es una estimación o no existe. Mientras no se confirme, el sistema no se fía de ese costo para sugerir precios ni liquidar. Empiece por los de más plata parada: escriba el costo real y toque “Confirmar costo”.
        {lista.length > 0 ? ` Valor de estos artículos: ${dinero(total)}.` : ''}
      </p>
      {lista.length === 0 ? <p className="text-lg font-semibold text-ok-oscuro" data-testid="costos-vacio">Todos los artículos con stock tienen un costo confirmado.</p> : (
        <ul className="divide-y divide-borde overflow-hidden rounded-xl border border-borde" data-testid="lista-costos">
          {visibles.map(({ f, valor }) => (
            <li key={f.p.id} data-codigo={f.p.codigo} className="space-y-2 px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-display text-xl font-bold leading-tight [overflow-wrap:anywhere]">{f.p.codigo}</p>
                  <p className="text-base">{f.p.nombre}</p>
                  <p className="text-[0.95rem] text-suave tabular-nums">Hay {cantidad(f.p.stock)} · precio {dinero(f.p.precio)} sin IVA · {f.costo === null ? 'sin costo' : `costo ${dinero(f.costo, 4)} (${f.costoInfo?.fuente ? FUENTE[f.costoInfo.fuente] ?? f.costoInfo.fuente : 'sin fuente'})`}</p>
                </div>
                <div className="text-right">
                  <Pildora estado={f.costo === null ? 'peligro' : 'aviso'}>{f.costo === null ? 'Sin costo' : 'Costo estimado'}</Pildora>
                  <p className="mt-1 text-base font-semibold tabular-nums">{dinero(valor)} parados</p>
                </div>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <ConfirmarCosto productoId={f.p.id} inicial={f.costo} compacto />
                <Boton variante="fantasma" onClick={() => onAbrir(f.p.id)}>Calcular precio</Boton>
              </div>
            </li>
          ))}
        </ul>
      )}
      {hayMas ? <div className="mt-3"><Boton variante="secundario" onClick={verMas}>Ver más ({faltan} restantes)</Boton></div> : null}
    </Tarjeta>
  );
}
