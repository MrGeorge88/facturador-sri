// Base local (IndexedDB) y sincronización por delta de docs/ESPEC.md §5.
//
// - Stores: productos, clientes, costos (solo si el rol ve costos) y meta.
// - `sincronizar()` pide páginas de 1.000 filas ordenadas por (updated_at, id) a partir del
//   último cursor guardado. Es de vuelo único: llamadas simultáneas comparten la misma promesa.
// - Se borra todo al cerrar sesión o si cambia el usuario.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { useSyncExternalStore } from 'react';
import { supabase } from '../supabase';
import { aErrorNegocio, mensajeDe } from './errores';
import { compararCursor, desdeConSolape, filtrarCambiados, type Cursor } from './solape';
import type { Cliente, Producto, ProductoCosto, Rol } from '../tipos';

const NOMBRE_DB = 'facturador-local';
const VERSION_DB = 1;
const PAGINA = 1000;

interface EsquemaLocal extends DBSchema {
  productos: { key: number; value: Producto };
  clientes: { key: number; value: Cliente };
  costos: { key: number; value: ProductoCosto };
  meta: { key: string; value: { clave: string; valor: unknown } };
}

let promesaDb: Promise<IDBPDatabase<EsquemaLocal>> | null = null;

export function abrirLocal(): Promise<IDBPDatabase<EsquemaLocal>> {
  if (!promesaDb) {
    promesaDb = openDB<EsquemaLocal>(NOMBRE_DB, VERSION_DB, {
      upgrade(db) {
        db.createObjectStore('productos', { keyPath: 'id' });
        db.createObjectStore('clientes', { keyPath: 'id' });
        db.createObjectStore('costos', { keyPath: 'producto_id' });
        db.createObjectStore('meta', { keyPath: 'clave' });
      },
      terminated() {
        promesaDb = null;
      },
    }).catch((e) => {
      promesaDb = null;
      throw e;
    });
  }
  return promesaDb;
}

export async function leerMeta<T>(clave: string): Promise<T | undefined> {
  const db = await abrirLocal();
  const f = await db.get('meta', clave);
  return f?.valor as T | undefined;
}

export async function escribirMeta(clave: string, valor: unknown): Promise<void> {
  const db = await abrirLocal();
  await db.put('meta', { clave, valor });
}

/** Todo lo guardado en un store (para armar el índice en memoria). */
export async function leerStore<K extends 'productos' | 'clientes' | 'costos'>(
  store: K,
): Promise<EsquemaLocal[K]['value'][]> {
  const db = await abrirLocal();
  return db.getAll(store) as Promise<EsquemaLocal[K]['value'][]>;
}

// ---------------------------------------------------------------- Estado observable

export type FaseSync = 'inactivo' | 'sincronizando' | 'error' | 'sin_conexion';

export interface EstadoSync {
  fase: FaseSync;
  /** true mientras se descarga el catálogo por primera vez (aún no hay datos completos). */
  primeraCarga: boolean;
  progreso: { tabla: 'productos' | 'clientes' | 'costos'; cargados: number; total: number | null } | null;
  /** ISO de la última sincronización completa (null = nunca). */
  ultima: string | null;
  error: string | null;
}

let estado: EstadoSync = { fase: 'inactivo', primeraCarga: false, progreso: null, ultima: null, error: null };
const suscriptores = new Set<() => void>();

function fijarEstado(parcial: Partial<EstadoSync>) {
  estado = { ...estado, ...parcial };
  suscriptores.forEach((f) => f());
}

export const obtenerEstadoSync = () => estado;
export function suscribirSync(cb: () => void): () => void {
  suscriptores.add(cb);
  return () => suscriptores.delete(cb);
}

/** Estado de la sincronización para pintar el indicador del encabezado. */
export function useEstadoSync(): EstadoSync {
  return useSyncExternalStore(suscribirSync, obtenerEstadoSync, obtenerEstadoSync);
}

// ---------------------------------------------------------------- Avisos de datos nuevos

export interface CambioLocal {
  limpiar?: boolean;
  limpiarCostos?: boolean;
  productos?: Producto[];
  clientes?: Cliente[];
  costos?: ProductoCosto[];
}
type OyenteCambio = (c: CambioLocal) => void;
const oyentes = new Set<OyenteCambio>();

/** El catálogo en memoria se registra aquí para recibir los datos nuevos. */
export function alCambiarLocal(cb: OyenteCambio): () => void {
  oyentes.add(cb);
  return () => oyentes.delete(cb);
}
const avisar = (c: CambioLocal) => oyentes.forEach((f) => f(c));

// ---------------------------------------------------------------- Contexto y limpieza

interface Contexto {
  usuarioId: string;
  rol: Rol;
}
let contexto: Contexto | null = null;

/** La sesión informa quién es el usuario y su rol (decide si se bajan costos). */
export function fijarContextoSync(c: Contexto | null) {
  contexto = c;
}

/** Borra todos los datos locales (cerrar sesión o cambio de usuario). */
export async function limpiarLocal(): Promise<void> {
  try {
    const db = await abrirLocal();
    const tx = db.transaction(['productos', 'clientes', 'costos', 'meta'], 'readwrite');
    await Promise.all([
      tx.objectStore('productos').clear(),
      tx.objectStore('clientes').clear(),
      tx.objectStore('costos').clear(),
      tx.objectStore('meta').clear(),
      tx.done,
    ]);
  } catch {
    /* si IndexedDB no está disponible no hay nada que limpiar */
  }
  // Colas de conteo guardadas en este equipo (son de quien las contó).
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith('facturador:conteo:')) localStorage.removeItem(k);
    }
  } catch { /* sin almacenamiento */ }
  contexto = null;
  fijarEstado({ fase: 'inactivo', primeraCarga: false, progreso: null, ultima: null, error: null });
  avisar({ limpiar: true });
}

/**
 * Prepara los datos locales para un usuario: si es distinto del anterior borra todo,
 * y carga la marca de la última sincronización guardada.
 */
export async function prepararLocal(usuarioId: string, rol: Rol): Promise<void> {
  try {
    const anterior = await leerMeta<string>('usuario');
    const rolAnterior = await leerMeta<string>('rol');
    if (anterior && anterior !== usuarioId) await limpiarLocal();
    else if (rolAnterior && rolAnterior !== rol) {
      // Cambió de rol: los costos locales podrían no corresponder.
      const db = await abrirLocal();
      await db.clear('costos');
      await db.delete('meta', 'cursor_costos');
      avisar({ limpiarCostos: true });
    }
    await escribirMeta('usuario', usuarioId);
    await escribirMeta('rol', rol);
    const ultima = await leerMeta<string>('ultima_sync');
    fijarEstado({ ultima: ultima ?? null });
  } catch {
    /* IndexedDB no disponible: la app sigue sin catálogo local */
  }
  contexto = { usuarioId, rol };
}

// ---------------------------------------------------------------- Sincronización


type Tabla = 'productos' | 'clientes' | 'costos';
const CONFIG_TABLA: Record<Tabla, { remota: string; clave: 'id' | 'producto_id' }> = {
  productos: { remota: 'productos', clave: 'id' },
  clientes: { remota: 'clientes', clave: 'id' },
  costos: { remota: 'producto_costos', clave: 'producto_id' },
};

async function sincronizarTabla(tabla: Tabla, completa: boolean): Promise<number> {
  const { remota, clave } = CONFIG_TABLA[tabla];
  const db = await abrirLocal();
  const claveCursor = `cursor_${tabla}`;
  const inicial = completa ? undefined : await leerMeta<Cursor>(claveCursor);
  let cursor = inicial;
  let maximo = inicial;
  let total: number | null = null;
  let cargados = 0;
  let primera = true;
  const nuevos: unknown[] = [];

  for (;;) {
    let q = supabase
      .from(remota)
      .select('*', cursor ? undefined : { count: 'exact' })
      .order('updated_at', { ascending: true })
      .order(clave, { ascending: true })
      .limit(PAGINA);
    if (cursor && primera) {
      // Primera página del delta: con solape (ver arriba).
      q = q.gte('updated_at', desdeConSolape(cursor));
    } else if (cursor) {
      q = q.or(`updated_at.gt.${cursor.t},and(updated_at.eq.${cursor.t},${clave}.gt.${cursor.id})`);
    }
    primera = false;
    const { data, error, count } = await q;
    if (error) throw aErrorNegocio(error);
    const filas = (data ?? []) as unknown as Record<string, unknown>[];
    if (count !== null && count !== undefined && total === null) total = count;
    if (filas.length === 0) break;

    const tx = db.transaction(tabla, 'readwrite');
    const previos = new Map<number, string | undefined>();
    await Promise.all(filas.map(async (f) => {
      const id = Number(f[clave]);
      const v = (await tx.store.get(id as never)) as Record<string, unknown> | undefined;
      previos.set(id, v ? String(v.updated_at) : undefined);
    }));
    const cambiadas = filtrarCambiados(filas, (id) => previos.get(id), clave);
    await Promise.all([...cambiadas.map((f) => tx.store.put(f as never)), tx.done]);
    nuevos.push(...cambiadas);

    const ultima = filas[filas.length - 1];
    cursor = { t: String(ultima.updated_at), id: Number(ultima[clave]) };
    // El cursor guardado nunca retrocede (el solape puede traer solo filas viejas).
    if (!maximo || compararCursor(cursor, maximo) > 0) {
      maximo = cursor;
      await escribirMeta(claveCursor, maximo);
    }
    cargados += cambiadas.length;
    fijarEstado({ progreso: { tabla, cargados, total } });
    if (filas.length < PAGINA) break;
  }

  if (nuevos.length > 0) {
    if (tabla === 'productos') avisar({ productos: nuevos as Producto[] });
    else if (tabla === 'clientes') avisar({ clientes: nuevos as Cliente[] });
    else avisar({ costos: nuevos as ProductoCosto[] });
  }
  return cargados;
}

let enVuelo: Promise<{ cambios: number }> | null = null;
let siguiente: Promise<{ cambios: number }> | null = null;

/**
 * Trae lo que cambió desde la última vez. Segura de llamar muchas veces a la vez.
 * Si ya hay una sincronización en curso, quien llama espera UNA más que arranca al terminar
 * esa (la que estaba en curso pudo empezar antes del cambio que este llamador acaba de hacer).
 * Varias llamadas durante el vuelo comparten esa misma siguiente: nunca más de dos seguidas.
 * `completa: true` ignora los cursores y vuelve a bajar todo.
 */
export function sincronizar(opciones: { completa?: boolean } = {}): Promise<{ cambios: number }> {
  const completa = opciones.completa === true;
  if (enVuelo) {
    if (!siguiente) {
      siguiente = enVuelo.catch(() => undefined).then(() => {
        siguiente = null;
        return sincronizar({ completa });
      });
    }
    return siguiente;
  }
  enVuelo = ejecutarSync(completa).finally(() => {
    enVuelo = null;
  });
  return enVuelo;
}

async function ejecutarSync(completa: boolean): Promise<{ cambios: number }> {
  if (!contexto) return { cambios: 0 };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    fijarEstado({ fase: 'sin_conexion', error: null });
    return { cambios: 0 };
  }
  const { rol } = contexto;
  const yaHabiaDatos = !completa && Boolean(await leerMeta<string>('ultima_sync').catch(() => undefined));
  fijarEstado({ fase: 'sincronizando', primeraCarga: !yaHabiaDatos, progreso: null, error: null });
  try {
    let cambios = 0;
    cambios += await sincronizarTabla('productos', completa);
    cambios += await sincronizarTabla('clientes', completa);
    if (rol === 'propietario' || rol === 'contadora') {
      cambios += await sincronizarTabla('costos', completa);
    }
    const ahora = new Date().toISOString();
    await escribirMeta('ultima_sync', ahora).catch(() => undefined);
    fijarEstado({ fase: 'inactivo', primeraCarga: false, progreso: null, ultima: ahora, error: null });
    return { cambios };
  } catch (e) {
    const sinRed = aErrorNegocio(e).tecnico && /conexión/i.test(mensajeDe(e));
    fijarEstado({
      fase: sinRed ? 'sin_conexion' : 'error',
      primeraCarga: false,
      progreso: null,
      error: mensajeDe(e),
    });
    return { cambios: 0 };
  }
}
