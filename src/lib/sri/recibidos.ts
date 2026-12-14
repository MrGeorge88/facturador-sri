/**
 * Lectura de comprobantes RECIBIDOS (compras): el XML de un proveedor y el
 * reporte TXT "Comprobantes recibidos" del portal del SRI.
 *
 * Portado de facturador/src/lib/sri/xmlParser.ts, ingestXml.ts y
 * reportParser.ts (calibrados con datos reales del SRI). Cambios: salida
 * normalizada para compras (líneas con ivaPct), y el reporte ya no necesita el
 * RUC propio (todo lo de "recibidos" es compra).
 */

import { XMLParser } from 'fast-xml-parser';
import { TIPOS_COMPROBANTE, partesClave, soloDigitos, validarClaveAcceso } from './claveAcceso';
import { TARIFA_POR_CODIGO } from './tarifas';
import { ENTIDADES_SRI } from './comun';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false, // strings; los números los convertimos nosotros
  trimValues: true,
  removeNSPrefix: true,
  processEntities: ENTIDADES_SRI as any,
});

const RAICES = ['factura', 'notaCredito', 'notaDebito', 'comprobanteRetencion', 'liquidacionCompra'] as const;
export type TipoRecibido = (typeof RAICES)[number];

const num = (v: unknown): number => {
  if (v == null || v === '') return 0;
  const n = parseFloat(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};
const str = (v: unknown): string => (v == null ? '' : typeof v === 'object' ? str((v as any)['#text']) : String(v).trim());
const arr = <T>(v: T | T[] | undefined | null): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);

function fechaISO(v: unknown): string | null {
  const s = str(v);
  const m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const iso = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : null;
}

/**
 * Del texto descargado saca el XML del comprobante. Acepta el comprobante
 * directo (<factura>…) o el envoltorio de autorización (<comprobante> con
 * CDATA o escapado). (De facturador/ingestXml.ts.)
 */
export function extraerComprobanteXml(texto: string): string {
  const t = texto.replace(/^\uFEFF/, '').trim();
  const esComprobante = /<(factura|notaCredito|notaDebito|comprobanteRetencion|liquidacionCompra)[\s>]/.test(t);
  if (esComprobante && !/<autorizacion[\s>]/i.test(t)) return t;
  const m = t.match(/<comprobante>([\s\S]*?)<\/comprobante>/i);
  if (m) {
    let inner = m[1].trim();
    inner = inner.replace(/^<!\[CDATA\[/, '').replace(/\]\]>\s*$/, '');
    if (/&lt;/.test(inner)) {
      inner = inner
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, '&');
    }
    return inner.trim();
  }
  return t;
}

export interface LineaRecibida {
  codigoPrincipal: string;
  codigoAuxiliar: string;
  descripcion: string;
  cantidad: number;
  precioUnitario: number;
  descuento: number;
  totalSinImpuesto: number;
  /** Tarifa de IVA de la línea (0, 5, 15…). */
  ivaPct: number;
  valorIva: number;
}

export interface ComprobanteRecibido {
  tipo: TipoRecibido;
  codDoc: string;
  nombreTipo: string;
  claveAcceso: string;
  /** '001-001-000012345' */
  numero: string;
  /** ISO aaaa-mm-dd */
  fecha: string | null;
  ambiente: string;
  emisor: { ruc: string; razonSocial: string; nombreComercial: string; direccion: string };
  comprador: { tipoIdentificacion: string; identificacion: string; razonSocial: string };
  totales: {
    subtotal: number; // totalSinImpuestos
    subtotal0: number;
    subtotalIva: number;
    descuento: number;
    iva: number;
    total: number; // importeTotal (o valorModificacion / valorTotal)
  };
  lineas: LineaRecibida[];
  /** Solo nota de crédito / débito. */
  docModificado?: { codDoc: string; numero: string; fecha: string | null };
  /** Si venía con el envoltorio de autorización. */
  autorizacion?: { estado: string; numero: string; fecha: string };
}

function impuestoIva(nodo: any): { pct: number; valor: number; base: number } | null {
  const iva = arr(nodo?.impuesto).find((im: any) => str(im?.codigo) === '2');
  if (!iva) return null;
  const tarifa = str(iva.tarifa);
  const pct = tarifa !== '' ? num(tarifa) : TARIFA_POR_CODIGO[str(iva.codigoPorcentaje)] ?? 0;
  return { pct, valor: num(iva.valor), base: num(iva.baseImponible) };
}

/** XML de un comprobante (o su envoltorio de autorización) → estructura normalizada. Lanza si no es un comprobante. */
export function parsearComprobanteXml(texto: string): ComprobanteRecibido {
  let autorizacion: ComprobanteRecibido['autorizacion'];
  if (/<autorizacion[\s>]/i.test(texto)) {
    const env = parser.parse(texto.replace(/<comprobante>[\s\S]*?<\/comprobante>/i, '<comprobante/>'));
    const a = env?.autorizacion ?? env?.RespuestaAutorizacionComprobante?.autorizaciones?.autorizacion;
    if (a) autorizacion = { estado: str(a.estado), numero: str(a.numeroAutorizacion), fecha: str(a.fechaAutorizacion) };
  }
  const xml = extraerComprobanteXml(texto);
  let doc: any;
  try {
    doc = parser.parse(xml);
  } catch (e: any) {
    throw new Error(`XML ilegible: ${String(e?.message ?? e)}`);
  }
  const tipo = RAICES.find((t) => doc?.[t] != null);
  if (!tipo) throw new Error('XML no reconocido: no es una factura, nota de crédito/débito, retención ni liquidación');
  const root = doc[tipo];
  const it = root.infoTributaria ?? {};
  const info =
    root.infoFactura ?? root.infoNotaCredito ?? root.infoNotaDebito ?? root.infoCompRetencion ?? root.infoLiquidacionCompra ?? {};
  if (!str(it.claveAcceso) && !str(it.codDoc)) throw new Error('El XML no trae infoTributaria (claveAcceso/codDoc)');

  const lineas: LineaRecibida[] = arr(root.detalles?.detalle).map((d: any) => {
    const iva = impuestoIva(d?.impuestos);
    return {
      codigoPrincipal: str(d?.codigoPrincipal ?? d?.codigoInterno),
      codigoAuxiliar: str(d?.codigoAuxiliar ?? d?.codigoAdicional),
      descripcion: str(d?.descripcion),
      cantidad: num(d?.cantidad),
      precioUnitario: num(d?.precioUnitario),
      descuento: num(d?.descuento),
      totalSinImpuesto: num(d?.precioTotalSinImpuesto),
      ivaPct: iva?.pct ?? 0,
      valorIva: iva?.valor ?? 0,
    };
  });

  // Totales por impuesto. Nota de débito usa <impuestos> en vez de totalConImpuestos.
  const totalesImp = [
    ...arr(info.totalConImpuestos?.totalImpuesto),
    ...(tipo === 'notaDebito' ? arr(info.impuestos?.impuesto) : []),
  ].filter((t: any) => str(t?.codigo) === '2');
  let iva = 0;
  let subtotal0 = 0;
  let subtotalIva = 0;
  for (const t of totalesImp) {
    const pct = str(t.tarifa) !== '' ? num(t.tarifa) : TARIFA_POR_CODIGO[str(t.codigoPorcentaje)] ?? 0;
    iva += num(t.valor);
    if (pct > 0) subtotalIva += num(t.baseImponible);
    else subtotal0 += num(t.baseImponible);
  }

  const estab = str(it.estab);
  const ptoEmi = str(it.ptoEmi);
  const secuencial = str(it.secuencial);
  const codDoc = str(it.codDoc) || str(it.claveAcceso).slice(8, 10);
  const r2 = (n: number) => Math.round(n * 100) / 100;

  const res: ComprobanteRecibido = {
    tipo,
    codDoc,
    nombreTipo: TIPOS_COMPROBANTE[codDoc] ?? `Documento ${codDoc}`,
    claveAcceso: str(it.claveAcceso),
    numero: estab && ptoEmi ? `${estab}-${ptoEmi}-${secuencial}` : secuencial,
    fecha: fechaISO(info.fechaEmision),
    ambiente: str(it.ambiente),
    emisor: {
      ruc: str(it.ruc),
      razonSocial: str(it.razonSocial),
      nombreComercial: str(it.nombreComercial),
      direccion: str(it.dirMatriz),
    },
    comprador: {
      tipoIdentificacion: str(info.tipoIdentificacionComprador ?? info.tipoIdentificacionSujetoRetenido ?? info.tipoIdentificacionProveedor),
      identificacion: str(info.identificacionComprador ?? info.identificacionSujetoRetenido ?? info.identificacionProveedor),
      razonSocial: str(info.razonSocialComprador ?? info.razonSocialSujetoRetenido ?? info.razonSocialProveedor),
    },
    totales: {
      subtotal: num(info.totalSinImpuestos ?? info.totalSinImpuesto),
      subtotal0: r2(subtotal0),
      subtotalIva: r2(subtotalIva),
      descuento: num(info.totalDescuento),
      iva: r2(iva),
      total: num(info.importeTotal ?? info.valorModificacion ?? info.valorTotal),
    },
    lineas,
  };
  if (tipo === 'notaCredito' || tipo === 'notaDebito') {
    res.docModificado = {
      codDoc: str(info.codDocModificado),
      numero: str(info.numDocModificado),
      fecha: fechaISO(info.fechaEmisionDocSustento),
    };
  }
  if (autorizacion) res.autorizacion = autorizacion;
  return res;
}

// ---------------------------------------------------------------------------
// Reporte TXT del portal ("Comprobantes electrónicos recibidos")
// ---------------------------------------------------------------------------

export interface FilaRecibida {
  claveAcceso: string;
  rucEmisor: string;
  razonSocialEmisor: string;
  /** Nombre como lo trae el reporte ("Factura", "Notas de Crédito"…) o el deducido de la clave. */
  tipoComprobante: string;
  codDoc: string;
  /** Número 001-001-000012345 */
  serie: string;
  fechaEmision: string | null;
  fechaAutorizacion: string | null;
  identificacionReceptor: string;
  valorSinImpuestos: number;
  iva: number;
  total: number;
  numeroDocumentoModificado: string;
}

export interface ResultadoReporte {
  filas: FilaRecibida[];
  descartadas: Array<{ linea: number; motivo: string; crudo: string }>;
  totalLineas: number;
}

/** Campo → encabezados posibles (normalizados). Si el SRI cambia un nombre, agregue el alias aquí. */
const ALIAS: Record<string, string[]> = {
  rucEmisor: ['ruc_emisor', 'ruc', 'ruc_del_emisor', 'identificacion_emisor'],
  razonSocialEmisor: ['razon_social_emisor', 'razon_social', 'nombre_emisor', 'razon_social_del_emisor'],
  tipoComprobante: ['tipo_comprobante', 'tipo_documento', 'comprobante', 'tipo'],
  serie: ['serie_comprobante', 'serie', 'numero_comprobante', 'establecimiento_punto_emision_secuencial'],
  claveAcceso: ['clave_acceso', 'clave_de_acceso', 'numero_autorizacion', 'clave_acceso_autorizacion'],
  fechaAutorizacion: ['fecha_autorizacion', 'fecha_de_autorizacion'],
  fechaEmision: ['fecha_emision', 'fecha_de_emision', 'fecha'],
  identificacionReceptor: ['identificacion_receptor', 'ruc_receptor', 'identificacion_comprador', 'identificacion_del_receptor'],
  valorSinImpuestos: ['valor_sin_impuestos', 'subtotal', 'base_imponible', 'valor_sin_impuesto'],
  iva: ['iva', 'valor_iva', 'impuesto_iva', 'iva_15'],
  total: ['importe_total', 'valor_total', 'total', 'importe'],
  numeroDocumentoModificado: ['numero_documento_modificado', 'documento_modificado', 'comprobante_modificado', 'num_doc_modificado'],
};

function normalizarEncabezado(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** Monto del reporte → número. Tolera '1.234,56' y '1234.56'. */
export function parseNumero(v: string | undefined | null): number {
  if (v == null) return 0;
  let s = String(v).trim().replace(/[^\d.,-]/g, '');
  if (!s) return 0;
  const coma = s.includes(',');
  const punto = s.includes('.');
  if (coma && punto) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (coma) s = s.replace(',', '.');
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}

/** Fecha del reporte → ISO. Tolera dd/mm/aaaa, aaaa-mm-dd y con hora. */
export function parseFecha(v: string | undefined | null): string | null {
  if (!v) return null;
  const s = String(v).trim();
  let m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}

function separador(linea: string): string {
  if (linea.includes('\t')) return '\t';
  if (linea.includes(';')) return ';';
  if (linea.includes('|')) return '|';
  return ',';
}

/**
 * El portal entrega el TXT a veces en UTF-8 y a veces en Windows-1252/latin-1.
 * Si al leerlo como UTF-8 aparecen caracteres de reemplazo, se relee como latin-1.
 */
export function decodificarReporte(buf: Uint8Array | Buffer): string {
  const utf8 = Buffer.from(buf).toString('utf8');
  return utf8.includes('\uFFFD') ? Buffer.from(buf).toString('latin1') : utf8;
}

/** Parsea el reporte de recibidos. Lanza solo si no encuentra la columna de clave de acceso. */
export function parsearReporteRecibidos(texto: string): ResultadoReporte {
  const lineas = texto.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const res: ResultadoReporte = { filas: [], descartadas: [], totalLineas: 0 };
  const iEnc = lineas.findIndex((l) => l.trim().length > 0);
  if (iEnc < 0) return res;
  const sep = separador(lineas[iEnc]);
  const encabezados = lineas[iEnc].split(sep).map(normalizarEncabezado);
  const idx: Record<string, number> = {};
  for (const [campo, alias] of Object.entries(ALIAS)) {
    const p = encabezados.findIndex((h) => alias.includes(h));
    if (p >= 0) idx[campo] = p;
  }
  if (idx.claveAcceso == null) {
    throw new Error(`No se encontró la columna de clave de acceso. Encabezados: ${encabezados.join(', ')}`);
  }
  const get = (cols: string[], campo: string) => {
    const p = idx[campo];
    return p != null && p < cols.length ? cols[p].trim() : '';
  };
  for (let i = iEnc + 1; i < lineas.length; i++) {
    const crudo = lineas[i];
    if (!crudo.trim()) continue;
    res.totalLineas++;
    const cols = crudo.split(sep);
    const clave = soloDigitos(get(cols, 'claveAcceso'));
    if (!clave) {
      res.descartadas.push({ linea: i + 1, motivo: 'sin clave de acceso', crudo });
      continue;
    }
    if (!validarClaveAcceso(clave)) {
      res.descartadas.push({ linea: i + 1, motivo: 'clave inválida (módulo 11)', crudo });
      continue;
    }
    const p = partesClave(clave)!;
    res.filas.push({
      claveAcceso: clave,
      rucEmisor: get(cols, 'rucEmisor') || p.ruc,
      razonSocialEmisor: get(cols, 'razonSocialEmisor'),
      tipoComprobante: get(cols, 'tipoComprobante') || p.nombreTipo,
      codDoc: p.tipoComprobante,
      serie: get(cols, 'serie') || p.numero,
      fechaEmision: parseFecha(get(cols, 'fechaEmision')) || p.fechaEmision,
      fechaAutorizacion: parseFecha(get(cols, 'fechaAutorizacion')),
      identificacionReceptor: get(cols, 'identificacionReceptor'),
      valorSinImpuestos: parseNumero(get(cols, 'valorSinImpuestos')),
      iva: parseNumero(get(cols, 'iva')),
      total: parseNumero(get(cols, 'total')),
      numeroDocumentoModificado: get(cols, 'numeroDocumentoModificado'),
    });
  }
  return res;
}
