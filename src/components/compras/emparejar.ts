// Emparejar las líneas de una factura de proveedor con los artículos de la tienda.
// Orden: 1) equivalencia ya guardada (proveedor + código), 2) código exacto del catálogo,
// 3) código del proveedor dentro de "alterno" ("11674=PROMESA"), 4) sugerencias por descripción.
import { buscarProductos } from '../../lib/datos';
import type { Producto } from '../../lib/tipos';
import { nuevoUid, type LineaRevision } from './tipos';

export interface IndiceCodigos {
  porCodigo: Map<string, Producto[]>;
  porAlterno: Map<string, Producto[]>;
  porId: Map<number, Producto>;
}

const norm = (s: string) => s.trim().toUpperCase();

/** Trozos de "alterno": separados por espacio, coma, punto y coma, "=", "|" o "/". */
export function trozosAlterno(alterno: string | null | undefined): string[] {
  if (!alterno) return [];
  return alterno.split(/[\s,;=|/]+/).map(norm).filter((t) => t.length >= 2);
}

export function crearIndiceCodigos(productos: Producto[]): IndiceCodigos {
  const porCodigo = new Map<string, Producto[]>();
  const porAlterno = new Map<string, Producto[]>();
  const porId = new Map<number, Producto>();
  const meter = (m: Map<string, Producto[]>, k: string, p: Producto) => {
    const a = m.get(k);
    if (a) { if (!a.includes(p)) a.push(p); } else m.set(k, [p]);
  };
  for (const p of productos) {
    porId.set(p.id, p);
    if (!p.activo) continue;
    meter(porCodigo, norm(p.codigo), p);
    for (const t of trozosAlterno(p.alterno)) meter(porAlterno, t, p);
  }
  return { porCodigo, porAlterno, porId };
}

/** Sugerencias por descripción: prueba con todas las palabras y, si no hay nada, con menos. */
export function sugerirPorDescripcion(descripcion: string, limite = 4): Producto[] {
  const palabras = descripcion.replace(/[^\p{L}\p{N}\s.\-/]/gu, ' ').split(/\s+/).filter((w) => w.length > 1);
  if (palabras.length === 0) return [];
  for (const n of [palabras.length, 6, 4, 3, 2]) {
    if (n > palabras.length) continue;
    const r = buscarProductos(palabras.slice(0, n).join(' '), { limite });
    if (r.length) return r;
  }
  return [];
}

export interface EntradaLinea {
  codigoPrincipal: string;
  codigoAuxiliar: string;
  descripcion: string;
  cantidad: number;
  costo: number;
  ivaPct: number;
}

/** equivalencias: código del proveedor → id de producto (solo de ese proveedor). */
export function emparejarLinea(e: EntradaLinea, equivalencias: Map<string, number>, indice: IndiceCodigos): LineaRevision {
  const codigos = [e.codigoPrincipal, e.codigoAuxiliar].map(norm).filter(Boolean);
  const base: LineaRevision = {
    uid: nuevoUid(), codigoProveedor: e.codigoPrincipal || e.codigoAuxiliar, descripcion: e.descripcion,
    cantidad: e.cantidad, costo: e.costo, ivaPct: e.ivaPct, productoId: null, estado: 'sin', sugerencias: [],
  };
  const eq = (c: string) => equivalencias.get(c) ?? equivalencias.get(c.toUpperCase());
  for (const c of [e.codigoPrincipal.trim(), e.codigoAuxiliar.trim()].filter(Boolean)) {
    const id = eq(c);
    if (id !== undefined && indice.porId.get(id)?.activo) return { ...base, productoId: id, estado: 'emparejado', como: 'equivalencia' };
  }
  for (const c of codigos) {
    const r = indice.porCodigo.get(c);
    if (r && r.length === 1) return { ...base, productoId: r[0].id, estado: 'emparejado', como: 'codigo' };
  }
  for (const c of codigos) {
    const r = indice.porAlterno.get(c);
    if (r && r.length === 1) return { ...base, productoId: r[0].id, estado: 'emparejado', como: 'alterno' };
  }
  // Códigos repetidos en varios artículos: se sugieren, no se eligen solos.
  const repetidos: Producto[] = [];
  for (const c of codigos) {
    for (const p of [...(indice.porCodigo.get(c) ?? []), ...(indice.porAlterno.get(c) ?? [])]) if (!repetidos.includes(p)) repetidos.push(p);
  }
  const sug = [...repetidos];
  for (const p of sugerirPorDescripcion(e.descripcion)) if (!sug.includes(p)) sug.push(p);
  const ids = sug.slice(0, 4).map((p) => p.id);
  if (ids.length) return { ...base, productoId: ids[0], estado: 'sugerido', como: 'sugerencia', sugerencias: ids };
  return base;
}
