// Cómo se muestra el estado SRI de una factura o nota de crédito, igual en todas las pantallas
// (caja, ticket, historial, cuentas, reportes). ESPEC §7: lo que no está autorizado va en ROJO y
// dice que todavía no es una factura válida. "Enviada" (el SRI la recibió y falta su respuesta) va en ámbar.
import type { EstadoSri } from './tipos';

export type TonoSri = 'ok' | 'aviso' | 'peligro' | 'neutro';

export const ESTADO_SRI: Record<EstadoSri, { tono: TonoSri; corto: string; largo: string }> = {
  autorizada: { tono: 'ok', corto: 'Autorizada', largo: 'Factura autorizada por el SRI' },
  enviada: { tono: 'aviso', corto: 'Enviada, sin autorizar', largo: 'Enviada al SRI, esperando la autorización' },
  pendiente: { tono: 'peligro', corto: 'Pendiente: no válida todavía', largo: 'Pendiente de enviar al SRI: todavía no es una factura válida' },
  rechazada: { tono: 'peligro', corto: 'Rechazada por el SRI', largo: 'Rechazada por el SRI: no es una factura válida' },
  no_aplica: { tono: 'neutro', corto: 'No aplica', largo: 'Sin comprobante electrónico' },
};

const AUTORIZADA_PRUEBAS = { tono: 'peligro' as TonoSri, corto: 'Solo PRUEBAS: no válida', largo: 'Autorizada solo en el ambiente de PRUEBAS del SRI: no es una factura válida' };

/** Estado a mostrar. Con `ambiente` 1 (clave de pruebas) una "autorizada" NO es válida. */
export const estadoSri = (e: string | null | undefined, ambiente?: number | null) =>
  e === 'autorizada' && ambiente === 1 ? AUTORIZADA_PRUEBAS : ESTADO_SRI[(e ?? 'pendiente') as EstadoSri] ?? ESTADO_SRI.pendiente;

/** Frase única para todo lo que no está autorizado. */
export const NO_VALIDA_TODAVIA = 'No es una factura válida todavía.';
