/**
 * Piezas comunes de factura y nota de crédito: emisor, comprador, tarifas de
 * IVA, cálculo de líneas y totales, infoTributaria e infoAdicional.
 *
 * Todo el cálculo se hace en centavos enteros. Las reglas de redondeo son las
 * del SRI (ficha técnica): cada línea redondea su base a 2 decimales; el IVA de
 * la línea se redondea por línea; el IVA del total se calcula sobre la suma de
 * bases de cada tarifa y se redondea una vez. Si quien llama manda los totales
 * que calculó la base de datos, se comparan centavo a centavo.
 */

import { generarClaveAcceso, partesClave, secuencial9, validarClaveAcceso } from './claveAcceso';
import {
  ErrorSri,
  centavos,
  d2,
  d6,
  deCentavos,
  el,
  escAtributo,
  escTexto,
  limpiarTexto,
  redondear,
  soloDigitos,
} from './comun';

// ---------------------------------------------------------------------------
// Tipos de entrada
// ---------------------------------------------------------------------------

/** Leyendas RIMPE que admite el XSD (patrón `CONTRIBUYENTE (NEGOCIO POPULAR - )?RÉGIMEN RIMPE`). */
export const LEYENDAS_RIMPE = [
  'CONTRIBUYENTE RÉGIMEN RIMPE',
  'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE',
] as const;

export interface Emisor {
  ruc: string;
  razonSocial: string;
  nombreComercial?: string | null;
  /** Dirección de la matriz. */
  dirMatriz: string;
  /** Dirección del establecimiento (si se omite se usa la de la matriz). */
  dirEstablecimiento?: string | null;
  obligadoContabilidad: boolean;
  /** Número de resolución, solo si es contribuyente especial. */
  contribuyenteEspecial?: string | null;
  /** Número de resolución, solo si es agente de retención. */
  agenteRetencion?: string | null;
  /**
   * Leyenda RIMPE (config.leyenda_regimen). Vacío = no se envía.
   * Acepta "RIMPE", "EMPRENDEDOR", "NEGOCIO POPULAR" o la leyenda exacta.
   */
  leyendaRimpe?: string | null;
}

export type TipoIdentificacion = '04' | '05' | '06' | '07';

export interface Comprador {
  /** 04 RUC, 05 cédula, 06 pasaporte, 07 consumidor final. */
  tipoIdentificacion: TipoIdentificacion;
  /** Para consumidor final se ignora y se usa 9999999999999. */
  identificacion?: string;
  /** Para consumidor final se ignora y se usa CONSUMIDOR FINAL. */
  razonSocial?: string;
  direccion?: string | null;
  email?: string | null;
  telefono?: string | null;
}

export interface Item {
  codigo: string;
  codigoAuxiliar?: string | null;
  descripcion: string;
  cantidad: number;
  /** Precio unitario SIN IVA (hasta 6 decimales). */
  precioUnitario: number;
  /** Descuento de la línea en dólares (no porcentaje), sin IVA. */
  descuento?: number;
  /** 0, 5, 12 (histórico), 15… */
  ivaPct: number;
  /** Opcional: base que calculó la base de datos (venta_items.total); se compara. */
  totalEsperado?: number;
}

export interface CampoAdicional {
  nombre: string;
  valor: string;
}

/** Totales que calculó la base de datos (ventas.*), para cruzar. Todos opcionales. */
export interface TotalesEsperados {
  subtotalIva?: number;
  subtotal0?: number;
  descuento?: number;
  iva?: number;
  total?: number;
}

export interface DatosComunes {
  ambiente: 1 | 2;
  emisor: Emisor;
  establecimiento: string;
  puntoEmision: string;
  secuencial: number | string | bigint;
  /** Fecha de emisión (Date → se toma la fecha de Ecuador). */
  fechaEmision: Date | string;
  /** Si ya se generó antes (reintento), pásela: debe coincidir con los demás datos. */
  claveAcceso?: string;
  codigoNumerico?: string;
  comprador: Comprador;
  items: Item[];
  infoAdicional?: CampoAdicional[];
  /** config.ruc_proveedor_sistema: si viene, va "RUC Proveedor" en infoAdicional (NAC-DGERCGC26-00000027). */
  rucProveedorSistema?: string | null;
  totalesEsperados?: TotalesEsperados;
}

// ---------------------------------------------------------------------------
// Tarifas de IVA (tabla 17 de la ficha técnica)
// ---------------------------------------------------------------------------

/** Porcentaje → código de porcentaje de IVA. */
const CODIGO_IVA: Record<string, string> = {
  '0': '0',
  '12': '2', // tarifa histórica (hasta 31/03/2024)
  '14': '3', // tarifa temporal 2016-2017
  '15': '4', // vigente desde 01/04/2024
  '5': '5', // tarifa reducida (materiales de construcción, etc.)
  '13': '10', // tarifa temporal (feriados / casos especiales)
  '8': '8', // tarifa diferenciada (turismo en feriados)
};

export function codigoPorcentajeIva(pct: number): string {
  const k = String(redondear(pct, 2)).replace(/\.0+$/, '');
  const c = CODIGO_IVA[k];
  if (c == null) {
    throw new ErrorSri(
      `Tarifa de IVA no soportada: ${pct}%. Valores válidos: ${Object.keys(CODIGO_IVA).join(', ')}.`
    );
  }
  return c;
}

export { TARIFA_POR_CODIGO } from './tarifas';

// ---------------------------------------------------------------------------
// Validaciones de identificación
// ---------------------------------------------------------------------------

/** Dígito verificador módulo 10 de la cédula ecuatoriana (y del RUC de persona natural). */
export function validarCedula(ced: string): boolean {
  if (!/^\d{10}$/.test(ced)) return false;
  const prov = +ced.slice(0, 2);
  if (!((prov >= 1 && prov <= 24) || prov === 30)) return false;
  if (+ced[2] >= 6) return false;
  let suma = 0;
  for (let i = 0; i < 9; i++) {
    let v = +ced[i] * (i % 2 === 0 ? 2 : 1);
    if (v > 9) v -= 9;
    suma += v;
  }
  const dv = (10 - (suma % 10)) % 10;
  return dv === +ced[9];
}

export const CONSUMIDOR_FINAL_ID = '9999999999999';
export const CONSUMIDOR_FINAL_NOMBRE = 'CONSUMIDOR FINAL';
/** Tope de una factura a consumidor final (USD). */
export const TOPE_CONSUMIDOR_FINAL = 50;

export interface CompradorNormalizado {
  tipo: TipoIdentificacion;
  identificacion: string;
  razonSocial: string;
  direccion: string;
  email: string;
  telefono: string;
}

export function normalizarComprador(c: Comprador): CompradorNormalizado {
  if (!c) throw new ErrorSri('Faltan los datos del comprador');
  const tipo = c.tipoIdentificacion;
  const direccion = limpiarTexto(c.direccion, 300);
  const email = limpiarTexto(c.email, 300);
  const telefono = limpiarTexto(c.telefono, 300);
  if (tipo === '07') {
    return { tipo, identificacion: CONSUMIDOR_FINAL_ID, razonSocial: CONSUMIDOR_FINAL_NOMBRE, direccion, email, telefono };
  }
  const razonSocial = limpiarTexto(c.razonSocial, 300);
  if (!razonSocial) throw new ErrorSri('Falta el nombre o razón social del comprador');
  let id = String(c.identificacion ?? '').trim();
  if (tipo === '04') {
    id = soloDigitos(id);
    if (!/^\d{13}$/.test(id) || !id.endsWith('001')) {
      throw new ErrorSri(`El RUC del comprador "${c.identificacion}" no es válido: deben ser 13 dígitos terminados en 001`);
    }
  } else if (tipo === '05') {
    id = soloDigitos(id);
    if (!validarCedula(id)) {
      throw new ErrorSri(`La cédula del comprador "${c.identificacion}" no es válida (revise los 10 dígitos)`);
    }
  } else if (tipo === '06') {
    id = id.replace(/[^0-9A-Za-z]/g, '');
    if (!id || id.length > 20) throw new ErrorSri('El pasaporte del comprador debe tener entre 1 y 20 letras o números');
  } else {
    throw new ErrorSri(`Tipo de identificación del comprador inválido: "${String(tipo)}" (04, 05, 06 o 07)`);
  }
  if (id === CONSUMIDOR_FINAL_ID) throw new ErrorSri('9999999999999 solo se usa con tipo 07 (consumidor final)');
  return { tipo, identificacion: id, razonSocial, direccion, email, telefono };
}

// ---------------------------------------------------------------------------
// Líneas y totales
// ---------------------------------------------------------------------------

export interface LineaCalculada {
  codigo: string;
  codigoAuxiliar: string;
  descripcion: string;
  cantidad: number;
  precioUnitario: number;
  descuentoC: number; // centavos
  baseC: number; // centavos, precioTotalSinImpuesto
  ivaPct: number;
  codigoPorcentaje: string;
  ivaC: number; // centavos, IVA de la línea
}

export interface GrupoIva {
  codigoPorcentaje: string;
  tarifa: number;
  baseC: number;
  ivaC: number;
}

export interface Calculo {
  lineas: LineaCalculada[];
  grupos: GrupoIva[]; // ordenados por código de porcentaje
  totalSinImpuestosC: number;
  totalDescuentoC: number;
  totalIvaC: number;
  importeTotalC: number;
  subtotalIvaC: number; // bases con tarifa > 0
  subtotal0C: number;
}

export function calcularLineas(items: Item[]): Calculo {
  if (!Array.isArray(items) || items.length === 0) throw new ErrorSri('El comprobante no tiene líneas');
  const lineas: LineaCalculada[] = items.map((it, i) => {
    const n = i + 1;
    const codigo = limpiarTexto(it.codigo, 25);
    if (!codigo) throw new ErrorSri(`Línea ${n}: falta el código del producto`);
    const descripcion = limpiarTexto(it.descripcion, 300);
    if (!descripcion) throw new ErrorSri(`Línea ${n}: falta la descripción`);
    const cantidad = redondear(Number(it.cantidad), 6);
    if (!(cantidad > 0)) throw new ErrorSri(`Línea ${n} (${codigo}): la cantidad debe ser mayor que cero`);
    const precio = redondear(Number(it.precioUnitario), 6);
    if (!(precio >= 0)) throw new ErrorSri(`Línea ${n} (${codigo}): el precio no puede ser negativo`);
    const descuentoC = centavos(Number(it.descuento ?? 0));
    if (descuentoC < 0) throw new ErrorSri(`Línea ${n} (${codigo}): el descuento no puede ser negativo`);
    // cantidad × precio en exacto y redondeado a centavos, luego menos descuento.
    const brutoC = centavos(cantidad * precio);
    const baseC = brutoC - descuentoC;
    if (baseC < 0) throw new ErrorSri(`Línea ${n} (${codigo}): el descuento ($${d2(deCentavos(descuentoC))}) es mayor que el valor de la línea`);
    const codigoPorcentaje = codigoPorcentajeIva(Number(it.ivaPct));
    const ivaPct = Number(it.ivaPct);
    const ivaC = centavos((baseC * ivaPct) / 10000);
    if (it.totalEsperado != null && centavos(it.totalEsperado) !== baseC) {
      throw new ErrorSri(
        `Línea ${n} (${codigo}): el total guardado ($${d2(it.totalEsperado)}) no coincide con ` +
          `cantidad × precio − descuento ($${d2(deCentavos(baseC))})`
      );
    }
    return {
      codigo,
      codigoAuxiliar: limpiarTexto(it.codigoAuxiliar, 25),
      descripcion,
      cantidad,
      precioUnitario: precio,
      descuentoC,
      baseC,
      ivaPct,
      codigoPorcentaje,
      ivaC,
    };
  });

  const porCodigo = new Map<string, GrupoIva>();
  for (const l of lineas) {
    const g = porCodigo.get(l.codigoPorcentaje) ?? { codigoPorcentaje: l.codigoPorcentaje, tarifa: l.ivaPct, baseC: 0, ivaC: 0 };
    g.baseC += l.baseC;
    porCodigo.set(l.codigoPorcentaje, g);
  }
  const grupos = [...porCodigo.values()].sort((a, b) => +a.codigoPorcentaje - +b.codigoPorcentaje);
  for (const g of grupos) g.ivaC = centavos((g.baseC * g.tarifa) / 10000);

  const totalSinImpuestosC = lineas.reduce((s, l) => s + l.baseC, 0);
  const totalDescuentoC = lineas.reduce((s, l) => s + l.descuentoC, 0);
  const totalIvaC = grupos.reduce((s, g) => s + g.ivaC, 0);
  const subtotalIvaC = grupos.filter((g) => g.tarifa > 0).reduce((s, g) => s + g.baseC, 0);
  return {
    lineas,
    grupos,
    totalSinImpuestosC,
    totalDescuentoC,
    totalIvaC,
    importeTotalC: totalSinImpuestosC + totalIvaC,
    subtotalIvaC,
    subtotal0C: totalSinImpuestosC - subtotalIvaC,
  };
}

/**
 * Cruza lo calculado con los totales guardados. La base de datos es la que
 * manda (ESPEC §0), así que una diferencia de un centavo es un error: el XML
 * no puede decir otra cosa que la venta.
 */
export function cruzarTotales(c: Calculo, esp: TotalesEsperados | undefined): void {
  if (!esp) return;
  const dif: string[] = [];
  const cmp = (nombre: string, esperado: number | undefined, calculadoC: number) => {
    if (esperado == null) return;
    if (centavos(esperado) !== calculadoC) {
      dif.push(`${nombre}: guardado $${d2(esperado)}, calculado $${d2(deCentavos(calculadoC))}`);
    }
  };
  cmp('subtotal con IVA', esp.subtotalIva, c.subtotalIvaC);
  cmp('subtotal 0%', esp.subtotal0, c.subtotal0C);
  cmp('descuento', esp.descuento, c.totalDescuentoC);
  cmp('IVA', esp.iva, c.totalIvaC);
  cmp('total', esp.total, c.importeTotalC);
  if (dif.length) {
    throw new ErrorSri(`Los totales de la venta no cuadran con sus líneas. ${dif.join('; ')}.`);
  }
}

// ---------------------------------------------------------------------------
// Bloques XML
// ---------------------------------------------------------------------------

export function leyendaRimpe(v: string | null | undefined): string {
  const s = limpiarTexto(v).toUpperCase();
  if (!s) return '';
  if (s === 'NEGOCIO POPULAR' || s.includes('NEGOCIO POPULAR')) return LEYENDAS_RIMPE[1];
  if (s === 'RIMPE' || s === 'EMPRENDEDOR' || s.includes('RIMPE') || s.includes('EMPRENDEDOR')) return LEYENDAS_RIMPE[0];
  throw new ErrorSri(
    `Leyenda de régimen no reconocida: "${v}". Use "${LEYENDAS_RIMPE[0]}" o "${LEYENDAS_RIMPE[1]}", o déjela vacía.`
  );
}

export interface Cabecera {
  claveAcceso: string;
  estab: string;
  ptoEmi: string;
  secuencial: string;
  ambiente: '1' | '2';
}

/** Valida emisor/serie y produce (o confirma) la clave de acceso. */
export function prepararCabecera(d: DatosComunes, codDoc: string): Cabecera {
  const e = d.emisor;
  if (!e) throw new ErrorSri('Faltan los datos del emisor');
  if (!/^\d{10}001$/.test(String(e.ruc ?? ''))) throw new ErrorSri(`RUC del emisor inválido: "${e.ruc}"`);
  if (!limpiarTexto(e.razonSocial)) throw new ErrorSri('Falta la razón social del emisor');
  if (!limpiarTexto(e.dirMatriz)) throw new ErrorSri('Falta la dirección de la matriz del emisor');
  const ambiente = String(d.ambiente) as '1' | '2';
  if (ambiente !== '1' && ambiente !== '2') throw new ErrorSri(`Ambiente inválido: "${d.ambiente}"`);
  const secuencial = secuencial9(d.secuencial);
  const generada = generarClaveAcceso({
    fecha: d.fechaEmision,
    tipoComprobante: codDoc,
    ruc: e.ruc,
    ambiente,
    establecimiento: d.establecimiento,
    puntoEmision: d.puntoEmision,
    secuencial,
    codigoNumerico: d.codigoNumerico ?? (d.claveAcceso ? partesClave(d.claveAcceso)?.codigoNumerico : undefined),
  });
  if (d.claveAcceso && d.claveAcceso !== generada) {
    if (!validarClaveAcceso(d.claveAcceso)) throw new ErrorSri(`La clave de acceso guardada no es válida: ${d.claveAcceso}`);
    throw new ErrorSri(
      'La clave de acceso guardada no corresponde a los datos del comprobante (fecha, RUC, ambiente, serie o secuencial cambiaron).'
    );
  }
  return { claveAcceso: generada, estab: d.establecimiento, ptoEmi: d.puntoEmision, secuencial, ambiente };
}

export function xmlInfoTributaria(d: DatosComunes, cab: Cabecera, codDoc: string): string {
  const e = d.emisor;
  const nombreComercial = limpiarTexto(e.nombreComercial, 300);
  const agente = limpiarTexto(e.agenteRetencion);
  if (agente && !/^\d{1,8}$/.test(agente)) throw new ErrorSri(`Resolución de agente de retención inválida: "${agente}"`);
  const rimpe = leyendaRimpe(e.leyendaRimpe);
  return (
    '<infoTributaria>' +
    el('ambiente', cab.ambiente) +
    el('tipoEmision', '1') +
    el('razonSocial', limpiarTexto(e.razonSocial, 300)) +
    (nombreComercial ? el('nombreComercial', nombreComercial) : '') +
    el('ruc', e.ruc) +
    el('claveAcceso', cab.claveAcceso) +
    el('codDoc', codDoc) +
    el('estab', cab.estab) +
    el('ptoEmi', cab.ptoEmi) +
    el('secuencial', cab.secuencial) +
    el('dirMatriz', limpiarTexto(e.dirMatriz, 300)) +
    (agente ? el('agenteRetencion', agente) : '') +
    (rimpe ? el('contribuyenteRimpe', rimpe) : '') +
    '</infoTributaria>'
  );
}

export function contribuyenteEspecial(e: Emisor): string {
  const v = limpiarTexto(e.contribuyenteEspecial);
  if (!v) return '';
  if (!/^[A-Za-z0-9]{3,13}$/.test(v)) throw new ErrorSri(`Resolución de contribuyente especial inválida: "${v}"`);
  return v;
}

/**
 * infoAdicional: Email, Teléfono, Dirección (si no fue a direccionComprador),
 * los campos extra y "RUC Proveedor". Sin valores vacíos (el XSD exige al menos
 * 1 carácter) y máximo 15 campos.
 */
export function xmlInfoAdicional(d: DatosComunes, comp: CompradorNormalizado): string {
  const campos: CampoAdicional[] = [];
  if (comp.email) campos.push({ nombre: 'Email', valor: comp.email });
  if (comp.telefono) campos.push({ nombre: 'Teléfono', valor: comp.telefono });
  for (const c of d.infoAdicional ?? []) campos.push(c);
  const rucProv = soloDigitos(d.rucProveedorSistema);
  if (d.rucProveedorSistema != null && String(d.rucProveedorSistema).trim() !== '') {
    if (!/^\d{10}001$/.test(rucProv)) {
      throw new ErrorSri(`El "RUC Proveedor" configurado no es un RUC válido: "${d.rucProveedorSistema}"`);
    }
    campos.push({ nombre: 'RUC Proveedor', valor: rucProv });
  }
  const limpios = campos
    .map((c) => ({ nombre: limpiarTexto(c.nombre, 300), valor: limpiarTexto(c.valor, 300) }))
    .filter((c) => c.nombre && c.valor);
  if (limpios.length === 0) return '';
  if (limpios.length > 15) throw new ErrorSri('Hay más de 15 campos de información adicional (máximo del SRI)');
  return (
    '<infoAdicional>' +
    limpios.map((c) => `<campoAdicional nombre="${escAtributo(c.nombre)}">${escTexto(c.valor)}</campoAdicional>`).join('') +
    '</infoAdicional>'
  );
}

export { d2, d6, deCentavos };
