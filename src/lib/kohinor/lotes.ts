import type { ClienteImportar, CompraImportar, ProductoImportar, ProveedorImportar } from './tipos';
import { limpiarProducto } from './diferencias';

/** Máximo de filas por llamada a los RPC `importar_*`. */
export const LOTE_MAX = 1000;

/** Parte una lista en tandas de a lo más `max` filas (por defecto 1.000). El orden se conserva. */
export function dividirEnLotes<T>(filas: readonly T[], max: number = LOTE_MAX): T[][] {
  if (!Number.isInteger(max) || max < 1) throw new Error('El tamaño de lote debe ser un entero mayor o igual a 1.');
  const lotes: T[][] = [];
  for (let i = 0; i < filas.length; i += max) lotes.push(filas.slice(i, i + max));
  return lotes;
}

/**
 * Lotes de productos listos para `importar_productos`. Se quitan los campos solo-de-pantalla
 * (`motivo_costo`, `precio_desactualizado`) y los `undefined` (JSON.stringify ya los omite).
 */
export function lotesProductos(productos: readonly Partial<ProductoImportar>[], max = LOTE_MAX): Partial<ProductoImportar>[][] {
  return dividirEnLotes(productos.map((p) => limpiarProducto(p as ProductoImportar)), max);
}

export function lotesClientes(clientes: readonly ClienteImportar[], max = LOTE_MAX): ClienteImportar[][] {
  return dividirEnLotes(clientes, max);
}

export function lotesProveedores(proveedores: readonly ProveedorImportar[], max = LOTE_MAX): Omit<ProveedorImportar, 'ruc_valido'>[][] {
  return dividirEnLotes(proveedores.map(({ ruc_valido: _v, ...resto }) => (void _v, resto)), max);
}

/** Cada lote cuenta filas de compra (cabecera); las líneas viajan dentro de su compra y no se parten. */
export function lotesCompras(compras: readonly CompraImportar[], max = LOTE_MAX): CompraImportar[][] {
  const lotes: CompraImportar[][] = [];
  let actual: CompraImportar[] = [];
  let lineas = 0;
  for (const c of compras) {
    // máximo 1.000 filas entre cabeceras y líneas por llamada
    const peso = 1 + c.items.length;
    if (actual.length && lineas + peso > max) {
      lotes.push(actual);
      actual = [];
      lineas = 0;
    }
    actual.push(c);
    lineas += peso;
  }
  if (actual.length) lotes.push(actual);
  return lotes;
}
