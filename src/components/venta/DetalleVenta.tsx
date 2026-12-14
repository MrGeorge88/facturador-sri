'use client';
// Detalle de una venta: líneas, pagos, ticket para reimprimir y, solo para el propietario,
// reintentar el SRI, anular y hacer nota de crédito (cada una con confirmación en la página).
import { useCallback, useEffect, useState } from 'react';
import { Boton, Campo, CampoNumero, Casilla, Confirmacion, Cargando, Dinero, Modal, Pildora, SoloRol, cx } from '../ui';
import { aErrorNegocio, mensajeDe, ncCrear, sincronizar, useConfig, ventaAnular } from '../../lib/datos';
import { cantidad, dinero, fechaHora, formatearIdentificacion, redondear } from '../../lib/formato';
import { supabase } from '../../lib/supabase';
import type { VentaItem } from '../../lib/tipos';
import { PildoraSri } from './PildoraSri';
import { emitirSri } from './sri';
import { ETIQUETA_METODO, Ticket, ticketDesdeVenta, type VentaConItems } from './Ticket';

interface NcFila {
  id: number; numero: string; total: number; fecha: string; estado: string; sri_estado: 'pendiente' | 'enviada' | 'autorizada' | 'rechazada' | 'no_aplica';
  motivo: string; nc_items: { venta_item_id: number | null; cantidad: number }[];
}
type Detalle = VentaConItems & { notas_credito: NcFila[] };

const REGLA_ANULAR =
  'Si el SRI ya autorizó la factura, solo se puede anular hasta el día 7 del mes siguiente; después, con nota de crédito. A consumidor final autorizada, nunca.';

export function DetalleVenta({ id, onCerrar, onCambio }: { id: number; onCerrar: () => void; onCambio: () => void }) {
  const { config } = useConfig();
  const [v, setV] = useState<Detalle | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [modo, setModo] = useState<null | 'anular' | 'nc'>(null);
  const [motivo, setMotivo] = useState('');
  const [errorMotivo, setErrorMotivo] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [trabajando, setTrabajando] = useState(false);
  const [errorAccion, setErrorAccion] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'aviso' | 'peligro'; texto: string } | null>(null);
  const [reintentando, setReintentando] = useState(false);
  // Nota de crédito
  const [cant, setCant] = useState<Record<number, number | null>>({});
  const [devuelveStock, setDevuelveStock] = useState(true);

  const cargar = useCallback(async () => {
    const { data, error: e } = await supabase
      .from('ventas')
      .select('*, venta_items(*), notas_credito(id,numero,total,fecha,estado,sri_estado,motivo,nc_items(venta_item_id,cantidad))')
      .eq('id', id).maybeSingle();
    if (e) { setError(aErrorNegocio(e).message); return; }
    if (!data) { setError('No encontramos esa venta.'); return; }
    setV(data as unknown as Detalle);
  }, [id]);
  useEffect(() => { void cargar(); }, [cargar]);

  const devuelta = (item: VentaItem) =>
    (v?.notas_credito ?? []).filter((n) => n.estado === 'emitida')
      .reduce((s, n) => s + n.nc_items.filter((i) => i.venta_item_id === item.id).reduce((a, i) => a + Number(i.cantidad), 0), 0);

  const reiniciarAccion = () => { setModo(null); setMotivo(''); setErrorMotivo(null); setConfirmando(false); setErrorAccion(null); setCant({}); };

  const reintentarSri = async () => {
    if (!v) return;
    setReintentando(true); setAviso(null);
    const r = await emitirSri('factura', v.id);
    await cargar(); onCambio();
    setReintentando(false);
    setAviso(r.sri_estado === 'autorizada'
      ? { tipo: 'ok', texto: 'La factura quedó autorizada por el SRI.' }
      : r.sri_estado === 'enviada'
        ? { tipo: 'aviso', texto: r.mensaje || 'Enviada al SRI. Falta la autorización.' }
        : { tipo: 'peligro', texto: `${r.mensaje || 'Sigue pendiente de enviar al SRI.'} No es una factura válida todavía.` });
  };

  const [consultando, setConsultando] = useState(false);
  const consultarSri = async () => {
    if (!v) return;
    setConsultando(true); setAviso(null);
    const r = await emitirSri('factura', v.id, { soloConsultar: true });
    await cargar(); onCambio();
    setConsultando(false);
    setAviso({ tipo: r.sri_estado === 'autorizada' && r.ok ? 'ok' : r.sri_estado === 'enviada' ? 'aviso' : 'peligro',
      texto: r.ok ? 'El SRI la tiene autorizada.' : (r.mensaje ?? 'Sin respuesta del SRI.') });
  };

  const anular = async () => {
    if (!v) return;
    setTrabajando(true); setErrorAccion(null);
    try {
      await ventaAnular(v.id, motivo.trim());
      void sincronizar();
      await cargar(); onCambio();
      reiniciarAccion();
      setAviso({ tipo: 'ok', texto: `Venta ${v.numero} anulada. El stock volvió al inventario.` });
    } catch (e) {
      setConfirmando(false);
      setErrorAccion(mensajeDe(e));
    } finally { setTrabajando(false); }
  };

  const pedirAnular = () => {
    if (!motivo.trim()) { setErrorMotivo('Escriba el motivo de la anulación.'); return; }
    setErrorMotivo(null); setConfirmando(true);
  };

  const lineasNc = (v?.venta_items ?? []).map((it) => ({ it, disponible: redondear(Number(it.cantidad) - devuelta(it), 2) }));
  const quedaPorDevolver = lineasNc.some(({ disponible }) => disponible > 0);
  const seleccion = lineasNc.filter(({ it }) => (cant[it.id] ?? 0) > 0);

  const pedirNc = () => {
    if (seleccion.length === 0) { setErrorMotivo('Elija qué artículos se devuelven y cuántos.'); return; }
    if (!motivo.trim()) { setErrorMotivo('Escriba el motivo de la nota de crédito.'); return; }
    setErrorMotivo(null); setConfirmando(true);
  };

  const emitirNc = async () => {
    if (!v) return;
    setTrabajando(true); setErrorAccion(null);
    try {
      const r = await ncCrear({
        venta_id: v.id, motivo: motivo.trim(),
        items: seleccion.map(({ it }) => ({ venta_item_id: it.id, cantidad: cant[it.id] as number, devuelve_stock: devuelveStock })),
      });
      void sincronizar();
      const sri = await emitirSri('nc', r.nc_id);
      await cargar(); onCambio();
      reiniciarAccion();
      setAviso({
        tipo: sri.sri_estado === 'autorizada' ? 'ok' : sri.sri_estado === 'enviada' ? 'aviso' : 'peligro',
        texto: sri.sri_estado === 'autorizada'
          ? `Nota de crédito ${r.numero} emitida y autorizada por el SRI.`
          : `Nota de crédito ${r.numero} guardada, pero todavía no está autorizada por el SRI. ${sri.mensaje ?? ''}`.trim(),
      });
    } catch (e) {
      setConfirmando(false);
      setErrorAccion(mensajeDe(e));
    } finally { setTrabajando(false); }
  };

  const esCF = v ? v.cliente_id === null : false;
  // Una autorización en el ambiente de PRUEBAS no cuenta como factura (revisión H4).
  const autorizada = v?.sri_estado === 'autorizada' && (v?.sri_ambiente ?? 2) === 2;
  const autorizadaAhora = v?.sri_estado === 'autorizada' && (v?.sri_ambiente ?? 2) === Number(config.ambiente_sri);
  // Pudo llegar al SRI y no sabemos cómo quedó: primero consultar (revisión H5).
  const porConsultar = v ? Boolean(v.clave_acceso) && (v.sri_estado === 'enviada' || (v.sri_estado === 'pendiente' && v.sri_enviado === true)
    || (v.estado === 'anulada' && v.sri_enviado === true && v.sri_estado !== 'autorizada')) : false;
  const emitida = v?.estado === 'emitida';
  const pendiente = v ? ['pendiente', 'rechazada', 'enviada'].includes(v.sri_estado) : false;
  const hayNcEmitidas = (v?.notas_credito ?? []).some((n) => n.estado === 'emitida');

  return (
    <Modal abierto onCerrar={onCerrar} titulo={v ? `Venta ${v.numero}` : 'Venta'} ancho="xl">
      {error ? (
        <p className="rounded-lg bg-peligro-claro px-3 py-3 text-lg font-semibold text-peligro-oscuro" role="alert">{error}</p>
      ) : !v ? (
        <Cargando texto="Abriendo la venta…" />
      ) : (
        <div className="grid gap-6 md:grid-cols-[1fr_auto]" data-testid="detalle-venta">
          <div className="flex min-w-0 flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <PildoraSri estado={v.sri_estado} ambiente={v.sri_ambiente} />
              {v.estado === 'anulada' ? <Pildora estado="peligro">Anulada</Pildora> : <Pildora estado="neutro">Emitida</Pildora>}
              <span className="text-base text-suave">{fechaHora(v.fecha)}</span>
            </div>
            <div>
              <p className="text-xl font-bold">{v.cliente_nombre || 'CONSUMIDOR FINAL'}</p>
              <p className="text-base tabular-nums text-suave">{formatearIdentificacion(v.cliente_identificacion ?? '')}</p>
            </div>

            {v.estado === 'anulada' ? (
              <p className="rounded-lg bg-peligro-claro px-3 py-2 text-base text-peligro-oscuro" data-testid="anulada-motivo">
                Anulada{v.anulada_en ? ` el ${fechaHora(v.anulada_en)}` : ''}. Motivo: {v.anulada_motivo}
              </p>
            ) : null}
            {v.sri_estado !== 'autorizada' && v.sri_mensaje ? <p className={cx('rounded-lg px-3 py-2 text-base', v.sri_estado === 'enviada' ? 'bg-aviso-claro text-aviso-oscuro' : 'bg-peligro-claro text-peligro-oscuro')} data-testid="mensaje-sri-detalle">SRI: {v.sri_mensaje}</p> : null}

            <ul className="divide-y divide-borde rounded-xl border border-borde" aria-label="Artículos">
              {[...v.venta_items].sort((a, b) => a.id - b.id).map((it) => (
                <li key={it.id} className="flex items-start justify-between gap-3 px-3 py-2" data-testid="detalle-item">
                  <div className="min-w-0">
                    <p className="font-bold tabular-nums">{it.codigo}</p>
                    <p className="text-base text-suave">{it.descripcion}</p>
                    <p className="text-sm tabular-nums text-suave">
                      {cantidad(it.cantidad)} × {dinero(it.precio_unit, 4).replace(/(\.\d{2}\d*?)0+$/, '$1')}{it.descuento > 0 ? ` − desc. ${dinero(it.descuento)}` : ''}
                      {devuelta(it) > 0 ? ` · devuelto ${cantidad(devuelta(it))}` : ''}
                    </p>
                  </div>
                  <Dinero valor={it.total} />
                </li>
              ))}
            </ul>

            <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-0.5 text-lg">
              <dt className="text-suave">Subtotal 15%</dt><dd className="text-right tabular-nums">{dinero(v.subtotal_iva)}</dd>
              <dt className="text-suave">Subtotal 0%</dt><dd className="text-right tabular-nums">{dinero(v.subtotal_0)}</dd>
              <dt className="text-suave">Descuento</dt><dd className="text-right tabular-nums">{dinero(v.descuento)}</dd>
              <dt className="text-suave">IVA</dt><dd className="text-right tabular-nums">{dinero(v.iva)}</dd>
              <dt className="font-display text-2xl font-extrabold uppercase">Total</dt><dd className="text-right text-2xl font-extrabold tabular-nums" data-testid="detalle-total">{dinero(v.total)}</dd>
            </dl>
            <p className="text-base" data-testid="detalle-pagos">
              <span className="text-suave">Pago: </span>
              {(v.pagos ?? []).map((p) => `${ETIQUETA_METODO[p.metodo] ?? p.metodo} ${dinero(p.monto)}`).join(' · ') || '—'}
            </p>

            {v.notas_credito.length > 0 ? (
              <div className="rounded-xl border border-borde p-3">
                <p className="mb-1 text-base font-semibold">Notas de crédito</p>
                <ul className="flex flex-col gap-1">
                  {v.notas_credito.map((n) => (
                    <li key={n.id} className="flex flex-wrap items-center gap-2 text-base" data-testid="detalle-nc">
                      <span className="font-bold tabular-nums">{n.numero}</span>
                      <span className="tabular-nums">{dinero(n.total)}</span>
                      <PildoraSri estado={n.sri_estado} />
                      <span className="text-suave">· {n.motivo}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {aviso ? (
              <p className={cx('rounded-lg px-3 py-2 text-lg font-semibold', aviso.tipo === 'ok' ? 'bg-ok-claro text-ok-oscuro' : aviso.tipo === 'peligro' ? 'bg-peligro-claro text-peligro-oscuro' : 'bg-aviso-claro text-aviso-oscuro')} role="status" data-testid="aviso-detalle">{aviso.texto}</p>
            ) : null}

            {/* ---------------- Solo propietario ---------------- */}
            <SoloRol roles={['propietario']}>
              <div className="flex flex-col gap-3 border-t border-borde pt-4" data-testid="acciones-propietario">
                {(emitida && pendiente) || porConsultar ? (
                  <div className="flex flex-wrap gap-3">
                    {emitida && pendiente && !porConsultar ? <Boton variante="secundario" icono="sync" cargando={reintentando} onClick={() => void reintentarSri()} data-testid="reintentar-sri">Reintentar envío al SRI</Boton> : null}
                    {porConsultar ? <Boton variante="secundario" icono="buscar" cargando={consultando} onClick={() => void consultarSri()} data-testid="consultar-sri">Consultar en el SRI</Boton> : null}
                  </div>
                ) : null}
                {porConsultar && emitida ? (
                  <p className="text-base text-suave">Esta factura pudo llegar al SRI. Consulte antes de anularla o de volver a enviarla.</p>
                ) : null}

                {emitida && esCF && autorizada ? (
                  <p className="rounded-lg bg-fondo-hundido px-3 py-2 text-base text-tinta" data-testid="cf-no-corregible">
                    Esta factura es a consumidor final y el SRI ya la autorizó: no se puede anular ni hacerle nota de crédito.
                  </p>
                ) : null}

                {emitida && modo === null && !(esCF && autorizada) && !porConsultar ? (
                  <div className="flex flex-wrap gap-3">
                    {!hayNcEmitidas ? <Boton variante="peligro" onClick={() => { reiniciarAccion(); setModo('anular'); }} data-testid="anular">Anular venta</Boton> : null}
                    {!esCF && autorizadaAhora && quedaPorDevolver ? <Boton variante="secundario" onClick={() => { reiniciarAccion(); setModo('nc'); }} data-testid="nota-credito">Nota de crédito</Boton> : null}
                    {!esCF && autorizadaAhora && !quedaPorDevolver ? <p className="self-center text-base text-suave" data-testid="todo-devuelto">Ya se devolvió todo con nota de crédito.</p> : null}
                  </div>
                ) : null}
                {emitida && esCF && !autorizada && modo === null ? (
                  <p className="text-sm text-suave">A consumidor final no se hacen notas de crédito.</p>
                ) : null}

                {modo === 'anular' ? (
                  <div className="flex flex-col gap-3 rounded-xl border-2 border-peligro p-3" data-testid="form-anular">
                    <p className="text-lg font-semibold">Anular la venta {v.numero}</p>
                    <p className="text-base text-suave">{REGLA_ANULAR}</p>
                    <Campo label="Motivo de la anulación" requerido value={motivo} onChange={(e) => { setMotivo(e.target.value); setErrorMotivo(null); }} error={errorMotivo} data-testid="motivo" />
                    {errorAccion ? <p role="alert" className="rounded-lg bg-peligro-claro px-3 py-2 text-lg font-semibold text-peligro-oscuro" data-testid="error-accion">{errorAccion}</p> : null}
                    {confirmando ? (
                      <Confirmacion
                        peligro verbo="Anular venta" titulo={`¿Anular la venta ${v.numero}?`}
                        mensaje="Se devolverá el stock al inventario. Esto no se puede deshacer." cargando={trabajando}
                        onConfirmar={() => void anular()} onCancelar={() => setConfirmando(false)}
                      />
                    ) : (
                      <div className="flex gap-3">
                        <Boton variante="peligro" onClick={pedirAnular} data-testid="pedir-anular">Anular venta</Boton>
                        <Boton variante="secundario" onClick={reiniciarAccion}>No, volver</Boton>
                      </div>
                    )}
                  </div>
                ) : null}

                {modo === 'nc' ? (
                  <div className="flex flex-col gap-3 rounded-xl border-2 border-borde-fuerte p-3" data-testid="form-nc">
                    <p className="text-lg font-semibold">Nota de crédito sobre {v.numero}</p>
                    <p className="text-base text-suave">Elija cuántas unidades de cada artículo se devuelven.</p>
                    <ul className="flex flex-col gap-2">
                      {lineasNc.map(({ it, disponible }) => (
                        <li key={it.id} className="flex flex-wrap items-end justify-between gap-3 rounded-lg border border-borde p-2" data-testid="nc-linea">
                          <div className="min-w-0 flex-1">
                            <p className="font-bold tabular-nums">{it.codigo}</p>
                            <p className="truncate text-base text-suave">{it.descripcion}</p>
                            <p className="text-sm text-suave">Vendido {cantidad(it.cantidad)} · se puede devolver {cantidad(disponible)}</p>
                          </div>
                          {disponible > 0 ? (
                            <div className="flex items-end gap-2">
                              <CampoNumero
                                label="Devolver" prefijo="" decimales={2} fijo={false} min={0} max={disponible}
                                valor={cant[it.id] ?? null} onCambio={(n) => setCant((c) => ({ ...c, [it.id]: n }))}
                                claseContenedor="w-28" id={`nc-${it.id}`}
                              />
                              <Boton variante="secundario" onClick={() => setCant((c) => ({ ...c, [it.id]: disponible }))}>Todo</Boton>
                            </div>
                          ) : <Pildora estado="neutro">Ya devuelto</Pildora>}
                        </li>
                      ))}
                    </ul>
                    <Casilla marcada={devuelveStock} onCambio={setDevuelveStock} etiqueta="Devolver los artículos al inventario" descripcion="Desmarque si la mercadería no regresó o está dañada." />
                    <Campo label="Motivo de la nota de crédito" requerido value={motivo} onChange={(e) => { setMotivo(e.target.value); setErrorMotivo(null); }} error={errorMotivo} data-testid="motivo" />
                    {errorAccion ? <p role="alert" className="rounded-lg bg-peligro-claro px-3 py-2 text-lg font-semibold text-peligro-oscuro" data-testid="error-accion">{errorAccion}</p> : null}
                    {confirmando ? (
                      <Confirmacion
                        verbo="Emitir nota de crédito" titulo="¿Emitir la nota de crédito?" cargando={trabajando}
                        mensaje={`Se devuelven ${seleccion.length} artículo${seleccion.length === 1 ? '' : 's'} y se envía la nota al SRI. ${devuelveStock ? 'El stock vuelve al inventario.' : 'El stock no se modifica.'}`}
                        onConfirmar={() => void emitirNc()} onCancelar={() => setConfirmando(false)}
                      />
                    ) : (
                      <div className="flex gap-3">
                        <Boton onClick={pedirNc} data-testid="pedir-nc">Emitir nota de crédito</Boton>
                        <Boton variante="secundario" onClick={reiniciarAccion}>No, volver</Boton>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            </SoloRol>
          </div>

          <div className="flex flex-col gap-3">
            <Ticket datos={ticketDesdeVenta(v)} />
            <Boton variante="secundario" icono="info" onClick={() => window.print()} data-testid="imprimir-detalle" className="self-center">Imprimir ticket</Boton>
          </div>
        </div>
      )}
    </Modal>
  );
}
