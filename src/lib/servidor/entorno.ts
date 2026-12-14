// Variables de servidor, con su orden de preferencia. El navegador lee las suyas en src/lib/entorno.ts
// (mismo orden; si cambia uno, cambie el otro).
// Nunca devuelva estos valores al navegador ni los escriba en un registro.
type Entorno = Record<string, string | undefined>;

/** Orden de preferencia de cada dato. El primero que exista (no vacío) gana. */
export const ORDEN = {
  /** URL del proyecto. La integración de Vercel pone las dos. */
  url: ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_URL'],
  /** Clave pública (la misma que usa el navegador; ver src/lib/entorno.ts). */
  publica: ['NEXT_PUBLIC_SUPABASE_ANON_KEY', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'],
  /** Llave maestra (salta la seguridad por filas): `service_role` (manual) o `sb_secret_…` (integración). */
  servicio: ['SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY'],
  /**
   * Conexión directa a Postgres, solo para la instalación fácil (/api/instalar).
   * Primero la conexión sin pooler de transacciones; si no conecta, se prueba la siguiente.
   */
  postgres: ['POSTGRES_URL_NON_POOLING', 'POSTGRES_URL', 'DATABASE_URL'],
  /**
   * Cifrado de la firma .p12 (src/lib/servidor/cifrado.ts). Si existe SRI_FIRMA_SECRETO se usa ese,
   * como siempre. Si no, la clave se deriva del primero de estos secretos de servidor que la
   * integración de Supabase en Vercel pone sola.
   */
  firmaDerivada: ['SUPABASE_JWT_SECRET', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY'],
} as const;

export function primera(nombres: readonly string[], env: Entorno = process.env): { nombre: string; valor: string } | null {
  for (const nombre of nombres) {
    const valor = env[nombre];
    if (valor && valor.trim()) return { nombre, valor: valor.trim() };
  }
  return null;
}

export function urlSupabaseServidor(env: Entorno = process.env): string | undefined {
  return primera(ORDEN.url, env)?.valor;
}

export function llaveServicio(env: Entorno = process.env): string | undefined {
  return primera(ORDEN.servicio, env)?.valor;
}

export function clavePublicaServidor(env: Entorno = process.env): string | undefined {
  return primera(ORDEN.publica, env)?.valor;
}

/** Todas las URLs de Postgres disponibles, en orden, con el nombre de su variable. */
export function urlsPostgres(env: Entorno = process.env): { nombre: string; valor: string }[] {
  return ORDEN.postgres.flatMap((nombre) => {
    const valor = env[nombre]?.trim();
    return valor ? [{ nombre, valor }] : [];
  });
}
