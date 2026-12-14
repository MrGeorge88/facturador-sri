'use client';
// Búsqueda de productos de la caja: instantánea (índice local), con teclado y lector de código de barras.
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Buscador, Pildora, cx, useNavegacionLista } from '../ui';
import { productoPorCodigo, useCatalogo, precioVigente, enOferta } from '../../lib/datos';
import { cantidad } from '../../lib/formato';
import type { Producto } from '../../lib/tipos';
import { dineroUnidad, esCm, pvpUnidad } from './calculo';

export interface BuscadorProductosApi { enfocar: () => void }

function PildoraStock({ p }: { p: Producto }) {
  if (p.stock <= 0) return <Pildora estado="peligro">Sin stock</Pildora>;
  if (p.stock_min != null && p.stock <= p.stock_min) return <Pildora estado="aviso">Quedan {cantidad(p.stock)}</Pildora>;
  return <Pildora estado="ok">Hay {cantidad(p.stock)}</Pildora>;
}

function Precio({ p }: { p: Producto }) {
  const iva = p.iva_pct ?? 15;
  const vigente = pvpUnidad(precioVigente(p), iva, p.unidad);
  if (enOferta(p)) {
    const lista = pvpUnidad(p.precio, iva, p.unidad);
    return (
      <div className="flex flex-col items-end leading-tight">
        <span className="rounded-md bg-marca px-2 py-0.5 text-xl font-bold tabular-nums text-white" aria-label="Precio de oferta">{dineroUnidad(vigente, p.unidad)}</span>
        <span className="mt-0.5 text-[0.95rem] tabular-nums text-suave line-through" aria-label="Precio de lista">{dineroUnidad(lista, p.unidad)}</span>
      </div>
    );
  }
  return <span className="text-xl font-bold tabular-nums text-tinta">{dineroUnidad(vigente, p.unidad)}</span>;
}

export const BuscadorProductos = forwardRef<BuscadorProductosApi, {
  onAgregar: (p: Producto) => void;
  /** Texto de la última línea agregada (aviso breve para el lector de pantalla y la vista). */
  ultimoAgregado?: string | null;
  className?: string;
}>(function BuscadorProductos({ onAgregar, ultimoAgregado, className }, ref) {
  const catalogo = useCatalogo();
  const [q, setQ] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const lista_ = useRef<HTMLUListElement>(null);

  const masVendidos = useMemo(
    () => catalogo.todos().filter((p) => p.activo !== false).sort((a, b) => (b.vendido_anio ?? 0) - (a.vendido_anio ?? 0)).slice(0, 24),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [catalogo.version],
  );
  const resultados = useMemo(
    () => (q.trim() ? catalogo.buscar(q, { limite: 30 }) : masVendidos),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [q, catalogo.version, masVendidos],
  );

  const enfocarSeleccionando = () => {
    const el = input.current;
    if (!el) return;
    // En pantallas táctiles no se enfoca solo para no abrir el teclado a cada toque.
    if (typeof window !== 'undefined' && window.matchMedia && !window.matchMedia('(pointer: fine)').matches) return;
    // Si la persona ya pasó a otro campo (por ejemplo el cliente), no se le quita el foco.
    const otro = document.activeElement;
    if (otro && otro !== el && /^(INPUT|TEXTAREA|SELECT)$/.test(otro.tagName)) return;
    el.focus(); el.select();
  };
  useImperativeHandle(ref, () => ({ enfocar: () => { input.current?.focus(); input.current?.select(); } }), []);

  const agregar = (p: Producto) => {
    onAgregar(p);
    requestAnimationFrame(enfocarSeleccionando);
  };

  const lista = useNavegacionLista(resultados.length, (i) => agregar(resultados[i]), q);

  // Enter: un código exacto (lector de barras) se agrega directo; si no, la fila resaltada.
  const enter = () => {
    const t = q.trim();
    if (t) {
      const exacto = productoPorCodigo(t);
      if (exacto && exacto.activo !== false) { agregar(exacto); return; }
    }
    lista.props.onEnter();
  };

  useEffect(() => {
    const el = lista_.current?.querySelector<HTMLElement>('[data-activo="true"]');
    el?.scrollIntoView({ block: 'nearest' });
  }, [lista.indice, q]);

  return (
    <div className={cx('flex min-h-0 flex-col', className)}>
      <Buscador
        ref={input} valor={q} onCambio={setQ} autoEnfocar
        placeholder="Código, nombre o vehículo"
        aria-label="Buscar producto" data-testid="buscar-producto"
        onFlecha={lista.props.onFlecha} onEnter={enter}
      />
      <div className="flex h-8 items-center justify-between px-1 text-[0.95rem]" aria-live="polite">
        <span className="font-semibold text-suave">
          {q.trim() ? `${resultados.length}${resultados.length >= 30 ? '+' : ''} resultado${resultados.length === 1 ? '' : 's'}` : 'Los más vendidos'}
        </span>
        <span className="truncate font-medium text-ok-oscuro" data-testid="ultimo-agregado">{ultimoAgregado ? `✓ ${ultimoAgregado}` : ''}</span>
      </div>
      {resultados.length === 0 ? (
        <div className="rounded-xl border border-dashed border-borde-fuerte px-4 py-10 text-center" data-testid="sin-resultados">
          <p className="text-xl font-semibold text-tinta">{q.trim() ? `No encontramos «${q.trim()}»` : 'Todavía no hay productos'}</p>
          <p className="mt-1 text-lg text-suave">{q.trim() ? 'Pruebe con otra palabra, con el código o con el vehículo.' : 'Cárguelos en Ajustes → Importar datos, o créelos en Inventario.'}</p>
        </div>
      ) : (
        <ul ref={lista_} role="listbox" aria-label="Productos" className="min-h-0 flex-1 divide-y divide-borde overflow-y-auto rounded-xl border border-borde bg-white">
          {resultados.map((p, i) => (
            <li
              key={p.id} role="option" aria-selected={i === lista.indice} data-activo={i === lista.indice}
              data-testid="resultado-producto" data-codigo={p.codigo}
            >
              <button
                type="button" tabIndex={-1} onClick={() => agregar(p)} onMouseMove={() => lista.indice !== i && lista.setIndice(i)}
                className={cx(
                  'flex min-h-[76px] w-full items-center gap-3 border-l-[6px] px-3 py-2.5 text-left transition-colors sm:px-4',
                  i === lista.indice ? 'border-marca bg-marca-claro/60' : 'border-transparent hover:bg-fondo-suave',
                )}
              >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-xl font-bold tabular-nums tracking-wide text-tinta">{p.codigo}</span>
                    <PildoraStock p={p} />
                    {esCm(p.unidad) ? <span className="text-[0.95rem] font-medium text-suave">se vende por cm</span> : null}
                  </span>
                  <span className="line-clamp-2 text-lg leading-snug text-tinta">{p.nombre}</span>
                  {p.aplicacion ? <span className="truncate text-[0.95rem] text-suave">{p.aplicacion}</span> : null}
                </span>
                <span className="flex-none"><Precio p={p} /></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});
