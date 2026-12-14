'use client';
// Sesión, perfil y rol. `useSesion()` entrega { usuario, perfil, rol, cargando, salir }.
// `usePermiso(['propietario'])` devuelve null si el rol puede pasar, o la página "No tiene acceso".
import type { Session, User } from '@supabase/supabase-js';
import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode,
} from 'react';
import { SinAcceso } from '../components/shell/SinAcceso';
import { detenerDatos, iniciarDatos, useConfig } from './datos';
import { aErrorNegocio, mensajeDe } from './datos/errores';
import { reclamarPropietario } from './datos/rpc';
import { obtenerSupabase } from './supabase';
import type { Perfil, Rol } from './tipos';

export type EstadoPerfil = 'cargando' | 'ok' | 'sin_perfil' | 'inactivo' | 'error';

export interface SesionApi {
  usuario: User | null;
  perfil: Perfil | null;
  rol: Rol | null;
  /** true mientras se lee la sesión guardada o el perfil. */
  cargando: boolean;
  estadoPerfil: EstadoPerfil;
  /** Mensaje si falló la lectura del perfil o falta configurar el entorno. */
  error: string | null;
  /** false = el sistema aún no tiene propietario (primer uso); null = no se sabe. */
  hayPropietario: boolean | null;
  /** true solo si no hay perfiles y este usuario es el correo indicado al instalar (ver 0011). */
  puedeReclamar: boolean;
  salir: () => Promise<void>;
  recargarPerfil: () => Promise<void>;
  /** Primer uso: convierte al usuario actual en propietario (ESPEC §2). */
  reclamarPropietario: (nombre: string) => Promise<void>;
}

const Ctx = createContext<SesionApi | null>(null);

const ROLES: Rol[] = ['propietario', 'cajero', 'contadora'];

interface LecturaPerfil {
  estado: EstadoPerfil;
  perfil: Perfil | null;
  mensaje: string | null;
  hayPropietario?: boolean | null;
  puedeReclamar?: boolean;
}

function normalizarPerfil(d: unknown, uid: string): Perfil | null {
  if (!d || typeof d !== 'object') return null;
  const o = (Array.isArray(d) ? d[0] : d) as Record<string, unknown> | undefined;
  if (!o || typeof o.rol !== 'string' || !ROLES.includes(o.rol as Rol)) return null;
  return {
    id: String(o.id ?? uid),
    nombre: String(o.nombre ?? ''),
    rol: o.rol as Rol,
    activo: o.activo === undefined ? true : Boolean(o.activo),
  };
}

async function leerPerfil(uid: string): Promise<LecturaPerfil> {
  const sb = obtenerSupabase();
  try {
    let perfil: Perfil | null = null;
    let hayPropietario: boolean | null = null;
    let puedeReclamar = false;
    const r = await sb.rpc('mi_perfil');
    if (!r.error) {
      perfil = normalizarPerfil(r.data, uid);
      const crudo = (Array.isArray(r.data) ? r.data[0] : r.data) as Record<string, unknown> | null;
      if (crudo && typeof crudo.hay_propietario === 'boolean') hayPropietario = crudo.hay_propietario;
      puedeReclamar = crudo?.puede_reclamar === true;
    } else if (r.error.code === 'PGRST202' || r.error.code === '42883' || /could not find the function/i.test(r.error.message)) {
      const t = await sb.from('perfiles').select('*').eq('id', uid).maybeSingle();
      if (t.error) throw aErrorNegocio(t.error);
      perfil = normalizarPerfil(t.data, uid);
    } else {
      throw aErrorNegocio(r.error);
    }
    if (!perfil) return { estado: 'sin_perfil', perfil: null, mensaje: null, hayPropietario, puedeReclamar };
    if (!perfil.activo) return { estado: 'inactivo', perfil, mensaje: null, hayPropietario };
    return { estado: 'ok', perfil, mensaje: null, hayPropietario };
  } catch (e) {
    return { estado: 'error', perfil: null, mensaje: mensajeDe(e) };
  }
}

export function SesionProvider({ children }: { children: ReactNode }) {
  const [sesion, setSesion] = useState<Session | null>(null);
  const [leida, setLeida] = useState(false);
  const [errorEntorno, setErrorEntorno] = useState<string | null>(null);
  const [lectura, setLectura] = useState<LecturaPerfil>({ estado: 'cargando', perfil: null, mensaje: null });
  const hayDatos = useRef(false);

  // 1) Sesión guardada + cambios de sesión (otra pestaña, vencimiento, cierre).
  useEffect(() => {
    let vivo = true;
    let baja: (() => void) | undefined;
    try {
      const sb = obtenerSupabase();
      sb.auth.getSession().then(({ data }) => {
        if (!vivo) return;
        setSesion(data.session);
        setLeida(true);
      }).catch(() => { if (vivo) setLeida(true); });
      const { data } = sb.auth.onAuthStateChange((_evento, s) => {
        // Importante: no llamar a supabase aquí dentro; solo guardar la sesión.
        if (vivo) setSesion(s);
      });
      baja = () => data.subscription.unsubscribe();
    } catch (e) {
      setErrorEntorno((e as Error).message);
      setLeida(true);
    }
    return () => { vivo = false; baja?.(); };
  }, []);

  const uid = sesion?.user.id ?? null;

  const cargarPerfil = useCallback(async (id: string) => {
    setLectura((p) => (p.estado === 'ok' ? p : { estado: 'cargando', perfil: null, mensaje: null }));
    setLectura(await leerPerfil(id));
  }, []);

  // 2) Perfil cuando cambia el usuario.
  useEffect(() => {
    if (!uid) {
      setLectura({ estado: 'cargando', perfil: null, mensaje: null });
      return;
    }
    let vivo = true;
    leerPerfil(uid).then((l) => { if (vivo) setLectura(l); });
    return () => { vivo = false; };
  }, [uid]);

  // 3) Capa de datos: arranca con perfil activo; se limpia si desaparece la sesión.
  const rol = lectura.estado === 'ok' ? lectura.perfil?.rol ?? null : null;
  useEffect(() => {
    if (uid && rol) {
      hayDatos.current = true;
      void iniciarDatos(uid, rol);
    } else if (!uid && hayDatos.current && leida) {
      hayDatos.current = false;
      void detenerDatos();
    }
  }, [uid, rol, leida]);

  const salir = useCallback(async () => {
    hayDatos.current = false;
    await detenerDatos();
    try { localStorage.removeItem('facturador:ultima-actividad'); } catch { /* sin almacenamiento */ }
    try { await obtenerSupabase().auth.signOut(); } catch { /* ya sin sesión */ }
    setSesion(null);
  }, []);
  const salirRef = useRef(salir);
  salirRef.current = salir;

  // 4) Equipo compartido: si nadie usa la app durante `config.sesion_horas`, se cierra la sesión sola
  //    (y con ella se borran los datos locales: clientes, costos, colas). La última actividad se
  //    guarda en localStorage para que cuente también con la pestaña cerrada.
  const { config } = useConfig();
  const horas = Math.min(72, Math.max(1, Number(config.sesion_horas) || 10));
  useEffect(() => {
    if (!uid) return;
    const CLAVE = 'facturador:ultima-actividad';
    const leer = () => { try { return Number(localStorage.getItem(CLAVE)) || 0; } catch { return 0; } };
    const marcar = () => { try { localStorage.setItem(CLAVE, String(Date.now())); } catch { /* sin almacenamiento */ } };
    const revisar = () => {
      const ultima = leer();
      if (ultima && Date.now() - ultima > horas * 3_600_000) void salirRef.current();
    };
    revisar();
    if (!leer()) marcar();
    let t = 0;
    const actividad = () => { const n = Date.now(); if (n - t > 30_000) { t = n; marcar(); } };
    const visible = () => { if (document.visibilityState === 'visible') { revisar(); actividad(); } };
    const eventos = ['pointerdown', 'keydown', 'touchstart'] as const;
    eventos.forEach((e) => window.addEventListener(e, actividad, { passive: true }));
    document.addEventListener('visibilitychange', visible);
    const reloj = window.setInterval(revisar, 60_000);
    return () => {
      eventos.forEach((e) => window.removeEventListener(e, actividad));
      document.removeEventListener('visibilitychange', visible);
      window.clearInterval(reloj);
    };
  }, [uid, horas]);

  const recargarPerfil = useCallback(async () => { if (uid) await cargarPerfil(uid); }, [uid, cargarPerfil]);

  const reclamar = useCallback(async (nombre: string) => {
    await reclamarPropietario(nombre.trim());
    if (uid) await cargarPerfil(uid);
  }, [uid, cargarPerfil]);

  const valor = useMemo<SesionApi>(() => ({
    usuario: sesion?.user ?? null,
    perfil: lectura.perfil,
    rol,
    cargando: !leida || (Boolean(uid) && lectura.estado === 'cargando'),
    estadoPerfil: uid ? lectura.estado : 'cargando',
    error: errorEntorno ?? lectura.mensaje,
    hayPropietario: lectura.hayPropietario ?? null,
    puedeReclamar: lectura.puedeReclamar === true,
    salir, recargarPerfil, reclamarPropietario: reclamar,
  }), [sesion, lectura, rol, leida, uid, errorEntorno, salir, recargarPerfil, reclamar]);

  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>;
}

export function useSesion(): SesionApi {
  const c = useContext(Ctx);
  if (!c) throw new Error('useSesion debe usarse dentro de <SesionProvider>.');
  return c;
}

/**
 * Guardia por pantalla. Úselo al inicio del componente de la página:
 *   const sinAcceso = usePermiso(['propietario']);
 *   if (sinAcceso) return sinAcceso;
 * (El layout `(app)` ya bloquea por ruta según src/lib/navegacion.ts; esto sirve para pantallas internas.)
 */
export function usePermiso(roles: Rol[]): ReactElement | null {
  const { rol } = useSesion();
  if (rol && roles.includes(rol)) return null;
  return <SinAcceso />;
}
