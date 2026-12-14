/**
 * XML de factura (codDoc 01), versión 1.1.0 del esquema offline del SRI.
 *
 * Por qué 1.1.0 y no 2.1.0: 1.1.0 es la versión que permite 6 decimales en
 * cantidad y precioUnitario (la 1.0.0 solo 2), es la que usa la gran mayoría de
 * emisores y la que trae la ficha técnica vigente como referencia. La 2.x añade
 * cosas que esta tienda no usa (reembolsos, compensaciones ampliadas, datos de
 * exportación por línea) y es menos probada en el ecosistema. No hay ninguna
 * ventaja para un almacén de repuestos y sí más superficie de error.
 *
 * El XML sale sin firmar, en una sola línea y en forma canónica (ver comun.ts).
 * Orden de elementos = orden de la secuencia del XSD factura_V1.1.0.xsd
 * (verificado en tests/unit/sriXml.test.ts con xmllint contra el XSD).
 */

import {
  CONSUMIDOR_FINAL_ID,
  TOPE_CONSUMIDOR_FINAL,
  calcularLineas,
  contribuyenteEspecial,
  cruzarTotales,
  normalizarComprador,
  prepararCabecera,
  xmlInfoAdicional,
  xmlInfoTributaria,
  type Calculo,
  type DatosComunes,
} from './comprobante';
import { ErrorSri, centavos, d2, d6, deCentavos, el, fechaSri, limpiarTexto } from './comun';

export const VERSION_FACTURA = '1.1.0';

/**
 * Formas de pago (tabla 24 de la ficha técnica):
 *  01 sin utilización del sistema financiero (efectivo, crédito directo del almacén)
 *  15 compensación de deudas · 16 tarjeta de débito · 17 dinero electrónico
 *  18 tarjeta prepago · 19 tarjeta de crédito
 *  20 otros con utilización del sistema financiero (transferencia, depósito, cheque)
 *  21 endoso de títulos
 */
export const FORMAS_PAGO: Record<string, string> = {
  '01': 'Sin utilización del sistema financiero',
  '15': 'Compensación de deudas',
  '16': 'Tarjeta de débito',
  '17': 'Dinero electrónico',
  '18': 'Tarjeta prepago',
  '19': 'Tarjeta de crédito',
  '20': 'Otros con utilización del sistema financiero',
  '21': 'Endoso de títulos',
};

export type MetodoPago = 'efectivo' | 'transferencia' | 'tarjeta' | 'tarjeta_credito' | 'tarjeta_debito' | 'credito';

/** Métodos de ventas.pagos (ESPEC §3) → código SRI. "tarjeta" a secas se trata como crédito (19). */
export function formaPagoDeMetodo(m: MetodoPago | string): string {
  switch (m) {
    case 'efectivo':
    case 'credito':
      return '01';
    case 'transferencia':
      return '20';
    case 'tarjeta':
    case 'tarjeta_credito':
      return '19';
    case 'tarjeta_debito':
      return '16';
    default:
      throw new ErrorSri(`Método de pago desconocido: "${m}"`);
  }
}

export interface Pago {
  /** Código SRI; si se omite se deduce de `metodo`. */
  formaPago?: string;
  metodo?: MetodoPago | string;
  total: number;
  /** Solo para crédito: plazo (p. ej. 30) y unidad ('dias', 'meses'). */
  plazo?: number;
  unidadTiempo?: string;
}

export interface DatosFactura extends DatosComunes {
  pagos: Pago[];
  /** Número de guía de remisión 001-001-000000001 (raro en facturador). */
  guiaRemision?: string | null;
}

export interface FacturaCalculada extends Calculo {
  claveAcceso: string;
  numero: string;
  pagos: { formaPago: string; totalC: number; plazo?: number; unidadTiempo?: string }[];
}

function normalizarPagos(pagos: Pago[], importeTotalC: number): FacturaCalculada['pagos'] {
  if (!Array.isArray(pagos) || pagos.length === 0) throw new ErrorSri('La factura no tiene formas de pago');
  const lista = pagos.map((p, i) => {
    const formaPago = p.formaPago ?? (p.metodo ? formaPagoDeMetodo(p.metodo) : '');
    if (!FORMAS_PAGO[formaPago]) throw new ErrorSri(`Pago ${i + 1}: forma de pago inválida "${formaPago}"`);
    const totalC = centavos(Number(p.total));
    if (!(totalC >= 0)) throw new ErrorSri(`Pago ${i + 1}: monto inválido`);
    const esCredito = p.metodo === 'credito' || p.plazo != null;
    return {
      formaPago,
      totalC,
      ...(esCredito
        ? { plazo: Number(p.plazo ?? 30), unidadTiempo: limpiarTexto(p.unidadTiempo ?? 'dias', 10) || 'dias' }
        : {}),
    };
  });
  let suma = lista.reduce((s, p) => s + p.totalC, 0);
  if (suma > importeTotalC) {
    // Vuelto: si pagaron de más en efectivo, el exceso es cambio, no pago.
    const exceso = suma - importeTotalC;
    const efectivo = lista.find((p) => p.formaPago === '01' && p.plazo == null && p.totalC >= exceso);
    if (efectivo) {
      efectivo.totalC -= exceso;
      suma -= exceso;
    }
  }
  if (suma !== importeTotalC) {
    throw new ErrorSri(
      `Los pagos ($${d2(deCentavos(suma))}) no suman el total de la factura ($${d2(deCentavos(importeTotalC))})`
    );
  }
  return lista.filter((p) => p.totalC > 0 || lista.length === 1);
}

/** Calcula y valida todo sin armar el XML (útil para la pantalla y para el RIDE). */
export function calcularFactura(d: DatosFactura): FacturaCalculada {
  const cab = prepararCabecera(d, '01');
  const comp = normalizarComprador(d.comprador);
  const calc = calcularLineas(d.items);
  cruzarTotales(calc, d.totalesEsperados);
  if (comp.identificacion === CONSUMIDOR_FINAL_ID && calc.importeTotalC > TOPE_CONSUMIDOR_FINAL * 100) {
    throw new ErrorSri(
      `Una factura a CONSUMIDOR FINAL no puede pasar de $${TOPE_CONSUMIDOR_FINAL}.00 ` +
        `(esta suma $${d2(deCentavos(calc.importeTotalC))}). Pida la cédula o el RUC del cliente.`
    );
  }
  const pagos = normalizarPagos(d.pagos, calc.importeTotalC);
  return { ...calc, claveAcceso: cab.claveAcceso, numero: `${cab.estab}-${cab.ptoEmi}-${cab.secuencial}`, pagos };
}

/** Construye el XML sin firmar de la factura. Lanza ErrorSri (mensaje en español) si los datos no cuadran. */
export function construirFacturaXml(d: DatosFactura): string {
  const cab = prepararCabecera(d, '01');
  const comp = normalizarComprador(d.comprador);
  const f = calcularFactura(d);
  const e = d.emisor;
  const dirEst = limpiarTexto(e.dirEstablecimiento || e.dirMatriz, 300);
  const especial = contribuyenteEspecial(e);
  const guia = limpiarTexto(d.guiaRemision);
  if (guia && !/^\d{3}-\d{3}-\d{9}$/.test(guia)) throw new ErrorSri(`Guía de remisión inválida: "${guia}"`);

  const totalConImpuestos =
    '<totalConImpuestos>' +
    f.grupos
      .map(
        (g) =>
          '<totalImpuesto>' +
          el('codigo', '2') +
          el('codigoPorcentaje', g.codigoPorcentaje) +
          el('baseImponible', d2(deCentavos(g.baseC))) +
          el('tarifa', d2(g.tarifa)) +
          el('valor', d2(deCentavos(g.ivaC))) +
          '</totalImpuesto>'
      )
      .join('') +
    '</totalConImpuestos>';

  const pagos =
    '<pagos>' +
    f.pagos
      .map(
        (p) =>
          '<pago>' +
          el('formaPago', p.formaPago) +
          el('total', d2(deCentavos(p.totalC))) +
          (p.plazo != null ? el('plazo', d2(p.plazo)) + el('unidadTiempo', p.unidadTiempo ?? 'dias') : '') +
          '</pago>'
      )
      .join('') +
    '</pagos>';

  const infoFactura =
    '<infoFactura>' +
    el('fechaEmision', fechaSri(d.fechaEmision)) +
    (dirEst ? el('dirEstablecimiento', dirEst) : '') +
    (especial ? el('contribuyenteEspecial', especial) : '') +
    el('obligadoContabilidad', e.obligadoContabilidad ? 'SI' : 'NO') +
    el('tipoIdentificacionComprador', comp.tipo) +
    (guia ? el('guiaRemision', guia) : '') +
    el('razonSocialComprador', comp.razonSocial) +
    el('identificacionComprador', comp.identificacion) +
    (comp.direccion ? el('direccionComprador', comp.direccion) : '') +
    el('totalSinImpuestos', d2(deCentavos(f.totalSinImpuestosC))) +
    el('totalDescuento', d2(deCentavos(f.totalDescuentoC))) +
    totalConImpuestos +
    el('propina', '0.00') +
    el('importeTotal', d2(deCentavos(f.importeTotalC))) +
    el('moneda', 'DOLAR') +
    pagos +
    '</infoFactura>';

  const detalles =
    '<detalles>' +
    f.lineas
      .map(
        (l) =>
          '<detalle>' +
          el('codigoPrincipal', l.codigo) +
          (l.codigoAuxiliar ? el('codigoAuxiliar', l.codigoAuxiliar) : '') +
          el('descripcion', l.descripcion) +
          el('cantidad', d6(l.cantidad)) +
          el('precioUnitario', d6(l.precioUnitario)) +
          el('descuento', d2(deCentavos(l.descuentoC))) +
          el('precioTotalSinImpuesto', d2(deCentavos(l.baseC))) +
          '<impuestos><impuesto>' +
          el('codigo', '2') +
          el('codigoPorcentaje', l.codigoPorcentaje) +
          el('tarifa', d2(l.ivaPct)) +
          el('baseImponible', d2(deCentavos(l.baseC))) +
          el('valor', d2(deCentavos(l.ivaC))) +
          '</impuesto></impuestos>' +
          '</detalle>'
      )
      .join('') +
    '</detalles>';

  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    `<factura id="comprobante" version="${VERSION_FACTURA}">` +
    xmlInfoTributaria(d, cab, '01') +
    infoFactura +
    detalles +
    xmlInfoAdicional(d, comp) +
    '</factura>'
  );
}
