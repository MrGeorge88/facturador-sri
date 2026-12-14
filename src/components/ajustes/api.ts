// Llamadas a las rutas de servidor /api/* con el token de la sesión.
import { supabase } from '@/lib/supabase';

export async function llamarApi<T = Record<string, unknown>>(
  ruta: string,
  op: { metodo?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; cuerpo?: unknown; form?: FormData } = {},
): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Su sesión venció. Vuelva a ingresar.');
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  let body: BodyInit | undefined;
  if (op.form) body = op.form;
  else if (op.cuerpo !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(op.cuerpo); }
  let r: Response;
  try {
    r = await fetch(ruta, { method: op.metodo ?? 'GET', headers, body });
  } catch {
    throw new Error('No hay conexión con el servidor. Revise internet e intente de nuevo.');
  }
  let j: unknown = null;
  try { j = await r.json(); } catch { /* sin cuerpo */ }
  if (!r.ok) throw new Error((j as { error?: string } | null)?.error ?? `El servidor respondió con error ${r.status}.`);
  return j as T;
}
