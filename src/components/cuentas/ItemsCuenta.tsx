'use client';
import { useMemo, useState } from 'react';
import { Boton, Confirmacion, Dinero, Vacio } from '@/components/ui';
import { cantidad, dinero, hora } from '@/lib/formato';
import type { CuentaItem } from '@/lib/tipos';
import { claveDia, etiquetaDia, precioConIva, totalLineaConIva } from './util';

/** Artículos de la cuenta agrupados por día (Hoy, Ayer, fecha), lo más reciente primero. */
export function ItemsCuenta({ items, nombres, editable, onQuitar }: {
  items: CuentaItem[]; nombres: Record<string, string>; editable: boolean; onQuitar: (it: CuentaItem) => Promise<void>;
}) {
  const [pidiendo, setPidiendo] = useState<number | null>(null);
  const [quitando, setQuitando] = useState(false);

  const grupos = useMemo(() => {
    const m = new Map<string, CuentaItem[]>();
    for (const it of items) { const k = claveDia(it.fecha); m.set(k, [...(m.get(k) ?? []), it]); }
    return [...m.entries()]
      .sort(([a], [b]) => (a < b ? 1 : -1))
      .map(([k, lista]) => ({ clave: k, lista: [...lista].sort((x, y) => (x.fecha < y.fecha ? 1 : x.fecha > y.fecha ? -1 : y.id - x.id)) }));
  }, [items]);

  if (items.length === 0) {
    return <Vacio icono="inventario" titulo="Todavía no hay artículos" texto="Busque un repuesto arriba y pulse Enter para agregarlo." />;
  }

  const quitar = async (it: CuentaItem) => {
    setQuitando(true);
    try { await onQuitar(it); setPidiendo(null); } finally { setQuitando(false); }
  };

  return (
    <div className="space-y-5" data-testid="items-cuenta">
      {grupos.map((g) => {
        const sumaDia = g.lista.reduce((s, it) => s + totalLineaConIva(it.cantidad, it.precio_unit, it.iva_pct), 0);
        return (
          <section key={g.clave} aria-label={etiquetaDia(g.clave)}>
            <h3 className="mb-1 flex items-baseline justify-between border-b-2 border-borde-fuerte pb-1 font-display text-xl font-bold uppercase tracking-wide">
              <span>{etiquetaDia(g.clave)}</span>
              <span className="text-base font-semibold normal-case tracking-normal text-suave">{dinero(sumaDia)}</span>
            </h3>
            <ul>
              {g.lista.map((it) => (
                <li key={it.id} className="border-b border-borde py-3 last:border-b-0" data-item-codigo={it.codigo}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-lg font-semibold leading-tight">{it.descripcion}</p>
                      <p className="text-base text-suave">
                        {it.codigo} · {it.usuario_id ? nombres[it.usuario_id] ?? 'Usuario' : 'Usuario'} · {hora(it.fecha)}
                      </p>
                      <p className="text-base text-suave tabular-nums">{cantidad(it.cantidad)} × {dinero(precioConIva(it.precio_unit, it.iva_pct))} con IVA</p>
                    </div>
                    <div className="flex flex-none flex-col items-end gap-2">
                      <Dinero valor={totalLineaConIva(it.cantidad, it.precio_unit, it.iva_pct)} grande />
                      {editable ? <Boton variante="peligro" onClick={() => setPidiendo(it.id)} data-testid={`quitar-${it.codigo}`}>Quitar</Boton> : null}
                    </div>
                  </div>
                  {pidiendo === it.id ? (
                    <Confirmacion
                      peligro className="mt-3" verbo="Quitar artículo" cargando={quitando}
                      titulo={`¿Quitar ${it.descripcion}?`}
                      mensaje={`Se quitan ${cantidad(it.cantidad)} de la cuenta y el stock vuelve al inventario.`}
                      onConfirmar={() => void quitar(it)} onCancelar={() => setPidiendo(null)}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
