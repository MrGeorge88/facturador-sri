// Lista de verificación del despliegue: qué variables existen (nunca sus valores).
import { json } from '@/lib/servidor/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const hay = (n: string) => !!process.env[n];
  return json({
    ok: true,
    NEXT_PUBLIC_SUPABASE_URL: hay('NEXT_PUBLIC_SUPABASE_URL'),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: hay('NEXT_PUBLIC_SUPABASE_ANON_KEY'),
    SUPABASE_SERVICE_ROLE_KEY: hay('SUPABASE_SERVICE_ROLE_KEY'),
    SRI_FIRMA_SECRETO: (process.env.SRI_FIRMA_SECRETO ?? '').length >= 16,
    SRI_URL_RECEPCION: hay('SRI_URL_RECEPCION'),
    SRI_URL_AUTORIZACION: hay('SRI_URL_AUTORIZACION'),
  });
}
