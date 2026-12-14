/**
 * Datos del RIDE (representación impresa) para un ticket de 80 mm.
 *
 * Sale de leer el XML del comprobante (el firmado o el autorizado): así lo
 * impreso es exactamente lo que se envió al SRI, no un recálculo. Aquí no hay
 * HTML: solo textos ya formateados y etiquetas; la UI decide la maqueta.
 */

import { XMLParser } from 'fast-xml-parser';
import { formatearClave, partesClave } from './claveAcceso';
import { TARIFA_POR_CODIGO } from './tarifas';
import { ENTIDADES_SRI } from './comun';
import { FORMAS_PAGO } from './xmlFactura';
import { extraerComprobanteXml, parsearComprobanteXml } from './recibidos';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  trimValues: true,
  removeNSPrefix: true,
  processEntities: ENTIDADES_SRI as any,
});

const str = (v: unknown): string => (v == null ? '' : typeof v === 'object' ? str((v as any)['#text']) : String(v).trim());
const arr = <T>(v: T | T[] | undefined | null): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
const dinero = (n: number) => n.toFixed(2);

/** Cantidad sin ceros sobrantes: 2 → "2", 1.5 → "1.5", 0.125 → "0.125". */
const cantidadTxt = (s: string) => {
  const n = Number(s);
  return Number.isFinite(n) ? String(Number(n.toFixed(6))) : s;
};
/** Precio unitario con 2 a 4 decimales (los 6 del XML no caben en 80 mm). */
const precioTxt = (s: string) => {
  const n = Number(s);
  if (!Number.isFinite(n)) return s;
  const t = n.toFixed(4).replace(/(\.\d\d\d*?)0+$/, '$1');
  return t;
};

const ETIQUETA_FORMA_PAGO: Record<string, string> = {
  '01': 'Efectivo / sin sistema financiero',
  '16': 'Tarjeta de débito',
  '19': 'Tarjeta de crédito',
  '20': 'Transferencia / sistema financiero',
};

const ETIQUETA_ID: Record<string, string> = {
  '04': 'RUC',
  '05': 'Cédula',
  '06': 'Pasaporte',
  '07': 'Consumidor final',
  '08': 'Identificación del exterior',
};

export interface LineaRide {
  codigo: string;
  descripcion: string;
  cantidad: string;
  precioUnitario: string;
  descuento: string;
  total: string;
  /** "15%" / "0%": para marcar en el ticket qué líneas gravan IVA. */
  iva: string;
}

export interface FilaValor {
  etiqueta: string;
  valor: string;
}

export interface DatosRide {
  titulo: 'FACTURA' | 'NOTA DE CRÉDITO' | string;
  numero: string;
  emisor: {
    razonSocial: string;
    nombreComercial: string;
    ruc: string;
    dirMatriz: string;
    dirEstablecimiento: string;
    obligadoContabilidad: string; // 'SI' | 'NO'
    contribuyenteEspecial: string;
    agenteRetencion: string;
    leyendaRimpe: string;
  };
  ambiente: '1' | '2' | string;
  ambienteTexto: 'PRUEBAS' | 'PRODUCCIÓN';
  emisionTexto: 'NORMAL';
  claveAcceso: string;
  /** Clave en bloques de 4 para que quepa y se pueda dictar. */
  claveAccesoGrupos: string;
  /** Igual a la clave en el esquema offline; null si aún no está autorizada. */
  numeroAutorizacion: string | null;
  fechaAutorizacion: string | null;
  autorizado: boolean;
  fechaEmision: string; // dd/mm/aaaa
  comprador: { etiquetaId: string; identificacion: string; razonSocial: string; direccion: string };
  lineas: LineaRide[];
  /** Subtotales por tarifa + descuento + IVA + total, en el orden en que se imprimen. */
  totales: FilaValor[];
  total: string;
  pagos: FilaValor[];
  infoAdicional: FilaValor[];
  /** Solo nota de crédito. */
  docModificado?: { etiqueta: string; numero: string; fecha: string; motivo: string };
  /** Textos que deben aparecer (régimen, contabilidad, avisos de pruebas o de no autorizado). */
  leyendas: string[];
}

export interface EntradaRide {
  /** XML del comprobante: firmado, sin firmar o envoltorio <autorizacion>. */
  xml: string;
  numeroAutorizacion?: string | null;
  fechaAutorizacion?: string | Date | null;
}

function fechaAutorizacionTxt(f: string | Date | null | undefined): string | null {
  if (!f) return null;
  const d = typeof f === 'string' ? new Date(f) : f;
  if (Number.isNaN(d.getTime())) return String(f);
  const l = new Date(d.getTime() - 5 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(l.getUTCDate())}/${p(l.getUTCMonth() + 1)}/${l.getUTCFullYear()} ${p(l.getUTCHours())}:${p(l.getUTCMinutes())}:${p(l.getUTCSeconds())}`;
}

export function datosRide(e: EntradaRide): DatosRide {
  const base = parsearComprobanteXml(e.xml);
  if (base.tipo !== 'factura' && base.tipo !== 'notaCredito') {
    throw new Error(`RIDE no soportado para ${base.nombreTipo}`);
  }
  const doc = parser.parse(extraerComprobanteXml(e.xml));
  const root = doc[base.tipo];
  const it = root.infoTributaria ?? {};
  const info = root.infoFactura ?? root.infoNotaCredito ?? {};
  const pc = partesClave(base.claveAcceso);
  const ambiente = str(it.ambiente) || pc?.ambiente || '1';
  const autorizacionNum = e.numeroAutorizacion ?? base.autorizacion?.numero ?? null;
  const fechaAut = fechaAutorizacionTxt(e.fechaAutorizacion ?? base.autorizacion?.fecha ?? null);
  const autorizado = !!autorizacionNum;

  const lineas: LineaRide[] = arr(root.detalles?.detalle).map((d: any) => {
    const iva = arr(d?.impuestos?.impuesto).find((im: any) => str(im?.codigo) === '2');
    const pct = iva ? (str(iva.tarifa) !== '' ? Number(str(iva.tarifa)) : TARIFA_POR_CODIGO[str(iva.codigoPorcentaje)] ?? 0) : 0;
    return {
      codigo: str(d.codigoPrincipal ?? d.codigoInterno),
      descripcion: str(d.descripcion),
      cantidad: cantidadTxt(str(d.cantidad)),
      precioUnitario: precioTxt(str(d.precioUnitario)),
      descuento: dinero(Number(str(d.descuento) || 0)),
      total: dinero(Number(str(d.precioTotalSinImpuesto) || 0)),
      iva: `${pct}%`,
    };
  });

  // Subtotales por tarifa (en el orden del XML) y luego IVA por tarifa.
  const grupos = arr(info.totalConImpuestos?.totalImpuesto).filter((t: any) => str(t?.codigo) === '2');
  const totales: FilaValor[] = [];
  for (const g of grupos) {
    const pct = str(g.tarifa) !== '' ? Number(str(g.tarifa)) : TARIFA_POR_CODIGO[str(g.codigoPorcentaje)] ?? 0;
    totales.push({ etiqueta: `SUBTOTAL ${pct}%`, valor: dinero(Number(str(g.baseImponible))) });
  }
  totales.push({ etiqueta: 'SUBTOTAL SIN IMPUESTOS', valor: dinero(base.totales.subtotal) });
  if (base.totales.descuento > 0) totales.push({ etiqueta: 'DESCUENTO', valor: dinero(base.totales.descuento) });
  for (const g of grupos) {
    const pct = str(g.tarifa) !== '' ? Number(str(g.tarifa)) : TARIFA_POR_CODIGO[str(g.codigoPorcentaje)] ?? 0;
    if (pct > 0) totales.push({ etiqueta: `IVA ${pct}%`, valor: dinero(Number(str(g.valor))) });
  }
  const total = dinero(base.totales.total);
  totales.push({ etiqueta: base.tipo === 'notaCredito' ? 'VALOR TOTAL' : 'TOTAL', valor: total });

  const pagos: FilaValor[] = arr(info.pagos?.pago).map((p: any) => {
    const fp = str(p.formaPago);
    const plazo = str(p.plazo);
    const sufijo = plazo && Number(plazo) > 0 ? ` (${Number(plazo)} ${str(p.unidadTiempo) || 'días'})` : '';
    return { etiqueta: (ETIQUETA_FORMA_PAGO[fp] ?? FORMAS_PAGO[fp] ?? `Forma de pago ${fp}`) + sufijo, valor: dinero(Number(str(p.total))) };
  });

  const infoAdicional: FilaValor[] = arr(root.infoAdicional?.campoAdicional).map((c: any) => ({
    etiqueta: str(c?.['@_nombre']),
    valor: str(c),
  }));

  const leyendaRimpe = str(it.contribuyenteRimpe);
  const obligado = str(info.obligadoContabilidad) || 'NO';
  const leyendas: string[] = [];
  if (ambiente === '1') leyendas.push('AMBIENTE DE PRUEBAS - SIN VALIDEZ TRIBUTARIA');
  if (leyendaRimpe) leyendas.push(leyendaRimpe);
  if (str(it.agenteRetencion)) leyendas.push(`Agente de Retención Resolución No. ${str(it.agenteRetencion)}`);
  if (str(info.contribuyenteEspecial)) leyendas.push(`Contribuyente Especial Nro. ${str(info.contribuyenteEspecial)}`);
  leyendas.push(`OBLIGADO A LLEVAR CONTABILIDAD: ${obligado}`);
  if (!autorizado) leyendas.push('COMPROBANTE NO AUTORIZADO POR EL SRI TODAVÍA - NO ES UNA FACTURA VÁLIDA');

  const tipoId = str(info.tipoIdentificacionComprador);
  const res: DatosRide = {
    titulo: base.tipo === 'factura' ? 'FACTURA' : 'NOTA DE CRÉDITO',
    numero: base.numero,
    emisor: {
      razonSocial: str(it.razonSocial),
      nombreComercial: str(it.nombreComercial),
      ruc: str(it.ruc),
      dirMatriz: str(it.dirMatriz),
      dirEstablecimiento: str(info.dirEstablecimiento),
      obligadoContabilidad: obligado,
      contribuyenteEspecial: str(info.contribuyenteEspecial),
      agenteRetencion: str(it.agenteRetencion),
      leyendaRimpe,
    },
    ambiente,
    ambienteTexto: ambiente === '2' ? 'PRODUCCIÓN' : 'PRUEBAS',
    emisionTexto: 'NORMAL',
    claveAcceso: base.claveAcceso,
    claveAccesoGrupos: formatearClave(base.claveAcceso),
    numeroAutorizacion: autorizacionNum,
    fechaAutorizacion: fechaAut,
    autorizado,
    fechaEmision: str(info.fechaEmision),
    comprador: {
      etiquetaId: ETIQUETA_ID[tipoId] ?? 'Identificación',
      identificacion: str(info.identificacionComprador),
      razonSocial: str(info.razonSocialComprador),
      direccion: str(info.direccionComprador),
    },
    lineas,
    totales,
    total,
    pagos,
    infoAdicional,
    leyendas,
  };
  if (base.tipo === 'notaCredito') {
    res.docModificado = {
      etiqueta: 'FACTURA',
      numero: str(info.numDocModificado),
      fecha: str(info.fechaEmisionDocSustento),
      motivo: str(info.motivo),
    };
  }
  return res;
}
