'use client';
import { useEffect, useState } from 'react';
import { sincronizar, useEstadoSync } from '../../lib/datos';
import { hace, numero } from '../../lib/formato';
import { cx } from '../ui/cx';

/** Estado del catálogo local. Al pulsarlo vuelve a sincronizar. */
export function IndicadorSync() {
  const e = useEstadoSync();
  const [, setTic] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTic((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, []);

  const antiguo = e.ultima ? Date.now() - new Date(e.ultima).getTime() > 30 * 60 * 1000 : false;
  let punto = 'bg-ok';
  let texto: string;
  let corto: string;
  if (e.fase === 'sincronizando') {
    const p = e.progreso;
    texto = p && p.total ? `Actualizando… ${numero(p.cargados, 0)} de ${numero(p.total, 0)}` : 'Actualizando catálogo…';
    corto = 'Actualizando…';
    punto = 'bg-info';
  } else if (e.fase === 'sin_conexion') {
    texto = `Sin conexión${e.ultima ? ` · catálogo ${hace(e.ultima)}` : ''}`;
    corto = 'Sin conexión';
    punto = 'bg-aviso';
  } else if (e.fase === 'error') {
    texto = 'No se pudo actualizar · tocar para reintentar';
    corto = 'Error · reintentar';
    punto = 'bg-peligro';
  } else if (!e.ultima) {
    texto = 'Catálogo sin cargar · tocar para cargar';
    corto = 'Sin cargar';
    punto = 'bg-aviso';
  } else {
    texto = `Catálogo al día · ${hace(e.ultima)}`;
    corto = `Al día · ${hace(e.ultima).replace('hace un momento', 'ahora')}`;
    if (antiguo) punto = 'bg-aviso';
  }

  return (
    <button
      type="button" onClick={() => void sincronizar()} disabled={e.fase === 'sincronizando'}
      title="Tocar para actualizar el catálogo" aria-label={`${texto}. Tocar para actualizar.`}
      className="-mx-1 flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-lg px-1 text-[0.9375rem] text-suave hover:text-tinta disabled:cursor-progress"
    >
      {e.fase === 'sincronizando'
        ? <span className="inline-block h-3.5 w-3.5 flex-none animate-girar rounded-full border-2 border-info border-t-transparent" aria-hidden="true" />
        : <span className={cx('inline-block h-3 w-3 flex-none rounded-full', punto)} aria-hidden="true" />}
      <span className="hidden sm:inline">{texto}</span>
      <span className="sm:hidden">{corto}</span>
    </button>
  );
}
