// Firma electrónica (.p12): subir, consultar estado y quitar. Solo propietario.
// El certificado y su clave se guardan cifrados (AES-256-GCM); jamás se devuelven.
import { fechaEcuador, leerCertificado } from '@/lib/sri';
import { autenticar } from '@/lib/servidor/autenticar';
import { cifrar } from '@/lib/servidor/cifrado';
import { error, json, leerJson, mensajeSeguro } from '@/lib/servidor/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BYTES = 512 * 1024;

function diasHasta(vence: string): number {
  const h = fechaEcuador(new Date());
  const hoy = Date.UTC(+h.aaaa, +h.mm - 1, +h.dd);
  const [y, m, d] = vence.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - hoy) / 86400000);
}

/** Un XML firmado con la firma anterior no sirve para reenviar: se descartan los de comprobantes sin autorizar. */
async function descartarXmlSinAutorizar(sb: import('@supabase/supabase-js').SupabaseClient) {
  for (const [xml, fk, tabla] of [['venta_xml', 'venta_id', 'ventas'], ['nc_xml', 'nc_id', 'notas_credito']] as const) {
    const { data } = await sb.from(tabla).select('id').neq('sri_estado', 'autorizada').limit(5000);
    const ids = (data ?? []).map((r) => r.id as number);
    for (let i = 0; i < ids.length; i += 500) await sb.from(xml).update({ xml_firmado: null }).in(fk, ids.slice(i, i + 500));
  }
}

export async function GET(req: Request) {
  const a = await autenticar(req, ['propietario']);
  if (!a.ok) return a.respuesta;
  const { data, error: e } = await a.servicio.from('sri_firma').select('p12_cifrado,titular,vence,subido_en').eq('id', 1).maybeSingle();
  if (e) return error('No se pudo leer el estado de la firma.', 500);
  if (!data?.p12_cifrado) return json({ cargada: false, titular: null, vence: null, dias_restantes: null });
  return json({ cargada: true, titular: data.titular, vence: data.vence, dias_restantes: data.vence ? diasHasta(data.vence) : null, subida_en: data.subido_en });
}

export async function POST(req: Request) {
  const a = await autenticar(req, ['propietario']);
  if (!a.ok) return a.respuesta;

  let p12: Buffer | null = null;
  let clave = '';
  try {
    const tipo = req.headers.get('content-type') ?? '';
    if (tipo.includes('multipart/form-data')) {
      const f = await req.formData();
      const arch = f.get('p12') ?? f.get('archivo');
      clave = String(f.get('clave') ?? '');
      if (arch && typeof arch !== 'string') p12 = Buffer.from(await (arch as File).arrayBuffer());
    } else {
      const b = await leerJson(req);
      clave = typeof b?.clave === 'string' ? b.clave : '';
      if (typeof b?.p12_base64 === 'string') p12 = Buffer.from(b.p12_base64, 'base64');
    }
  } catch {
    return error('No se pudo leer el archivo enviado.');
  }
  if (!p12 || p12.length === 0) return error('Falta el archivo de la firma (.p12).');
  if (p12.length > MAX_BYTES) return error('El archivo es demasiado grande para ser una firma electrónica.');
  if (!clave) return error('Escriba la clave de la firma.');

  let info;
  try {
    info = leerCertificado(p12, clave); // lanza ErrorSri: clave incorrecta, vencido, archivo inválido
  } catch (e) {
    return error(mensajeSeguro(e, 'No se pudo abrir la firma. Revise el archivo y la clave.'), 422);
  }
  const f = fechaEcuador(info.validoHasta);
  const vence = `${f.aaaa}-${f.mm}-${f.dd}`;
  let guardado;
  try {
    guardado = await a.servicio.from('sri_firma').upsert({
      id: 1, p12_cifrado: cifrar(p12), clave_cifrada: cifrar(clave), titular: info.titular, vence, subido_en: new Date().toISOString(),
    });
  } catch (e) {
    return error(mensajeSeguro(e, 'No se pudo proteger la firma.'), 500);
  }
  if (guardado.error) return error('No se pudo guardar la firma.', 500);
  await descartarXmlSinAutorizar(a.servicio);
  return json({ ok: true, cargada: true, titular: info.titular, ruc: info.ruc ?? null, emisor: info.emisor, vence, dias_restantes: diasHasta(vence) });
}

export async function DELETE(req: Request) {
  const a = await autenticar(req, ['propietario']);
  if (!a.ok) return a.respuesta;
  const { error: e } = await a.servicio.from('sri_firma').delete().eq('id', 1);
  if (e) return error('No se pudo quitar la firma.', 500);
  await descartarXmlSinAutorizar(a.servicio);
  return json({ ok: true });
}
