// Lista de verificación del despliegue: qué variables existen (nunca sus valores).
// Los nombres de los campos son los de la instalación manual; cada uno es true también si existe su
// equivalente de la integración de Supabase en Vercel (ver src/lib/servidor/entorno.ts).
import { origenClaveFirma } from '@/lib/servidor/cifrado';
import { clavePublicaServidor, llaveServicio, urlSupabaseServidor, urlsPostgres } from '@/lib/servidor/entorno';
import { json } from '@/lib/servidor/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const hay = (n: string) => !!process.env[n];
  const firma = origenClaveFirma();
  return json({
    ok: true,
    NEXT_PUBLIC_SUPABASE_URL: !!urlSupabaseServidor(),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: !!clavePublicaServidor(),
    SUPABASE_SERVICE_ROLE_KEY: !!llaveServicio(),
    // true si hay SRI_FIRMA_SECRETO o, sin ella, una variable de la que se deriva la clave.
    SRI_FIRMA_SECRETO: !('error' in firma),
    // Nombre de la variable de la que sale la clave de la firma (nunca su valor).
    SRI_FIRMA_CLAVE_DESDE: 'error' in firma ? null : firma.variable,
    INSTALACION_FACIL: !!process.env.CLAVE_INSTALACION?.trim(),
    POSTGRES_URL: urlsPostgres().length > 0,
    SRI_URL_RECEPCION: hay('SRI_URL_RECEPCION'),
    SRI_URL_AUTORIZACION: hay('SRI_URL_AUTORIZACION'),
  });
}
