// Tipos y utilidades puras de la pantalla de compras (sin React).
import { redondear } from '../../lib/formato';
import type { OrigenCompra, Producto } from '../../lib/tipos';

export type EstadoLinea = 'emparejado' | 'sugerido' | 'sin' | 'gasto';
export type ComoSeEmparejo = 'equivalencia' | 'codigo' | 'alterno' | 'elegido' | 'nuevo' | 'sugerencia';

export interface LineaRevision {
  /** Identificador interno estable de la línea. */
  uid: string;
  codigoProveedor: string;
  descripcion: string;
  cantidad: number | null;
  /** Costo unitario sin IVA, ya con el descuento de la línea. */
  costo: number | null;
  ivaPct: number;
  productoId: number | null;
  estado: EstadoLinea;
  como?: ComoSeEmparejo;
  /** Ids de productos sugeridos (de mejor a peor). */
  sugerencias: number[];
  /** Si el dueño ya aplicó "viene por caja de N", el N (para poder deshacer). */
  cajaDe?: number;
  /** Cantidad y costo antes de aplicar la caja. */
  antesCaja?: { cantidad: number; costo: number };
  /** El dueño vio el aviso de costo raro y lo dejó así. */
  avisoVisto?: boolean;
}

export interface Borrador {
  id: string;
  origen: OrigenCompra;
  nombreArchivo?: string;
  proveedor: { ruc: string; nombre: string };
  numero: string;
  fecha: string;
  clave?: string;
  /** Totales del documento (XML/SRI); en la compra a mano no hay. */
  docTotales?: { subtotal: number; iva: number; total: number };
  lineas: LineaRevision[];
  /** Avisos de arriba de la pantalla (no a nombre del negocio, ya ingresada…). */
  avisos: string[];
}

let contador = 0;
export const nuevoUid = () => `l${Date.now().toString(36)}${(contador++).toString(36)}`;

/** Totales como los calcula la base (IVA = Σ por tarifa de redondear(Σ bases × tarifa/100)). */
export function totalesDeLineas(lineas: Pick<LineaRevision, 'cantidad' | 'costo' | 'ivaPct'>[]) {
  const porTarifa = new Map<number, number>();
  let subtotal = 0;
  for (const l of lineas) {
    if (!l.cantidad || l.costo === null) continue;
    const t = redondear(l.cantidad * l.costo, 2);
    subtotal += t;
    porTarifa.set(l.ivaPct, (porTarifa.get(l.ivaPct) ?? 0) + t);
  }
  let iva = 0;
  for (const [tarifa, base] of porTarifa) iva += redondear((base * tarifa) / 100, 2);
  subtotal = redondear(subtotal, 2);
  iva = redondear(iva, 2);
  return { subtotal, iva, total: redondear(subtotal + iva, 2) };
}

/** Texto de cómo cambia el costo: "sube 12 %", "baja 3 %" o "igual". */
export function cambioDeCosto(actual: number | null | undefined, nuevo: number | null): { texto: string; tipo: 'sube' | 'baja' | 'igual' | 'nuevo' } {
  if (nuevo === null) return { texto: '', tipo: 'igual' };
  if (!actual || actual <= 0) return { texto: 'primer costo registrado', tipo: 'nuevo' };
  const p = ((nuevo - actual) / actual) * 100;
  if (Math.abs(p) < 0.5) return { texto: 'igual', tipo: 'igual' };
  const r = Math.round(Math.abs(p));
  return p > 0 ? { texto: `sube ${r} %`, tipo: 'sube' } : { texto: `baja ${r} %`, tipo: 'baja' };
}

export interface AvisoCosto {
  tipo: 'caja' | 'bajo';
  mensaje: string;
}

/**
 * Avisa cuando el costo parece mezclar caja con unidad (misma regla que "atípico" de la base):
 * mayor que el precio de venta, más de 3 veces el costo actual, o menos de la tercera parte.
 */
export function avisoDeCosto(
  producto: Pick<Producto, 'precio'> | undefined, costoActual: number | null | undefined, costo: number | null,
  fmt: (n: number) => string,
): AvisoCosto | null {
  if (!producto || costo === null || costo <= 0) return null;
  if (producto.precio > 0 && costo > producto.precio) {
    return { tipo: 'caja', mensaje: `Este costo (${fmt(costo)}) es mayor que el precio de venta (${fmt(producto.precio)}). ¿Viene el precio por caja?` };
  }
  if (costoActual && costoActual > 0 && costo > 3 * costoActual) {
    return { tipo: 'caja', mensaje: `Este costo (${fmt(costo)}) es más de 3 veces el que tenía (${fmt(costoActual)}). ¿Viene el precio por caja?` };
  }
  if (costoActual && costoActual > 0 && costo * 3 < costoActual) {
    return { tipo: 'bajo', mensaje: `Este costo (${fmt(costo)}) es menos de la tercera parte del que tenía (${fmt(costoActual)}). Revise que sea por unidad.` };
  }
  return null;
}

/** Costo unitario sin IVA neto del descuento de línea. */
export function costoNeto(l: { cantidad: number; precioUnitario: number; totalSinImpuesto: number }): number {
  if (l.cantidad > 0 && l.totalSinImpuesto > 0) return redondear(l.totalSinImpuesto / l.cantidad, 4);
  return redondear(l.precioUnitario, 4);
}
