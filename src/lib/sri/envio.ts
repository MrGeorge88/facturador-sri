/**
 * Clientes SOAP del SRI (esquema offline): recepción y autorización.
 * Portado de facturador/src/lib/sri/sriClient.ts, que está probado contra el
 * servicio real de autorización. Se mantiene su taxonomía de errores:
 *
 *   ERROR_RED     no llegó una respuesta útil: timeout, fetch caído, HTTP != 200,
 *                 cuerpo vacío o SOAP Fault (el SRI diciendo "ahora no"). Se
 *                 arregla solo: reintentar más tarde.
 *   ERROR_PARSEO  llegó un 200 con cuerpo y NO lo supimos leer. Reintentar no
 *                 lo cambia: hay que mirar el mensaje y arreglar el parser.
 *
 * Y se suma lo de la emisión:
 *   - Recepción responde RECIBIDA o DEVUELTA (con mensajes de error).
 *   - DEVUELTA con error 43 "CLAVE ACCESO REGISTRADA" = ya lo habíamos
 *     mandado antes (reintento tras un corte): NO es un error, se pasa a
 *     consultar la autorización. Esto hace a `emitir` idempotente.
 *   - Recién recibido, autorización puede devolver EN PROCESO o "0
 *     comprobantes" un rato: ambos se tratan como EN_PROCESO.
 */

import { XMLParser } from 'fast-xml-parser';
import { validarClaveAcceso } from './claveAcceso';
import { ENTIDADES_SRI } from './comun';

/**
 * Límites de expansión de entidades (del facturador): el SRI devuelve el
 * comprobante ESCAPADO dentro de <comprobante> y fast-xml-parser 4.5.7 corta a
 * las 1000 entidades contando también &lt; &gt; &amp;. Un tope alto pero finito.
 */
export { ENTIDADES_SRI };

const parser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  trimValues: true,
  removeNSPrefix: true,
  processEntities: ENTIDADES_SRI as any,
});

export type Ambiente = 1 | 2 | '1' | '2';

const BASE = {
  '1': 'https://celcer.sri.gob.ec/comprobantes-electronicos-ws',
  '2': 'https://cel.sri.gob.ec/comprobantes-electronicos-ws',
} as const;

export function urlRecepcion(ambiente: Ambiente): string {
  return `${BASE[String(ambiente) as '1' | '2'] ?? BASE['1']}/RecepcionComprobantesOffline`;
}
export function urlAutorizacion(ambiente: Ambiente): string {
  return `${BASE[String(ambiente) as '1' | '2'] ?? BASE['1']}/AutorizacionComprobantesOffline`;
}

// ---------------------------------------------------------------------------
// Mensajes del SRI
// ---------------------------------------------------------------------------

/**
 * Identificadores frecuentes del SRI → explicación corta para la dueña.
 * Tomados del catálogo de errores de la ficha técnica (esquema offline). Los
 * marcados con * se han visto en la práctica; el resto es del catálogo y
 * conviene confirmarlo cuando aparezca por primera vez.
 */
export const ERRORES_SRI: Record<string, string> = {
  '2': 'El RUC del emisor no está activo en el SRI.',
  '10': 'El establecimiento del emisor está clausurado.',
  '26': 'El archivo es demasiado grande para el SRI.',
  '27': 'Este RUC no está autorizado para emitir este tipo de comprobante.',
  '28': 'Falta aceptar el acuerdo de medios electrónicos en el portal del SRI.',
  '35': 'El XML no cumple la estructura del SRI (* revise datos raros: caracteres, decimales, campos vacíos).',
  '36': 'La versión del esquema del comprobante ya no es aceptada.',
  '37': 'El RUC no tiene autorización para emitir comprobantes electrónicos.',
  '39': 'La firma electrónica es inválida (* certificado equivocado, dañado o la firma no coincide con el XML).',
  '40': 'El certificado de firma tiene un problema (vencido, revocado o no reconocido).',
  '43': 'Este comprobante ya había sido enviado (clave de acceso registrada). Se consulta su autorización.',
  '45': 'Ese número de secuencial ya se usó con OTRA clave de acceso. No reintente con otro código: revise la numeración.',
  '46': 'El RUC del emisor no existe.',
  '47': 'El tipo de comprobante no existe.',
  '48': 'El esquema XSD indicado no existe (versión del comprobante).',
  '49': 'El envío llegó vacío al SRI.',
  '50': 'Error interno del SRI. Intente más tarde.',
  '52': 'Los totales o cálculos del comprobante no cuadran según el SRI.',
  '56': 'El establecimiento está cerrado en el RUC.',
  '57': 'La autorización de emisión está suspendida.',
  '58': 'La clave de acceso tiene un error de estructura.',
  '63': 'El RUC del emisor está clausurado.',
  '65': 'La fecha de emisión está fuera de plazo (* el SRI no acepta comprobantes muy atrasados).',
  '67': 'Una fecha del comprobante es inválida.',
  '70': 'La clave de acceso está en procesamiento en el SRI. Consulte en unos minutos.',
};

export interface MensajeSri {
  identificador: string;
  mensaje: string;
  informacionAdicional: string;
  tipo: string; // ERROR | ADVERTENCIA | INFORMATIVO
  /** Explicación en español sencillo (si el identificador es conocido). */
  explicacion: string;
}

const str = (v: unknown): string => (v == null ? '' : String(v).trim());
const arr = <T>(v: T | T[] | undefined | null): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);

function deepFind(obj: any, key: string): any {
  if (obj == null || typeof obj !== 'object') return null;
  if (key in obj) return obj[key];
  for (const k of Object.keys(obj)) {
    const f = deepFind(obj[k], key);
    if (f != null) return f;
  }
  return null;
}

function mensajesDe(nodo: any): MensajeSri[] {
  return arr(nodo?.mensaje)
    .map((m: any) => {
      const identificador = str(m?.identificador);
      return {
        identificador,
        mensaje: str(m?.mensaje),
        informacionAdicional: str(m?.informacionAdicional),
        tipo: str(m?.tipo),
        explicacion: ERRORES_SRI[identificador] ?? '',
      };
    })
    .filter((m) => m.identificador || m.mensaje);
}

/** Mensaje local (red, parseo) con la misma forma que los del SRI. */
function local(mensaje: string, tipo = 'ERROR'): MensajeSri {
  return { identificador: '', mensaje, informacionAdicional: '', tipo, explicacion: '' };
}

/** Una línea legible por mensaje, para guardar en ventas.sri_mensaje. */
export function textoMensajes(ms: MensajeSri[]): string {
  return ms
    .map((m) =>
      [m.identificador && `[${m.identificador}]`, m.mensaje, m.informacionAdicional, m.explicacion && `→ ${m.explicacion}`]
        .filter(Boolean)
        .join(' ')
    )
    .join(' | ');
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

export interface OpcionesRed {
  timeoutMs?: number;
  /** Para tests o para salir por otro proxy. Por defecto, el fetch global. */
  fetch?: Fetch;
}

type Http = { ok: true; cuerpo: string } | { ok: false; error: string };

async function postSoap(url: string, envelope: string, o: OpcionesRed): Promise<Http> {
  const f = o.fetch ?? (globalThis.fetch as unknown as Fetch);
  const controller = new AbortController();
  const timeoutMs = o.timeoutMs ?? 8000;
  const t = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await f(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: '' },
      body: envelope,
      signal: controller.signal,
    });
    const cuerpo = await resp.text();
    // El SRI devuelve los SOAP Fault con HTTP 500: se reportan como Fault (red), no como HTTP genérico.
    if (!resp.ok && !/Fault/.test(cuerpo)) return { ok: false, error: `HTTP ${resp.status} del SRI` };
    return { ok: true, cuerpo };
  } catch (e: any) {
    const aborto = e?.name === 'AbortError' || controller.signal.aborted;
    return { ok: false, error: aborto ? `timeout (${timeoutMs} ms) esperando al SRI` : `sin conexión con el SRI: ${String(e?.message ?? e)}` };
  } finally {
    clearTimeout(t);
  }
}

// ---------------------------------------------------------------------------
// Recepción
// ---------------------------------------------------------------------------

export type EstadoRecepcion = 'RECIBIDA' | 'DEVUELTA' | 'ERROR_RED' | 'ERROR_PARSEO';

export interface ResultadoRecepcion {
  estado: EstadoRecepcion;
  mensajes: MensajeSri[];
  /** true si DEVUELTA solo por "clave de acceso registrada" (43): ya estaba en el SRI. */
  yaRegistrada: boolean;
}

export function sobreRecepcion(xmlFirmado: string): string {
  const b64 = Buffer.from(xmlFirmado, 'utf8').toString('base64');
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ec="http://ec.gob.sri.ws.recepcion">' +
    '<soapenv:Header/><soapenv:Body><ec:validarComprobante>' +
    `<xml>${b64}</xml>` +
    '</ec:validarComprobante></soapenv:Body></soapenv:Envelope>'
  );
}

export function parsearRespuestaRecepcion(cuerpo: string): ResultadoRecepcion {
  if (!cuerpo || !cuerpo.trim()) return { estado: 'ERROR_RED', mensajes: [local('respuesta vacía del SRI')], yaRegistrada: false };
  let doc: any;
  try {
    doc = parser.parse(cuerpo);
  } catch (e: any) {
    return { estado: 'ERROR_PARSEO', mensajes: [local(`respuesta SOAP ilegible: ${String(e?.message ?? e)}`)], yaRegistrada: false };
  }
  const resp = deepFind(doc, 'RespuestaRecepcionComprobante');
  if (!resp) {
    const fault = deepFind(doc, 'Fault');
    if (fault) return { estado: 'ERROR_RED', mensajes: [local(`SOAP Fault: ${str(fault.faultstring ?? fault.Reason)}`)], yaRegistrada: false };
    return {
      estado: 'ERROR_PARSEO',
      mensajes: [local('la respuesta no trae RespuestaRecepcionComprobante: ' + cuerpo.replace(/\s+/g, ' ').slice(0, 200))],
      yaRegistrada: false,
    };
  }
  const estadoSri = str(resp.estado).toUpperCase();
  const mensajes = arr(resp.comprobantes?.comprobante).flatMap((c: any) => mensajesDe(c?.mensajes));
  if (estadoSri === 'RECIBIDA') return { estado: 'RECIBIDA', mensajes, yaRegistrada: false };
  if (estadoSri === 'DEVUELTA') {
    const errores = mensajes.filter((m) => m.tipo.toUpperCase() !== 'ADVERTENCIA' && m.tipo.toUpperCase() !== 'INFORMATIVO');
    const yaRegistrada = errores.length > 0 && errores.every((m) => m.identificador === '43' || /CLAVE ACCESO REGISTRADA/i.test(m.mensaje));
    return { estado: 'DEVUELTA', mensajes, yaRegistrada };
  }
  return { estado: 'ERROR_PARSEO', mensajes: [local(`estado de recepción desconocido: "${estadoSri}"`), ...mensajes], yaRegistrada: false };
}

/** Envía el comprobante firmado a recepción. Nunca lanza: los problemas de red vuelven como ERROR_RED. */
export async function enviarRecepcion(xmlFirmado: string, ambiente: Ambiente, o: OpcionesRed = {}): Promise<ResultadoRecepcion> {
  const r = await postSoap(urlRecepcion(ambiente), sobreRecepcion(xmlFirmado), o);
  if (!r.ok) return { estado: 'ERROR_RED', mensajes: [local(r.error)], yaRegistrada: false };
  return parsearRespuestaRecepcion(r.cuerpo);
}

// ---------------------------------------------------------------------------
// Autorización
// ---------------------------------------------------------------------------

export type EstadoAutorizacion = 'AUTORIZADO' | 'NO_AUTORIZADO' | 'EN_PROCESO' | 'ERROR_RED' | 'ERROR_PARSEO' | 'DESCONOCIDO';

export interface ResultadoAutorizacion {
  estado: EstadoAutorizacion;
  numeroAutorizacion: string | null;
  fechaAutorizacion: string | null;
  ambiente: string | null;
  mensajes: MensajeSri[];
  /** XML del comprobante autorizado (lo que va en <comprobante>). */
  comprobanteXml: string | null;
  /** Estado crudo del SRI (para bitácora). */
  estadoSri: string | null;
}

export function sobreAutorizacion(clave: string): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ec="http://ec.gob.sri.ws.autorizacion">' +
    '<soapenv:Header/><soapenv:Body><ec:autorizacionComprobante>' +
    `<claveAccesoComprobante>${clave}</claveAccesoComprobante>` +
    '</ec:autorizacionComprobante></soapenv:Body></soapenv:Envelope>'
  );
}

function normalizarEstado(e: string): EstadoAutorizacion {
  const s = e.toUpperCase();
  if (s.includes('NO AUTORIZADO') || s.includes('NO_AUTORIZADO') || s === 'RECHAZADA') return 'NO_AUTORIZADO';
  if (s.includes('AUTORIZADO')) return 'AUTORIZADO';
  if (s.includes('PROCESO') || s === 'PPR') return 'EN_PROCESO';
  return 'DESCONOCIDO';
}

const vacio = (estado: EstadoAutorizacion, mensajes: MensajeSri[] = []): ResultadoAutorizacion => ({
  estado,
  numeroAutorizacion: null,
  fechaAutorizacion: null,
  ambiente: null,
  mensajes,
  comprobanteXml: null,
  estadoSri: null,
});

export function parsearRespuestaAutorizacion(cuerpo: string): ResultadoAutorizacion {
  if (!cuerpo || !cuerpo.trim()) return vacio('ERROR_RED', [local('respuesta vacía del SRI')]);
  let doc: any;
  try {
    doc = parser.parse(cuerpo);
  } catch (e: any) {
    return vacio('ERROR_PARSEO', [local(`respuesta SOAP ilegible: ${String(e?.message ?? e)}`)]);
  }
  const resp = deepFind(doc, 'RespuestaAutorizacionComprobante');
  if (!resp) {
    const fault = deepFind(doc, 'Fault');
    if (fault) return vacio('ERROR_RED', [local(`SOAP Fault: ${str(fault.faultstring ?? fault.Reason)}`)]);
    return vacio('ERROR_PARSEO', [local('la respuesta no trae RespuestaAutorizacionComprobante: ' + cuerpo.replace(/\s+/g, ' ').slice(0, 200))]);
  }
  const lista = arr(resp.autorizaciones?.autorizacion);
  if (lista.length === 0) {
    // "numeroComprobantes 0": el SRI aún no lo tiene listo (o lo está limitando).
    return vacio('DESCONOCIDO', [local(`el SRI no devolvió autorizaciones (numeroComprobantes=${str(resp.numeroComprobantes) || '0'})`, 'INFORMATIVO')]);
  }
  // Si hay varias (reenvíos), manda la AUTORIZADO.
  const aut = lista.find((a: any) => normalizarEstado(str(a?.estado)) === 'AUTORIZADO') ?? lista[0];
  const estadoSri = str(aut.estado);
  const res: ResultadoAutorizacion = {
    estado: normalizarEstado(estadoSri),
    estadoSri,
    numeroAutorizacion: str(aut.numeroAutorizacion) || null,
    fechaAutorizacion: str(aut.fechaAutorizacion) || null,
    ambiente: str(aut.ambiente) || null,
    mensajes: mensajesDe(aut.mensajes),
    comprobanteXml: null,
  };
  if (res.estado === 'AUTORIZADO') {
    const xml = str(aut.comprobante);
    if (!xml || !/<(factura|notaCredito|notaDebito|comprobanteRetencion|liquidacionCompra|guiaRemision)[\s>]/.test(xml)) {
      res.estado = 'ERROR_PARSEO';
      res.mensajes.push(local('AUTORIZADO sin un <comprobante> legible'));
    } else {
      res.comprobanteXml = xml;
    }
  }
  return res;
}

/** Consulta la autorización por clave. El ambiente se deduce de la clave si no se indica. Nunca lanza. */
export async function consultarAutorizacion(clave: string, ambiente?: Ambiente, o: OpcionesRed = {}): Promise<ResultadoAutorizacion> {
  if (!validarClaveAcceso(clave)) return vacio('ERROR_PARSEO', [local(`clave de acceso inválida: ${clave}`)]);
  const amb = ambiente ?? (clave.charAt(23) as '1' | '2');
  const r = await postSoap(urlAutorizacion(amb), sobreAutorizacion(clave), o);
  if (!r.ok) return vacio('ERROR_RED', [local(r.error)]);
  return parsearRespuestaAutorizacion(r.cuerpo);
}

/**
 * Arma el XML "autorizado" como lo descarga el portal del SRI (lo que se
 * guarda en venta_xml.xml_autorizado y se manda al cliente).
 */
export function xmlAutorizado(a: ResultadoAutorizacion): string | null {
  if (a.estado !== 'AUTORIZADO' || !a.comprobanteXml) return null;
  const cdata = a.comprobanteXml.replace(/]]>/g, ']]]]><![CDATA[>');
  const esc = (s: string | null) => (s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<autorizacion>' +
    `<estado>AUTORIZADO</estado>` +
    `<numeroAutorizacion>${esc(a.numeroAutorizacion)}</numeroAutorizacion>` +
    `<fechaAutorizacion>${esc(a.fechaAutorizacion)}</fechaAutorizacion>` +
    `<ambiente>${esc(a.ambiente)}</ambiente>` +
    `<comprobante><![CDATA[${cdata}]]></comprobante>` +
    '</autorizacion>'
  );
}

// ---------------------------------------------------------------------------
// Emisión completa
// ---------------------------------------------------------------------------

export type EstadoEmision = 'AUTORIZADO' | 'NO_AUTORIZADO' | 'DEVUELTA' | 'EN_PROCESO' | 'ERROR_RED' | 'ERROR_PARSEO';

export interface ResultadoEmision {
  estado: EstadoEmision;
  claveAcceso: string;
  numeroAutorizacion: string | null;
  fechaAutorizacion: string | null;
  mensajes: MensajeSri[];
  /** XML autorizado (envoltorio <autorizacion>), solo si AUTORIZADO. */
  xmlAutorizado: string | null;
  /** Bitácora corta de lo que pasó (para depurar). */
  pasos: string[];
}

export interface OpcionesEmision extends OpcionesRed {
  /** Consultas de autorización máximas (por defecto 4). */
  intentos?: number;
  /** Espera antes de cada consulta, en ms (por defecto [700, 1200, 1800, 2300] ≈ 6 s). */
  esperasMs?: number[];
  /** Tiempo total máximo de la emisión (por defecto 8500 ms, dentro de los 10 s de Vercel Hobby). */
  presupuestoMs?: number;
  /** Para tests: reemplaza setTimeout. */
  dormir?: (ms: number) => Promise<void>;
  /** Para tests: reloj. */
  ahora?: () => number;
}

/**
 * Envía y espera la autorización.
 *
 * Estados finales y qué hacer:
 *  AUTORIZADO     guardar numeroAutorizacion, fecha y xmlAutorizado. Listo.
 *  NO_AUTORIZADO  el SRI lo rechazó tras recibirlo (mensajes dicen por qué).
 *                 Corregir y emitir con OTRO secuencial.
 *  DEVUELTA       rechazado en recepción (estructura, firma, RUC…). No existe
 *                 en el SRI: se puede corregir y reenviar con la MISMA clave.
 *  EN_PROCESO     recibido pero aún sin respuesta: consultar luego (/api/sri/consultar).
 *  ERROR_RED      no se sabe si llegó: reintentar `emitir` con el MISMO XML
 *                 (si llegó, el SRI contesta 43 y pasamos a consultar).
 *  ERROR_PARSEO   respuesta que no entendemos: revisar `mensajes`.
 */
export async function emitir(
  xmlFirmado: string,
  clave: string,
  ambiente: Ambiente,
  o: OpcionesEmision = {}
): Promise<ResultadoEmision> {
  const ahora = o.ahora ?? (() => Date.now());
  const dormir = o.dormir ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const inicio = ahora();
  const presupuesto = o.presupuestoMs ?? 8500;
  const restante = () => presupuesto - (ahora() - inicio);
  const intentos = o.intentos ?? 4;
  const esperas = o.esperasMs ?? [700, 1200, 1800, 2300];
  const pasos: string[] = [];
  const base = { claveAcceso: clave, numeroAutorizacion: null, fechaAutorizacion: null, xmlAutorizado: null, pasos };
  const red = (maxMs: number): OpcionesRed => ({ fetch: o.fetch, timeoutMs: Math.max(500, Math.min(o.timeoutMs ?? 4000, maxMs)) });

  if (!validarClaveAcceso(clave)) {
    return { ...base, estado: 'ERROR_PARSEO', mensajes: [local(`clave de acceso inválida: ${clave}`)] };
  }

  // 1) Recepción
  const rec = await enviarRecepcion(xmlFirmado, ambiente, red(restante() - 1000));
  pasos.push(`recepcion:${rec.estado}${rec.yaRegistrada ? '(43)' : ''}`);
  if (rec.estado === 'DEVUELTA' && !rec.yaRegistrada) return { ...base, estado: 'DEVUELTA', mensajes: rec.mensajes };
  if (rec.estado === 'ERROR_PARSEO') return { ...base, estado: 'ERROR_PARSEO', mensajes: rec.mensajes };

  // 2) Autorización (también tras ERROR_RED: quizá sí llegó).
  const maxConsultas = rec.estado === 'ERROR_RED' ? 1 : intentos;
  let ultima: ResultadoAutorizacion | null = null;
  for (let k = 0; k < maxConsultas; k++) {
    const espera = esperas[Math.min(k, esperas.length - 1)] ?? 1000;
    if (rec.estado === 'ERROR_RED' && k === 0) {
      // sin espera: solo para saber si llegó en un intento anterior
    } else {
      if (restante() < espera + 700) break;
      await dormir(espera);
    }
    if (restante() < 600) break;
    ultima = await consultarAutorizacion(clave, ambiente, red(restante() - 100));
    pasos.push(`autorizacion:${ultima.estado}`);
    if (ultima.estado === 'AUTORIZADO') {
      return {
        ...base,
        estado: 'AUTORIZADO',
        numeroAutorizacion: ultima.numeroAutorizacion ?? clave,
        fechaAutorizacion: ultima.fechaAutorizacion,
        mensajes: ultima.mensajes,
        xmlAutorizado: xmlAutorizado(ultima),
      };
    }
    if (ultima.estado === 'NO_AUTORIZADO') return { ...base, estado: 'NO_AUTORIZADO', mensajes: ultima.mensajes };
    if (ultima.estado === 'ERROR_PARSEO') return { ...base, estado: 'ERROR_PARSEO', mensajes: ultima.mensajes };
    // EN_PROCESO, DESCONOCIDO (0 comprobantes) o ERROR_RED: seguir esperando.
  }

  if (rec.estado === 'ERROR_RED') {
    return { ...base, estado: 'ERROR_RED', mensajes: [...rec.mensajes, ...(ultima?.mensajes ?? [])] };
  }
  return {
    ...base,
    estado: 'EN_PROCESO',
    mensajes: [
      ...rec.mensajes.filter((m) => m.identificador !== '43'),
      ...(ultima?.mensajes ?? []),
      local('El SRI recibió el comprobante pero aún no lo autoriza. Se consultará de nuevo.', 'INFORMATIVO'),
    ],
  };
}
