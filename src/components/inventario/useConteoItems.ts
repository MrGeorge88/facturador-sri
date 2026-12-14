'use client';
// Estado y cola de envío de los artículos contados en un conteo.
// - Optimista: lo que se cuenta se ve al instante como "enviando".
// - La cola reintenta sola si falla la red y se guarda en el celular (localStorage), así no se pierde
//   un conteo si se cierra la pantalla. Volver a contar un artículo reemplaza el valor.
// - Al volver a la pantalla se recargan los artículos del conteo (otros celulares pueden estar contando).
import { useCallback, useEffect, useRef, useState } from 'react';
import { conteoRegistrar, ErrorNegocio } from '../../lib/datos';
import { supabase } from '../../lib/supabase';
import { useSesion } from '../../lib/sesion';

export type EstadoItem = 'enviando' | 'guardado' | 'error';
export interface ItemConteo {
  producto_id: number;
  contado: number;
  estado: EstadoItem;
  error?: string;
  contado_en?: string;
  /** Solo se baja para quien revisa (propietario y contadora). */
  stock_sistema?: number;
}

const BACKOFF_MS = [3000, 4000, 8000, 15000, 30000];
// La cola es de un usuario: si otra persona entra en este equipo no se reenvía con su sesión
// (y se borra al cerrar sesión, ver limpiarLocal).
let usuarioCola = 'anonimo';
export const fijarUsuarioCola = (u: string | null | undefined) => { usuarioCola = u || 'anonimo'; };
const clave = (id: number) => `facturador:conteo:${usuarioCola}:${id}:cola`;

function leerCola(id: number): Record<number, number> {
  try { return JSON.parse(localStorage.getItem(clave(id)) ?? '{}'); } catch { return {}; }
}
function guardarCola(id: number, cola: Map<number, number>) {
  try {
    if (cola.size === 0) localStorage.removeItem(clave(id));
    else localStorage.setItem(clave(id), JSON.stringify(Object.fromEntries(cola)));
  } catch { /* sin almacenamiento: la cola sigue en memoria */ }
}

export function useConteoItems(conteoId: number, completo: boolean, abierto: boolean) {
  const { usuario } = useSesion();
  fijarUsuarioCola(usuario?.id);
  const [items, setItems] = useState<Map<number, ItemConteo>>(new Map());
  const [cargado, setCargado] = useState(false);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const cola = useRef<Map<number, number>>(new Map()); // producto → valor por enviar
  const corriendo = useRef(false);
  const intentos = useRef(0);
  const temporizador = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abiertoRef = useRef(abierto);
  abiertoRef.current = abierto;

  const poner = useCallback((id: number, cambio: Partial<ItemConteo> & { contado?: number }) => {
    setItems((prev) => {
      const n = new Map(prev);
      const antes = n.get(id);
      n.set(id, { producto_id: id, contado: cambio.contado ?? antes?.contado ?? 0, estado: 'enviando', ...antes, ...cambio });
      return n;
    });
  }, []);

  const procesar = useCallback(async () => {
    if (corriendo.current) return;
    corriendo.current = true;
    if (temporizador.current) { clearTimeout(temporizador.current); temporizador.current = null; }
    let huboRed = false;
    try {
      for (const [pid, valor] of [...cola.current.entries()]) {
        try {
          await conteoRegistrar(conteoId, pid, valor);
          if (cola.current.get(pid) === valor) {
            cola.current.delete(pid);
            poner(pid, { estado: 'guardado', error: undefined, contado: valor });
          } // si lo recontaron mientras viajaba, sigue en la cola con el valor nuevo
        } catch (e) {
          const msg = e instanceof Error ? e.message : 'No se pudo guardar.';
          if (e instanceof ErrorNegocio && e.tecnico) {
            huboRed = true;
            poner(pid, { estado: 'error', error: `${msg} Se reintenta solo.` });
            break; // sin red no tiene caso seguir con los demás
          }
          // Error de regla (por ejemplo "el conteo ya no está abierto"): no se reintenta solo.
          cola.current.delete(pid);
          poner(pid, { estado: 'error', error: msg });
        }
      }
    } finally {
      guardarCola(conteoId, cola.current);
      corriendo.current = false;
    }
    if (huboRed || [...cola.current.keys()].length > 0) {
      const espera = huboRed ? BACKOFF_MS[Math.min(intentos.current, BACKOFF_MS.length - 1)] : 0;
      if (huboRed) intentos.current++;
      temporizador.current = setTimeout(() => { void procesar(); }, espera);
    } else {
      intentos.current = 0;
    }
  }, [conteoId, poner]);

  /** Cuenta (o vuelve a contar) un artículo. Es instantáneo; el envío va por la cola. */
  const contar = useCallback((productoId: number, valor: number) => {
    cola.current.set(productoId, valor);
    guardarCola(conteoId, cola.current);
    poner(productoId, { contado: valor, estado: 'enviando', error: undefined });
    intentos.current = 0;
    void procesar();
  }, [conteoId, poner, procesar]);

  /** Reintento manual de lo que falló. */
  const reintentar = useCallback((productoId?: number) => {
    setItems((prev) => {
      const n = new Map(prev);
      for (const it of n.values()) {
        if (it.estado === 'error' && (productoId === undefined || it.producto_id === productoId)) {
          cola.current.set(it.producto_id, it.contado);
          n.set(it.producto_id, { ...it, estado: 'enviando', error: undefined });
        }
      }
      return n;
    });
    guardarCola(conteoId, cola.current);
    intentos.current = 0;
    void procesar();
  }, [conteoId, procesar]);

  /** Baja los artículos del conteo (en páginas de 1.000). Lo que está por enviar manda sobre el servidor. */
  const recargar = useCallback(async () => {
    // v_conteo_items: la base decide si devuelve stock_sistema (en un conteo a ciegas abierto, el cajero recibe null).
    const cols = completo ? 'producto_id,contado,stock_sistema,contado_en' : 'producto_id,contado,contado_en';
    const filas: { producto_id: number; contado: number; stock_sistema?: number | null; contado_en: string }[] = [];
    for (let desde = 0; ; desde += 1000) {
      const { data, error } = await supabase.from('v_conteo_items').select(cols).eq('conteo_id', conteoId)
        .order('producto_id').range(desde, desde + 999);
      if (error) { setErrorCarga(error.message); setCargado(true); return; }
      const lote = (data ?? []) as unknown as typeof filas;
      filas.push(...lote);
      if (lote.length < 1000) break;
    }
    setErrorCarga(null);
    setItems((prev) => {
      const n = new Map<number, ItemConteo>();
      for (const f of filas) n.set(f.producto_id, { producto_id: f.producto_id, contado: Number(f.contado), estado: 'guardado', contado_en: f.contado_en, stock_sistema: f.stock_sistema === undefined || f.stock_sistema === null ? undefined : Number(f.stock_sistema) });
      for (const [id, it] of prev) {
        if (it.estado !== 'guardado' || cola.current.has(id)) n.set(id, { ...it, stock_sistema: n.get(id)?.stock_sistema ?? it.stock_sistema });
      }
      return n;
    });
    setCargado(true);
  }, [conteoId, completo]);

  // Al entrar: restaurar la cola guardada y bajar lo que hay en el servidor.
  useEffect(() => {
    const guardada = leerCola(conteoId);
    cola.current = new Map(Object.entries(guardada).map(([k, v]) => [Number(k), Number(v)]));
    if (cola.current.size > 0) {
      setItems(new Map([...cola.current].map(([id, v]) => [id, { producto_id: id, contado: v, estado: 'enviando' as const }])));
    }
    void recargar().then(() => { if (cola.current.size > 0 && abiertoRef.current) void procesar(); });
    return () => { if (temporizador.current) clearTimeout(temporizador.current); };
  }, [conteoId, recargar, procesar]);

  // Al volver a la pantalla o recuperar internet: recargar (sin consultas periódicas).
  useEffect(() => {
    let ultima = Date.now();
    const alVolver = () => {
      if (document.visibilityState !== 'visible' || Date.now() - ultima < 4000) return;
      ultima = Date.now();
      void recargar();
      if (cola.current.size > 0) { intentos.current = 0; void procesar(); }
    };
    const enLinea = () => { void recargar(); if (cola.current.size > 0) { intentos.current = 0; void procesar(); } };
    document.addEventListener('visibilitychange', alVolver);
    window.addEventListener('focus', alVolver);
    window.addEventListener('online', enLinea);
    return () => {
      document.removeEventListener('visibilitychange', alVolver);
      window.removeEventListener('focus', alVolver);
      window.removeEventListener('online', enLinea);
    };
  }, [recargar, procesar]);

  const sinEnviar = [...items.values()].filter((i) => i.estado !== 'guardado').length;

  // Aviso del navegador si intenta salir con artículos sin enviar.
  useEffect(() => {
    if (sinEnviar === 0) return;
    const antes = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', antes);
    return () => window.removeEventListener('beforeunload', antes);
  }, [sinEnviar]);

  return { items, cargado, errorCarga, contar, reintentar, recargar, sinEnviar };
}
