// Acceso a datos de la pantalla de compras: equivalencias, duplicados y consulta al SRI.
// Las escrituras pasan siempre por las RPC de '@/lib/datos'.
import { parsearComprobanteXml, type ComprobanteRecibido } from '../../lib/sri/recibidos';
import { supabase } from '../../lib/supabase';
import { aErrorNegocio } from '../../lib/datos';
import type { Config, OrigenCompra } from '../../lib/tipos';
import { crearIndiceCodigos, emparejarLinea, type IndiceCodigos } from './emparejar';
import { costoNeto, nuevoUid, type Borrador } from './tipos';

export interface ProveedorLite { id: number; ruc: string | null; nombre: string }

/** Una sola consulta: el proveedor por RUC con sus equivalencias. */
export async function equivalenciasDe(ruc: string): Promise<{ proveedor: ProveedorLite | null; mapa: Map<string, number> }> {
  const { data, error } = await supabase
    .from('proveedores')
    .select('id,ruc,nombre,producto_equivalencias(codigo_proveedor,producto_id)')
    .eq('ruc', ruc)
    .maybeSingle();
  if (error) throw aErrorNegocio(error);
  const mapa = new Map<string, number>();
  if (!data) return { proveedor: null, mapa };
  const eqs = (data as unknown as { producto_equivalencias: { codigo_proveedor: string; producto_id: number }[] }).producto_equivalencias ?? [];
  for (const e of eqs) mapa.set(e.codigo_proveedor, e.producto_id);
  return { proveedor: { id: data.id as number, ruc: data.ruc as string | null, nombre: data.nombre as string }, mapa };
}

/** Todos los proveedores (tabla chica) para el buscador de la compra a mano. */
export async function listarProveedores(): Promise<ProveedorLite[]> {
  const { data, error } = await supabase.from('proveedores').select('id,ruc,nombre').order('nombre').limit(2000);
  if (error) throw aErrorNegocio(error);
  return (data ?? []) as ProveedorLite[];
}

/** Claves de acceso que ya están en `compras` (una consulta). */
export async function clavesYaIngresadas(claves: string[]): Promise<Map<string, { fecha: string; numero: string | null }>> {
  const res = new Map<string, { fecha: string; numero: string | null }>();
  for (let i = 0; i < claves.length; i += 100) {
    const trozo = claves.slice(i, i + 100);
    if (trozo.length === 0) continue;
    const { data, error } = await supabase.from('compras').select('clave_acceso,fecha,numero_factura').in('clave_acceso', trozo);
    if (error) throw aErrorNegocio(error);
    for (const r of data ?? []) res.set(r.clave_acceso as string, { fecha: r.fecha as string, numero: r.numero_factura as string | null });
  }
  return res;
}

export interface ResultadoSri { clave: string; estado: string; xml?: string; mensaje?: string }
export const MENSAJE_SRI_NO_DISPONIBLE = 'No se pudo consultar al SRI ahora; suba el XML que le envió el proveedor.';

/** POST /api/sri/consultar (máx. 10 claves por llamada). Nunca lanza: devuelve ok:false con el mensaje. */
export async function consultarSri(claves: string[]): Promise<{ ok: true; resultados: ResultadoSri[] } | { ok: false; mensaje: string }> {
  try {
    const { data: ses } = await supabase.auth.getSession();
    const token = ses.session?.access_token;
    const r = await fetch('/api/sri/consultar', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ claves: claves.slice(0, 10) }),
    });
    if (!r.ok) return { ok: false, mensaje: MENSAJE_SRI_NO_DISPONIBLE };
    const j = (await r.json()) as { resultados?: ResultadoSri[] };
    if (!j || !Array.isArray(j.resultados)) return { ok: false, mensaje: MENSAJE_SRI_NO_DISPONIBLE };
    return { ok: true, resultados: j.resultados };
  } catch {
    return { ok: false, mensaje: MENSAJE_SRI_NO_DISPONIBLE };
  }
}

export interface ContextoBorrador {
  config: Config;
  indice: IndiceCodigos;
  cacheEquiv: Map<string, Map<string, number>>;
}

/** XML de un proveedor → borrador listo para revisar (con líneas emparejadas). Lanza Error con mensaje en español. */
export async function borradorDesdeXml(texto: string, origen: OrigenCompra, nombreArchivo: string | undefined, ctx: ContextoBorrador): Promise<Borrador> {
  let c: ComprobanteRecibido;
  try {
    c = parsearComprobanteXml(texto);
  } catch (e) {
    throw new Error(`${nombreArchivo ? `${nombreArchivo}: ` : ''}${e instanceof Error ? e.message : 'No se pudo leer el XML'}`);
  }
  if (c.tipo !== 'factura') {
    throw new Error(`${nombreArchivo ? `${nombreArchivo}: ` : ''}Este documento es ${c.nombreTipo.toLowerCase()}, no una factura de compra. No se ingresa aquí.`);
  }
  if (c.lineas.length === 0) throw new Error(`${nombreArchivo ? `${nombreArchivo}: ` : ''}La factura no trae líneas.`);
  let mapa = ctx.cacheEquiv.get(c.emisor.ruc);
  if (!mapa) {
    mapa = (await equivalenciasDe(c.emisor.ruc)).mapa;
    ctx.cacheEquiv.set(c.emisor.ruc, mapa);
  }
  const lineas = c.lineas.map((l) =>
    emparejarLinea(
      { codigoPrincipal: l.codigoPrincipal, codigoAuxiliar: l.codigoAuxiliar, descripcion: l.descripcion, cantidad: l.cantidad, costo: costoNeto(l), ivaPct: l.ivaPct },
      mapa!, ctx.indice,
    ),
  );
  const avisos: string[] = [];
  const miRuc = ctx.config.ruc?.trim();
  if (miRuc && c.comprador.identificacion && c.comprador.identificacion !== miRuc) {
    avisos.push(`Esta factura está a nombre de ${c.comprador.razonSocial || 'otra persona'} (${c.comprador.identificacion}), no del RUC de su negocio.`);
  }
  return {
    id: nuevoUid(), origen, nombreArchivo,
    proveedor: { ruc: c.emisor.ruc, nombre: c.emisor.razonSocial || c.emisor.nombreComercial },
    numero: c.numero, fecha: c.fecha ?? '', clave: /^\d{49}$/.test(c.claveAcceso) ? c.claveAcceso : undefined,
    docTotales: { subtotal: c.totales.subtotal, iva: c.totales.iva, total: c.totales.total },
    lineas, avisos,
  };
}

export { crearIndiceCodigos };
