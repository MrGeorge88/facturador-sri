'use client';
// Utilidades compartidas de las pantallas de inventario (filtros, CSV, conteos).
import { enOferta, normalizar } from '../../lib/datos';
import { Pildora } from '../ui';
import { cantidad } from '../../lib/formato';
import { textoSeguroCsv } from '../../lib/csv';
import type { Conteo, Producto, TipoMovimiento } from '../../lib/tipos';

// ---------------------------------------------------------------- Filtros de la lista
export type Filtro = 'todos' | 'con_stock' | 'reponer' | 'sin_stock' | 'sin_mov' | 'oferta' | 'inactivos';

export const FILTROS: { valor: Filtro; etiqueta: string }[] = [
  { valor: 'todos', etiqueta: 'Todos' },
  { valor: 'con_stock', etiqueta: 'Con stock' },
  { valor: 'reponer', etiqueta: 'Por reponer' },
  { valor: 'sin_stock', etiqueta: 'Sin stock' },
  { valor: 'sin_mov', etiqueta: 'Sin movimiento' },
  { valor: 'oferta', etiqueta: 'En oferta' },
  { valor: 'inactivos', etiqueta: 'Inactivos' },
];

const activo = (p: Producto) => p.activo !== false;

/** true si el producto cumple el filtro. Los filtros normales solo miran artículos activos. */
export function cumpleFiltro(p: Producto, f: Filtro): boolean {
  if (f === 'inactivos') return !activo(p);
  if (!activo(p)) return false;
  const vendido = p.vendido_anio ?? 0;
  switch (f) {
    case 'todos': return true;
    case 'con_stock': return p.stock > 0;
    case 'sin_stock': return p.stock <= 0;
    // Por reponer: bajo el mínimo (si tiene mínimo) o se vende (≥ 3 en el año) y queda 1 o nada.
    case 'reponer': return ((p.stock_min ?? 0) > 0 && p.stock <= (p.stock_min ?? 0)) || (vendido >= 3 && p.stock <= 1);
    case 'sin_mov': return p.stock > 0 && vendido === 0;
    case 'oferta': return enOferta(p);
  }
}

export function coincideTexto(p: Producto, texto: string): boolean {
  const palabras = normalizar(texto).split(' ').filter(Boolean);
  if (palabras.length === 0) return true;
  const pajar = normalizar(`${p.codigo} ${p.nombre} ${p.alterno ?? ''} ${p.aplicacion ?? ''} ${p.categoria ?? ''}`);
  return palabras.every((w) => pajar.includes(w));
}

export const porCodigo = (a: Producto, b: Producto) => a.codigo.localeCompare(b.codigo, 'es', { numeric: true });

/** Ubicación primero (las vacías al final), luego código: para recorrer estante por estante. */
export function porUbicacionYCodigo(a: Producto, b: Producto): number {
  const ua = (a.ubicacion ?? '').trim();
  const ub = (b.ubicacion ?? '').trim();
  if (ua !== ub) {
    if (!ua) return 1;
    if (!ub) return -1;
    return ua.localeCompare(ub, 'es', { numeric: true });
  }
  return porCodigo(a, b);
}

// ---------------------------------------------------------------- Piezas pequeñas
export function PildoraStock({ p }: { p: Producto }) {
  const min = p.stock_min ?? 0;
  if (p.stock <= 0) return <Pildora estado="peligro">Sin stock</Pildora>;
  if (min > 0 && p.stock <= min) return <Pildora estado="aviso">{cantidad(p.stock)} · bajo</Pildora>;
  return <Pildora estado="ok">{cantidad(p.stock)}</Pildora>;
}

const TIPOS_MOV: Record<TipoMovimiento, string> = {
  venta: 'Venta',
  cuenta: 'Cuenta de taller',
  devolucion: 'Devolución',
  compra: 'Compra',
  ajuste: 'Ajuste de stock',
  conteo: 'Toma de inventario',
  carga: 'Carga inicial',
  anulacion: 'Venta anulada',
};
export const tipoEnPalabras = (t: string) => TIPOS_MOV[t as TipoMovimiento] ?? t;

const DOCS: Record<string, string> = {
  ventas: 'Venta', compras: 'Compra', conteos: 'Conteo', cuentas: 'Cuenta', cuenta_items: 'Cuenta',
  notas_credito: 'Nota de crédito', nc: 'Nota de crédito',
};
export function documentoMov(tabla: string | null, id: number | null): string {
  if (!tabla || id === null || id === undefined) return '—';
  return `${DOCS[tabla] ?? tabla} n.º ${id}`;
}

// ---------------------------------------------------------------- CSV
function celda(v: string | number | boolean | null | undefined): string {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'string' ? textoSeguroCsv(v) : String(v);
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Arma el CSV (con BOM para que Excel lea las tildes) y lo baja con un enlace temporal. */
export function descargarCsv(nombreArchivo: string, filas: (string | number | boolean | null | undefined)[][]) {
  const texto = '﻿' + filas.map((f) => f.map(celda).join(',')).join('\r\n');
  const blob = new Blob([texto], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombreArchivo;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ---------------------------------------------------------------- Conteos: opciones
// Columnas `conteos.ciego` y `conteos.alcance` ({cat} o {ub}; null = lo que tiene stock), ver 0010.
export interface MetaConteo {
  ciego: boolean;
  cat: string | null;
  ub: string | null;
}

export function metaDe(c: Pick<Conteo, 'ciego' | 'alcance'> | null | undefined): MetaConteo {
  return { ciego: c?.ciego !== false, cat: c?.alcance?.cat ?? null, ub: c?.alcance?.ub ?? null };
}

/** Artículos que se espera contar: la categoría o ubicación elegida; sin alcance, los que tienen stock. */
export function esperadosDe(todos: Producto[], meta: MetaConteo): Producto[] {
  const norm = (s: string | null) => (s ?? '').trim().toLowerCase();
  let lista = todos.filter(activo);
  if (meta.cat) lista = lista.filter((p) => norm(p.categoria) === norm(meta.cat));
  else if (meta.ub) lista = lista.filter((p) => norm(p.ubicacion) === norm(meta.ub));
  else lista = lista.filter((p) => p.stock > 0);
  return lista.sort(porUbicacionYCodigo);
}

export const permiteDecimales = (p: Producto) => (p.unidad ?? '').trim().toLowerCase() === 'cm';
