'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { productoPorCodigo, useCatalogo } from '../../lib/datos';
import { cantidad, leerNumero, numero } from '../../lib/formato';
import type { Producto } from '../../lib/tipos';
import { Boton, Buscador, Pildora, Tarjeta, Vacio, cx, useNavegacionLista, useToast } from '../ui';
import { permiteDecimales } from './util';
import type { EstadoItem, ItemConteo } from './useConteoItems';

const VENTANA = 40;

export function PildoraEstadoItem({ estado }: { estado: EstadoItem }) {
  if (estado === 'guardado') return <Pildora estado="ok">Guardado</Pildora>;
  if (estado === 'enviando') return <Pildora estado="neutro">Enviando…</Pildora>;
  return <Pildora estado="peligro">Error: no se guardó</Pildora>;
}

interface Props {
  esperados: Producto[];
  items: Map<number, ItemConteo>;
  ciego: boolean;
  sel: Producto | null;
  setSel: (p: Producto | null) => void;
  contar: (productoId: number, valor: number) => void;
  reintentar: (productoId?: number) => void;
}

/** Pantalla de conteo: buscador siempre a mano, tarjeta del artículo con teclado grande y lista de pendientes. */
export function ConteoContar({ esperados, items, ciego, sel, setSel, contar, reintentar }: Props) {
  const cat = useCatalogo();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [valTxt, setValTxt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ventana, setVentana] = useState(VENTANA);
  const [ultimo, setUltimo] = useState<{ id: number; codigo: string; valor: number } | null>(null);
  const buscador = useRef<HTMLInputElement>(null);
  const cantidadRef = useRef<HTMLInputElement>(null);
  const tarjeta = useRef<HTMLDivElement>(null);

  const resultados = useMemo(() => (q.trim() ? cat.buscar(q, { limite: 30 }) : []), [q, cat]);
  const pendientes = useMemo(() => esperados.filter((p) => !items.has(p.id)), [esperados, items]);

  const elegir = useCallback((p: Producto) => {
    setSel(p); setQ(''); setError(null);
    const previo = items.get(p.id);
    setValTxt(previo ? String(previo.contado) : '');
  }, [items, setSel]);

  // Si el padre eligió un artículo (desde "Contados"), cargar su valor.
  const selId = sel?.id;
  const ultimoSel = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (selId !== undefined && ultimoSel.current !== selId) {
      const previo = items.get(selId);
      setValTxt(previo ? String(previo.contado) : '');
      setError(null);
    }
    ultimoSel.current = selId;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selId]);

  // Foco: con artículo → cantidad; sin artículo → buscador.
  useEffect(() => {
    const t = setTimeout(() => {
      if (selId !== undefined) {
        tarjeta.current?.scrollIntoView({ block: 'nearest' });
        cantidadRef.current?.focus(); cantidadRef.current?.select();
      } else buscador.current?.focus();
    }, 30);
    return () => clearTimeout(t);
  }, [selId]);

  // Lector de código: si se teclea con el foco fuera de un campo, las letras van al buscador.
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (document.querySelector('[role="dialog"],[role="alertdialog"]')) return;
      buscador.current?.focus();
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, []);

  const lista = useNavegacionLista(resultados.length, (i) => elegir(resultados[i]), q);
  const alEnter = () => {
    const texto = q.trim();
    if (!texto) return;
    const exacto = productoPorCodigo(texto);
    if (exacto) { elegir(exacto); return; }
    if (resultados.length > 0) { elegir(resultados[Math.max(0, lista.indice)]); return; }
    toast.aviso(`No encontramos "${texto}".`);
  };

  const decimales = sel ? permiteDecimales(sel) : false;
  const valor = leerNumero(valTxt);
  const valido = valor !== null && valor >= 0 && (decimales || Number.isInteger(valor));

  const cambiarTexto = (t: string) => {
    if (!(decimales ? /^[\d.,]*$/ : /^\d*$/).test(t)) return;
    setValTxt(t); setError(null);
  };
  const sumar = (d: number) => {
    const base = valor ?? 0;
    const n = Math.max(0, Math.round((base + d) * 100) / 100);
    setValTxt(String(n)); setError(null);
  };

  const siguiente = (actual: Producto) => {
    const i = esperados.findIndex((p) => p.id === actual.id);
    const n = esperados.length;
    for (let k = 1; k <= n; k++) {
      const p = esperados[((i < 0 ? -1 : i) + k) % n];
      if (p && p.id !== actual.id && !items.has(p.id)) return p;
    }
    return null;
  };

  const guardar = () => {
    if (!sel) return;
    if (valor === null) return setError('Escriba cuántas unidades contó (0 si no hay).');
    if (!valido) return setError(decimales ? 'Escriba un número válido.' : 'Este artículo se cuenta en unidades enteras.');
    contar(sel.id, valor);
    setUltimo({ id: sel.id, codigo: sel.codigo, valor });
    const sig = siguiente(sel);
    if (sig) elegir(sig); else { setSel(null); setValTxt(''); }
  };

  const previo = sel ? items.get(sel.id) : undefined;
  const ultimoItem = ultimo ? items.get(ultimo.id) : undefined;

  return (
    <div className="grid gap-4">
      <div>
        <Buscador
          ref={buscador} valor={q} onCambio={setQ} autoEnfocar placeholder="Código o nombre" aria-label="Código o nombre del artículo"
          {...lista.props} onEnter={alEnter}
        />
        {q.trim() ? (
          <ul className="mt-2 grid gap-2" aria-label="Resultados">
            {resultados.length === 0 ? <li className="px-1 text-suave">Nada con esas palabras.</li> : resultados.map((p, i) => (
              <li key={p.id}>
                <FilaArticulo p={p} item={items.get(p.id)} ciego={ciego} activa={i === lista.indice} onClick={() => elegir(p)} />
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {ultimo && !sel ? (
        <p className="flex flex-wrap items-center gap-2 text-base" role="status">
          Último: <strong>{ultimo.codigo}</strong> · {cantidad(ultimo.valor)} {ultimoItem ? <PildoraEstadoItem estado={ultimoItem.estado} /> : null}
        </p>
      ) : null}

      {sel ? (
        <div ref={tarjeta}>
          <Tarjeta realce="marca" className="scroll-mt-20">
            <p className="num break-all font-display text-5xl font-extrabold leading-none tracking-wide text-tinta" data-testid="codigo-grande">{sel.codigo}</p>
            <p className="mt-2 text-xl font-semibold leading-snug">{sel.nombre}</p>
            {sel.aplicacion ? <p className="text-base text-suave">{sel.aplicacion}</p> : null}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {sel.ubicacion ? <Pildora>Ubicación: {sel.ubicacion}</Pildora> : <Pildora>Sin ubicación</Pildora>}
              <Pildora>Se cuenta en {sel.unidad}</Pildora>
              {!ciego ? <Pildora estado={sel.stock <= 0 ? 'aviso' : 'neutro'}>Sistema: {cantidad(sel.stock)}</Pildora> : null}
              {previo ? <><Pildora estado="aviso">Ya contado: {cantidad(previo.contado)} (se reemplaza)</Pildora><PildoraEstadoItem estado={previo.estado} /></> : null}
            </div>

            <div className="mt-4 grid grid-cols-[64px_1fr_64px] items-stretch gap-2">
              <button type="button" aria-label="Restar uno" onClick={() => sumar(-1)}
                className="flex h-16 items-center justify-center rounded-xl border-2 border-borde-fuerte bg-white text-4xl font-bold hover:bg-fondo-suave active:bg-fondo-hundido">−</button>
              <input
                ref={cantidadRef} value={valTxt} onChange={(e) => cambiarTexto(e.target.value)} placeholder="0"
                inputMode={decimales ? 'decimal' : 'numeric'} enterKeyHint="done" autoComplete="off" aria-label="Cantidad contada"
                onFocus={(e) => e.currentTarget.select()}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); guardar(); } }}
                className="num h-16 w-full min-w-0 rounded-xl border-2 border-tinta bg-white text-center text-4xl font-bold text-tinta placeholder:text-tenue"
              />
              <button type="button" aria-label="Sumar uno" onClick={() => sumar(1)}
                className="flex h-16 items-center justify-center rounded-xl border-2 border-borde-fuerte bg-white text-4xl font-bold hover:bg-fondo-suave active:bg-fondo-hundido">+</button>
            </div>
            {error ? <p role="alert" className="mt-2 text-base font-medium text-peligro">{error}</p> : null}

            <div className="mt-3 grid grid-cols-2 gap-2">
              <Boton variante="secundario" tamano="lg" onClick={() => { setValTxt('0'); setError(null); }}>0 (no hay)</Boton>
              {!ciego ? (
                <Boton variante="secundario" tamano="lg" onClick={() => { setValTxt(String(sel.stock)); setError(null); }}>Igual al sistema</Boton>
              ) : <span />}
            </div>
            <Boton tamano="xl" bloque className="mt-3" onClick={guardar} disabled={valor === null}>Guardar y siguiente</Boton>
            <Boton variante="fantasma" bloque className="mt-1" onClick={() => { setSel(null); setValTxt(''); }}>Dejar sin contar</Boton>
          </Tarjeta>
        </div>
      ) : null}

      {!q.trim() ? (
        <section aria-label="Pendientes">
          <h2 className="mb-2 font-display text-xl font-bold uppercase tracking-wide">
            Pendientes <span className="num font-normal text-suave">({numero(pendientes.length, 0)})</span>
          </h2>
          {pendientes.length === 0 ? (
            <Vacio icono="check" titulo="No quedan pendientes" texto="Ya contó todo lo de la lista. Busque otros artículos si quiere agregarlos." />
          ) : (
            <>
              <ul className="grid gap-2">
                {pendientes.slice(0, ventana).map((p) => (
                  <li key={p.id}><FilaArticulo p={p} item={undefined} ciego={ciego} activa={sel?.id === p.id} onClick={() => elegir(p)} /></li>
                ))}
              </ul>
              {pendientes.length > ventana ? (
                <Boton variante="secundario" tamano="lg" bloque className="mt-3" onClick={() => setVentana((v) => v + VENTANA)}>
                  Ver más ({numero(pendientes.length - ventana, 0)} restantes)
                </Boton>
              ) : null}
            </>
          )}
        </section>
      ) : null}
    </div>
  );
}

function FilaArticulo({ p, item, ciego, activa, onClick }: { p: Producto; item: ItemConteo | undefined; ciego: boolean; activa: boolean; onClick: () => void }) {
  return (
    <button
      type="button" onClick={onClick} data-activo={activa}
      className={cx(
        'flex min-h-[56px] w-full items-center justify-between gap-3 rounded-xl border-2 bg-white px-4 py-2 text-left hover:bg-fondo-suave',
        activa ? 'border-marca bg-marca-claro' : 'border-borde',
      )}
    >
      <span className="min-w-0">
        <span className="num block text-lg font-bold">{p.codigo}</span>
        <span className="block truncate text-base text-suave">{p.nombre}</span>
      </span>
      <span className="flex flex-none flex-col items-end gap-1 text-sm text-suave">
        {p.ubicacion ? <span>{p.ubicacion}</span> : null}
        {item ? <span className="font-semibold text-tinta">Contado: {cantidad(item.contado)}</span> : !ciego ? <span>Sistema: {cantidad(p.stock)}</span> : null}
      </span>
    </button>
  );
}

// ---------------------------------------------------------------- Pestaña "Contados"
export function ConteoContados({ items, reintentar, abrir, soloVer }: {
  items: Map<number, ItemConteo>; reintentar: (id?: number) => void; abrir: (p: Producto) => void; soloVer: boolean;
}) {
  const cat = useCatalogo();
  const [ventana, setVentana] = useState(60);
  const filas = useMemo(() => {
    const orden = { error: 0, enviando: 1, guardado: 2 } as const;
    return [...items.values()].sort((a, b) => orden[a.estado] - orden[b.estado] || (b.contado_en ?? '9').localeCompare(a.contado_en ?? '9'));
  }, [items]);

  if (filas.length === 0) return <Vacio icono="inventario" titulo="Todavía no hay nada contado" texto="Cuente un artículo y aparecerá aquí para revisarlo." />;
  return (
    <div className="grid gap-2">
      {filas.slice(0, ventana).map((it) => {
        const p = cat.obtener(it.producto_id);
        return (
          <div key={it.producto_id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-borde bg-white px-4 py-3" data-estado={it.estado}>
            <div className="min-w-0">
              <p className="num text-lg font-bold">{p?.codigo ?? `Artículo ${it.producto_id}`}</p>
              <p className="truncate text-base text-suave">{p?.nombre ?? ''}</p>
              {it.error ? <p className="text-sm text-peligro">{it.error}</p> : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="num text-3xl font-bold">{cantidad(it.contado)}</span>
              <PildoraEstadoItem estado={it.estado} />
              {it.estado === 'error' ? <Boton variante="secundario" onClick={() => reintentar(it.producto_id)}>Reintentar</Boton> : null}
              {!soloVer && p ? <Boton variante="fantasma" onClick={() => abrir(p)}>Corregir</Boton> : null}
            </div>
          </div>
        );
      })}
      {filas.length > ventana ? <Boton variante="secundario" tamano="lg" onClick={() => setVentana((v) => v + 60)}>Ver más</Boton> : null}
    </div>
  );
}
