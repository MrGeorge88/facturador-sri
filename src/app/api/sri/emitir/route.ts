// Emisión de factura / nota de crédito al SRI. Propietario o cajero.
// Contrato (lo usan las pantallas de venta; no cambiar):
//   200 { ok, sri_estado: 'autorizada'|'enviada'|'pendiente'|'rechazada', clave_acceso?, numero_autorizacion?, mensaje? }
//   ok = true solo cuando quedó autorizada. 'enviada' = recibida, falta la autorización (consultar luego).
//   'pendiente' = no llegó al SRI (red, falta la firma, datos por corregir): reintentar es seguro.
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ErrorSri, calcularFactura, calcularNotaCredito, consultarAutorizacion, construirFacturaXml, construirNotaCreditoXml, emitir,
  firmarXml, formaPagoDeMetodo, textoMensajes, xmlAutorizado,
  type Ambiente, type DatosFactura, type DatosNotaCredito, type Comprador, type Item, type ResultadoEmision,
} from '@/lib/sri';
import type { Fetch } from '@/lib/sri/envio';
import { compararConAutorizado, mensajeOtroComprobante } from '@/lib/sri/coincide';
import { autenticar } from '@/lib/servidor/autenticar';
import { descifrar } from '@/lib/servidor/cifrado';
import { error, json, leerJson, mensajeSeguro } from '@/lib/servidor/http';
import { fetchConUrls, urlsDePrueba } from '@/lib/servidor/sriRed';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 10;

type Estado = 'autorizada' | 'enviada' | 'pendiente' | 'rechazada';
interface Resp { ok: boolean; sri_estado: Estado; clave_acceso?: string; numero_autorizacion?: string; mensaje?: string }

const num = (v: unknown) => Number(v ?? 0);
/** Prefijo de sri_mensaje para lo NO AUTORIZADO (definitivo: el número quedó usado en el SRI). */
const NO_AUTORIZADA = 'NO AUTORIZADA por el SRI: este número quedó usado. Anule la venta y vuelva a venderla.';
const resp = (r: Resp) => json(r);

function numeroAutorizacionDe(xml: string | null | undefined): string | undefined {
  return xml?.match(/<numeroAutorizacion>\s*([^<\s]+)\s*<\/numeroAutorizacion>/)?.[1];
}

function compradorDe(r: Record<string, unknown>): Comprador {
  const id = String(r.cliente_identificacion ?? '').trim();
  if (!id || /^9{10,13}$/.test(id)) return { tipoIdentificacion: '07' };
  // El tipo guardado del cliente manda; si no hay, se deduce por la forma.
  const guardado = r.cliente_tipo_id === 'ruc' ? '04' : r.cliente_tipo_id === 'cedula' ? '05' : r.cliente_tipo_id === 'pasaporte' ? '06' : null;
  const tipo = guardado ?? (/^\d{13}$/.test(id) ? '04' : /^\d{10}$/.test(id) ? '05' : '06');
  return {
    tipoIdentificacion: tipo,
    identificacion: id,
    razonSocial: String(r.cliente_nombre ?? '').trim() || 'SIN NOMBRE',
    direccion: (r.cliente_direccion as string | null) ?? null,
    email: (r.cliente_email as string | null) ?? null,
  };
}

const itemsDe = (filas: Record<string, unknown>[]): Item[] =>
  filas.map((f) => ({
    codigo: String(f.codigo ?? f.producto_id ?? 'S/C'),
    descripcion: String(f.descripcion ?? ''),
    cantidad: num(f.cantidad),
    precioUnitario: num(f.precio_unit),
    descuento: num(f.descuento),
    ivaPct: num(f.iva_pct),
    totalEsperado: num(f.total),
  }));

function partesNumero(numero: string): { establecimiento: string; puntoEmision: string; secuencial: string } {
  const m = numero.match(/^(\d{3})-(\d{3})-(\d{9})$/);
  if (!m) throw new ErrorSri(`El número del comprobante no es válido: ${numero}`);
  return { establecimiento: m[1], puntoEmision: m[2], secuencial: m[3] };
}

export async function POST(req: Request) {
  const t0 = Date.now();
  const a = await autenticar(req, ['propietario', 'cajero']);
  if (!a.ok) return a.respuesta;
  const b = await leerJson(req);
  const tipo = b?.tipo;
  const id = Number(b?.id);
  if ((tipo !== 'factura' && tipo !== 'nc') || !Number.isInteger(id) || id <= 0) return error('Indique tipo (factura o nc) y el id del comprobante.');
  const sb = a.servicio;
  const esFactura = tipo === 'factura';
  const T = esFactura
    ? { doc: 'ventas', items: 'venta_items', fk: 'venta_id', xml: 'venta_xml', xmlFk: 'venta_id', rpc: 'venta_marcar_sri', arg: 'p_venta_id' }
    : { doc: 'notas_credito', items: 'nc_items', fk: 'nc_id', xml: 'nc_xml', xmlFk: 'nc_id', rpc: 'nc_marcar_sri', arg: 'p_nc_id' };

  // enviado: true = el XML pudo llegar al SRI (no se anula sin consultar); false = el SRI no lo tiene.
  const marcar = async (estado: Estado, clave: string | null, mensaje: string | null, enviado?: boolean) => {
    const { error: e } = await sb.rpc(T.rpc, { [T.arg]: id, p_estado: estado, p_clave: clave, p_mensaje: mensaje, p_enviado: enviado ?? null });
    if (e) throw new Error('No se pudo guardar el estado del comprobante.');
  };

  try {
    const { data: doc, error: ed } = await sb.from(T.doc).select('*').eq('id', id).maybeSingle();
    if (ed) return error('No se pudo leer el comprobante.', 500);
    if (!doc) return error('El comprobante no existe.', 404);
    const claveGuardada: string | null = doc.clave_acceso ?? null;
    const { data: cfg0 } = await sb.from('config').select('ambiente_sri').eq('id', 1).maybeSingle();
    const ambienteActual = num(cfg0?.ambiente_sri) === 2 ? 2 : 1;
    const urls = urlsDePrueba(b?._urls_prueba);
    const red = fetchConUrls(urls, ambienteActual) as Fetch | undefined;

    // El SRI responde por CLAVE: si bajo esa clave tiene otro comprobante (número reutilizado), no
    // es el nuestro. Se deja como rechazado y sin "enviado" para que se pueda anular.
    const otroComprobante = async (xmlSri: string | null | undefined): Promise<Response | null> => {
      if (doc.estado === 'anulada') return null;
      const c = compararConAutorizado(xmlSri, { total: doc.total as number, identificacion: doc.cliente_identificacion as string | null });
      if (c.coincide) return null;
      const t = mensajeOtroComprobante(c);
      const cl = claveGuardada ?? undefined;
      await marcar('rechazada', claveGuardada, t, false);
      return resp({ ok: false, sri_estado: 'rechazada', clave_acceso: cl, mensaje: t });
    };

    // Consultar en el SRI (sin enviar): resuelve 'enviada' o 'pendiente' ya enviada, y lo anulado con clave.
    const consultar = async (): Promise<Response> => {
      if (!claveGuardada) return resp({ ok: false, sri_estado: doc.sri_estado as Estado, mensaje: 'Este comprobante nunca se envió al SRI.' });
      const ambClave = claveGuardada.charAt(23) === '2' ? 2 : 1;
      const a = await consultarAutorizacion(claveGuardada, ambClave as Ambiente, { fetch: fetchConUrls(urls, ambClave) as Fetch | undefined });
      const m = textoMensajes(a.mensajes) || null;
      if (a.estado === 'AUTORIZADO') {
        const otro = await otroComprobante(a.comprobanteXml);
        if (otro) return otro;
        const xmlAut = xmlAutorizado(a);
        if (xmlAut) await sb.from(T.xml).upsert({ [T.xmlFk]: id, xml_autorizado: xmlAut }, { onConflict: T.xmlFk });
        if (doc.estado === 'anulada') {
          const aviso = 'ATENCIÓN: este comprobante está anulado en el sistema pero el SRI lo tiene AUTORIZADO. Anúlelo también en el portal del SRI (SRI en línea).';
          await marcar('autorizada', claveGuardada, aviso, true);
          return resp({ ok: false, sri_estado: 'autorizada', clave_acceso: claveGuardada, numero_autorizacion: a.numeroAutorizacion ?? claveGuardada, mensaje: aviso });
        }
        await marcar('autorizada', claveGuardada, null, true);
        return resp({ ok: true, sri_estado: 'autorizada', clave_acceso: claveGuardada, numero_autorizacion: a.numeroAutorizacion ?? claveGuardada });
      }
      if (a.estado === 'EN_PROCESO') {
        await marcar('enviada', claveGuardada, m, true);
        return resp({ ok: false, sri_estado: 'enviada', clave_acceso: claveGuardada, mensaje: 'El SRI todavía la está procesando. Consulte en unos minutos.' });
      }
      if (a.estado === 'NO_AUTORIZADO') {
        const t = `${NO_AUTORIZADA} ${m ?? ''}`.trim();
        await marcar('rechazada', claveGuardada, t, true);
        return resp({ ok: false, sri_estado: 'rechazada', clave_acceso: claveGuardada, mensaje: t });
      }
      if (a.estado === 'DESCONOCIDO') {
        const t = 'El SRI no tiene este comprobante: no llegó. Se puede anular o volver a enviar.';
        await marcar(doc.sri_estado === 'enviada' ? 'pendiente' : (doc.sri_estado as Estado), null, t, false);
        return resp({ ok: false, sri_estado: doc.sri_estado === 'enviada' ? 'pendiente' : (doc.sri_estado as Estado), clave_acceso: claveGuardada, mensaje: t });
      }
      return resp({ ok: false, sri_estado: doc.sri_estado as Estado, clave_acceso: claveGuardada, mensaje: `No se pudo consultar al SRI ahora. ${m ?? ''}`.trim() });
    };

    if (doc.estado === 'anulada') {
      // Lo anulado no se envía; pero si pudo llegar al SRI, se averigua cómo quedó.
      if (claveGuardada && doc.sri_enviado && doc.sri_estado !== 'autorizada') return consultar();
      return resp({ ok: false, sri_estado: doc.sri_estado as Estado, clave_acceso: claveGuardada ?? undefined, mensaje: 'El comprobante está anulado; no se envía al SRI.' });
    }
    if (b?.solo_consultar === true) return consultar();

    // Idempotente: ya autorizada EN EL AMBIENTE ACTUAL → devolver tal cual. Una autorización de
    // PRUEBAS no vale en producción: se vuelve a emitir con la clave de producción.
    const ambienteDoc = num(doc.sri_ambiente) || (claveGuardada?.charAt(23) === '2' ? 2 : claveGuardada ? 1 : 0);
    if (doc.sri_estado === 'autorizada' && ambienteDoc === ambienteActual) {
      const { data: x } = await sb.from(T.xml).select('xml_autorizado').eq(T.xmlFk, id).maybeSingle();
      return resp({ ok: true, sri_estado: 'autorizada', clave_acceso: claveGuardada ?? undefined, numero_autorizacion: numeroAutorizacionDe(x?.xml_autorizado) ?? claveGuardada ?? undefined });
    }
    // NO AUTORIZADA es definitivo: ese número quedó usado en el SRI. No se reenvía.
    if (doc.sri_estado === 'rechazada' && String(doc.sri_mensaje ?? '').startsWith(NO_AUTORIZADA)) {
      return resp({ ok: false, sri_estado: 'rechazada', clave_acceso: claveGuardada ?? undefined, mensaje: String(doc.sri_mensaje) });
    }

    const { data: firma } = await sb.from('sri_firma').select('p12_cifrado,clave_cifrada').eq('id', 1).maybeSingle();
    if (!firma?.p12_cifrado || !firma.clave_cifrada) {
      return resp({ ok: false, sri_estado: 'pendiente', clave_acceso: claveGuardada ?? undefined, mensaje: 'Falta cargar la firma electrónica en Ajustes.' });
    }

    const { data: cfg } = await sb.from('config').select('*').eq('id', 1).maybeSingle();
    if (esFactura && doc.cliente_id) {
      const { data: cl } = await sb.from('clientes').select('tipo_id').eq('id', doc.cliente_id).maybeSingle();
      (doc as Record<string, unknown>).cliente_tipo_id = cl?.tipo_id ?? null;
    }
    const faltan = !cfg ? ['la configuración'] : [!cfg.ruc && 'el RUC', !cfg.razon_social && 'la razón social', !cfg.direccion && 'la dirección'].filter(Boolean);
    if (!cfg || faltan.length) {
      const m = `Falta completar en Ajustes: ${faltan.join(', ')}.`;
      return resp({ ok: false, sri_estado: 'pendiente', clave_acceso: claveGuardada ?? undefined, mensaje: m });
    }
    const ambiente = (num(cfg.ambiente_sri) === 2 ? 2 : 1) as 1 | 2;

    const { data: filas, error: ei } = await sb.from(T.items).select('*').eq(T.fk, id).order('id');
    if (ei || !filas?.length) return error('El comprobante no tiene líneas.', 500);

    // La clave guardada solo se reutiliza si es del mismo ambiente (el dígito 24 de la clave).
    const claveReusable = claveGuardada && claveGuardada.charAt(23) === String(ambiente) ? claveGuardada : null;
    const parte = partesNumero(String(doc.numero));
    const comunes = {
      ambiente,
      emisor: {
        ruc: String(cfg.ruc), razonSocial: String(cfg.razon_social), nombreComercial: cfg.nombre_comercial ?? null,
        dirMatriz: String(cfg.direccion), obligadoContabilidad: !!cfg.obligado_contabilidad, leyendaRimpe: cfg.leyenda_regimen ?? null,
      },
      ...parte,
      fechaEmision: new Date(doc.fecha), // la fecha guardada, nunca "ahora": mismo comprobante => misma clave
      comprador: compradorDe(doc),
      items: itemsDe(filas),
      infoAdicional: [], // el correo del comprador ya lo agrega la librería (comprador.email)
      rucProveedorSistema: cfg.ruc_proveedor_sistema ?? null,
      totalesEsperados: {
        subtotalIva: num(doc.subtotal_iva), subtotal0: num(doc.subtotal_0), descuento: num(doc.descuento), iva: num(doc.iva), total: num(doc.total),
      },
    };

    let datosF: DatosFactura | null = null;
    let datosN: DatosNotaCredito | null = null;
    if (esFactura) {
      const pagos = Array.isArray(doc.pagos) ? (doc.pagos as { metodo: string; monto: number }[]) : [];
      datosF = { ...comunes, pagos: pagos.map((p) => ({ formaPago: formaPagoDeMetodo(p.metodo), metodo: p.metodo, total: num(p.monto) })) };
    } else {
      const { data: v } = await sb.from('ventas').select('numero,fecha').eq('id', doc.venta_id).maybeSingle();
      if (!v) return error('No se encontró la factura que modifica la nota de crédito.', 500);
      datosN = { ...comunes, motivo: String(doc.motivo ?? ''), docModificado: { numero: String(v.numero), fechaEmision: new Date(v.fecha) } };
    }

    // Clave: se calcula una vez y se guarda ANTES de enviar.
    let clave: string;
    let xmlFirmado: string | null = null;
    const { data: x0 } = await sb.from(T.xml).select('xml_firmado').eq(T.xmlFk, id).maybeSingle();
    const reutilizarXml = !!x0?.xml_firmado && !!claveReusable && (doc.sri_estado === 'pendiente' || doc.sri_estado === 'enviada');
    try {
      if (reutilizarXml) {
        clave = claveReusable!;
        xmlFirmado = x0!.xml_firmado as string;
      } else {
        clave = (esFactura ? calcularFactura({ ...datosF!, claveAcceso: claveReusable ?? undefined }) : calcularNotaCredito({ ...datosN!, claveAcceso: claveReusable ?? undefined })).claveAcceso;
        if (clave !== claveGuardada) await marcar(doc.sri_estado === 'autorizada' ? 'pendiente' : (doc.sri_estado as Estado), clave, doc.sri_mensaje ?? null);
        const xml = esFactura ? construirFacturaXml({ ...datosF!, claveAcceso: clave }) : construirNotaCreditoXml({ ...datosN!, claveAcceso: clave });
        const firmado = firmarXml(xml, descifrar(firma.p12_cifrado), descifrar(firma.clave_cifrada).toString('utf8'));
        xmlFirmado = await guardarXml(sb, T.xml, T.xmlFk, id, firmado, !!x0);
      }
    } catch (e) {
      if (e instanceof ErrorSri) {
        await marcar('pendiente', claveReusable ?? claveGuardada, e.message).catch(() => undefined);
        return resp({ ok: false, sri_estado: 'pendiente', clave_acceso: claveReusable ?? claveGuardada ?? undefined, mensaje: e.message });
      }
      throw e;
    }

    // Desde aquí el XML puede llegar al SRI: se marca ANTES de enviar (si la red se corta, la venta
    // no se anula sin consultar).
    await marcar(doc.sri_estado === 'autorizada' ? 'pendiente' : (doc.sri_estado as Estado), clave, doc.sri_mensaje ?? null, true);
    const r: ResultadoEmision = await emitir(xmlFirmado, clave, ambiente as Ambiente, {
      fetch: red,
      presupuestoMs: Math.max(3000, 8300 - (Date.now() - t0)),
    });

    const msg = textoMensajes(r.mensajes) || null;
    if (r.estado === 'AUTORIZADO') {
      const c = compararConAutorizado(r.xmlAutorizado, { total: doc.total as number, identificacion: doc.cliente_identificacion as string | null });
      if (!c.coincide) {
        const t = mensajeOtroComprobante(c);
        await marcar('rechazada', clave, t, false);
        return resp({ ok: false, sri_estado: 'rechazada', clave_acceso: clave, mensaje: t });
      }
      await sb.from(T.xml).update({ xml_autorizado: r.xmlAutorizado }).eq(T.xmlFk, id);
      await marcar('autorizada', clave, null, true);
      return resp({ ok: true, sri_estado: 'autorizada', clave_acceso: clave, numero_autorizacion: r.numeroAutorizacion ?? clave });
    }
    let estado: Estado;
    let mensaje = msg ?? '';
    let enviado = true;
    const soloProcesando = r.estado === 'DEVUELTA' && r.mensajes.length > 0 && r.mensajes.every((m) => m.identificador === '70');
    if (r.estado === 'EN_PROCESO' || soloProcesando) estado = 'enviada';
    else if (r.estado === 'DEVUELTA') { estado = 'rechazada'; enviado = false; }   // devuelta: no existe en el SRI
    else if (r.estado === 'NO_AUTORIZADO') {
      estado = 'rechazada';
      mensaje = `${NO_AUTORIZADA} ${mensaje}`.trim();
    } else {
      estado = 'pendiente';
      mensaje = r.estado === 'ERROR_RED' ? `No hay conexión con el SRI en este momento; se puede reintentar. ${mensaje}`.trim() : mensaje || 'Respuesta del SRI no entendida.';
    }
    await marcar(estado, clave, mensaje || null, enviado);
    return resp({ ok: false, sri_estado: estado, clave_acceso: clave, mensaje: mensaje || undefined });
  } catch (e) {
    return error(mensajeSeguro(e, 'No se pudo emitir el comprobante. Intente de nuevo.'), 500);
  }
}

/** Guarda el XML firmado; si dos llamadas compiten, gana el primero y ambas usan ESE mismo XML. */
async function guardarXml(sb: SupabaseClient, tabla: string, fk: string, id: number, firmado: string, existe: boolean): Promise<string> {
  if (existe) {
    await sb.from(tabla).update({ xml_firmado: firmado, xml_autorizado: null }).eq(fk, id);
    return firmado;
  }
  await sb.from(tabla).upsert({ [fk]: id, xml_firmado: firmado }, { onConflict: fk, ignoreDuplicates: true });
  const { data } = await sb.from(tabla).select('xml_firmado').eq(fk, id).maybeSingle();
  return (data?.xml_firmado as string | undefined) ?? firmado;
}
