// SRI falso para las pruebas E2E: SOAP de recepción y autorización con respuestas controlables.
//   const { sri, urlsFalsas, reiniciarSri, cerrar } = await iniciarSriFalso();
//   reiniciarSri('autorizar' | 'devuelta' | 'noautorizado' | 'enproceso' | 'consulta' | 'desconocido' | 'caido')
import http from 'node:http';

export const PUERTO_SRI_FALSO = Number(process.env.SRI_FALSO_PUERTO || 3199);

export async function iniciarSriFalso(puerto = PUERTO_SRI_FALSO) {
  const sri = { modo: process.env.SRI_FALSO_MODO || 'caido', recepciones: 0, autorizaciones: 0, xmls: [], demoraMs: 0, ultimoXml: '' };
  const srv = http.createServer((req, res) => {
    if (sri.modo === 'caido') { req.socket.destroy(); return; }   // como si el SRI no respondiera
    const partes = []; req.on('data', (d) => partes.push(d));
    req.on('end', async () => {
      const cuerpo = Buffer.concat(partes).toString('utf8');
      const sobre = (c) => `<?xml version="1.0"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>${c}</soap:Body></soap:Envelope>`;
      res.setHeader('content-type', 'text/xml');
      if (cuerpo.includes('validarComprobante')) {
        sri.recepciones++;
        const b64 = cuerpo.match(/<xml>([^<]+)<\/xml>/)?.[1] ?? '';
        sri.ultimoXml = Buffer.from(b64, 'base64').toString('utf8');
        sri.xmls.push(sri.ultimoXml);
        if (sri.modo === 'devuelta') {
          return res.end(sobre('<ns2:validarComprobanteResponse><RespuestaRecepcionComprobante><estado>DEVUELTA</estado><comprobantes><comprobante><claveAcceso>x</claveAcceso><mensajes><mensaje><identificador>35</identificador><mensaje>ERROR EN LA ESTRUCTURA DEL COMPROBANTE</mensaje><informacionAdicional>campo raro</informacionAdicional><tipo>ERROR</tipo></mensaje></mensajes></comprobante></comprobantes></RespuestaRecepcionComprobante></ns2:validarComprobanteResponse>'));
        }
        return res.end(sobre('<ns2:validarComprobanteResponse><RespuestaRecepcionComprobante><estado>RECIBIDA</estado><comprobantes/></RespuestaRecepcionComprobante></ns2:validarComprobanteResponse>'));
      }
      sri.autorizaciones++;
      if (sri.demoraMs) await new Promise((r) => setTimeout(r, sri.demoraMs));
      const clave = cuerpo.match(/<claveAccesoComprobante>(\d+)</)?.[1] ?? '';
      const comp = sri.ultimoXml || '<factura id="comprobante" version="1.1.0"><infoTributaria/></factura>';
      if (sri.modo === 'desconocido') {
        return res.end(sobre(`<ns2:autorizacionComprobanteResponse><RespuestaAutorizacionComprobante><claveAccesoConsultada>${clave}</claveAccesoConsultada><numeroComprobantes>0</numeroComprobantes><autorizaciones/></RespuestaAutorizacionComprobante></ns2:autorizacionComprobanteResponse>`));
      }
      let aut;
      if (sri.modo === 'enproceso') aut = '<estado>EN PROCESO</estado><mensajes/>';
      else if (sri.modo === 'noautorizado') aut = '<estado>NO AUTORIZADO</estado><mensajes><mensaje><identificador>39</identificador><mensaje>FIRMA INVALIDA</mensaje><informacionAdicional>prueba</informacionAdicional><tipo>ERROR</tipo></mensaje></mensajes>';
      else aut = `<estado>AUTORIZADO</estado><numeroAutorizacion>${clave}</numeroAutorizacion><fechaAutorizacion>2026-11-14T10:00:00-05:00</fechaAutorizacion><ambiente>PRUEBAS</ambiente><comprobante><![CDATA[${sri.modo === 'consulta' ? '<factura id="comprobante" version="1.1.0"><infoTributaria/></factura>' : comp}]]></comprobante><mensajes/>`;
      return res.end(sobre(`<ns2:autorizacionComprobanteResponse><RespuestaAutorizacionComprobante><claveAccesoConsultada>${clave}</claveAccesoConsultada><numeroComprobantes>1</numeroComprobantes><autorizaciones><autorizacion>${aut}</autorizacion></autorizaciones></RespuestaAutorizacionComprobante></ns2:autorizacionComprobanteResponse>`));
    });
  });
  await new Promise((r, x) => { srv.once('error', x); srv.listen(puerto, '127.0.0.1', r); });
  const urlsFalsas = { recepcion: `http://127.0.0.1:${puerto}/recepcion`, autorizacion: `http://127.0.0.1:${puerto}/autorizacion` };
  const reiniciarSri = (modo) => Object.assign(sri, { modo, recepciones: 0, autorizaciones: 0, xmls: [], demoraMs: 0, ultimoXml: '' });
  return { sri, urlsFalsas, reiniciarSri, cerrar: () => new Promise((r) => srv.close(() => r())) };
}
