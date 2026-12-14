// Autenticación de las rutas de servidor: verifica el token y carga el perfil activo.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Rol } from '../tipos';
import { clienteServicio } from './clienteServicio';
import { error } from './http';

export interface Llamador {
  ok: true;
  usuario: { id: string; email: string | null };
  perfil: { id: string; nombre: string; rol: Rol; activo: boolean };
  servicio: SupabaseClient;
}
export interface Rechazo {
  ok: false;
  respuesta: Response;
}

/**
 * Uso:  const a = await autenticar(req, ['propietario']);  if (!a.ok) return a.respuesta;
 * 401 sin sesión válida · 403 sin perfil activo o con rol no permitido.
 */
export async function autenticar(req: Request, roles?: Rol[]): Promise<Llamador | Rechazo> {
  const cab = req.headers.get('authorization') ?? '';
  const m = cab.match(/^Bearer\s+(\S+)$/i);
  if (!m) return { ok: false, respuesta: error('Debe iniciar sesión.', 401) };
  let servicio: SupabaseClient;
  try {
    servicio = clienteServicio();
  } catch {
    return { ok: false, respuesta: error('El servidor no está configurado. Avise al administrador.', 500) };
  }
  const { data, error: e } = await servicio.auth.getUser(m[1]);
  if (e || !data?.user) return { ok: false, respuesta: error('Su sesión no es válida o venció. Vuelva a ingresar.', 401) };
  const { data: perfil, error: ep } = await servicio.from('perfiles').select('id,nombre,rol,activo').eq('id', data.user.id).maybeSingle();
  if (ep) return { ok: false, respuesta: error('No se pudo verificar su perfil. Intente de nuevo.', 500) };
  if (!perfil || !perfil.activo) return { ok: false, respuesta: error('Su usuario no tiene acceso al sistema.', 403) };
  if (roles && !roles.includes(perfil.rol as Rol)) return { ok: false, respuesta: error('No tiene permiso para hacer esto.', 403) };
  return {
    ok: true,
    usuario: { id: data.user.id, email: data.user.email ?? null },
    perfil: perfil as Llamador['perfil'],
    servicio,
  };
}
