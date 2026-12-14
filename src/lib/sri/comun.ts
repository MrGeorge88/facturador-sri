/**
 * Utilidades compartidas de la librería SRI: dinero, fechas de Ecuador,
 * limpieza de texto y escape XML.
 *
 * Regla de oro de este archivo: el XML que armamos sale YA en forma canónica
 * (C14N 1.0 inclusiva). Por eso el escape de texto es el de C14N (solo `&`, `<`,
 * `>`; las comillas van tal cual) y nunca generamos etiquetas autocerradas. Así
 * el documento que se firma, el que se envía y el que el SRI canonicaliza para
 * verificar el digest son byte a byte el mismo.
 */

// ---------------------------------------------------------------------------
// Dinero: redondeo decimal exacto (mitad hacia arriba), sin errores de binario.
// ---------------------------------------------------------------------------

/**
 * Redondea `n` a `dec` decimales, mitad alejándose de cero, trabajando sobre la
 * representación decimal (toPrecision(15)) y no sobre el binario.
 *
 * Por qué: `(1.005).toFixed(2)` da "1.00" y `Math.round(1.005 * 100)` da 100,
 * porque 1.005 en binario es 1.00499999…  Con toPrecision(15) recuperamos el
 * decimal que la persona escribió ("1.00500000000000") y redondeamos ese.
 */
export function redondear(n: number, dec: number): number {
  return Number(fijo(n, dec));
}

/** Igual que redondear pero devuelve el texto con exactamente `dec` decimales. */
export function fijo(n: number, dec: number): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) {
    throw new Error(`Valor numérico inválido: ${String(n)}`);
  }
  const negativo = n < 0;
  let s = Math.abs(n).toPrecision(15);
  if (/e/i.test(s)) {
    // Solo pasa con valores absurdos para una factura (>= 1e21 o < 1e-7).
    if (Math.abs(n) < 1e-7) s = '0.000000000000000';
    else throw new Error(`Valor fuera de rango: ${String(n)}`);
  }
  let [ent, frac = ''] = s.split('.');
  frac = frac.padEnd(dec + 1, '0');
  const corte = frac.slice(0, dec);
  const siguiente = frac.charCodeAt(dec) - 48;
  // Entero escalado como BigInt para no volver a perder precisión.
  let escalado = BigInt(ent + corte);
  if (siguiente >= 5) escalado += 1n;
  let txt = escalado.toString().padStart(dec + 1, '0');
  const res = dec > 0 ? `${txt.slice(0, -dec)}.${txt.slice(-dec)}` : txt;
  const esCero = /^[0.]+$/.test(res);
  return negativo && !esCero ? `-${res}` : res;
}

/** Monto a 2 decimales como texto ("12.30"). */
export const d2 = (n: number): string => fijo(n, 2);

/**
 * Cantidad o precio unitario: hasta 6 decimales (lo que permite el XSD 1.1.0),
 * mostrando al menos 2 y sin ceros sobrantes: 12.5 → "12.50", 3.1234 → "3.1234".
 */
export function d6(n: number): string {
  const s = fijo(n, 6);
  return s.replace(/(\.\d\d\d*?)0+$/, '$1');
}

/** Pasa a centavos enteros (para sumar sin errores). */
export const centavos = (n: number): number => Math.round(redondear(n, 2) * 100);
export const deCentavos = (c: number): number => c / 100;

// ---------------------------------------------------------------------------
// Fechas: Ecuador continental es UTC-5 fijo (sin horario de verano desde 1993).
// Usamos el desfase fijo en vez de Intl para no depender del ICU del runtime.
// Galápagos (UTC-6) no aplica: el negocio está en Quito.
// ---------------------------------------------------------------------------

const DESFASE_EC_MS = -5 * 60 * 60 * 1000;

export interface FechaEc {
  dd: string;
  mm: string;
  aaaa: string;
}

/**
 * Fecha de emisión en America/Guayaquil.
 * - `Date` → se convierte a la hora de Ecuador (una venta a las 23:30 de Quito
 *   es de ese día aunque en UTC ya sea el siguiente).
 * - `'aaaa-mm-dd'` → se toma tal cual (ya es fecha local).
 * - `'dd/mm/aaaa'` → se toma tal cual.
 */
export function fechaEcuador(f: Date | string): FechaEc {
  if (typeof f === 'string') {
    let m = f.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) return validarFecha({ aaaa: m[1], mm: m[2], dd: m[3] });
    m = f.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (m) return validarFecha({ dd: m[1], mm: m[2], aaaa: m[3] });
    // Timestamp ISO con hora: se interpreta como instante.
    const d = new Date(f);
    if (Number.isNaN(d.getTime())) throw new Error(`Fecha inválida: "${f}"`);
    return fechaEcuador(d);
  }
  if (!(f instanceof Date) || Number.isNaN(f.getTime())) {
    throw new Error('Fecha inválida');
  }
  const local = new Date(f.getTime() + DESFASE_EC_MS);
  return {
    dd: String(local.getUTCDate()).padStart(2, '0'),
    mm: String(local.getUTCMonth() + 1).padStart(2, '0'),
    aaaa: String(local.getUTCFullYear()),
  };
}

function validarFecha(x: FechaEc): FechaEc {
  const d = new Date(Date.UTC(+x.aaaa, +x.mm - 1, +x.dd));
  if (d.getUTCFullYear() !== +x.aaaa || d.getUTCMonth() !== +x.mm - 1 || d.getUTCDate() !== +x.dd) {
    throw new Error(`Fecha inválida: ${x.dd}/${x.mm}/${x.aaaa}`);
  }
  return x;
}

/** dd/mm/aaaa (formato de los campos fecha del XML del SRI). */
export function fechaSri(f: Date | string): string {
  const { dd, mm, aaaa } = fechaEcuador(f);
  return `${dd}/${mm}/${aaaa}`;
}

/** Instante en hora de Ecuador con desfase: 2026-11-14T15:04:05-05:00 (para SigningTime). */
export function instanteEcuador(d: Date): string {
  const l = new Date(d.getTime() + DESFASE_EC_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  return (
    `${l.getUTCFullYear()}-${p(l.getUTCMonth() + 1)}-${p(l.getUTCDate())}` +
    `T${p(l.getUTCHours())}:${p(l.getUTCMinutes())}:${p(l.getUTCSeconds())}-05:00`
  );
}

// ---------------------------------------------------------------------------
// Texto
// ---------------------------------------------------------------------------

/**
 * Deja un texto apto para el SRI:
 * - NFC (una "ñ" escrita como n + tilde combinante queda como un solo carácter).
 * - Saltos de línea y tabs → espacio (el XSD exige `[^\n]*` en casi todo).
 * - Fuera: caracteres de control, los no-caracteres U+FFFE/U+FFFF y todo lo que
 *   está fuera del plano básico (emojis): XML 1.0 los admite, pero el validador
 *   del SRI y muchos RIDE los rompen. En un repuesto no hacen falta.
 * - Espacios repetidos → uno; recorta extremos.
 * - Corta a `max` caracteres (contando caracteres, no bytes).
 */
export function limpiarTexto(v: unknown, max?: number): string {
  if (v == null) return '';
  let s = String(v).normalize('NFC');
  s = s.replace(/[\t\n\r\u2028\u2029]/g, ' ');
  // Control C0 (salvo los ya reemplazados), DEL, control C1.
  s = s.replace(/[\u0000-\u001F\u007F-\u009F]/g, '');
  // Pares sustitutos (emojis y demás fuera del BMP) y sustitutos sueltos.
  s = s.replace(/[\uD800-\uDFFF]/g, '');
  s = s.replace(/[\uFFFE\uFFFF]/g, '');
  s = s.replace(/ {2,}/g, ' ').trim();
  if (max != null && s.length > max) s = s.slice(0, max).trimEnd();
  return s;
}

/** Escape de contenido de texto según C14N: & < > (las comillas NO se escapan). */
export function escTexto(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#xD;');
}

/** Escape de valor de atributo según C14N: & < " y blancos de control. */
export function escAtributo(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;')
    .replace(/\t/g, '&#x9;')
    .replace(/\n/g, '&#xA;')
    .replace(/\r/g, '&#xD;');
}

/** `<nombre>texto</nombre>` con escape; nunca autocerrada (C14N). */
export function el(nombre: string, valor: string): string {
  return `<${nombre}>${escTexto(valor)}</${nombre}>`;
}

/** Solo dígitos. */
export function soloDigitos(s: unknown): string {
  return String(s ?? '').replace(/\D+/g, '');
}

/** Error de datos de la librería SRI (mensaje en español, pensado para mostrar). */
export class ErrorSri extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = 'ErrorSri';
  }
}

/**
 * Límites de expansión de entidades para fast-xml-parser al leer XML del SRI (los comprobantes
 * autorizados vienen escapados dentro del SOAP). Vive aquí para que la lectura de comprobantes no
 * arrastre el código de envío.
 */
export const ENTIDADES_SRI = {
  enabled: true,
  maxTotalExpansions: 1_000_000,
  maxExpandedLength: 50_000_000,
} as const;
