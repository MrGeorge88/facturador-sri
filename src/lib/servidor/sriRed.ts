// Dirección de los servicios del SRI. Por defecto, las oficiales (la librería las elige por ambiente).
// Para pruebas locales con un SRI falso se puede redirigir:
//   - variables de entorno SRI_URL_RECEPCION / SRI_URL_AUTORIZACION (cualquier despliegue), o
//   - campo `_urls_prueba` del cuerpo, SOLO si NODE_ENV != 'production' y solo hacia 127.0.0.1/localhost.
import { urlAutorizacion, urlRecepcion } from '@/lib/sri';
import type { Fetch } from '@/lib/sri/envio';

export interface UrlsSri { recepcion?: string; autorizacion?: string }

function localhostValida(u: unknown): string | undefined {
  if (typeof u !== 'string') return undefined;
  try {
    const x = new URL(u);
    return (x.protocol === 'http:' && (x.hostname === '127.0.0.1' || x.hostname === 'localhost')) ? x.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function urlsDePrueba(cuerpo: unknown): UrlsSri {
  const env: UrlsSri = { recepcion: process.env.SRI_URL_RECEPCION || undefined, autorizacion: process.env.SRI_URL_AUTORIZACION || undefined };
  if (process.env.NODE_ENV === 'production' || !cuerpo || typeof cuerpo !== 'object') return env;
  const c = cuerpo as Record<string, unknown>;
  return { recepcion: localhostValida(c.recepcion) ?? env.recepcion, autorizacion: localhostValida(c.autorizacion) ?? env.autorizacion };
}

/** Devuelve un fetch que reemplaza las URLs oficiales por las indicadas; undefined si no hay nada que reemplazar. */
export function fetchConUrls(urls: UrlsSri, ambiente: 1 | 2): Fetch | undefined {
  if (!urls.recepcion && !urls.autorizacion) return undefined;
  const rec = urlRecepcion(ambiente);
  const aut = urlAutorizacion(ambiente);
  return (url, init) => {
    const destino = url === rec && urls.recepcion ? urls.recepcion : url === aut && urls.autorizacion ? urls.autorizacion : url;
    return globalThis.fetch(destino, init as RequestInit) as ReturnType<Fetch>;
  };
}
