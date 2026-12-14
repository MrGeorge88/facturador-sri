/**
 * Envío al SRI con fetch simulado: recepción, autorización y la máquina de
 * estados de `emitir`. Las respuestas imitan las reales del servicio offline
 * (mismos nombres de nodos y prefijos que devuelve el SRI).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  consultarAutorizacion,
  emitir,
  enviarRecepcion,
  textoMensajes,
  urlAutorizacion,
  urlRecepcion,
  type Fetch,
} from '../../src/lib/sri/envio';
import { parsearComprobanteXml } from '../../src/lib/sri/recibidos';
import { calcularFactura, construirFacturaXml } from '../../src/lib/sri';
import { facturaMixta } from './fixtures/sri/datos';

const XML = construirFacturaXml(facturaMixta());
const CLAVE = calcularFactura(facturaMixta()).claveAcceso;

const recibida = () =>
  `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>` +
  `<ns2:validarComprobanteResponse xmlns:ns2="http://ec.gob.sri.ws.recepcion"><RespuestaRecepcionComprobante>` +
  `<estado>RECIBIDA</estado><comprobantes/></RespuestaRecepcionComprobante></ns2:validarComprobanteResponse></soap:Body></soap:Envelope>`;

const devuelta = (id: string, msg: string, extra = '') =>
  `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>` +
  `<ns2:validarComprobanteResponse xmlns:ns2="http://ec.gob.sri.ws.recepcion"><RespuestaRecepcionComprobante>` +
  `<estado>DEVUELTA</estado><comprobantes><comprobante><claveAcceso>${CLAVE}</claveAcceso><mensajes><mensaje>` +
  `<identificador>${id}</identificador><mensaje>${msg}</mensaje>${extra}<tipo>ERROR</tipo>` +
  `</mensaje></mensajes></comprobante></comprobantes></RespuestaRecepcionComprobante></ns2:validarComprobanteResponse></soap:Body></soap:Envelope>`;

const autorizacion = (estado: string, cuerpo: string) =>
  `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>` +
  `<ns2:autorizacionComprobanteResponse xmlns:ns2="http://ec.gob.sri.ws.autorizacion"><RespuestaAutorizacionComprobante>` +
  `<claveAccesoConsultada>${CLAVE}</claveAccesoConsultada><numeroComprobantes>1</numeroComprobantes><autorizaciones><autorizacion>` +
  `<estado>${estado}</estado>${cuerpo}</autorizacion></autorizaciones></RespuestaAutorizacionComprobante>` +
  `</ns2:autorizacionComprobanteResponse></soap:Body></soap:Envelope>`;

const autorizado = () =>
  autorizacion(
    'AUTORIZADO',
    `<numeroAutorizacion>${CLAVE}</numeroAutorizacion><fechaAutorizacion>2026-11-14T15:04:05-05:00</fechaAutorizacion>` +
      `<ambiente>PRUEBAS</ambiente><comprobante><![CDATA[${XML}]]></comprobante><mensajes/>`
  );

const enProceso = () =>
  `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>` +
  `<ns2:autorizacionComprobanteResponse xmlns:ns2="http://ec.gob.sri.ws.autorizacion"><RespuestaAutorizacionComprobante>` +
  `<claveAccesoConsultada>${CLAVE}</claveAccesoConsultada><numeroComprobantes>0</numeroComprobantes><autorizaciones/>` +
  `</RespuestaAutorizacionComprobante></ns2:autorizacionComprobanteResponse></soap:Body></soap:Envelope>`;

const fault = (txt: string) =>
  `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><soap:Fault>` +
  `<faultcode>soap:Server</faultcode><faultstring>${txt}</faultstring></soap:Fault></soap:Body></soap:Envelope>`;

type Resp = { status?: number; body: string } | 'timeout' | 'caida';

/** fetch simulado: responde en orden por servicio y registra las llamadas. */
function simulado(rec: Resp[], aut: Resp[]) {
  const llamadas: { url: string; body: string }[] = [];
  const colas = { rec: [...rec], aut: [...aut] };
  const f: Fetch = async (url, init) => {
    llamadas.push({ url, body: init.body });
    const cola = url.includes('Recepcion') ? colas.rec : colas.aut;
    const r = cola.length > 1 ? cola.shift()! : cola[0];
    if (r === undefined) throw new Error('llamada no esperada: ' + url);
    if (r === 'caida') throw new TypeError('fetch failed');
    if (r === 'timeout') {
      return new Promise((_, rej) => {
        init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      });
    }
    return { ok: (r.status ?? 200) < 300, status: r.status ?? 200, text: async () => r.body };
  };
  return { f, llamadas };
}

/** Reloj virtual: dormir avanza el reloj sin esperar de verdad. */
function reloj() {
  let t = 0;
  return { ahora: () => t, dormir: async (ms: number) => void (t += ms) };
}

test('URLs de pruebas y producción', () => {
  assert.equal(urlRecepcion(1), 'https://celcer.sri.gob.ec/comprobantes-electronicos-ws/RecepcionComprobantesOffline');
  assert.equal(urlRecepcion('2'), 'https://cel.sri.gob.ec/comprobantes-electronicos-ws/RecepcionComprobantesOffline');
  assert.equal(urlAutorizacion(1), 'https://celcer.sri.gob.ec/comprobantes-electronicos-ws/AutorizacionComprobantesOffline');
  assert.equal(urlAutorizacion(2), 'https://cel.sri.gob.ec/comprobantes-electronicos-ws/AutorizacionComprobantesOffline');
});

test('recepción: manda validarComprobante con el XML en base64; RECIBIDA', async () => {
  const { f, llamadas } = simulado([{ body: recibida() }], []);
  const r = await enviarRecepcion(XML, 1, { fetch: f });
  assert.equal(r.estado, 'RECIBIDA');
  assert.match(llamadas[0].body, /<ec:validarComprobante><xml>[A-Za-z0-9+/=]+<\/xml><\/ec:validarComprobante>/);
  const b64 = llamadas[0].body.match(/<xml>([^<]+)<\/xml>/)![1];
  assert.equal(Buffer.from(b64, 'base64').toString('utf8'), XML);
});

test('recepción DEVUELTA: 43 se marca como ya registrada; 35 no, y trae explicación', async () => {
  const r43 = await enviarRecepcion(XML, 1, { fetch: simulado([{ body: devuelta('43', 'CLAVE ACCESO REGISTRADA') }], []).f });
  assert.equal(r43.estado, 'DEVUELTA');
  assert.equal(r43.yaRegistrada, true);
  const r35 = await enviarRecepcion(XML, 1, {
    fetch: simulado([{ body: devuelta('35', 'ARCHIVO NO CUMPLE ESTRUCTURA XML', '<informacionAdicional>cvc-complex-type.2.4.a</informacionAdicional>') }], []).f,
  });
  assert.equal(r35.yaRegistrada, false);
  assert.equal(r35.mensajes[0].identificador, '35');
  assert.equal(r35.mensajes[0].informacionAdicional, 'cvc-complex-type.2.4.a');
  assert.match(r35.mensajes[0].explicacion, /estructura/);
  assert.match(textoMensajes(r35.mensajes), /^\[35\] ARCHIVO NO CUMPLE ESTRUCTURA XML cvc-complex-type\.2\.4\.a → /);
});

test('autorización AUTORIZADO con el comprobante en CDATA', async () => {
  const r = await consultarAutorizacion(CLAVE, undefined, { fetch: simulado([], [{ body: autorizado() }]).f });
  assert.equal(r.estado, 'AUTORIZADO');
  assert.equal(r.numeroAutorizacion, CLAVE);
  assert.equal(r.fechaAutorizacion, '2026-11-14T15:04:05-05:00');
  assert.equal(r.comprobanteXml, XML);
  assert.equal(parsearComprobanteXml(r.comprobanteXml!).totales.total, 39.59);
});

test('autorización: ambiente sale de la clave; HTTP 500 sin Fault y Fault son ERROR_RED; basura es ERROR_PARSEO', async () => {
  const s = simulado([], [{ body: autorizado() }]);
  await consultarAutorizacion(CLAVE, undefined, { fetch: s.f });
  assert.match(s.llamadas[0].url, /celcer\.sri\.gob\.ec/); // clave con ambiente 1
  assert.equal((await consultarAutorizacion(CLAVE, 1, { fetch: simulado([], [{ status: 503, body: 'Service Unavailable' }]).f })).estado, 'ERROR_RED');
  const rf = await consultarAutorizacion(CLAVE, 1, { fetch: simulado([], [{ status: 500, body: fault('Servicio no disponible') }]).f });
  assert.equal(rf.estado, 'ERROR_RED');
  assert.match(rf.mensajes[0].mensaje, /SOAP Fault: Servicio no disponible/);
  assert.equal((await consultarAutorizacion(CLAVE, 1, { fetch: simulado([], [{ body: '<html><body>Mantenimiento</body></html>' }]).f })).estado, 'ERROR_PARSEO');
  assert.equal((await consultarAutorizacion('123', 1, { fetch: simulado([], []).f })).estado, 'ERROR_PARSEO');
});

test('emitir: RECIBIDA → EN PROCESO → AUTORIZADO, dentro del presupuesto', async () => {
  const s = simulado([{ body: recibida() }], [{ body: autorizacion('EN PROCESO', '<mensajes/>') }, { body: enProceso() }, { body: autorizado() }]);
  const rl = reloj();
  const r = await emitir(XML, CLAVE, 1, { fetch: s.f, ...rl });
  assert.equal(r.estado, 'AUTORIZADO');
  assert.deepEqual(r.pasos, ['recepcion:RECIBIDA', 'autorizacion:EN_PROCESO', 'autorizacion:DESCONOCIDO', 'autorizacion:AUTORIZADO']);
  assert.equal(r.numeroAutorizacion, CLAVE);
  assert.match(r.xmlAutorizado!, /^<\?xml[^>]*\?><autorizacion><estado>AUTORIZADO<\/estado>/);
  assert.equal(parsearComprobanteXml(r.xmlAutorizado!).autorizacion?.numero, CLAVE);
  assert.ok(rl.ahora() < 8500, `esperó ${rl.ahora()} ms`);
});

test('emitir: DEVUELTA con 43 (ya enviada antes) → consulta autorización (idempotente)', async () => {
  const s = simulado([{ body: devuelta('43', 'CLAVE ACCESO REGISTRADA') }], [{ body: autorizado() }]);
  const r = await emitir(XML, CLAVE, 1, { fetch: s.f, ...reloj() });
  assert.equal(r.estado, 'AUTORIZADO');
  assert.deepEqual(r.pasos, ['recepcion:DEVUELTA(43)', 'autorizacion:AUTORIZADO']);
});

test('emitir: DEVUELTA con otro error es final (no consulta autorización)', async () => {
  const s = simulado([{ body: devuelta('39', 'FIRMA INVALIDA') }], []);
  const r = await emitir(XML, CLAVE, 1, { fetch: s.f, ...reloj() });
  assert.equal(r.estado, 'DEVUELTA');
  assert.equal(s.llamadas.length, 1);
  assert.match(r.mensajes[0].explicacion, /firma electrónica es inválida/);
});

test('emitir: NO AUTORIZADO devuelve los mensajes del SRI', async () => {
  const s = simulado(
    [{ body: recibida() }],
    [
      {
        body: autorizacion(
          'NO AUTORIZADO',
          `<fechaAutorizacion>2026-11-14T15:04:05-05:00</fechaAutorizacion><ambiente>PRUEBAS</ambiente><mensajes><mensaje>` +
            `<identificador>65</identificador><mensaje>FECHA EMISION EXTEMPORANEA</mensaje><tipo>ERROR</tipo></mensaje></mensajes>`
        ),
      },
    ]
  );
  const r = await emitir(XML, CLAVE, 1, { fetch: s.f, ...reloj() });
  assert.equal(r.estado, 'NO_AUTORIZADO');
  assert.equal(r.mensajes[0].identificador, '65');
  assert.match(r.mensajes[0].explicacion, /fuera de plazo/);
});

test('emitir: sigue EN PROCESO tras 4 consultas → EN_PROCESO (para consultar luego)', async () => {
  const s = simulado([{ body: recibida() }], [{ body: enProceso() }]);
  const rl = reloj();
  const r = await emitir(XML, CLAVE, 1, { fetch: s.f, ...rl });
  assert.equal(r.estado, 'EN_PROCESO');
  assert.equal(s.llamadas.filter((l) => l.url.includes('Autorizacion')).length, 4);
  assert.ok(rl.ahora() <= 8500);
});

test('emitir: timeout de recepción → una consulta rápida; si no está, ERROR_RED (reintentar con el mismo XML)', async () => {
  const s = simulado(['timeout'], [{ body: enProceso() }]);
  const r = await emitir(XML, CLAVE, 1, { fetch: s.f, timeoutMs: 50, ...reloj() });
  assert.equal(r.estado, 'ERROR_RED');
  assert.match(r.mensajes[0].mensaje, /timeout/);
  assert.deepEqual(r.pasos, ['recepcion:ERROR_RED', 'autorizacion:DESCONOCIDO']);
});

test('emitir: recepción caída pero el comprobante sí había llegado → AUTORIZADO', async () => {
  const s = simulado(['caida'], [{ body: autorizado() }]);
  const r = await emitir(XML, CLAVE, 1, { fetch: s.f, ...reloj() });
  assert.equal(r.estado, 'AUTORIZADO');
});

test('emitir: SOAP Fault en recepción es ERROR_RED, no rechazo', async () => {
  const s = simulado([{ status: 500, body: fault('Error interno') }], [{ body: enProceso() }]);
  const r = await emitir(XML, CLAVE, 1, { fetch: s.f, ...reloj() });
  assert.equal(r.estado, 'ERROR_RED');
});

test('emitir con timeout real: no se pasa de ~presupuesto', async () => {
  const s = simulado([{ body: recibida() }], ['timeout']);
  const t0 = Date.now();
  const r = await emitir(XML, CLAVE, 1, { fetch: s.f, presupuestoMs: 1500, timeoutMs: 200, esperasMs: [50, 50, 50, 50] });
  const dur = Date.now() - t0;
  assert.equal(r.estado, 'EN_PROCESO');
  assert.ok(dur < 2000, `tardó ${dur} ms`);
});
