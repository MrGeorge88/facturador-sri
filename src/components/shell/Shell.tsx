'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { obtenerEstadoSync, sincronizar, useCatalogo, useConfig, useEstadoSync } from '../../lib/datos';
import { etiquetaRol } from '../../lib/formato';
import { MOVIL_PRINCIPALES, itemDeRuta, itemsPara } from '../../lib/navegacion';
import { useSesion } from '../../lib/sesion';
import { Boton } from '../ui/Boton';
import { cx } from '../ui/cx';
import { Icono } from '../ui/Icono';
import { Logo } from '../ui/Logo';
import { Modal } from '../ui/Modal';
import { CargaInicial } from './CargaInicial';
import { IndicadorSync } from './IndicadorSync';

const CINCO_MIN = 5 * 60 * 1000;

/** Mantiene el catálogo al día: cada 5 min, al volver a la pestaña y al recuperar internet. */
function useSyncAutomatica() {
  useEffect(() => {
    const ultimaHace = () => {
      const u = obtenerEstadoSync().ultima;
      return u ? Date.now() - new Date(u).getTime() : Infinity;
    };
    const intervalo = setInterval(() => { if (document.visibilityState === 'visible') void sincronizar(); }, CINCO_MIN);
    const visible = () => { if (document.visibilityState === 'visible' && ultimaHace() > 60_000) void sincronizar(); };
    const enLinea = () => void sincronizar();
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('online', enLinea);
    return () => {
      clearInterval(intervalo);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('online', enLinea);
    };
  }, []);
}

export function Shell({ children }: { children: ReactNode }) {
  const { perfil, rol, usuario, salir } = useSesion();
  const pathname = usePathname();
  const [masAbierto, setMasAbierto] = useState(false);
  const sync = useEstadoSync();
  const catalogo = useCatalogo();
  const { config, cargada } = useConfig();
  useSyncAutomatica();

  const items = itemsPara(rol);
  const fijos = rol ? MOVIL_PRINCIPALES[rol].map((id) => items.find((i) => i.id === id)).filter((i) => i !== undefined) : [];
  const enMas = items.filter((i) => !fijos.includes(i));
  const actual = itemDeRuta(pathname);
  const masActivo = Boolean(actual && enMas.includes(actual));
  const nombre = perfil?.nombre || usuario?.email || '';

  // Alto real del encabezado (cambia con el aviso de MODO PRUEBAS o el notch): las barras pegajosas
  // de las pantallas se ubican justo debajo con `top: var(--alto-encabezado)`.
  const encabezado = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = encabezado.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const poner = () => document.documentElement.style.setProperty('--alto-encabezado', `${el.offsetHeight}px`);
    poner();
    const ro = new ResizeObserver(poner);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => { setMasAbierto(false); }, [pathname]);
  useEffect(() => { document.title = `${actual ? `${actual.titulo} · ` : ''}Facturador SRI`; }, [actual]);

  const esperandoCatalogo = sync.primeraCarga && catalogo.total === 0 && actual?.id !== 'ajustes';

  return (
    <div className="min-h-dvh md:flex">
      {/* Barra lateral (escritorio) */}
      <aside className="hidden border-r border-borde bg-fondo-suave md:fixed md:inset-y-0 md:flex md:w-64 md:flex-col" aria-label="Menú principal">
        <div className="px-5 pb-4 pt-6"><Logo altura={60} /></div>
        <nav className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 py-2">
          {items.map((i) => {
            const activo = actual?.id === i.id;
            return (
              <Link
                key={i.id} href={i.ruta} aria-current={activo ? 'page' : undefined}
                className={cx(
                  'flex min-h-[56px] items-center gap-3 rounded-lg border-l-[6px] px-4 text-xl font-semibold transition-colors',
                  activo ? 'border-marca bg-marca-claro text-marca-oscuro' : 'border-transparent text-tinta hover:bg-fondo-hundido',
                )}
              >
                <Icono nombre={i.icono} />{i.titulo}
              </Link>
            );
          })}
        </nav>
      </aside>

      <div className="flex min-h-dvh min-w-0 flex-1 flex-col md:pl-64">
        {/* Encabezado */}
        <header ref={encabezado} className="sticky top-0 z-30 border-b border-borde bg-white" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
          <div className="flex min-h-[64px] items-center justify-between gap-3 px-4 py-1.5 md:px-8">
            <Link href="/" aria-label="Inicio" className="flex-none md:invisible"><Logo compacto /></Link>
            <div className="flex min-w-0 items-center justify-end gap-4">
              <div className="flex min-w-0 flex-col items-end leading-tight">
                <p className="flex max-w-full items-baseline text-base font-semibold text-tinta">
                  <span className="truncate">{nombre}</span>
                  <span className="flex-none whitespace-nowrap font-normal text-suave">&nbsp;· {etiquetaRol(rol)}</span>
                </p>
                <IndicadorSync />
              </div>
              <Boton variante="secundario" icono="salir" onClick={() => void salir()} className="hidden md:inline-flex">Salir</Boton>
            </div>
          </div>
          {cargada && Number(config.ambiente_sri) !== 2 ? (
            // ESPEC §7 / revisión H4: mientras el SRI esté en ambiente de pruebas, nada de lo que se factura vale.
            <div role="status" data-testid="modo-pruebas" className="bg-peligro px-4 py-1.5 text-center text-base font-bold text-white md:px-8">
              MODO PRUEBAS: <span className="sm:hidden">no son facturas válidas</span><span className="hidden sm:inline">estas facturas no son válidas.{rol === 'propietario' ? <> Se cambia en <Link href="/ajustes" className="underline">Ajustes → Facturación</Link>.</> : ' Avise al propietario.'}</span>
            </div>
          ) : null}
        </header>

        <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-5 pb-[calc(6.5rem+env(safe-area-inset-bottom))] md:px-8 md:py-7 md:pb-10">
          {esperandoCatalogo ? <CargaInicial /> : children}
        </main>
      </div>

      {/* Barra inferior (teléfono) */}
      <nav
        className="fixed inset-x-0 bottom-0 z-40 border-t-2 border-borde bg-white md:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }} aria-label="Menú principal"
      >
        <ul className="grid grid-cols-5">
          {fijos.map((i) => {
            const activo = actual?.id === i.id;
            return (
              <li key={i.id}>
                <Link
                  href={i.ruta} aria-current={activo ? 'page' : undefined}
                  className={cx('flex min-h-[64px] flex-col items-center justify-center gap-0.5 border-t-4 text-[0.8125rem] font-semibold', activo ? 'border-marca text-marca' : 'border-transparent text-suave')}
                >
                  <Icono nombre={i.icono} tam={26} />{i.titulo}
                </Link>
              </li>
            );
          })}
          <li>
            <button
              type="button" onClick={() => setMasAbierto(true)} aria-haspopup="dialog"
              className={cx('flex min-h-[64px] w-full flex-col items-center justify-center gap-0.5 border-t-4 text-[0.8125rem] font-semibold', masActivo ? 'border-marca text-marca' : 'border-transparent text-suave')}
            >
              <Icono nombre="masOpciones" tam={26} />Más
            </button>
          </li>
        </ul>
      </nav>

      <Modal abierto={masAbierto} onCerrar={() => setMasAbierto(false)} titulo="Más opciones" modo="hoja">
        <div className="flex flex-col gap-1">
          {enMas.map((i) => (
            <Link
              key={i.id} href={i.ruta} onClick={() => setMasAbierto(false)}
              className={cx('flex min-h-[56px] items-center gap-3 rounded-lg px-3 text-xl font-semibold hover:bg-fondo-hundido', actual?.id === i.id && 'bg-marca-claro text-marca-oscuro')}
            >
              <Icono nombre={i.icono} />{i.titulo}
            </Link>
          ))}
          <div className="mt-3 border-t border-borde pt-4">
            <p className="text-lg font-semibold">{nombre}</p>
            <p className="mb-3 text-base text-suave">{etiquetaRol(rol)}</p>
            <div className="flex flex-col gap-2">
              <Boton variante="secundario" icono="sync" bloque onClick={() => void sincronizar()} cargando={sync.fase === 'sincronizando'}>Actualizar catálogo</Boton>
              <Boton variante="peligro" icono="salir" bloque onClick={() => void salir()}>Salir</Boton>
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
