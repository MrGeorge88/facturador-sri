// Catálogo en memoria armado desde IndexedDB y mantenido al día por la sincronización.
// Los ganchos (`useCatalogo`, `useProducto`, `useClientes`) vuelven a pintar cuando llegan cambios.
import { useMemo, useSyncExternalStore } from 'react';
import type { Cliente, Producto, ProductoCosto } from '../tipos';
import {
  buscarEnClientes, buscarEnIndice, crearIndiceClientes, crearIndiceProductos,
  type IndiceClientes, type IndiceProductos, type OpcionesBusqueda,
} from './indice';
import { alCambiarLocal, leerStore, type CambioLocal } from './local';

export { normalizar } from './indice';
export type { OpcionesBusqueda } from './indice';

let productos = new Map<number, Producto>();
let clientes = new Map<number, Cliente>();
let costos = new Map<number, ProductoCosto>();
let indiceP: IndiceProductos = { entradas: [] };
let indiceC: IndiceClientes = { entradas: [] };
let listo = false;
let version = 0;
const suscriptores = new Set<() => void>();

function reconstruir(que: { p?: boolean; c?: boolean }) {
  if (que.p) indiceP = crearIndiceProductos([...productos.values()]);
  if (que.c) indiceC = crearIndiceClientes([...clientes.values()]);
  version++;
  suscriptores.forEach((f) => f());
}

function aplicar(c: CambioLocal) {
  if (c.limpiar) {
    productos = new Map(); clientes = new Map(); costos = new Map();
    indiceP = { entradas: [] }; indiceC = { entradas: [] };
    listo = false;
    reconstruir({});
    return;
  }
  if (c.limpiarCostos) { costos = new Map(); }
  if (c.productos) for (const p of c.productos) productos.set(p.id, p);
  if (c.clientes) for (const x of c.clientes) clientes.set(x.id, x);
  if (c.costos) for (const k of c.costos) costos.set(k.producto_id, k);
  reconstruir({ p: Boolean(c.productos?.length), c: Boolean(c.clientes?.length) });
}

let registrado = false;
function registrar() {
  if (registrado || typeof window === 'undefined') return;
  registrado = true;
  alCambiarLocal(aplicar);
}

/** Lee IndexedDB y arma el índice en memoria. Se llama una vez al iniciar la sesión. */
export async function cargarCatalogoLocal(): Promise<void> {
  registrar();
  try {
    const [ps, cs, ks] = await Promise.all([leerStore('productos'), leerStore('clientes'), leerStore('costos')]);
    productos = new Map(ps.map((p) => [p.id, p]));
    clientes = new Map(cs.map((c) => [c.id, c]));
    costos = new Map(ks.map((k) => [k.producto_id, k]));
    indiceP = crearIndiceProductos(ps);
    indiceC = crearIndiceClientes(cs);
  } catch {
    /* sin IndexedDB: catálogo vacío */
  }
  listo = true;
  version++;
  suscriptores.forEach((f) => f());
}

// ---------------------------------------------------------------- Funciones (sin React)

/** Busca productos activos. Menos de 15 ms con 6.000 productos. */
export function buscarProductos(texto: string, opciones: OpcionesBusqueda = {}): Producto[] {
  return buscarEnIndice(indiceP, texto, opciones);
}
/** Busca clientes: dígitos = prefijo de identificación; letras = palabras del nombre. */
export function buscarClientes(texto: string, limite = 30): Cliente[] {
  return buscarEnClientes(indiceC, texto, limite);
}
export const obtenerProducto = (id: number): Producto | undefined => productos.get(id);
export const obtenerCliente = (id: number): Cliente | undefined => clientes.get(id);
/** Costo del producto; undefined si el rol no ve costos o aún no hay dato. */
export const obtenerCosto = (id: number): ProductoCosto | undefined => costos.get(id);
export function productoPorCodigo(codigo: string): Producto | undefined {
  const c = codigo.trim().toLowerCase();
  for (const p of productos.values()) if (p.codigo.toLowerCase() === c) return p;
  return undefined;
}

// ---------------------------------------------------------------- Ganchos

function suscribir(cb: () => void) {
  registrar();
  suscriptores.add(cb);
  return () => suscriptores.delete(cb);
}
const instantanea = () => version;
const servidor = () => 0;

export interface CatalogoApi {
  /** true cuando ya se leyó IndexedDB (puede estar vacío si es la primera vez). */
  listo: boolean;
  /** Productos activos en el índice. */
  total: number;
  /** Cambia cada vez que llegan datos; úselo como dependencia de efectos. */
  version: number;
  buscar: (texto: string, opciones?: OpcionesBusqueda) => Producto[];
  obtener: (id: number) => Producto | undefined;
  costo: (id: number) => ProductoCosto | undefined;
  /** Todos los productos (incluye inactivos). No ordenados. */
  todos: () => Producto[];
}

/** Catálogo de productos. Re-renderiza cuando una sincronización trae cambios. */
export function useCatalogo(): CatalogoApi {
  const v = useSyncExternalStore(suscribir, instantanea, servidor);
  return useMemo<CatalogoApi>(
    () => ({
      listo, total: indiceP.entradas.length, version: v,
      buscar: buscarProductos, obtener: obtenerProducto, costo: obtenerCosto,
      todos: () => [...productos.values()],
    }),
    [v],
  );
}

/** Un producto por id, siempre al día. */
export function useProducto(id: number | null | undefined): Producto | undefined {
  useSyncExternalStore(suscribir, instantanea, servidor);
  return id === null || id === undefined ? undefined : productos.get(id);
}

/** Costo de un producto (solo propietario y contadora). */
export function useCosto(id: number | null | undefined): ProductoCosto | undefined {
  useSyncExternalStore(suscribir, instantanea, servidor);
  return id === null || id === undefined ? undefined : costos.get(id);
}

export interface ClientesApi {
  listo: boolean;
  total: number;
  version: number;
  buscar: (texto: string, limite?: number) => Cliente[];
  obtener: (id: number) => Cliente | undefined;
  todos: () => Cliente[];
}

/** Clientes locales. Re-renderiza cuando una sincronización trae cambios. */
export function useClientes(): ClientesApi {
  const v = useSyncExternalStore(suscribir, instantanea, servidor);
  return useMemo<ClientesApi>(
    () => ({
      listo, total: indiceC.entradas.length, version: v,
      buscar: buscarClientes, obtener: obtenerCliente, todos: () => [...clientes.values()],
    }),
    [v],
  );
}
