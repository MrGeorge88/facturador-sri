// Lecturas de tablas para los reportes (solo SELECT; la sesión y RLS deciden qué ve cada rol).
import { aErrorNegocio } from '../../lib/datos';
import { supabase } from '../../lib/supabase';
import type { Fecha } from '../../lib/tipos';
import { sumarDias } from './periodo';

export type TipoDoc = 'ventas' | 'nc';

/** Notas de crédito emitidas en un día (para avisar en el cierre de caja). */
export async function ncDelDia(fecha: Fecha): Promise<{ n: number; total: number }> {
  const r = await supabase.from('notas_credito').select('total')
    .eq('estado', 'emitida').gte('fecha', `${fecha}T00:00:00-05:00`).lt('fecha', `${sumarDias(fecha, 1)}T00:00:00-05:00`);
  if (r.error) throw aErrorNegocio(r.error);
  const filas = (r.data ?? []) as { total: number }[];
  return { n: filas.length, total: Math.round(filas.reduce((s, f) => s + Number(f.total), 0) * 100) / 100 };
}

export interface DocFila {
  id: number;
  numero: string;
  fecha: string;
  cliente_nombre: string | null;
  cliente_identificacion: string | null;
  subtotal_iva: number;
  subtotal_0: number;
  descuento: number;
  iva: number;
  total: number;
  pagos?: { metodo: string; monto: number }[] | null;
  estado: 'emitida' | 'anulada';
  sri_estado: string;
  clave_acceso: string | null;
  /** Solo notas de crédito. */
  motivo?: string;
  ventas?: { numero: string } | null;
}

const COLS_VENTAS = 'id,numero,fecha,cliente_nombre,cliente_identificacion,subtotal_iva,subtotal_0,descuento,iva,total,pagos,estado,sri_estado,sri_ambiente,clave_acceso';
const COLS_NC = 'id,numero,fecha,cliente_nombre,cliente_identificacion,subtotal_iva,subtotal_0,descuento,iva,total,motivo,estado,sri_estado,sri_ambiente,clave_acceso,ventas(numero)';

/** Límites [desde 00:00, hasta+1 00:00) en hora de Ecuador (UTC-5 todo el año). */
export const limitesFecha = (desde: Fecha, hasta: Fecha) => ({
  ini: `${desde}T00:00:00-05:00`,
  fin: `${sumarDias(hasta, 1)}T00:00:00-05:00`,
});

export interface FiltroDoc { estado: 'todas' | 'emitida' | 'anulada'; sri: string }

/** Una página de facturas o notas de crédito (más recientes primero) con el total de filas. */
export async function paginaDocs(
  tipo: TipoDoc, desde: Fecha, hasta: Fecha, f: FiltroDoc, pagina: number, tam: number,
): Promise<{ filas: DocFila[]; total: number }> {
  const { ini, fin } = limitesFecha(desde, hasta);
  let q = supabase.from(tipo === 'ventas' ? 'ventas' : 'notas_credito')
    .select(tipo === 'ventas' ? COLS_VENTAS : COLS_NC, { count: 'exact' })
    .gte('fecha', ini).lt('fecha', fin);
  if (f.estado !== 'todas') q = q.eq('estado', f.estado);
  if (f.sri !== 'todos') q = q.eq('sri_estado', f.sri);
  const { data, error, count } = await q.order('fecha', { ascending: false }).order('id', { ascending: false })
    .range(pagina * tam, pagina * tam + tam - 1);
  if (error) throw aErrorNegocio(error);
  return { filas: (data ?? []) as unknown as DocFila[], total: count ?? 0 };
}

/**
 * Todas las filas del período para exportar. Orden ascendente por id: si entra una venta nueva mientras
 * se descarga, queda al final y no corre las páginas. Se descartan repetidos por id.
 */
export async function todosLosDocs(
  tipo: TipoDoc, desde: Fecha, hasta: Fecha, onProgreso: (leidas: number, total: number) => void,
): Promise<DocFila[]> {
  const { ini, fin } = limitesFecha(desde, hasta);
  const tam = 500;
  const vistos = new Map<number, DocFila>();
  let total = 0;
  for (let pag = 0; ; pag++) {
    const { data, error, count } = await supabase.from(tipo === 'ventas' ? 'ventas' : 'notas_credito')
      .select(tipo === 'ventas' ? COLS_VENTAS : COLS_NC, { count: 'exact' })
      .gte('fecha', ini).lt('fecha', fin).order('id', { ascending: true }).range(pag * tam, pag * tam + tam - 1);
    if (error) throw aErrorNegocio(error);
    total = count ?? total;
    for (const f of (data ?? []) as unknown as DocFila[]) vistos.set(f.id, f);
    onProgreso(vistos.size, Math.max(total, vistos.size));
    if (!data || data.length < tam) break;
  }
  return [...vistos.values()].sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.id - b.id));
}

export interface CompraFila {
  id: number;
  numero_factura: string | null;
  clave_acceso: string | null;
  fecha: string;
  subtotal: number;
  iva: number;
  total: number;
  origen: string;
  proveedores: { ruc: string | null; nombre: string } | null;
  compra_items: { total: number; iva_pct: number }[];
}

/** Compras del período con sus líneas (para separar base 15 % y 0 %). Pagina de a 1.000. */
export async function comprasDelPeriodo(desde: Fecha, hasta: Fecha): Promise<CompraFila[]> {
  const tam = 1000;
  const todas: CompraFila[] = [];
  for (let pag = 0; ; pag++) {
    const { data, error } = await supabase.from('compras')
      .select('id,numero_factura,clave_acceso,fecha,subtotal,iva,total,origen,proveedores(ruc,nombre),compra_items(total,iva_pct)')
      .gte('fecha', desde).lte('fecha', hasta)
      .order('fecha', { ascending: false }).order('id', { ascending: false })
      .range(pag * tam, pag * tam + tam - 1);
    if (error) throw aErrorNegocio(error);
    todas.push(...((data ?? []) as unknown as CompraFila[]));
    if (!data || data.length < tam) break;
  }
  return todas;
}

export interface PendienteSri {
  id: number; numero: string; fecha: string; cliente_nombre: string | null; total: number; sri_estado: string;
}

/** Facturas emitidas que aún no están autorizadas por el SRI (una consulta). */
export async function pendientesSri(limite = 50): Promise<{ filas: PendienteSri[]; total: number }> {
  const { data, error, count } = await supabase.from('ventas')
    .select('id,numero,fecha,cliente_nombre,total,sri_estado', { count: 'exact' })
    .eq('estado', 'emitida').in('sri_estado', ['pendiente', 'rechazada', 'enviada'])
    .order('fecha', { ascending: true }).order('id', { ascending: true }).limit(limite);
  if (error) throw aErrorNegocio(error);
  return { filas: (data ?? []) as PendienteSri[], total: count ?? 0 };
}

export const sumarCompra = (c: CompraFila) => {
  let b15 = 0; let b0 = 0;
  for (const i of c.compra_items ?? []) { if (i.iva_pct > 0) b15 += Number(i.total); else b0 += Number(i.total); }
  return { b15: Math.round(b15 * 100) / 100, b0: Math.round(b0 * 100) / 100 };
};
