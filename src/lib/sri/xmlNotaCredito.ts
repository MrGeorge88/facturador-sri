/**
 * XML de nota de crédito (codDoc 04), versión 1.1.0 del esquema offline.
 *
 * Diferencias con la factura que el XSD impone (y que suelen romper):
 *  - El detalle usa codigoInterno/codigoAdicional, no codigoPrincipal/codigoAuxiliar.
 *  - totalImpuesto NO lleva <tarifa> (en la factura sí puede ir).
 *  - No hay pagos ni propina; el total se llama valorModificacion.
 *  - El orden de infoNotaCredito es distinto (identificación antes de
 *    contribuyenteEspecial/obligadoContabilidad, y motivo al final).
 *
 * Regla de negocio (ESPEC §7): una factura a consumidor final no admite nota
 * de crédito. Se rechaza aquí también, por si la pantalla se equivoca.
 */

import {
  CONSUMIDOR_FINAL_ID,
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
import { ErrorSri, d2, d6, deCentavos, el, fechaSri, fechaEcuador, limpiarTexto } from './comun';

export const VERSION_NOTA_CREDITO = '1.1.0';

export interface DocSustento {
  /** Solo factura (01) en este sistema. */
  codDoc?: '01';
  /** '001-102-000000123' */
  numero: string;
  /** Fecha de emisión de la factura que se modifica. */
  fechaEmision: Date | string;
}

export interface DatosNotaCredito extends DatosComunes {
  docModificado: DocSustento;
  motivo: string;
}

export interface NotaCreditoCalculada extends Calculo {
  claveAcceso: string;
  numero: string;
}

export function calcularNotaCredito(d: DatosNotaCredito): NotaCreditoCalculada {
  const cab = prepararCabecera(d, '04');
  const comp = normalizarComprador(d.comprador);
  if (comp.identificacion === CONSUMIDOR_FINAL_ID) {
    throw new ErrorSri('Una factura a CONSUMIDOR FINAL no se puede modificar con nota de crédito (regla del SRI).');
  }
  const calc = calcularLineas(d.items);
  cruzarTotales(calc, d.totalesEsperados);
  return { ...calc, claveAcceso: cab.claveAcceso, numero: `${cab.estab}-${cab.ptoEmi}-${cab.secuencial}` };
}

export function construirNotaCreditoXml(d: DatosNotaCredito): string {
  const cab = prepararCabecera(d, '04');
  const comp = normalizarComprador(d.comprador);
  const nc = calcularNotaCredito(d);
  const e = d.emisor;

  const ds = d.docModificado;
  if (!ds) throw new ErrorSri('Falta la factura que modifica la nota de crédito');
  const numDoc = String(ds.numero ?? '').trim();
  if (!/^\d{3}-\d{3}-\d{9}$/.test(numDoc)) {
    throw new ErrorSri(`Número de factura modificada inválido: "${numDoc}" (formato 001-102-000000123)`);
  }
  const fSust = fechaEcuador(ds.fechaEmision);
  const fNc = fechaEcuador(d.fechaEmision);
  if (`${fSust.aaaa}${fSust.mm}${fSust.dd}` > `${fNc.aaaa}${fNc.mm}${fNc.dd}`) {
    throw new ErrorSri('La factura modificada no puede tener fecha posterior a la nota de crédito');
  }
  const motivo = limpiarTexto(d.motivo, 300);
  if (!motivo) throw new ErrorSri('Falta el motivo de la nota de crédito');
  const dirEst = limpiarTexto(e.dirEstablecimiento || e.dirMatriz, 300);
  const especial = contribuyenteEspecial(e);

  const totalConImpuestos =
    '<totalConImpuestos>' +
    nc.grupos
      .map(
        (g) =>
          '<totalImpuesto>' +
          el('codigo', '2') +
          el('codigoPorcentaje', g.codigoPorcentaje) +
          el('baseImponible', d2(deCentavos(g.baseC))) +
          el('valor', d2(deCentavos(g.ivaC))) +
          '</totalImpuesto>'
      )
      .join('') +
    '</totalConImpuestos>';

  const info =
    '<infoNotaCredito>' +
    el('fechaEmision', fechaSri(d.fechaEmision)) +
    (dirEst ? el('dirEstablecimiento', dirEst) : '') +
    el('tipoIdentificacionComprador', comp.tipo) +
    el('razonSocialComprador', comp.razonSocial) +
    el('identificacionComprador', comp.identificacion) +
    (especial ? el('contribuyenteEspecial', especial) : '') +
    el('obligadoContabilidad', e.obligadoContabilidad ? 'SI' : 'NO') +
    el('codDocModificado', ds.codDoc ?? '01') +
    el('numDocModificado', numDoc) +
    el('fechaEmisionDocSustento', `${fSust.dd}/${fSust.mm}/${fSust.aaaa}`) +
    el('totalSinImpuestos', d2(deCentavos(nc.totalSinImpuestosC))) +
    el('valorModificacion', d2(deCentavos(nc.importeTotalC))) +
    el('moneda', 'DOLAR') +
    totalConImpuestos +
    el('motivo', motivo) +
    '</infoNotaCredito>';

  const detalles =
    '<detalles>' +
    nc.lineas
      .map(
        (l) =>
          '<detalle>' +
          el('codigoInterno', l.codigo) +
          (l.codigoAuxiliar ? el('codigoAdicional', l.codigoAuxiliar) : '') +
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
    `<notaCredito id="comprobante" version="${VERSION_NOTA_CREDITO}">` +
    xmlInfoTributaria(d, cab, '04') +
    info +
    detalles +
    xmlInfoAdicional(d, comp) +
    '</notaCredito>'
  );
}
