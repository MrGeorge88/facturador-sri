// Consulta de comprobantes en el servicio público de autorización del SRI (para compras). Solo propietario.
// { claves: string[] (≤ 10) } → { resultados: [{ clave, estado, xml?, mensaje? }] }
// Se consulta una por una con una pausa corta y un presupuesto de ~8 s; lo que no alcanza queda PENDIENTE.
import { consultarAutorizacion, textoMensajes, validarClaveAcceso } from '@/lib/sri';
import type { Fetch } from '@/lib/sri/envio';
import { autenticar } from '@/lib/servidor/autenticar';
import { error, json, leerJson } from '@/lib/servidor/http';
import { fetchConUrls, urlsDePrueba } from '@/lib/servidor/sriRed';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 10;

const PRESUPUESTO_MS = 8000;
const PAUSA_MS = 250;

interface Resultado { clave: string; estado: string; xml?: string; mensaje?: string }

export async function POST(req: Request) {
  const t0 = Date.now();
  const a = await autenticar(req, ['propietario']);
  if (!a.ok) return a.respuesta;
  const b = await leerJson(req);
  const claves = b?.claves;
  if (!Array.isArray(claves) || claves.length === 0) return error('Indique las claves de acceso a consultar.');
  if (claves.length > 10) return error('Máximo 10 claves por consulta.');
  for (const c of claves) {
    if (typeof c !== 'string' || !validarClaveAcceso(c)) return error(`La clave de acceso no es válida: ${String(c).slice(0, 49)}`);
  }
  const urls = urlsDePrueba(b?._urls_prueba);
  const resultados: Resultado[] = [];
  for (let i = 0; i < claves.length; i++) {
    const clave = claves[i] as string;
    const restante = PRESUPUESTO_MS - (Date.now() - t0);
    if (restante < 1200) {
      for (const c of (claves as string[]).slice(i)) resultados.push({ clave: c, estado: 'PENDIENTE', mensaje: 'Vuelva a consultar' });
      break;
    }
    if (i > 0) await new Promise((r) => setTimeout(r, PAUSA_MS));
    const amb = clave.charAt(23) === '2' ? 2 : 1;
    const r = await consultarAutorizacion(clave, amb, {
      timeoutMs: Math.min(4000, Math.max(500, restante - 400)),
      fetch: fetchConUrls(urls, amb) as Fetch | undefined,
    });
    const item: Resultado = { clave, estado: r.estado };
    if (r.comprobanteXml) item.xml = r.comprobanteXml;
    const m = textoMensajes(r.mensajes);
    if (m) item.mensaje = m;
    resultados.push(item);
  }
  return json({ resultados });
}
