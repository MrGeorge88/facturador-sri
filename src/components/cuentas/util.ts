// Funciones puras de las pantallas de cuentas (sin React).
import { fechaCorta, hoyGuayaquil, redondear } from '@/lib/formato';
import type { MetodoPago } from '@/lib/tipos';

export const METODOS: { valor: MetodoPago; etiqueta: string }[] = [
  { valor: 'efectivo', etiqueta: 'Efectivo' },
  { valor: 'transferencia', etiqueta: 'Transferencia' },
  { valor: 'tarjeta', etiqueta: 'Tarjeta' },
];
export const nombreMetodo = (m: string) =>
  m === 'credito' ? 'Crédito' : METODOS.find((x) => x.valor === m)?.etiqueta ?? m;

/** Total de la línea con IVA, solo para mostrar (el total oficial lo da la base). */
export function totalLineaConIva(cantidad: number, precioUnit: number, ivaPct: number): number {
  const base = redondear(cantidad * precioUnit, 2);
  return redondear(base + redondear((base * ivaPct) / 100, 2), 2);
}

/** Precio unitario con IVA para mostrar. */
export const precioConIva = (precioUnit: number, ivaPct: number) => redondear(precioUnit * (1 + ivaPct / 100), 2);

/** Clave del día en Guayaquil y su etiqueta: "Hoy", "Ayer" o dd/mm/aaaa. */
export const claveDia = (iso: string) => hoyGuayaquil(new Date(iso));
export function etiquetaDia(clave: string): string {
  const hoy = hoyGuayaquil();
  const ayer = hoyGuayaquil(new Date(Date.now() - 864e5));
  if (clave === hoy) return 'Hoy';
  if (clave === ayer) return 'Ayer';
  return fechaCorta(clave);
}

/** Estado de la píldora de antigüedad: ámbar después de 15 días, rojo después de 30. */
export const estadoAntiguedad = (dias: number): 'neutro' | 'aviso' | 'peligro' => (dias > 30 ? 'peligro' : dias > 15 ? 'aviso' : 'neutro');
export const textoDias = (dias: number) => (dias <= 0 ? 'Hoy' : dias === 1 ? '1 día' : `${dias} días`);

/** Teléfono ecuatoriano → solo dígitos con 593 al inicio, o null si no sirve para WhatsApp. */
export function telefonoWhatsapp(tel: string | null | undefined): string | null {
  let d = (tel ?? '').replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('593')) d = d.slice(3);
  else if (d.startsWith('0')) d = d.slice(1);
  // Celular: 9 dígitos empezando en 9 (después del 0). Fijos y otros: 8-9 dígitos.
  if (d.length < 8 || d.length > 9) return null;
  return `593${d}`;
}
