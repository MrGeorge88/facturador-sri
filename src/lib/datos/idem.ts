// Clave de idempotencia de una venta (columna ventas.idem). La pantalla genera una por intento de
// venta y la reenvía igual en cada reintento: si la conexión se cortó después de que la base guardó
// la venta, la base devuelve ESA venta en vez de facturar otra.
// crypto.randomUUID solo existe en contextos seguros (https o localhost); en un celular que abre la
// app por la red local (http://192.168…) se arma con getRandomValues, que sí existe.
export function nuevaClaveIdem(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40; // versión 4
  b[8] = (b[8] & 0x3f) | 0x80; // variante RFC 4122
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export const esClaveIdem = (s: unknown): s is string =>
  typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
