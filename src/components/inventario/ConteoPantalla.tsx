'use client';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useCatalogo } from '../../lib/datos';
import { numero } from '../../lib/formato';
import { useSesion } from '../../lib/sesion';
import { supabase } from '../../lib/supabase';
import type { Conteo, Producto } from '../../lib/tipos';
import { Boton, Cargando, EncabezadoPagina, Pildora, Vacio, cx } from '../ui';
import { ConteoContados, ConteoContar } from './ConteoContar';
import { ConteoRevision } from './ConteoRevision';
import { esperadosDe, metaDe } from './util';
import { useConteoItems } from './useConteoItems';

type Modo = 'contar' | 'contados' | 'revisar';

export function ConteoPantalla({ id }: { id: number }) {
  const { rol } = useSesion();
  const cat = useCatalogo();
  const [conteo, setConteo] = useState<Conteo | null | undefined>(undefined);
  const [modo, setModo] = useState<Modo>('contar');
  const [sel, setSel] = useState<Producto | null>(null);

  const puedeContar = rol === 'propietario' || rol === 'cajero';
  const puedeRevisar = rol === 'propietario' || rol === 'contadora';

  const cargarConteo = useCallback(async () => {
    const { data } = await supabase.from('conteos').select('*').eq('id', id).maybeSingle();
    setConteo((data as Conteo | null) ?? null);
  }, [id]);
  useEffect(() => {
    void cargarConteo();
    const alVolver = () => { if (document.visibilityState === 'visible') void cargarConteo(); };
    document.addEventListener('visibilitychange', alVolver);
    return () => document.removeEventListener('visibilitychange', alVolver);
  }, [cargarConteo]);

  const abierto = conteo?.estado === 'abierto';
  const { items, cargado, errorCarga, contar, reintentar, recargar, sinEnviar } = useConteoItems(id, puedeRevisar, Boolean(abierto) && puedeContar);

  const nombre = conteo?.nombre ?? '';
  const meta = useMemo(() => metaDe(conteo), [conteo]);
  const todos = useMemo(() => cat.todos(), [cat]);
  const esperados = useMemo(() => esperadosDe(todos, meta), [todos, meta]);
  const contadosEsperados = esperados.reduce((n, p) => n + (items.has(p.id) ? 1 : 0), 0);
  const fuera = items.size - contadosEsperados;
  const pct = esperados.length ? Math.min(100, Math.round((contadosEsperados / esperados.length) * 100)) : 0;

  const abrirProducto = useCallback((p: Producto) => { setSel(p); setModo('contar'); }, []);

  if (conteo === undefined) return <Cargando />;
  if (conteo === null) {
    return <Vacio icono="inventario" titulo="No encontramos ese conteo" accion={<Boton href="/inventario/conteo">Ver los conteos</Boton>} />;
  }

  const modos: { v: Modo; t: string }[] = [
    ...(puedeContar && abierto ? [{ v: 'contar' as Modo, t: 'Contar' }, { v: 'contados' as Modo, t: `Contados (${numero(items.size, 0)})` }] : [{ v: 'contados' as Modo, t: `Contados (${numero(items.size, 0)})` }]),
    ...(puedeRevisar ? [{ v: 'revisar' as Modo, t: abierto ? 'Revisar y aplicar' : 'Diferencias' }] : []),
  ];
  const modoActual: Modo = modos.some((m) => m.v === modo) ? modo : modos[0].v;

  return (
    <>
      <EncabezadoPagina
        titulo={nombre || 'Conteo'} atras={{ href: '/inventario/conteo', texto: 'Conteos' }}
        subtitulo={<span className="flex flex-wrap items-center gap-2">
          <Pildora estado={conteo.estado === 'aplicado' ? 'ok' : 'neutro'}>{conteo.estado === 'abierto' ? 'Abierto' : conteo.estado === 'aplicado' ? 'Aplicado' : 'Descartado'}</Pildora>
          <span>{meta.ciego ? 'Conteo a ciegas' : 'Con el stock a la vista'}{meta.cat ? ` · ${meta.cat}` : meta.ub ? ` · ${meta.ub}` : ''}</span>
        </span>}
      />

      <div className="sticky top-[var(--alto-encabezado,64px)] z-20 -mx-4 mb-4 border-b border-borde bg-white/95 px-4 pb-3 pt-2 backdrop-blur sm:mx-0 sm:rounded-xl sm:border sm:px-4">
        <div className="flex items-baseline justify-between gap-3">
          <p className="num text-lg font-semibold" data-testid="progreso">
            Contados {numero(contadosEsperados, 0)} de {numero(esperados.length, 0)}
            {fuera > 0 ? <span className="font-normal text-suave"> (+{numero(fuera, 0)} fuera de la lista)</span> : null}
          </p>
          <p className="num text-lg font-bold">{pct}%</p>
        </div>
        <div className="mt-1 h-3 overflow-hidden rounded-full bg-fondo-hundido" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Avance del conteo">
          <div className="h-full bg-marca transition-all" style={{ width: `${pct}%` }} />
        </div>
        <div role="tablist" aria-label="Vistas del conteo" className="mt-3 flex gap-2 overflow-x-auto">
          {modos.map((m) => (
            <button key={m.v} type="button" role="tab" aria-selected={modoActual === m.v} onClick={() => setModo(m.v)}
              className={cx('min-h-control flex-1 whitespace-nowrap rounded-lg border-2 px-4 text-base font-semibold',
                modoActual === m.v ? 'border-tinta bg-tinta text-white' : 'border-borde-fuerte bg-white text-tinta hover:bg-fondo-suave')}>
              {m.t}
            </button>
          ))}
        </div>
        {sinEnviar > 0 ? (
          <div role="status" data-testid="sin-enviar" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-aviso-claro px-3 py-2 text-aviso-oscuro">
            <span className="font-semibold">{numero(sinEnviar, 0)} {sinEnviar === 1 ? 'artículo sin enviar' : 'artículos sin enviar'}. No cierre esta pantalla.</span>
            <Boton variante="secundario" onClick={() => reintentar()}>Reintentar ahora</Boton>
          </div>
        ) : null}
      </div>

      {errorCarga ? <p role="alert" className="mb-3 text-peligro">No se pudo traer el conteo: {errorCarga} <Boton variante="secundario" onClick={() => void recargar()}>Reintentar</Boton></p> : null}
      {!cargado ? <Cargando texto="Cargando el conteo…" /> : modoActual === 'contar' ? (
        puedeContar && abierto ? (
          <ConteoContar esperados={esperados} items={items} ciego={meta.ciego} sel={sel} setSel={setSel} contar={contar} reintentar={reintentar} />
        ) : null
      ) : modoActual === 'contados' ? (
        <>
          {!puedeContar ? <p className="mb-3 text-suave">Solo el propietario y el cajero cuentan. Usted puede consultar lo contado.</p> : null}
          {!abierto ? <p className="mb-3 text-suave">Este conteo ya está cerrado.</p> : null}
          <div className="mb-3"><Boton variante="secundario" icono="sync" onClick={() => void recargar()}>Actualizar</Boton></div>
          <ConteoContados items={items} reintentar={reintentar} abrir={abrirProducto} soloVer={!puedeContar || !abierto} />
        </>
      ) : (
        <ConteoRevision conteo={conteo} nombre={nombre} esperados={esperados} items={items}
          onCambioEstado={(estado) => { setConteo({ ...conteo, estado }); void recargar(); }} />
      )}
      <p className="mt-6 text-sm text-suave"><Link href="/inventario/conteo" className="underline">Volver a los conteos</Link></p>
    </>
  );
}
