// AES-256-GCM para la firma electrónica. Clave derivada de SRI_FIRMA_SECRETO; IV aleatorio por cifrado.
// Formato de salida: base64(iv).base64(tag).base64(cifrado). Nunca se registra ni el secreto ni el contenido.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

let claveCache: { secreto: string; clave: Buffer } | null = null;

function clave(): Buffer {
  const secreto = process.env.SRI_FIRMA_SECRETO;
  if (!secreto || secreto.length < 16) throw new Error('Falta configurar SRI_FIRMA_SECRETO (mínimo 16 caracteres) en el servidor.');
  if (claveCache?.secreto === secreto) return claveCache.clave;
  const k = scryptSync(secreto, 'facturador-sri-firma-v1', 32);
  claveCache = { secreto, clave: k };
  return k;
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
    throw new Error('No se pudo descifrar la firma electrónica (¿cambió SRI_FIRMA_SECRETO?). Vuelva a cargarla en Ajustes.');
  }
}
