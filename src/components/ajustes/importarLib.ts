// Apoyo de la pantalla de importación: estado actual del sistema para la comparación y plan de lotes.
import {
  lotesClientes, lotesCompras, lotesProductos, lotesProveedores, payloadDeDiff,
  type ClienteImportar, type Consolidado, type ProveedorImportar, type ResultadoDiff, type ProductoImportar,
} from '@/lib/kohinor';
import { supabase } from '@/lib/supabase';

type Fila = Record<string, unknown>;
export type Mapa = Map<string, Fila>;

/** Lee una tabla completa por páginas de 1.000: una consulta de conteo y luego las páginas en paralelo. */
async function leerPaginado(tabla: string, columnas: string, orden: string): Promise<Fila[]> {
  const c = await supabase.from(tabla).select(orden, { count: 'exact', head: true });
  if (c.error) throw new Error(`No se pudo leer ${tabla}: ${c.error.message}`);
  const total = c.count ?? 0;
  const paginas = Math.ceil(total / 1000);
  const res = await Promise.all(Array.from({ length: paginas }, (_, i) =>
    supabase.from(tabla).select(columnas).order(orden).range(i * 1000, i * 1000 + 999)));
  const out: Fila[] = [];
  for (const r of res) {
    if (r.error) throw new Error(`No se pudo leer ${tabla}: ${r.error.message}`);
    out.push(...((r.data ?? []) as unknown as Fila[]));
  }
  return out;
}

export interface Actuales { productos: Mapa; clientes: Mapa; proveedores: Mapa }

export async function cargarActuales(): Promise<Actuales> {
  const [prod, costos, cli, prov] = await Promise.all([
    leerPaginado('productos', 'id,codigo,nombre,alterno,aplicacion,categoria,unidad,precio,stock,vendido_anio,ultima_venta', 'id'),
    leerPaginado('producto_costos', 'producto_id,costo_ultimo,costo_promedio,confiable,fuente', 'producto_id'),
    leerPaginado('clientes', 'id,identificacion,tipo_id,nombre,telefono,email,direccion', 'id'),
    leerPaginado('proveedores', 'id,ruc,nombre,telefono,email', 'id'),
  ]);
  const cPorId = new Map(costos.map((c) => [c.producto_id as number, c]));
  const productos: Mapa = new Map();
  for (const p of prod) {
    const c = cPorId.get(p.id as number);
    productos.set(String(p.codigo), {
      ...p,
      costo_ultimo: c?.costo_ultimo ?? null, costo_promedio: c?.costo_promedio ?? null,
      costo_confiable: c ? c.confiable : null, costo_fuente: c?.fuente ?? null,
    });
  }
  const clientes: Mapa = new Map(cli.map((c) => [String(c.identificacion), c]));
  const proveedores: Mapa = new Map(prov.filter((p) => p.ruc).map((p) => [String(p.ruc), p]));
  return { productos, clientes, proveedores };
}

export type Entidad = 'productos' | 'clientes' | 'proveedores' | 'compras';
export interface Paso { etiqueta: string; entidad: Entidad; filas: unknown[] }

export function construirPasos(
  dp: ResultadoDiff<ProductoImportar>, dc: ResultadoDiff<ClienteImportar>, dv: ResultadoDiff<ProveedorImportar>,
  consolidado: Consolidado, incluirCompras: boolean,
): Paso[] {
  const pasos: Paso[] = [];
  const agregar = (entidad: Entidad, nombre: string, lotes: unknown[][]) =>
    lotes.forEach((filas, i) => pasos.push({
      entidad, filas, etiqueta: lotes.length > 1 ? `${nombre}: tanda ${i + 1} de ${lotes.length}` : nombre,
    }));
  const cliPorId = new Map(consolidado.clientes.map((c) => [c.identificacion, c]));
  const provPorRuc = new Map(consolidado.proveedores.map((p) => [p.ruc, p]));
  agregar('productos', 'Productos', lotesProductos(payloadDeDiff(dp)));
  agregar('clientes', 'Clientes', lotesClientes([...dc.nuevos, ...dc.cambian.map((c) => cliPorId.get(c.clave)!).filter(Boolean)]));
  agregar('proveedores', 'Proveedores', lotesProveedores([...dv.nuevos, ...dv.cambian.map((c) => provPorRuc.get(c.clave)!).filter(Boolean)]));
  if (incluirCompras) agregar('compras', 'Historial de compras', lotesCompras(consolidado.compras));
  return pasos;
}

export const TIPO_ETIQUETA: Record<string, string> = {
  articulos: 'Artículos', precios: 'Precios de artículos', costos: 'Costos de artículos', existencias: 'Resumen de existencias',
  clientes: 'Lista de clientes', compras: 'Facturas de compras', proveedores_saldo: 'Estado de cuenta de proveedores',
  facturas: 'Lista de facturas (control)', movimientos: 'Movimientos de artículos', generico: 'Hoja libre (código + columnas)',
  desconocido: 'No reconocido',
};

export function mostrarValor(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Sí' : 'No';
  if (typeof v === 'number') return String(Math.round(v * 10000) / 10000);
  return String(v);
}

export const NOMBRE_CAMPO: Record<string, string> = {
  nombre: 'Nombre', alterno: 'Alterno', aplicacion: 'Aplicación', categoria: 'Categoría', unidad: 'Unidad', precio: 'Precio',
  stock: 'Stock', costo_ultimo: 'Último costo', costo_promedio: 'Costo promedio', costo_confiable: 'Costo confiable',
  costo_fuente: 'Fuente del costo', vendido_anio: 'Vendido en el año', ultima_venta: 'Última venta', tipo_id: 'Tipo de identificación',
  telefono: 'Teléfono', email: 'Correo', direccion: 'Dirección',
};
