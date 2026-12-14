// Cliente de Supabase para el navegador. Se crea al primer uso (no al importar),
// así `next build` no falla si faltan las variables al prerenderizar.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { clavePublicaSupabase, urlSupabase } from './entorno';

let cliente: SupabaseClient | null = null;

export function obtenerSupabase(): SupabaseClient {
  if (cliente) return cliente;
  const url = urlSupabase();
  const clave = clavePublicaSupabase();
  if (!url || !clave) {
    throw new Error(
      'Falta configurar NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_ANON_KEY o NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (ver .env.example).',
    );
  }
  cliente = createClient(url, clave, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'facturador-auth' },
  });
  return cliente;
}

/** Uso: `supabase.from('productos')…`, `supabase.auth…`. */
export const supabase: SupabaseClient = new Proxy({} as SupabaseClient, {
  get(_t, prop) {
    const c = obtenerSupabase() as unknown as Record<string | symbol, unknown>;
    const v = c[prop];
    return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(c) : v;
  },
});
