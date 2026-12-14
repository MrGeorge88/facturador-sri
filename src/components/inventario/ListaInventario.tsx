'use client';
import { useRouter } from 'next/navigation';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { pvpVigente, precioVigente, useCatalogo } from '../../lib/datos';
import { cantidad, dinero, hace, hoyGuayaquil, numero } from '../../lib/formato';
import { useSesion } from '../../lib/sesion';
import type { Producto } from '../../lib/tipos';
import {
  Boton, Buscador, Cargando, Dinero, EncabezadoPagina, Selector, SoloRol, Tabla, Tarjeta, Vacio, cx, type Columna,
} from '../ui';
import { FormProducto } from './FormProducto';
import {
  FILTROS, PildoraStock, coincideTexto, cumpleFiltro, descargarCsv, porCodigo, type Filtro,
} from './util';

const TAM_PAGINA = 60;
const CLAVE = 'facturador:inventario:filtros';

function leerGuardado(): { q: string; filtro: Filtro; categoria: string } {
  try {
    const j = JSON.parse(sessionStorage.getItem(CLAVE) ?? '{}');
    return { q: String(j.q ?? ''), filtro: FILTROS.some((f) => f.valor === j.filtro) ? j.filtro : 'todos', categoria: String(j.categoria ?? '') };
  } catch {
    return { q: '', filtro: 'todos', categoria: '' };
  }
}

export function ListaInventario() {
  const router = useRouter();
  const { rol } = useSesion();
  const veCostos = rol === 'propietario' || rol === 'contadora';
  const cat = useCatalogo();
  const [q, setQ] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [categoria, setCategoria] = useState('');
  const [visibles, setVisibles] = useState(TAM_PAGINA);
  const [nuevo, setNuevo] = useState(false);
  const [listoGuardado, setListoGuardado] = useState(false);
  const qDif = useDeferredValue(q);

  useEffect(() => {
    const g = leerGuardado();
    setQ(g.q); setFiltro(g.filtro); setCategoria(g.categoria);
    setListoGuardado(true);
  }, []);
  useEffect(() => {
    if (!listoGuardado) return;
    try { sessionStorage.setItem(CLAVE, JSON.stringify({ q, filtro, categoria })); } catch { /* sin almacenamiento */ }
  }, [q, filtro, categoria, listoGuardado]);
  useEffect(() => setVisibles(TAM_PAGINA), [qDif, filtro, categoria]);

  const todos = useMemo(() => cat.todos(), [cat]);
  const categorias = useMemo(() => {
    const s = new Set<string>();
    for (const p of todos) if (p.categoria && p.categoria.trim()) s.add(p.categoria.trim());
    return [...s].sort((a, b) => a.localeCompare(b, 'es'));
  }, [todos]);

  // Base: texto + categoría (sin filtro de chip). Con texto, el orden es el de relevancia del buscador.
  const base = useMemo(() => {
    let lista: Producto[];
    if (qDif.trim()) {
      const activos = cat.buscar(qDif, { limite: 100000 });
      const inactivos = todos.filter((p) => p.activo === false && coincideTexto(p, qDif));
      lista = [...activos, ...inactivos];
    } else {
      lista = [...todos].sort(porCodigo);
    }
    if (categoria) lista = lista.filter((p) => (p.categoria ?? '').trim() === categoria);
    return lista;
  }, [qDif, categoria, cat, todos]);

  const conteos = useMemo(() => {
    const c: Record<Filtro, number> = { todos: 0, con_stock: 0, reponer: 0, sin_stock: 0, sin_mov: 0, oferta: 0, inactivos: 0 };
    for (const p of base) for (const f of FILTROS) if (cumpleFiltro(p, f.valor)) c[f.valor]++;
    return c;
  }, [base]);

  const lista = useMemo(() => base.filter((p) => cumpleFiltro(p, filtro)), [base, filtro]);

  // Resumen para propietario y contadora (todo el inventario, sin importar el filtro).
  const resumen = useMemo(() => {
    if (!veCostos) return null;
    let articulos = 0, unidades = 0, venta = 0, costo = 0, aprox = 0;
    for (const p of todos) {
      if (p.activo === false || p.stock <= 0) continue;
      articulos++; unidades += p.stock; venta += p.stock * precioVigente(p);
      const k = cat.costo(p.id);
      const c = k ? (k.costo_promedio ?? k.costo_ultimo) : null;
      if (c === null || c === undefined) aprox++;
      else { costo += p.stock * c; if (!k?.confiable) aprox++; }
    }
    return { articulos, unidades, venta, costo, aprox };
  }, [todos, cat, veCostos]);

  const columnas: Columna<Producto>[] = useMemo(() => {
    const c: Columna<Producto>[] = [
      { clave: 'codigo', titulo: 'Código', principal: true, ancho: '130px',
        render: (p) => <span className="font-semibold">{p.codigo}{p.activo === false ? ' (inactivo)' : ''}</span> },
      { clave: 'nombre', titulo: 'Artículo', render: (p) => <span className="block max-sm:text-left">{p.nombre}</span> },
      { clave: 'aplicacion', titulo: 'Aplicación', ocultarMovil: false, render: (p) => <span className="text-suave">{p.aplicacion || '—'}</span> },
      { clave: 'stock', titulo: 'Stock', numerica: true, render: (p) => <PildoraStock p={p} /> },
      { clave: 'pvp', titulo: 'PVP con IVA', numerica: true, render: (p) => <Dinero valor={pvpVigente(p)} /> },
    ];
    if (veCostos) {
      c.push({
        clave: 'costo', titulo: 'Costo', numerica: true,
        render: (p) => {
          const k = cat.costo(p.id);
          const v = k ? (k.costo_promedio ?? k.costo_ultimo) : null;
          return v === null || v === undefined ? <span className="text-suave">—</span> : <span>{k && !k.confiable ? '≈ ' : ''}{dinero(v)}</span>;
        },
      });
    }
    c.push(
      { clave: 'vendido', titulo: 'Vendido en el año', numerica: true, render: (p) => cantidad(p.vendido_anio ?? 0) },
      { clave: 'ultima', titulo: 'Última venta', render: (p) => <span className="text-suave">{p.ultima_venta ? hace(p.ultima_venta) : 'nunca'}</span> },
    );
    return c;
  }, [cat, veCostos]);

  const descargar = () => {
    const enc = ['codigo', 'nombre', 'alterno', 'aplicacion', 'categoria', 'unidad', 'ubicacion', 'stock', 'stock_minimo',
      'precio_sin_iva', 'precio_oferta_sin_iva', 'iva_pct', 'pvp_con_iva', 'vendido_en_el_anio', 'ultima_venta', 'activo'];
    if (veCostos) enc.push('costo_ultimo', 'costo_promedio', 'costo_confiable');
    const filas: (string | number | boolean | null)[][] = [enc];
    for (const p of lista) {
      const f: (string | number | boolean | null)[] = [p.codigo, p.nombre, p.alterno, p.aplicacion, p.categoria, p.unidad, p.ubicacion,
        p.stock, p.stock_min, p.precio, p.precio_oferta, p.iva_pct, pvpVigente(p), p.vendido_anio ?? 0, p.ultima_venta, p.activo !== false ? 'si' : 'no'];
      if (veCostos) { const k = cat.costo(p.id); f.push(k?.costo_ultimo ?? null, k?.costo_promedio ?? null, k ? (k.confiable ? 'si' : 'no') : null); }
      filas.push(f);
    }
    descargarCsv(`inventario-${filtro}-${hoyGuayaquil()}.csv`, filas);
  };

  const cargandoCat = !cat.listo;

  return (
    <>
      <EncabezadoPagina
        titulo="Inventario"
        subtitulo="Consulte existencias, precios y ubicaciones."
        acciones={
          <>
            <Boton variante="secundario" href="/inventario/conteo">Tomar inventario</Boton>
            <SoloRol roles={['propietario']}>
              <Boton icono="agregar" onClick={() => setNuevo(true)}>Nuevo producto</Boton>
            </SoloRol>
          </>
        }
      />

      {resumen ? (
        <Tarjeta className="mb-4" titulo="Lo que hay en el almacén">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 lg:grid-cols-4">
            <Cifra etiqueta="Artículos con stock" valor={numero(resumen.articulos, 0)} />
            <Cifra etiqueta="Unidades" valor={numero(resumen.unidades, 0)} />
            <Cifra etiqueta="Valor a precio de venta" valor={dinero(resumen.venta)} ayuda="sin IVA" />
            <Cifra
              etiqueta="Valor a costo" valor={`${resumen.aprox > 0 ? '≈ ' : ''}${dinero(resumen.costo)}`}
              ayuda={resumen.aprox > 0 ? `aproximado: ${numero(resumen.aprox, 0)} artículos con costo estimado o sin costo` : 'sin IVA'}
            />
          </dl>
        </Tarjeta>
      ) : null}

      <div className="mb-3 grid gap-3 md:grid-cols-[1fr_260px]">
        <Buscador valor={q} onCambio={setQ} placeholder="Código, nombre, vehículo…" aria-label="Buscar artículo" />
        <Selector
          aria-label="Categoría" valor={categoria} onCambio={(v) => setCategoria(v)}
          opciones={[{ valor: '', etiqueta: 'Todas las categorías' }, ...categorias.map((c) => ({ valor: c, etiqueta: c }))]}
          className="min-h-control-lg"
        />
      </div>

      <div role="radiogroup" aria-label="Filtrar" className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-2 sm:mx-0 sm:flex-wrap sm:px-0">
        {FILTROS.map((f) => {
          const sel = filtro === f.valor;
          return (
            <button
              key={f.valor} type="button" role="radio" aria-checked={sel} onClick={() => setFiltro(f.valor)}
              className={cx(
                'min-h-control flex-none whitespace-nowrap rounded-lg border-2 px-4 text-base font-semibold transition-colors',
                sel ? 'border-marca bg-marca text-white' : 'border-borde-fuerte bg-white text-tinta hover:border-tinta hover:bg-fondo-suave',
              )}
            >
              {f.etiqueta} <span className="num font-normal opacity-90">({numero(conteos[f.valor], 0)})</span>
            </button>
          );
        })}
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-base text-suave" aria-live="polite">
          {cargandoCat ? 'Cargando catálogo…' : `${numero(lista.length, 0)} artículos`}
        </p>
        <Boton variante="secundario" onClick={descargar} disabled={lista.length === 0}>Descargar lista</Boton>
      </div>

      {cargandoCat ? <Cargando texto="Cargando catálogo…" /> : (
        <>
          <Tabla
            columnas={columnas} filas={lista.slice(0, visibles)} idFila={(p) => p.id}
            onFila={(p) => router.push(`/inventario/${p.id}`)}
            filaResaltada={(p) => p.activo === false}
            vacio={<Vacio icono="inventario" titulo="No hay artículos así" texto="Pruebe con otro filtro o con otras palabras." />}
          />
          {lista.length > visibles ? (
            <div className="mt-4 flex justify-center">
              <Boton variante="secundario" tamano="lg" onClick={() => setVisibles((v) => v + TAM_PAGINA)}>
                Ver más ({numero(lista.length - visibles, 0)} restantes)
              </Boton>
            </div>
          ) : null}
        </>
      )}

      {nuevo ? (
        <FormProducto
          abierto producto={null} onCerrar={() => setNuevo(false)}
          onGuardado={(id) => { setNuevo(false); router.push(`/inventario/${id}`); }}
        />
      ) : null}
    </>
  );
}

function Cifra({ etiqueta, valor, ayuda }: { etiqueta: string; valor: string; ayuda?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm font-medium uppercase tracking-wide text-suave">{etiqueta}</dt>
      <dd className="num break-words font-display text-2xl font-bold leading-tight text-tinta sm:text-3xl">{valor}</dd>
      {ayuda ? <p className="text-sm text-suave">{ayuda}</p> : null}
    </div>
  );
}
