// De qué variables de entorno sale cada dato de conexión a Supabase. ÚNICO lugar donde se decide.
// Sirve para la instalación manual (docs/PUESTA-EN-MARCHA.md: anon / service_role) y para la
// integración de Supabase en Vercel (docs/INSTALACION-FACIL.md: claves nuevas publishable / secret).
// Orden de preferencia: primero el nombre de la instalación manual (todo sigue igual que antes),
// después el de la integración.
//
// Ojo: en el navegador, Next.js solo reemplaza `process.env.NEXT_PUBLIC_…` escritos así, literal.
// Por eso aquí no se arma el nombre con una variable.

/** URL del proyecto de Supabase (https://xxxx.supabase.co). */
export function urlSupabase(): string | undefined {
  return process.env.NEXT_PUBLIC_SUPABASE_URL || undefined;
}

/** Clave pública para el navegador: `anon` (manual) o `sb_publishable_…` (integración). */
export function clavePublicaSupabase(): string | undefined {
  return process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || undefined;
}
