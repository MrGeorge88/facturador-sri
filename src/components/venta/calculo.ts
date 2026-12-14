// Cálculos puros de la caja: líneas, totales de vista previa y utilidades.
// La vista previa usa el mismo redondeo que la base (ESPEC §8): línea = round(cant × precio − descuento, 2),
// IVA = Σ por tarifa de round(Σ bases × tarifa/100, 2). El número oficial siempre es el que devuelve el servidor.
import { dinero, redondear } from '../../lib/formato';
import { pvp, precioDesdePvp, precioVigente } from '../../lib/datos/precio';
import type { Producto } from '../../lib/tipos';

/** Una línea de la venta en curso. `precio` es SIN IVA a 4 decimales. */
export interface LineaVenta {
  clave: string;
  productoId: number;
  codigo: string;
  nombre: string;
  unidad: string;
  iva: number;
  cantidad: number;
  precio: number;
}

export interface ClienteSel {
  id: number;
  identificacion: string;
  nombre: string;
  telefono: string | null;
  email: string | null;
  direccion: string | null;
}

export const esCm = (unidad: string | null | undefined) => (unidad ?? '').trim().toLowerCase() === 'cm';

/** Mínimo que se puede vender: 1 unidad (o 0,01 si se vende al corte). */
export const cantidadMinima = (unidad: string | null | undefined) => (esCm(unidad) ? 0.01 : 1);
export const decimalesCantidad = (unidad: string | null | undefined) => (esCm(unidad) ? 2 : 0);

export function crearLinea(p: Producto): LineaVenta {
  return {
    clave: `${p.id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    productoId: p.id, codigo: p.codigo, nombre: p.nombre, unidad: p.unidad, iva: p.iva_pct ?? 15,
    cantidad: 1, precio: precioVigente(p),
  };
}

/** Precio unitario CON IVA. Al corte (cm) se muestran 4 decimales porque cada centímetro vale centavos. */
export function pvpUnidad(precio: number, iva: number, unidad: string | null | undefined): number {
  return esCm(unidad) ? redondear(precio * (1 + iva / 100), 4) : pvp(precio, iva);
}
export function precioDesdePvpUnidad(valorPvp: number, iva: number, unidad: string | null | undefined): number {
  return precioDesdePvp(valorPvp, iva);
}
/** "$12.50" o, al corte, "$0.0403". */
export function dineroUnidad(valor: number, unidad: string | null | undefined): string {
  if (!esCm(unidad)) return dinero(valor);
  const t = valor.toFixed(4).replace(/0{1,2}$/, '');
  return `$${t}`;
}

/** Base (sin IVA) de una línea: round(cant × precio, 2). */
export const baseLinea = (cantidad: number, precio: number) => redondear(redondear(cantidad * precio, 6), 2);

export interface Totales {
  subtotal15: number; // base gravada (tarifa > 0)
  subtotal0: number;
  descuento: number;
  iva: number;
  total: number;
  /** IVA y total con IVA de cada línea (solo para mostrar). */
  porLinea: { base: number; total: number }[];
}

/** `vigente(l)` devuelve el precio vigente (sin IVA) para calcular el descuento mostrado. */
export function calcularTotales(lineas: LineaVenta[], vigente: (l: LineaVenta) => number): Totales {
  const bases = new Map<number, number>();
  let descuento = 0;
  const porLinea = lineas.map((l) => {
    const base = baseLinea(l.cantidad, l.precio);
    bases.set(l.iva, redondear((bases.get(l.iva) ?? 0) + base, 2));
    descuento += Math.max(0, redondear(baseLinea(l.cantidad, vigente(l)) - base, 2));
    return { base, total: redondear(base + redondear(base * l.iva / 100, 2), 2) };
  });
  let sub15 = 0; let sub0 = 0; let iva = 0;
  for (const [tarifa, base] of bases) {
    if (tarifa > 0) sub15 += base; else sub0 += base;
    iva += redondear(base * tarifa / 100, 2);
  }
  sub15 = redondear(sub15, 2); sub0 = redondear(sub0, 2); iva = redondear(iva, 2);
  return { subtotal15: sub15, subtotal0: sub0, descuento: redondear(descuento, 2), iva, total: redondear(sub15 + sub0 + iva, 2), porLinea };
}

/**
 * Ítem para `venta_crear`: si el precio es menor que el vigente, se envía el precio vigente con un
 * descuento en dólares (así la factura muestra el descuento); si no, el precio tal cual.
 */
export function itemParaServidor(l: LineaVenta, vigenteSinIva: number) {
  const objetivo = baseLinea(l.cantidad, l.precio);
  const bruto = baseLinea(l.cantidad, vigenteSinIva);
  if (l.precio < vigenteSinIva && bruto > objetivo) {
    return { producto_id: l.productoId, cantidad: l.cantidad, precio_unit: vigenteSinIva, descuento: redondear(bruto - objetivo, 2) };
  }
  return { producto_id: l.productoId, cantidad: l.cantidad, precio_unit: l.precio };
}

/** Teléfono ecuatoriano a formato internacional para wa.me ("0991234567" → "593991234567"). null si no sirve. */
export function telefonoWhatsApp(texto: string | null | undefined): string | null {
  let d = (texto ?? '').replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('593')) d = d.slice(3);
  else if (d.startsWith('0')) d = d.slice(1);
  if (d.length < 8 || d.length > 10) return null;
  return `593${d}`;
}

export const redondeaCentavos = (n: number) => redondear(n, 2);
