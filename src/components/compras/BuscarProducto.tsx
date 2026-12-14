'use client';
import { useMemo, useState } from 'react';
import { cantidad, dinero } from '../../lib/formato';
import { pvpVigente, useCatalogo } from '../../lib/datos';
import type { Producto } from '../../lib/tipos';
import { Buscador, useNavegacionLista, cx } from '../ui';

/** Buscador de artículos del catálogo local (sin red). Elegir con clic o con ↑ ↓ Enter. */
export function BuscarProducto({
  onElegir, placeholder = 'Buscar por código o nombre', autoEnfocar = false, limite = 8,
}: { onElegir: (p: Producto) => void; placeholder?: string; autoEnfocar?: boolean; limite?: number }) {
  const [q, setQ] = useState('');
  const { buscar, version } = useCatalogo();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const res = useMemo(() => (q.trim().length >= 2 ? buscar(q, { limite }) : []), [q, buscar, version, limite]);
  const elegir = (p: Producto) => { onElegir(p); setQ(''); };
  const lista = useNavegacionLista(res.length, (i) => elegir(res[i]), q);
  return (
    <div>
      <Buscador valor={q} onCambio={setQ} placeholder={placeholder} autoEnfocar={autoEnfocar} {...lista.props} aria-label={placeholder} />
      {q.trim().length >= 2 ? (
        res.length === 0 ? (
          <p className="mt-2 text-base text-suave">No hay artículos con eso. Pruebe con otra palabra o el código.</p>
        ) : (
          <ul className="mt-2 divide-y divide-borde overflow-hidden rounded-xl border border-borde" data-testid="resultados-producto">
            {res.map((p, i) => (
              <li key={p.id}>
                <button
                  type="button" data-activo={i === lista.indice} onClick={() => elegir(p)}
                  className={cx('flex min-h-control w-full items-center justify-between gap-3 px-4 py-2 text-left hover:bg-fondo-suave', i === lista.indice && 'bg-fondo-suave')}
                >
                  <span className="min-w-0">
                    <span className="block font-semibold text-tinta">{p.codigo}</span>
                    <span className="block truncate text-base text-suave">{p.nombre}</span>
                  </span>
                  <span className="flex-none text-right text-base tabular-nums text-suave">
                    <span className="block">Hay {cantidad(p.stock)}</span>
                    <span className="block font-semibold text-tinta">{dinero(pvpVigente(p))}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </div>
  );
}
