// Funciones de precio compartidas por todas las pantallas. Puras y sin dependencias.
// Convenciones (ESPEC §0): precios y costos SIN IVA con 4 decimales; PVP = round(precio*(1+iva/100), 2).
// El margen es sobre el precio de venta: margen = (precio - costo) / precio.

import { redondear } from '../formato';

export interface ConPrecio {
  precio: number;
  precio_oferta?: number | null;
  iva_pct?: number | null;
}

/** Precio al público con IVA, a 2 decimales. */
export function pvp(precio: number, iva: number): number {
  // Precio (4 dec.) x IVA (2 dec.) tiene a lo sumo 6 decimales exactos: se limpia el error binario
  // antes de redondear a 2, para coincidir con numeric de Postgres (10.005 -> 10.01).
  return redondear(redondear(precio * (1 + iva / 100), 6), 2);
}

/** Precio sin IVA a partir de un PVP (4 decimales). Inversa de `pvp`. */
export function precioDesdePvp(valorPvp: number, iva: number): number {
  return redondear(valorPvp / (1 + iva / 100), 4);
}

/** Margen en % sobre el precio (sin IVA). null si no hay precio o costo utilizable. */
export function margen(precio: number | null | undefined, costo: number | null | undefined): number | null {
  if (precio === null || precio === undefined || costo === null || costo === undefined) return null;
  if (!(precio > 0) || !Number.isFinite(costo)) return null;
  return ((precio - costo) / precio) * 100;
}

/** Precio sin IVA (4 decimales) que deja el margen pedido. null si el margen no es < 100. */
export function precioParaMargen(costo: number, margenPct: number): number | null {
  if (!Number.isFinite(costo) || !Number.isFinite(margenPct) || margenPct >= 100) return null;
  return redondear(costo / (1 - margenPct / 100), 4);
}

/**
 * Redondea un PVP al valor "comercial": a $0.05 bajo $5, a $0.25 bajo $20, a $0.50 desde $20.
 * `modo = 'cm'` (unidad centímetro, venta al corte) redondea solo a $0.01.
 * Acepta también la unidad del producto tal cual ('UND', 'CM', 'cm').
 */
export function redondearPvp(valor: number, modo?: string | null): number {
  if (!Number.isFinite(valor)) return valor;
  if (modo && modo.trim().toLowerCase() === 'cm') return redondear(valor, 2);
  const paso = valor < 5 ? 0.05 : valor < 20 ? 0.25 : 0.5;
  return redondear(Math.round(valor / paso + 1e-9) * paso, 2);
}

/** true si el producto tiene un precio de oferta vigente. */
export function enOferta(p: Pick<ConPrecio, 'precio_oferta'>): boolean {
  return p.precio_oferta !== null && p.precio_oferta !== undefined;
}

/** Precio vigente SIN IVA: la oferta si existe, si no el de lista. */
export function precioVigente(p: ConPrecio): number {
  return enOferta(p) ? (p.precio_oferta as number) : p.precio;
}

/** PVP vigente (con IVA) del producto. */
export function pvpVigente(p: ConPrecio, ivaPorDefecto = 15): number {
  return pvp(precioVigente(p), p.iva_pct ?? ivaPorDefecto);
}

/** Precio mínimo sin IVA que puede cobrar un cajero (vigente menos el descuento máximo). */
export function precioMinimoCajero(p: ConPrecio, descuentoMaxPct: number): number {
  return redondear(precioVigente(p) * (1 - descuentoMaxPct / 100), 4);
}
