/**
 * Clave de acceso del SRI (49 dígitos). Portado de facturador/src/lib/sri/claveAcceso.ts
 * (validado allá contra claves reales) y ampliado para GENERAR claves.
 *
 * Estructura (ficha técnica, "esquema offline"):
 *
 *   pos.   largo  campo
 *   0-7      8    fecha de emisión ddmmaaaa (hora de Ecuador)
 *   8-9      2    tipo de comprobante (01 factura, 04 nota de crédito, …)
 *   10-22   13    RUC del emisor
 *   23       1    ambiente (1 pruebas, 2 producción)
 *   24-29    6    serie = establecimiento (3) + punto de emisión (3)
 *   30-38    9    secuencial
 *   39-46    8    código numérico
 *   47       1    tipo de emisión (1 normal)
 *   48       1    dígito verificador módulo 11
 *
 * (El comentario del facturador tenía las posiciones de serie/secuencial mal
 * descritas; el layout de arriba es el correcto y es el que usan los tests.)
 */

// Sin dependencias de Node: este módulo también corre en el navegador (lectura de compras).
import { sha256 } from './sha256';
import { ErrorSri, fechaEcuador, soloDigitos } from './comun';

/** Mapa codDoc → etiqueta legible. */
export const TIPOS_COMPROBANTE: Record<string, string> = {
  '01': 'Factura',
  '03': 'Liquidación de compra',
  '04': 'Nota de crédito',
  '05': 'Nota de débito',
  '06': 'Guía de remisión',
  '07': 'Comprobante de retención',
};

/**
 * Dígito verificador módulo 11 del SRI.
 * Pesos 2..7 cíclicos, de derecha a izquierda. Resultado 11 → 0, 10 → 1.
 * Devuelve -1 si el cuerpo trae algo que no es dígito.
 */
export function digitoVerificadorModulo11(cuerpo: string): number {
  const pesos = [2, 3, 4, 5, 6, 7];
  let suma = 0;
  for (let i = cuerpo.length - 1, p = 0; i >= 0; i--, p++) {
    const d = cuerpo.charCodeAt(i) - 48;
    if (d < 0 || d > 9) return -1;
    suma += d * pesos[p % pesos.length];
  }
  let dv = 11 - (suma % 11);
  if (dv === 11) dv = 0;
  if (dv === 10) dv = 1;
  return dv;
}

/** Valida formato (49 dígitos) y dígito verificador. */
export function validarClaveAcceso(clave: string): boolean {
  if (typeof clave !== 'string' || !/^\d{49}$/.test(clave)) return false;
  return digitoVerificadorModulo11(clave.slice(0, 48)) === clave.charCodeAt(48) - 48;
}

export interface ParamsClave {
  /** Fecha de emisión. Un Date se convierte a la fecha de Ecuador; 'aaaa-mm-dd' se toma tal cual. */
  fecha: Date | string;
  /** '01' factura, '04' nota de crédito… */
  tipoComprobante: string;
  ruc: string;
  /** 1 pruebas, 2 producción. */
  ambiente: 1 | 2 | '1' | '2';
  establecimiento: string;
  puntoEmision: string;
  secuencial: number | string | bigint;
  /**
   * 8 dígitos. Si se omite se DERIVA de forma determinista de
   * (ruc, tipo, serie, secuencial, ambiente): reintentar la misma venta da la
   * misma clave. Esto importa: si el código fuera aleatorio, un reintento
   * produciría otra clave para el mismo secuencial y el SRI lo rechazaría como
   * "secuencial registrado" (error 45) en vez de reconocerlo (error 43).
   */
  codigoNumerico?: string;
  /** '1' emisión normal (el único vigente). */
  tipoEmision?: '1' | 1;
}

export function codigoNumericoDeterminista(
  ruc: string,
  tipo: string,
  serie: string,
  secuencial: string,
  ambiente: string
): string {
  const h = sha256(`${ruc}|${tipo}|${serie}|${secuencial}|${ambiente}`);
  const primeros4 = ((h[0] << 24) | (h[1] << 16) | (h[2] << 8) | h[3]) >>> 0;
  return String(primeros4 % 100_000_000).padStart(8, '0');
}

/** Normaliza y valida un secuencial a 9 dígitos. */
export function secuencial9(s: number | string | bigint): string {
  const txt = typeof s === 'string' ? s.trim() : String(s);
  if (!/^\d{1,9}$/.test(txt) || BigInt(txt) < 1n) {
    throw new ErrorSri(`Secuencial inválido: "${txt}" (debe ser un número de 1 a 999999999)`);
  }
  return txt.padStart(9, '0');
}

/** Genera la clave de acceso de 49 dígitos. Lanza ErrorSri con un mensaje claro si algo no cuadra. */
export function generarClaveAcceso(p: ParamsClave): string {
  const { dd, mm, aaaa } = fechaEcuador(p.fecha);
  const tipo = String(p.tipoComprobante ?? '');
  if (!/^\d{2}$/.test(tipo)) throw new ErrorSri(`Tipo de comprobante inválido: "${tipo}"`);
  const ruc = String(p.ruc ?? '').trim();
  if (!/^\d{10}001$/.test(ruc)) throw new ErrorSri(`RUC del emisor inválido: "${ruc}" (13 dígitos terminados en 001)`);
  const ambiente = String(p.ambiente);
  if (ambiente !== '1' && ambiente !== '2') throw new ErrorSri(`Ambiente inválido: "${ambiente}" (1 pruebas, 2 producción)`);
  const estab = String(p.establecimiento ?? '');
  const pto = String(p.puntoEmision ?? '');
  if (!/^\d{3}$/.test(estab)) throw new ErrorSri(`Establecimiento inválido: "${estab}" (3 dígitos)`);
  if (!/^\d{3}$/.test(pto)) throw new ErrorSri(`Punto de emisión inválido: "${pto}" (3 dígitos)`);
  const sec = secuencial9(p.secuencial);
  const tipoEmision = String(p.tipoEmision ?? '1');
  if (tipoEmision !== '1') throw new ErrorSri('Tipo de emisión inválido: solo existe la emisión normal (1)');
  const codigo = p.codigoNumerico ?? codigoNumericoDeterminista(ruc, tipo, estab + pto, sec, ambiente);
  if (!/^\d{8}$/.test(codigo)) throw new ErrorSri(`Código numérico inválido: "${codigo}" (8 dígitos)`);

  const cuerpo = `${dd}${mm}${aaaa}${tipo}${ruc}${ambiente}${estab}${pto}${sec}${codigo}${tipoEmision}`;
  if (cuerpo.length !== 48) throw new ErrorSri('Error interno armando la clave de acceso');
  return cuerpo + String(digitoVerificadorModulo11(cuerpo));
}

export interface PartesClave {
  fechaEmision: string; // ISO aaaa-mm-dd
  fechaDdmmaaaa: string;
  tipoComprobante: string; // codDoc
  nombreTipo: string;
  ruc: string;
  ambiente: '1' | '2' | string;
  establecimiento: string;
  puntoEmision: string;
  secuencial: string;
  /** '001-102-000000123' */
  numero: string;
  codigoNumerico: string;
  tipoEmision: string;
  digitoVerificador: string;
  valida: boolean;
}

/** Desarma una clave en sus campos. Devuelve null si no tiene 49 dígitos (no exige DV correcto: ver `valida`). */
export function partesClave(clave: string): PartesClave | null {
  if (typeof clave !== 'string' || !/^\d{49}$/.test(clave)) return null;
  const dd = clave.slice(0, 2);
  const mm = clave.slice(2, 4);
  const aaaa = clave.slice(4, 8);
  const tipo = clave.slice(8, 10);
  const estab = clave.slice(24, 27);
  const pto = clave.slice(27, 30);
  const sec = clave.slice(30, 39);
  return {
    fechaEmision: `${aaaa}-${mm}-${dd}`,
    fechaDdmmaaaa: `${dd}${mm}${aaaa}`,
    tipoComprobante: tipo,
    nombreTipo: TIPOS_COMPROBANTE[tipo] ?? `Documento ${tipo}`,
    ruc: clave.slice(10, 23),
    ambiente: clave.slice(23, 24),
    establecimiento: estab,
    puntoEmision: pto,
    secuencial: sec,
    numero: `${estab}-${pto}-${sec}`,
    codigoNumerico: clave.slice(39, 47),
    tipoEmision: clave.slice(47, 48),
    digitoVerificador: clave.slice(48),
    valida: validarClaveAcceso(clave),
  };
}

/** Clave en grupos legibles para el RIDE (bloques de 4 dígitos por defecto). */
export function formatearClave(clave: string, grupo = 4): string {
  const d = soloDigitos(clave);
  const partes: string[] = [];
  for (let i = 0; i < d.length; i += grupo) partes.push(d.slice(i, i + grupo));
  return partes.join(' ');
}

export { soloDigitos };
