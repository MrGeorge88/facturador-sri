// AES-256-GCM para la firma electrónica. IV aleatorio por cifrado.
// Formato de salida: base64(iv).base64(tag).base64(cifrado). Nunca se registra ni el secreto ni el contenido.
//
// De dónde sale la clave de cifrado (una sola regla, en `claveFirma`):
//   1. Si existe SRI_FIRMA_SECRETO: se usa ese, exactamente como siempre (instalación manual).
//   2. Si no existe: se DERIVA del primer secreto de servidor de ORDEN.firmaDerivada
//      (SUPABASE_JWT_SECRET; si no, la llave de servicio), con otra sal. Es determinista: misma
//      variable, misma clave, en cada arranque y en cada servidor.
// Consecuencia: si se cambia (rota) la variable de la que sale la clave, la firma guardada ya no se
// puede descifrar y hay que volver a subir el .p12 en Ajustes. Nada más se pierde.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { ORDEN, primera } from './entorno';

type Entorno = Record<string, string | undefined>;

export const SAL_PROPIA = 'facturador-sri-firma-v1';
export const SAL_DERIVADA = 'facturador-sri-firma-derivada-v1';
const MINIMO = 16;

export type OrigenClaveFirma = { variable: string; derivada: boolean };

/** Qué variable da la clave de la firma, o el error a mostrar. No calcula nada (sirve para /api/salud). */
export function origenClaveFirma(env: Entorno = process.env): OrigenClaveFirma | { error: string } {
  const propia = env.SRI_FIRMA_SECRETO;
  if (propia !== undefined && propia !== '') {
    if (propia.length < MINIMO) return { error: `SRI_FIRMA_SECRETO es muy corta (mínimo ${MINIMO} caracteres).` };
    return { variable: 'SRI_FIRMA_SECRETO', derivada: false };
  }
  for (const nombre of ORDEN.firmaDerivada) {
    const v = primera([nombre], env)?.valor;
    if (v && v.length >= MINIMO) return { variable: nombre, derivada: true };
  }
  return {
    error: `Falta configurar SRI_FIRMA_SECRETO (mínimo ${MINIMO} caracteres) en el servidor, o una de: ${ORDEN.firmaDerivada.join(', ')}.`,
  };
}

let claveCache: { llave: string; clave: Buffer } | null = null;

/** Clave AES de 32 bytes según la regla de arriba. Lanza un Error en español si no hay de dónde sacarla. */
export function claveFirma(env: Entorno = process.env): { clave: Buffer; origen: OrigenClaveFirma } {
  const origen = origenClaveFirma(env);
  if ('error' in origen) throw new Error(origen.error);
  const secreto = origen.derivada ? (primera([origen.variable], env)?.valor ?? '') : (env.SRI_FIRMA_SECRETO ?? '');
  const sal = origen.derivada ? SAL_DERIVADA : SAL_PROPIA;
  const llave = `${sal}\u0000${secreto}`;
  if (claveCache?.llave === llave) return { clave: claveCache.clave, origen };
  const clave = scryptSync(secreto, sal, 32);
  claveCache = { llave, clave };
  return { clave, origen };
}

function clave(): Buffer {
  return claveFirma().clave;
}

export function cifrar(datos: Buffer | string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', clave(), iv);
  const cif = Buffer.concat([c.update(typeof datos === 'string' ? Buffer.from(datos, 'utf8') : datos), c.final()]);
  return [iv, c.getAuthTag(), cif].map((b) => b.toString('base64')).join('.');
}

export function descifrar(texto: string): Buffer {
  const p = texto.split('.');
  if (p.length !== 3) throw new Error('Dato cifrado con formato inválido.');
  const [iv, tag, cif] = p.map((x) => Buffer.from(x, 'base64'));
  const d = createDecipheriv('aes-256-gcm', clave(), iv);
  d.setAuthTag(tag);
  try {
    return Buffer.concat([d.update(cif), d.final()]);
  } catch {
    throw new Error('No se pudo descifrar la firma electrónica (¿cambió SRI_FIRMA_SECRETO o la variable de la que se deriva?). Vuelva a cargarla en Ajustes.');
  }
}
