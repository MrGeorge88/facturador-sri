// Código de porcentaje de IVA del SRI → tarifa (para leer comprobantes). Módulo sin dependencias:
// lo usan la lectura de compras en el navegador y el armado de XML en el servidor.
/** Código de porcentaje → tarifa (para leer comprobantes). */
export const TARIFA_POR_CODIGO: Record<string, number> = {
  '0': 0,
  '2': 12,
  '3': 14,
  '4': 15,
  '5': 5,
  '6': 0, // no objeto de impuesto
  '7': 0, // exento de IVA
  '8': 8,
  '10': 13,
};

