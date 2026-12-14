'use client';
// Datos de la pantalla de precios: catálogo local + costos locales + margen realizado (una llamada).
import { useEffect, useMemo, useState } from 'react';
import { hoyGuayaquil, inicioMes } from '../../lib/formato';
import { llamar, useCatalogo } from '../../lib/datos';
import { mensajeDe } from '../../lib/datos/errores';
import { crearFila, type FilaProducto, type MargenRealizado } from './calculos';

export type Periodo = 'mes' | 'dias90' | 'anio';
export const ETIQUETA_PERIODO: Record<Periodo, string> = { mes: 'Este mes', dias90: 'Últimos 90 días', anio: 'Este año' };

export function rangoDe(periodo: Periodo, hoy = hoyGuayaquil()): { desde: string; hasta: string } {
  if (periodo === 'mes') return { desde: inicioMes(), hasta: hoy };
  if (periodo === 'anio') return { desde: `${hoy.slice(0, 4)}-01-01`, hasta: hoy };
  const d = new Date(`${hoy}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 90);
  return { desde: d.toISOString().slice(0, 10), hasta: hoy };
}

/** Todos los artículos activos con su costo local. Se calcula una vez por sincronización. */
export function useFilasProducto(): { filas: FilaProducto[]; porId: Map<number, FilaProducto>; listo: boolean } {
  const { listo, version, todos, costo } = useCatalogo();
  return useMemo(() => {
    const filas = todos().filter((p) => p.activo).map((p) => crearFila(p, costo(p.id)));
    return { filas, porId: new Map(filas.map((f) => [f.p.id, f])), listo };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, listo]);
}

/** reporte_margen del período elegido (una llamada por período). */
export function useReporteMargen(periodo: Periodo, recargar = 0): { filas: MargenRealizado[]; cargando: boolean; error: string | null } {
  const [estado, setEstado] = useState<{ filas: MargenRealizado[]; cargando: boolean; error: string | null }>({ filas: [], cargando: true, error: null });
  useEffect(() => {
    let vivo = true;
    setEstado((e) => ({ ...e, cargando: true, error: null }));
    const { desde, hasta } = rangoDe(periodo);
    llamar<MargenRealizado[] | null>('reporte_margen', { p_desde: desde, p_hasta: hasta })
      .then((r) => {
        if (!vivo) return;
        const filas = (r ?? []).map((x) => ({ ...x, unidades: Number(x.unidades), venta: Number(x.venta), costo: Number(x.costo), ganancia: Number(x.ganancia ?? 0), venta_con_costo: Number(x.venta_con_costo ?? x.venta), margen: x.margen === null ? null : Number(x.margen) }));
        setEstado({ filas, cargando: false, error: null });
      })
      .catch((e) => { if (vivo) setEstado({ filas: [], cargando: false, error: mensajeDe(e) }); });
    return () => { vivo = false; };
  }, [periodo, recargar]);
  return estado;
}

/** Pagina una lista larga: muestra `paso` y "ver más" agrega otros. */
export function useMas<T>(lista: T[], paso = 20, reiniciarCon?: unknown): { visibles: T[]; hayMas: boolean; faltan: number; verMas: () => void } {
  const [n, setN] = useState(paso);
  useEffect(() => setN(paso), [reiniciarCon, paso]);
  return { visibles: lista.slice(0, n), hayMas: lista.length > n, faltan: Math.max(0, lista.length - n), verMas: () => setN((x) => x + paso) };
}
