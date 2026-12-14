// ¿El comprobante que el SRI tiene AUTORIZADO bajo una clave de acceso es el mismo que nosotros
// enviamos? La clave se arma con fecha, RUC, ambiente y número: si un número se reutiliza (por
// ejemplo, tras limpiar las pruebas el mismo día), el SRI responde "autorizado" por el documento
// VIEJO. Antes de marcar algo como autorizado se comparan el total y el comprador.
// Funciones puras: sirven en el servidor y en las pruebas.

export interface DocumentoLocal {
  /** Total con IVA del comprobante guardado. */
  total: number | string;
  /** Cédula/RUC/pasaporte del comprador; vacío = consumidor final. */
  identificacion: string | null | undefined;
}

export interface Comparacion {
  /** false solo cuando hay un dato del SRI que claramente NO coincide. */
  coincide: boolean;
  /** Qué se encontró en el XML del SRI (null = no se pudo leer ese dato). */
  totalSri: number | null;
  identificacionSri: string | null;
}

const CONSUMIDOR_FINAL = '9999999999999';

const etiqueta = (xml: string, nombre: string): string | null => {
  const m = new RegExp(`<${nombre}>\\s*([^<]*?)\\s*</${nombre}>`).exec(xml);
  return m ? m[1] : null;
};

/**
 * Compara el XML autorizado por el SRI (factura o nota de crédito, suelto o envuelto en
 * <autorizacion>, con o sin escapar) contra el documento guardado. Si un dato no se puede leer
 * del XML, ese dato no cuenta en contra: solo se rechaza con evidencia.
 */
export function compararConAutorizado(xmlSri: string | null | undefined, doc: DocumentoLocal): Comparacion {
  if (!xmlSri) return { coincide: true, totalSri: null, identificacionSri: null };
  const xml = xmlSri.includes('&lt;') ? xmlSri.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') : xmlSri;
  const txtTotal = etiqueta(xml, 'importeTotal') ?? etiqueta(xml, 'valorModificacion');
  const totalSri = txtTotal !== null && /^\d+(\.\d+)?$/.test(txtTotal) ? Number(txtTotal) : null;
  const identificacionSri = etiqueta(xml, 'identificacionComprador');

  const totalLocal = Math.round(Number(doc.total) * 100);
  const mismoTotal = totalSri === null || !Number.isFinite(totalLocal) || Math.round(totalSri * 100) === totalLocal;
  const idLocal = (doc.identificacion ?? '').trim() || CONSUMIDOR_FINAL;
  const mismoComprador = identificacionSri === null || identificacionSri.trim() === idLocal;
  return { coincide: mismoTotal && mismoComprador, totalSri, identificacionSri };
}

/** Mensaje para el usuario cuando el SRI tiene OTRO comprobante con esa clave. */
export function mensajeOtroComprobante(c: Comparacion): string {
  const detalle = [
    c.totalSri !== null ? `total $${c.totalSri.toFixed(2)}` : null,
    c.identificacionSri ? `comprador ${c.identificacionSri}` : null,
  ].filter(Boolean).join(', ');
  return `El SRI tiene esta clave de acceso registrada con OTRO comprobante${detalle ? ` (${detalle})` : ''}. Este comprobante NO está autorizado: anúlelo y vuelva a emitirlo con un número nuevo.`;
}
