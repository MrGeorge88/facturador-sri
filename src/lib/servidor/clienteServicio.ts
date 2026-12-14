// Cliente de Supabase con la llave de servicio. SOLO servidor: salta la seguridad por filas.
// No existe el paquete `server-only`, así que se protege con una guardia en tiempo de ejecución.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { llaveServicio, urlSupabaseServidor } from './entorno';

let cliente: SupabaseClient | null = null;

export function clienteServicio(): SupabaseClient {
  if (typeof window !== 'undefined') {
    throw new Error('clienteServicio() es solo para el servidor.');
  }
  if (cliente) return cliente;
  const url = urlSupabaseServidor();
  const llave = llaveServicio();
  if (!url || !llave) throw new Error('Falta configurar NEXT_PUBLIC_SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY (o SUPABASE_SECRET_KEY) en el servidor.');
  cliente = createClient(url, llave, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  return cliente;
}
