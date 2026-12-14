// Llamada a la ruta de servidor que emite al SRI. Contrato (otro módulo la construye):
// POST /api/sri/emitir {tipo:'factura'|'nc', id} con Authorization: Bearer <token>
// → 200 {ok, sri_estado:'autorizada'|'enviada'|'pendiente'|'rechazada', clave_acceso?, numero_autorizacion?, mensaje?}
// Un 404/500 o un error de red se trata como "pendiente": la venta ya está guardada y no se rompe nada.
import { supabase } from '../../lib/supabase';

export type EstadoSriEmision = 'autorizada' | 'enviada' | 'pendiente' | 'rechazada';

export interface ResultadoSri {
  ok: boolean;
  sri_estado: EstadoSriEmision;
  clave_acceso?: string;
  numero_autorizacion?: string;
  mensaje?: string;
}

const ESTADOS: EstadoSriEmision[] = ['autorizada', 'enviada', 'pendiente', 'rechazada'];

export async function emitirSri(tipo: 'factura' | 'nc', id: number, o: { soloConsultar?: boolean } = {}): Promise<ResultadoSri> {
  const control = new AbortController();
  const temporizador = setTimeout(() => control.abort(), 45_000);
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token ?? '';
    const r = await fetch('/api/sri/emitir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ tipo, id, ...(o.soloConsultar ? { solo_consultar: true } : {}) }),
      signal: control.signal,
    });
    let j: Partial<ResultadoSri> | null = null;
    try { j = (await r.json()) as Partial<ResultadoSri>; } catch { /* sin cuerpo */ }
    if (!r.ok) {
      return {
        ok: false, sri_estado: 'pendiente',
        mensaje: j?.mensaje || (r.status === 404 ? 'El envío al SRI todavía no está disponible en este equipo.' : 'No se pudo enviar al SRI por ahora.'),
      };
    }
    const estado = ESTADOS.includes(j?.sri_estado as EstadoSriEmision) ? (j?.sri_estado as EstadoSriEmision) : 'pendiente';
    return {
      ok: Boolean(j?.ok) && estado === 'autorizada', sri_estado: estado,
      clave_acceso: j?.clave_acceso, numero_autorizacion: j?.numero_autorizacion, mensaje: j?.mensaje,
    };
  } catch (e) {
    const aborto = (e as Error)?.name === 'AbortError';
    return {
      ok: false, sri_estado: 'pendiente',
      mensaje: aborto ? 'El SRI tardó demasiado en responder. Se puede reintentar desde Ventas.' : 'No hay conexión para enviar al SRI. Se puede reintentar desde Ventas.',
    };
  } finally {
    clearTimeout(temporizador);
  }
}
