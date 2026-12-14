/**
 * Librería SRI (facturación electrónica, esquema offline). API pública.
 * Módulos puros: sin Next.js, usables desde rutas de servidor con runtime Node.
 *
 * Flujo de /api/sri/emitir (ver README.md):
 *
 *   const clave = calcularFactura(datos).claveAcceso   // guardarla en ventas.clave_acceso ANTES de enviar
 *   const xml   = construirFacturaXml({ ...datos, claveAcceso: clave })  // lanza ErrorSri si no cuadra
 *   const firmado = firmarXml(xml, p12, claveP12)      // lanza ErrorSri (clave, vencido)
 *   const r = await emitir(firmado, clave, ambiente)   // nunca lanza; ver r.estado
 *
 * Errores de datos: `ErrorSri` (mensaje en español para mostrar tal cual).
 */

export { ErrorSri, fechaEcuador, fechaSri, limpiarTexto, redondear } from './comun';

export {
  generarClaveAcceso,
  validarClaveAcceso,
  partesClave,
  formatearClave,
  digitoVerificadorModulo11,
  TIPOS_COMPROBANTE,
  type ParamsClave,
  type PartesClave,
} from './claveAcceso';

export {
  validarCedula,
  codigoPorcentajeIva,
  LEYENDAS_RIMPE,
  CONSUMIDOR_FINAL_ID,
  TOPE_CONSUMIDOR_FINAL,
  type Emisor,
  type Comprador,
  type Item,
  type CampoAdicional,
  type TotalesEsperados,
  type TipoIdentificacion,
} from './comprobante';

export {
  construirFacturaXml,
  calcularFactura,
  formaPagoDeMetodo,
  FORMAS_PAGO,
  VERSION_FACTURA,
  type DatosFactura,
  type Pago,
  type MetodoPago,
  type FacturaCalculada,
} from './xmlFactura';

export {
  construirNotaCreditoXml,
  calcularNotaCredito,
  VERSION_NOTA_CREDITO,
  type DatosNotaCredito,
  type DocSustento,
} from './xmlNotaCredito';

export { firmarXml, leerCertificado, type InfoCertificado, type OpcionesFirma } from './firma';

export {
  enviarRecepcion,
  consultarAutorizacion,
  emitir,
  xmlAutorizado,
  textoMensajes,
  urlRecepcion,
  urlAutorizacion,
  ERRORES_SRI,
  type Ambiente,
  type MensajeSri,
  type ResultadoRecepcion,
  type ResultadoAutorizacion,
  type ResultadoEmision,
  type EstadoEmision,
  type OpcionesEmision,
} from './envio';

export {
  parsearComprobanteXml,
  parsearReporteRecibidos,
  extraerComprobanteXml,
  decodificarReporte,
  type ComprobanteRecibido,
  type LineaRecibida,
  type FilaRecibida,
  type ResultadoReporte,
} from './recibidos';

export { datosRide, type DatosRide, type EntradaRide, type LineaRide } from './ride';
