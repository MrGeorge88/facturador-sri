// Cálculos puros de la pantalla de precios (sin React ni red).
import { redondear } from '../../lib/formato';
import { margen, precioDesdePvp, precioParaMargen, pvp, redondearPvp } from '../../lib/datos/precio';
import type { Producto, ProductoCosto } from '../../lib/tipos';

export const esCm = (unidad: string | null | undefined) => (unidad ?? '').trim().toLowerCase() === 'cm';

/** Paso comercial del PVP: $0.05 bajo $5, $0.25 bajo $20, $0.50 desde $20 ($0.01 si se vende por cm). */
export function pasoPvp(valor: number, unidad?: string | null): number {
  if (esCm(unidad)) return 0.01;
  return valor < 5 ? 0.05 : valor < 20 ? 0.25 : 0.5;
}
/** Redondea hacia arriba al paso comercial (a costo: así no se pierde nada). */
export function redondearArriba(valor: number, unidad?: string | null): number {
  const p = pasoPvp(valor, unidad);
  return redondear(Math.ceil(valor / p - 1e-9) * p, 2);
}
/** Redondea hacia abajo al paso comercial (para que se vea como oferta). */
export function redondearAbajo(valor: number, unidad?: string | null): number {
  const p = pasoPvp(valor, unidad);
  return Math.max(0.01, redondear(Math.floor(valor / p + 1e-9) * p, 2));
}

export interface Sugerencia {
  /** Precio sin IVA que deja justo el margen pedido. */
  sinIva: number;
  /** Con IVA, sin redondear. */
  conIvaCrudo: number;
  /** "Precio redondo" con IVA. */
  pvpRedondo: number;
  /** Precio sin IVA que corresponde al PVP redondo (es lo que se guarda). */
  sinIvaRedondo: number;
  /** Margen real después de redondear. */
  margenReal: number | null;
}

/** costo → margen pedido → precio sin IVA → con IVA → redondo → margen real. */
export function sugerirPrecio(costo: number, margenPct: number, iva: number, unidad?: string | null): Sugerencia | null {
  const sin = precioParaMargen(costo, margenPct);
  if (sin === null || !(costo > 0)) return null;
  const crudo = pvp(sin, iva);
  const redondo = redondearPvp(crudo, unidad);
  const sinRedondo = precioDesdePvp(redondo, iva);
  return { sinIva: sin, conIvaCrudo: crudo, pvpRedondo: redondo, sinIvaRedondo: sinRedondo, margenReal: margen(sinRedondo, costo) };
}

/** Margen de un PVP final tecleado (sobre el precio sin IVA). */
export function margenDePvp(pvpFinal: number, iva: number, costo: number): { sinIva: number; margen: number | null; gananciaUnidad: number } {
  const sin = precioDesdePvp(pvpFinal, iva);
  return { sinIva: sin, margen: margen(sin, costo), gananciaUnidad: redondear(sin - costo, 4) };
}

export interface Oferta { pvp: number; sinIva: number }

/**
 * Precio de oferta con IVA para vender al costo menos `nivelPct` %.
 * Al costo (0 %) redondea hacia arriba: no hay pérdida. Con pérdida, hacia abajo. Nunca sube del PVP de lista.
 */
export function ofertaPara(costo: number, nivelPct: number, iva: number, unidad: string | null | undefined, pvpLista: number): Oferta {
  const crudo = costo * (1 - nivelPct / 100) * (1 + iva / 100);
  const v = nivelPct <= 0 ? redondearArriba(crudo, unidad) : redondearAbajo(crudo, unidad);
  const final = Math.min(v, pvpLista > 0 ? pvpLista : v);
  return { pvp: final, sinIva: precioDesdePvp(final, iva) };
}

/** Costo vigente del producto: el último, o el promedio si no hay último. */
export const costoDe = (c: ProductoCosto | undefined | null): number | null =>
  c ? (c.costo_ultimo ?? c.costo_promedio ?? null) : null;

export interface FilaProducto {
  p: Producto;
  costoInfo: ProductoCosto | undefined;
  /** Costo último (o promedio); null si no hay. */
  costo: number | null;
  /** true si el costo es una estimación (no confiable). */
  estimado: boolean;
  /** Margen del precio de lista actual sobre el costo (%). */
  margenLista: number | null;
  /** Valor del stock a costo (o 0 si no hay costo). */
  valorCosto: number;
}

export function crearFila(p: Producto, c: ProductoCosto | undefined): FilaProducto {
  const costo = costoDe(c);
  return {
    p, costoInfo: c, costo, estimado: c ? c.confiable === false : false,
    margenLista: costo !== null ? margen(p.precio, costo) : null,
    valorCosto: costo !== null && p.stock > 0 ? redondear(p.stock * costo, 2) : 0,
  };
}

// ---------------------------------------------------------------- Qué conviene empujar

export interface MargenRealizado {
  producto_id: number; codigo: string; nombre: string; unidades: number; venta: number; costo: number;
  /** Ganancia de lo vendido CON costo (0 si nada tiene costo; ver reporte_margen). */
  ganancia: number; margen: number | null; lineas_sin_costo: number;
  /** Venta de las líneas con costo: la base para calcular márgenes. */
  venta_con_costo: number;
}
export type GrupoEmpujar = 'estrellas' | 'mueven' | 'buenMargen' | 'revisar';

export const UMBRAL_MARGEN_BUENO = 30;

export function mediana(valores: number[]): number {
  if (valores.length === 0) return 0;
  const a = [...valores].sort((x, y) => x - y);
  const n = a.length;
  return n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2;
}

export function grupoDe(m: MargenRealizado, medianaVentas: number): GrupoEmpujar {
  const mueve = m.venta >= medianaVentas;
  const bueno = (m.margen ?? -100) >= UMBRAL_MARGEN_BUENO;
  return mueve ? (bueno ? 'estrellas' : 'mueven') : bueno ? 'buenMargen' : 'revisar';
}

export function agruparEmpujar(filas: MargenRealizado[]) {
  const vendidas = filas.filter((f) => f.venta > 0);
  const med = mediana(vendidas.map((f) => f.venta));
  const g: Record<GrupoEmpujar, MargenRealizado[]> = { estrellas: [], mueven: [], buenMargen: [], revisar: [] };
  for (const f of vendidas) g[grupoDe(f, med)].push(f);
  g.estrellas.sort((a, b) => b.ganancia - a.ganancia);
  g.mueven.sort((a, b) => b.venta - a.venta);
  g.buenMargen.sort((a, b) => (b.margen ?? 0) - (a.margen ?? 0));
  g.revisar.sort((a, b) => b.venta - a.venta);
  return { grupos: g, mediana: med, vendidas };
}

// ---------------------------------------------------------------- Stock quieto

export type GrupoLiquidar = 'ya' | 'ofrecer' | 'dejar';
export const LIQ_YA_DINERO = 60;
export const LIQ_YA_UNIDAD = 40;
export const LIQ_OFRECER_DINERO = 15;

export function grupoLiquidar(valorCosto: number, costoUnit: number): GrupoLiquidar {
  if (valorCosto >= LIQ_YA_DINERO || costoUnit >= LIQ_YA_UNIDAD) return 'ya';
  if (valorCosto >= LIQ_OFRECER_DINERO) return 'ofrecer';
  return 'dejar';
}

/** Días entre una fecha 'YYYY-MM-DD' y hoy. */
export function diasDesde(fecha: string | null | undefined, hoy: string): number | null {
  if (!fecha) return null;
  const a = Date.parse(`${fecha}T00:00:00Z`);
  const b = Date.parse(`${hoy}T00:00:00Z`);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.floor((b - a) / 86400000) : null;
}

/** Stock quieto: hay unidades y no se vendió nada este año (y, si se sabe, la última venta es más vieja que el umbral). */
export function esStockQuieto(p: Producto, umbralDias: number, hoy: string): boolean {
  if (!(p.stock > 0) || (p.vendido_anio ?? 0) > 0) return false;
  if (umbralDias > 0) {
    const d = diasDesde(p.ultima_venta, hoy);
    if (d !== null && d < umbralDias) return false;
  }
  return true;
}

export function textoWhatsApp(ofertas: { codigo: string; nombre: string; antes: number; ahora: number; stock: number; porCm: boolean }[], direccion: string | null | undefined, nombre: string | null | undefined): string {
  const f = (n: number) => `$${n.toFixed(2)}`;
  const lineas = ofertas.map((o) => `• ${o.codigo} · ${o.nombre}\n  Antes ${f(o.antes)} → AHORA ${f(o.ahora)}${o.porCm ? ' por cm' : ''} (quedan ${Number.isInteger(o.stock) ? o.stock : o.stock.toFixed(2)})`);
  return `Ofertas ${nombre || 'Autorepuestos'}\nPrecios con IVA, hasta agotar stock\n\n${lineas.join('\n')}\n\n${direccion || ''}`.trimEnd();
}
