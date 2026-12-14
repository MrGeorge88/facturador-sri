// Puerta única de la capa de datos. Las pantallas importan de '@/lib/datos'.
import type { Rol } from '../tipos';
import { buscarClientes, buscarProductos, cargarCatalogoLocal } from './catalogo';
import { cargarConfig, limpiarConfig } from './config';
import { fijarContextoSync, limpiarLocal, prepararLocal, sincronizar } from './local';

export * from './errores';
export * from './rpc';
export * from './precio';
export * from './catalogo';
export * from './config';
export * from './idem';
export {
  sincronizar, useEstadoSync, limpiarLocal, obtenerEstadoSync,
  type EstadoSync, type FaseSync,
} from './local';

let usuarioIniciado: string | null = null;

/**
 * Arranca la capa de datos para el usuario ya identificado:
 * prepara IndexedDB (borra si cambió el usuario), arma el índice en memoria y sincroniza.
 * Es idempotente por usuario.
 */
export async function iniciarDatos(usuarioId: string, rol: Rol): Promise<void> {
  if (usuarioIniciado === `${usuarioId}:${rol}`) return;
  usuarioIniciado = `${usuarioId}:${rol}`;
  await prepararLocal(usuarioId, rol);
  await cargarCatalogoLocal();
  // Ganchos para pruebas E2E y depuración desde la consola del navegador.
  if (typeof window !== 'undefined') (window as unknown as Record<string, unknown>).__facturador = { buscarProductos, buscarClientes, sincronizar };
  cargarConfig().catch(() => undefined);
  await sincronizar();
}

/** Cierra la capa de datos: borra lo local y la configuración en memoria. */
export async function detenerDatos(): Promise<void> {
  usuarioIniciado = null;
  fijarContextoSync(null);
  limpiarConfig();
  await limpiarLocal();
}
