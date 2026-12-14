// Lecturas y llamadas de las cuentas abiertas. Las ESCRITURAS de negocio van por rpc.ts;
// aquí solo se leen vistas/tablas (RLS decide qué ve cada rol) y se llama a la ruta del SRI.
import { aErrorNegocio } from '@/lib/datos';
import { supabase } from '@/lib/supabase';
import type { CuentaAbono, CuentaItem, EstadoCuenta, Marca, MetodoPago, PagoVenta, Venta, VentaItem } from '@/lib/tipos';

/** Fila de v_cuentas con todas sus columnas (ESPEC §8). */
export interface FilaCuenta {
  id: number;
  cliente_id: number;
  cliente_nombre: string | null;
  cliente_identificacion: string | null;
  cliente_telefono: string | null;
  estado: EstadoCuenta;
  nota: string | null;
  abierta_en: Marca;
  abierta_por: string | null;
  cerrada_en: Marca | null;
  venta_id: number | null;
  n_items: number;
  subtotal: number;
  iva: number;
  total: number;
  abonado: number;
  saldo: number;
  dias_abierta: number;
}

const NUM = ['id', 'cliente_id', 'venta_id', 'n_items', 'subtotal', 'iva', 'total', 'abonado', 'saldo', 'dias_abierta'] as const;
function normalizar(f: Record<string, unknown>): FilaCuenta {
  const o = { ...f } as Record<string, unknown>;
  for (const k of NUM) if (o[k] !== null && o[k] !== undefined) o[k] = Number(o[k]);
  return o as unknown as FilaCuenta;
}

function ok<T>(r: { data: T | null; error: unknown }): T {
  if (r.error) throw aErrorNegocio(r.error);
  return r.data as T;
}

/** Cuentas abiertas, las más antiguas primero. Una sola consulta. */
export async function cargarAbiertas(): Promise<FilaCuenta[]> {
  const r = await supabase.from('v_cuentas').select('*').eq('estado', 'abierta').order('abierta_en', { ascending: true });
  return ok<Record<string, unknown>[]>(r).map(normalizar);
}

export interface PaginaCerradas {
  filas: (FilaCuenta & { numero_factura: string | null })[];
  total: number;
}

/** Cuentas cerradas, paginadas (más recientes primero), con el número de la factura. */
export async function cargarCerradas(pagina: number, tam: number): Promise<PaginaCerradas> {
  const desde = pagina * tam;
  const r = await supabase.from('v_cuentas').select('*', { count: 'exact' }).eq('estado', 'cerrada')
    .order('cerrada_en', { ascending: false }).range(desde, desde + tam - 1);
  if (r.error) throw aErrorNegocio(r.error);
  const filas = ((r.data ?? []) as Record<string, unknown>[]).map(normalizar);
  const ids = filas.map((f) => f.venta_id).filter((x): x is number => typeof x === 'number');
  const numeros = new Map<number, string>();
  if (ids.length) {
    const v = await supabase.from('ventas').select('id, numero').in('id', ids);
    for (const x of ok<{ id: number; numero: string }[]>(v)) numeros.set(Number(x.id), x.numero);
  }
  return { filas: filas.map((f) => ({ ...f, numero_factura: f.venta_id ? numeros.get(f.venta_id) ?? null : null })), total: r.count ?? filas.length };
}

export interface Detalle {
  cuenta: FilaCuenta;
  items: CuentaItem[];
  abonos: CuentaAbono[];
  /** id de usuario → nombre. */
  nombres: Record<string, string>;
  numeroFactura: string | null;
}

function numItem(i: CuentaItem): CuentaItem {
  return { ...i, id: Number(i.id), cuenta_id: Number(i.cuenta_id), cantidad: Number(i.cantidad), precio_unit: Number(i.precio_unit), iva_pct: Number(i.iva_pct) };
}

/** Cuenta + ítems + abonos + nombres de usuarios (4 consultas en paralelo; más una si ya está facturada). */
export async function cargarDetalle(id: number): Promise<Detalle | null> {
  const [c, it, ab] = await Promise.all([
    supabase.from('v_cuentas').select('*').eq('id', id).maybeSingle(),
    supabase.from('cuenta_items').select('*').eq('cuenta_id', id).eq('quitado', false).order('fecha', { ascending: true }).order('id', { ascending: true }),
    supabase.from('cuenta_abonos').select('*').eq('cuenta_id', id).order('fecha', { ascending: true }).order('id', { ascending: true }),
  ]);
  const fila = ok<Record<string, unknown> | null>(c);
  if (!fila) return null;
  const cuenta = normalizar(fila);
  const items = ok<CuentaItem[]>(it).map(numItem);
  const abonos = ok<CuentaAbono[]>(ab).map((a) => ({ ...a, id: Number(a.id), monto: Number(a.monto) }));
  const uids = [...new Set([...items.map((x) => x.usuario_id), ...abonos.map((x) => x.usuario_id)].filter((x): x is string => Boolean(x)))];
  const nombres: Record<string, string> = {};
  if (uids.length) {
    const p = await supabase.from('perfiles').select('id, nombre').in('id', uids);
    for (const x of (p.data ?? []) as { id: string; nombre: string }[]) nombres[x.id] = x.nombre;
  }
  let numeroFactura: string | null = null;
  if (cuenta.venta_id) {
    const v = await supabase.from('ventas').select('numero').eq('id', cuenta.venta_id).maybeSingle();
    numeroFactura = (v.data as { numero: string } | null)?.numero ?? null;
  }
  return { cuenta, items, abonos, nombres, numeroFactura };
}

export interface VentaCompleta { venta: Venta; items: VentaItem[] }

/** Factura emitida + sus líneas (para el ticket). */
export async function cargarVenta(ventaId: number): Promise<VentaCompleta | null> {
  const [v, it] = await Promise.all([
    supabase.from('ventas').select('*').eq('id', ventaId).maybeSingle(),
    supabase.from('venta_items').select('*').eq('venta_id', ventaId).order('id', { ascending: true }),
  ]);
  const venta = ok<Venta | null>(v);
  if (!venta) return null;
  const n = (x: unknown) => Number(x);
  const items = ok<VentaItem[]>(it).map((i) => ({ ...i, cantidad: n(i.cantidad), precio_unit: n(i.precio_unit), descuento: n(i.descuento), iva_pct: n(i.iva_pct), total: n(i.total) }));
  return {
    venta: { ...venta, subtotal_iva: n(venta.subtotal_iva), subtotal_0: n(venta.subtotal_0), descuento: n(venta.descuento), iva: n(venta.iva), total: n(venta.total) },
    items,
  };
}

// ---------------------------------------------------------------- SRI
export type EstadoEmision = 'autorizada' | 'enviada' | 'pendiente' | 'rechazada';
export interface RespuestaSri {
  ok: boolean;
  sri_estado: EstadoEmision;
  clave_acceso?: string;
  numero_autorizacion?: string;
  mensaje?: string;
}

/**
 * Pide la emisión electrónica. NUNCA lanza: cualquier fallo (ruta ausente, red, firma sin cargar)
 * vuelve como "pendiente" para no romper el flujo; la factura queda en la base y se reintenta luego.
 */
export async function emitirFactura(ventaId: number): Promise<RespuestaSri> {
  const pendiente = (mensaje: string): RespuestaSri => ({ ok: false, sri_estado: 'pendiente', mensaje });
  const ctl = new AbortController();
  const corte = setTimeout(() => ctl.abort(), 60_000);
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    const r = await fetch('/api/sri/emitir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ tipo: 'factura', id: ventaId }),
      signal: ctl.signal,
    });
    const j = (await r.json().catch(() => null)) as Partial<RespuestaSri> | null;
    if (!r.ok || !j) return pendiente(j?.mensaje ?? 'No se pudo enviar al SRI todavía. La factura quedó pendiente.');
    const estado: EstadoEmision = j.sri_estado === 'autorizada' || j.sri_estado === 'enviada' || j.sri_estado === 'rechazada' ? j.sri_estado : 'pendiente';
    return { ok: Boolean(j.ok), sri_estado: estado, clave_acceso: j.clave_acceso, numero_autorizacion: j.numero_autorizacion, mensaje: j.mensaje };
  } catch {
    return pendiente('No se pudo enviar al SRI todavía. La factura quedó pendiente.');
  } finally {
    clearTimeout(corte);
  }
}

export type { MetodoPago, PagoVenta };
