'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Boton, Campo, Cargando, Chips, Confirmacion, Pildora, Tarjeta, useToast } from '@/components/ui';
import { configGuardar, useConfig } from '@/lib/datos';
import { fechaCorta } from '@/lib/formato';
import { supabase } from '@/lib/supabase';
import { llamarApi } from './api';

interface EstadoFirma { cargada: boolean; titular: string | null; vence: string | null; dias_restantes: number | null }
interface Pendiente { tipo: 'factura' | 'nc'; id: number }
interface RespEmitir { ok: boolean; sri_estado: 'autorizada' | 'enviada' | 'pendiente' | 'rechazada'; mensaje?: string }

const PASOS_PRUEBA = [
  'En el portal del SRI (SRI en línea → Facturación electrónica) aceptar el acuerdo de medios electrónicos y solicitar el ambiente de pruebas. Sin esto el SRI contesta con error.',
  'Tener el archivo de la firma (.p12) y su clave. Al subirla aquí, debe aparecer el nombre del titular y la fecha de vencimiento.',
  'Revisar en la pestaña Negocio: RUC, establecimiento 001, punto de emisión, "obligado a llevar contabilidad" y la leyenda de régimen, tal como constan en el RUC.',
  'Dejar el ambiente en Pruebas.',
  'Vender algo pequeño a un cliente con cédula real (no consumidor final), con un artículo con IVA y otro sin IVA. La factura se envía sola.',
  'Mirar el resultado: debe quedar "Autorizada" en pocos segundos. Si queda "Rechazada", el mensaje dice por qué: anótelo y avise a quien instaló el sistema.',
  'Reenviar la misma factura (botón de reintentar): debe seguir autorizada, sin duplicarse.',
  'Hacer una nota de crédito de esa factura, y una factura a consumidor final de hasta $50. Ambas deben autorizarse.',
  'Revisar en el portal del SRI (pruebas) que la factura aparece y que los valores coinciden con el ticket.',
  'Solo cuando todo salió bien: pasar a Producción. Desde ahí las facturas son reales.',
];

export function PestanaFacturacion() {
  const toast = useToast();
  const { config, cargada, recargar } = useConfig();
  const [firma, setFirma] = useState<EstadoFirma | null>(null);
  const [errFirma, setErrFirma] = useState<string | null>(null);
  const archivo = useRef<HTMLInputElement>(null);
  const [nombreArchivo, setNombreArchivo] = useState('');
  const [clave, setClave] = useState('');
  const [subiendo, setSubiendo] = useState(false);
  const [quitando, setQuitando] = useState(false);
  const [confirmaQuitar, setConfirmaQuitar] = useState(false);
  // ambiente
  const [pidePro, setPidePro] = useState(false);
  const [palabra, setPalabra] = useState('');
  const [confirmaPrueba, setConfirmaPrueba] = useState(false);
  const [cambiandoAmb, setCambiandoAmb] = useState(false);
  // pendientes
  const [pend, setPend] = useState<Pendiente[] | null>(null);
  const [progreso, setProgreso] = useState<{ hechos: number; total: number; ok: number; enviadas: number; pendientes: number; rechazadas: number; ultimoMensaje?: string } | null>(null);
  const [reintentando, setReintentando] = useState(false);

  const cargarFirma = useCallback(async () => {
    try { setFirma(await llamarApi<EstadoFirma>('/api/sri/firma')); setErrFirma(null); }
    catch (e) { setErrFirma(e instanceof Error ? e.message : 'No se pudo leer el estado de la firma.'); }
  }, []);

  const cargarPendientes = useCallback(async () => {
    const [v, n] = await Promise.all([
      supabase.from('ventas').select('id').in('sri_estado', ['pendiente', 'enviada']).eq('estado', 'emitida').order('id').limit(1000),
      supabase.from('notas_credito').select('id').in('sri_estado', ['pendiente', 'enviada']).eq('estado', 'emitida').order('id').limit(1000),
    ]);
    if (v.error || n.error) { toast.error(v.error?.message ?? n.error?.message ?? 'No se pudo contar.'); return; }
    setPend([
      ...(v.data ?? []).map((x) => ({ tipo: 'factura' as const, id: x.id as number })),
      ...(n.data ?? []).map((x) => ({ tipo: 'nc' as const, id: x.id as number })),
    ]);
  }, [toast]);

  useEffect(() => { void cargarFirma(); void cargarPendientes(); }, [cargarFirma, cargarPendientes]);

  const subir = async () => {
    const f = archivo.current?.files?.[0];
    if (!f) { toast.aviso('Elija el archivo de la firma (.p12).'); return; }
    if (!clave) { toast.aviso('Escriba la clave de la firma.'); return; }
    setSubiendo(true);
    try {
      const fd = new FormData();
      fd.append('p12', f);
      fd.append('clave', clave);
      const r = await llamarApi<EstadoFirma & { ruc?: string | null }>('/api/sri/firma', { metodo: 'POST', form: fd });
      toast.ok(`Firma cargada: ${r.titular}`);
      setClave(''); setNombreArchivo('');
      if (archivo.current) archivo.current.value = '';
      await cargarFirma();
    } catch (e) { toast.error(e instanceof Error ? e.message : e); } finally { setSubiendo(false); }
  };

  const quitar = async () => {
    setQuitando(true);
    try { await llamarApi('/api/sri/firma', { metodo: 'DELETE' }); toast.ok('Firma quitada.'); setConfirmaQuitar(false); await cargarFirma(); }
    catch (e) { toast.error(e instanceof Error ? e.message : e); } finally { setQuitando(false); }
  };

  const cambiarAmbiente = async (amb: 1 | 2) => {
    setCambiandoAmb(true);
    try {
      await configGuardar({ ambiente_sri: amb });
      await recargar();
      setPidePro(false); setPalabra(''); setConfirmaPrueba(false);
      toast.ok(amb === 2 ? 'Ahora se factura en PRODUCCIÓN: las facturas son reales.' : 'Ahora se factura en el ambiente de pruebas.');
    } catch (e) { toast.error(e); } finally { setCambiandoAmb(false); }
  };

  const reintentarTodas = async () => {
    if (!pend?.length) return;
    setReintentando(true);
    const p = { hechos: 0, total: pend.length, ok: 0, enviadas: 0, pendientes: 0, rechazadas: 0, ultimoMensaje: undefined as string | undefined };
    setProgreso({ ...p });
    for (const x of pend) {
      try {
        const r = await llamarApi<RespEmitir>('/api/sri/emitir', { metodo: 'POST', cuerpo: { tipo: x.tipo, id: x.id } });
        if (r.sri_estado === 'autorizada') p.ok++; else if (r.sri_estado === 'enviada') p.enviadas++; else if (r.sri_estado === 'rechazada') p.rechazadas++; else p.pendientes++;
        if (r.mensaje && r.sri_estado !== 'autorizada') p.ultimoMensaje = r.mensaje;
      } catch (e) { p.pendientes++; p.ultimoMensaje = e instanceof Error ? e.message : String(e); }
      p.hechos++;
      setProgreso({ ...p });
      if (p.ultimoMensaje?.startsWith('Falta cargar la firma') || p.ultimoMensaje?.startsWith('Falta completar en Ajustes')) break; // todas fallarían igual
    }
    setReintentando(false);
    await cargarPendientes();
    toast.info(`Reintento terminado: ${p.ok} autorizadas, ${p.enviadas} en espera, ${p.pendientes} sin enviar, ${p.rechazadas} rechazadas.`);
  };

  const dias = firma?.dias_restantes ?? null;
  const vencida = firma?.cargada && dias !== null && dias < 0;
  const porVencer = firma?.cargada && dias !== null && dias >= 0 && dias < 30;
  const produccion = config.ambiente_sri === 2;
  const nFact = pend?.filter((x) => x.tipo === 'factura').length ?? 0;
  const nNc = (pend?.length ?? 0) - nFact;

  return (
    <div className="flex flex-col gap-5">
      <Tarjeta titulo="Firma electrónica" realce={!firma?.cargada || vencida ? 'peligro' : porVencer ? 'aviso' : 'ok'}>
        {errFirma ? <div role="alert" className="rounded-lg bg-peligro-claro p-3 text-peligro-oscuro">{errFirma}</div> : !firma ? <Cargando /> : (
          <>
            {firma.cargada ? (
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2" data-testid="estado-firma">
                <Pildora estado={vencida ? 'peligro' : porVencer ? 'aviso' : 'ok'}>
                  {vencida ? 'Vencida' : porVencer ? `Vence pronto: ${dias} días` : 'Vigente'}
                </Pildora>
                <p className="text-lg"><span className="text-suave">Titular:</span> <b>{firma.titular}</b></p>
                <p className="text-lg"><span className="text-suave">Vence:</span> <b>{fechaCorta(firma.vence)}</b>
                  {dias !== null && <span className="text-suave"> ({dias >= 0 ? `faltan ${dias} días` : `venció hace ${-dias} días`})</span>}</p>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3" data-testid="estado-firma">
                <Pildora estado="peligro">Sin firma</Pildora>
                <p className="text-lg">Mientras no se cargue la firma, las ventas quedan <b>pendientes</b> y <b>no son facturas válidas</b>.</p>
              </div>
            )}
            {vencida && <p className="mt-3 rounded-lg bg-peligro-claro p-3 text-peligro-oscuro">La firma venció: no se puede facturar. Renuévela con la entidad certificadora y cargue la nueva.</p>}
            {porVencer && <p className="mt-3 rounded-lg bg-aviso-claro p-3 text-aviso-oscuro">La firma vence en menos de 30 días. Renuévela a tiempo para no dejar de facturar.</p>}

            <div className="mt-5 grid gap-4 md:grid-cols-2">
              <div>
                <span className="mb-1 block text-base font-semibold text-tinta">Archivo de la firma (.p12)</span>
                <input ref={archivo} id="archivo-p12" type="file" accept=".p12,.pfx" className="sr-only" aria-label="Archivo de la firma (.p12)"
                  onChange={(e) => setNombreArchivo(e.target.files?.[0]?.name ?? '')} />
                <div className="flex flex-wrap items-center gap-3">
                  <Boton variante="secundario" onClick={() => archivo.current?.click()}>Elegir archivo…</Boton>
                  <span className="text-base text-suave">{nombreArchivo || 'Ningún archivo elegido'}</span>
                </div>
              </div>
              <Campo label="Clave de la firma" type="password" autoComplete="off" value={clave} onChange={(e) => setClave(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void subir(); }} ayuda="La que le dio la entidad certificadora" />
            </div>
            <div className="mt-4 flex flex-wrap gap-3">
              <Boton cargando={subiendo} onClick={subir}>{firma.cargada ? 'Reemplazar firma' : 'Subir firma'}</Boton>
              {firma.cargada && !confirmaQuitar && <Boton variante="peligro" onClick={() => setConfirmaQuitar(true)}>Quitar firma</Boton>}
            </div>
            {confirmaQuitar && (
              <Confirmacion peligro className="mt-4" verbo="Quitar firma" titulo="¿Quitar la firma electrónica?" cargando={quitando} onConfirmar={quitar} onCancelar={() => setConfirmaQuitar(false)}
                mensaje="Las ventas nuevas quedarán pendientes y no serán facturas válidas hasta que cargue otra firma." />
            )}
            <p className="mt-3 text-[0.95rem] text-suave">La firma se guarda cifrada en el servidor; nadie puede volver a descargarla, ni siquiera desde esta pantalla.</p>
          </>
        )}
      </Tarjeta>

      <Tarjeta titulo="Ambiente del SRI" realce={produccion ? 'marca' : undefined}>
        {!cargada ? <Cargando /> : (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <Pildora estado={produccion ? 'peligro' : 'aviso'}>{produccion ? 'Producción: facturas reales' : 'Pruebas: facturas sin valor'}</Pildora>
            </div>
            <Chips etiqueta="Ambiente" valor={config.ambiente_sri} opciones={[{ valor: 1, etiqueta: 'Pruebas' }, { valor: 2, etiqueta: 'Producción' }]}
              onCambio={(v) => { if (v === config.ambiente_sri) return; if (v === 2) { setPidePro(true); setConfirmaPrueba(false); } else { setConfirmaPrueba(true); setPidePro(false); } }} />
            {pidePro && !produccion && (
              <div className="mt-4 rounded-xl border-2 border-peligro bg-peligro-claro/40 p-4" role="alertdialog" aria-label="Pasar a producción">
                <p className="font-display text-xl font-bold uppercase tracking-wide">¿Pasar a producción?</p>
                <p className="mt-1 text-lg">Desde ese momento <b>todas las facturas son reales</b>: llegan al SRI de verdad, cuentan para sus impuestos y no se pueden deshacer. Haga antes la prueba completa (lista de abajo).</p>
                <Campo label='Para confirmar, escriba PRODUCCION' value={palabra} onChange={(e) => setPalabra(e.target.value)} autoComplete="off" claseContenedor="mt-3 max-w-sm" />
                <div className="mt-3 flex flex-wrap gap-3">
                  <Boton variante="peligro" disabled={palabra.trim() !== 'PRODUCCION'} cargando={cambiandoAmb} onClick={() => cambiarAmbiente(2)}>Pasar a producción</Boton>
                  <Boton variante="secundario" onClick={() => { setPidePro(false); setPalabra(''); }}>No, volver</Boton>
                </div>
              </div>
            )}
            {confirmaPrueba && produccion && (
              <Confirmacion className="mt-4" verbo="Volver a pruebas" titulo="¿Volver al ambiente de pruebas?" cargando={cambiandoAmb} onConfirmar={() => cambiarAmbiente(1)} onCancelar={() => setConfirmaPrueba(false)}
                mensaje="Las facturas nuevas dejarán de ser reales. Las que ya se emitieron en producción siguen válidas." />
            )}
          </>
        )}
      </Tarjeta>

      <Tarjeta titulo="Facturas pendientes de enviar">
        {!pend ? <Cargando /> : (
          <>
            <p className="text-lg" data-testid="contador-pendientes">
              {pend.length === 0 ? <>No hay facturas pendientes. <Pildora estado="ok">Al día</Pildora></> : <>
                <b className="text-2xl">{nFact}</b> factura{nFact === 1 ? '' : 's'}{nNc ? <> y <b className="text-2xl">{nNc}</b> nota{nNc === 1 ? '' : 's'} de crédito</> : null} sin autorizar.
              </>}
            </p>
            <p className="mt-1 text-[0.95rem] text-suave">Son las que no llegaron al SRI (sin internet, sin firma) o quedaron esperando su autorización. Enviarlas de nuevo es seguro: nunca se duplican.</p>
            <div className="mt-3 flex flex-wrap gap-3">
              <Boton disabled={!pend.length} cargando={reintentando} onClick={reintentarTodas}>Reintentar todas</Boton>
              <Boton variante="secundario" disabled={reintentando} onClick={() => void cargarPendientes()}>Volver a contar</Boton>
            </div>
            {progreso && (
              <div className="mt-4" aria-live="polite">
                <div className="h-4 w-full overflow-hidden rounded-full bg-fondo-hundido" role="progressbar" aria-valuemin={0} aria-valuemax={progreso.total} aria-valuenow={progreso.hechos}>
                  <div className="h-full bg-marca transition-all" style={{ width: `${(progreso.hechos / Math.max(1, progreso.total)) * 100}%` }} />
                </div>
                <p className="mt-2 text-base">{progreso.hechos} de {progreso.total} · {progreso.ok} autorizadas · {progreso.enviadas} en espera · {progreso.pendientes} sin enviar · {progreso.rechazadas} rechazadas</p>
                {progreso.ultimoMensaje && <p className="mt-1 text-[0.95rem] text-suave">Último aviso: {progreso.ultimoMensaje}</p>}
              </div>
            )}
          </>
        )}
      </Tarjeta>

      <Tarjeta titulo="Primera prueba real (en ambiente de pruebas)">
        <ol className="list-decimal space-y-2 pl-6 text-lg">
          {PASOS_PRUEBA.map((p) => <li key={p}>{p}</li>)}
        </ol>
        <p className="mt-3 text-[0.95rem] text-suave">Pida a su contadora: entidad que emitió la firma, régimen (RIMPE o general), si está obligado a llevar contabilidad y los números de establecimiento y punto de emisión registrados.</p>
      </Tarjeta>
    </div>
  );
}
