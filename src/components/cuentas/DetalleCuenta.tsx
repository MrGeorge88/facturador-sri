'use client';
import { useCallback, useEffect, useState } from 'react';
import { Boton, Cargando, Dinero, EncabezadoPagina, Modal, Pildora, Tarjeta, Vacio, useToast } from '@/components/ui';
import { cuentaQuitar, mensajeDe, sincronizar, useConfig } from '@/lib/datos';
import { dinero, fechaCorta } from '@/lib/formato';
import type { CuentaItem } from '@/lib/tipos';
import { AbonosCuenta } from './AbonosCuenta';
import { BuscadorAgregar } from './BuscadorAgregar';
import { CerrarCuenta, type ResultadoCierre } from './CerrarCuenta';
import { cargarDetalle, type Detalle } from './consultas';
import { textoEstadoCuenta } from './estadoCuenta';
import { FacturaModal } from './FacturaModal';
import { ItemsCuenta } from './ItemsCuenta';
import { estadoAntiguedad, telefonoWhatsapp, textoDias } from './util';

export function DetalleCuenta({ id }: { id: number }) {
  const toast = useToast();
  const { config } = useConfig();
  const [d, setD] = useState<Detalle | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cerrando, setCerrando] = useState(false);
  const [factura, setFactura] = useState<{ ventaId: number; mensaje: string | null } | null>(null);
  const [texto, setTexto] = useState<string | null>(null);

  const recargar = useCallback(async () => {
    try { setD(await cargarDetalle(id)); setError(null); } catch (e) { setError(mensajeDe(e)); } finally { setCargando(false); }
  }, [id]);
  useEffect(() => { void recargar(); }, [recargar]);

  if (cargando) return <Cargando texto="Cargando la cuenta…" />;
  if (error && !d) return <Vacio icono="alerta" titulo="No se pudo cargar la cuenta" texto={error} accion={<Boton onClick={() => { setCargando(true); void recargar(); }}>Reintentar</Boton>} />;
  if (!d) return <Vacio icono="cuentas" titulo="Esa cuenta no existe" accion={<Boton href="/cuentas">Ir a Cuentas</Boton>} />;

  const { cuenta, items, abonos, nombres } = d;
  const abierta = cuenta.estado === 'abierta';
  const cerrada = !abierta;

  const quitar = async (it: CuentaItem) => {
    try {
      await cuentaQuitar(it.id);
      toast.ok(`Quitado: ${it.descripcion}. El stock volvió al inventario.`);
      await Promise.all([recargar(), sincronizar().catch(() => undefined)]);
    } catch (e) {
      toast.error(e); // p. ej. "Solo puede quitar ítems que usted agregó hoy. Pida al propietario."
      throw e;
    }
  };

  const whatsapp = async () => {
    const msg = textoEstadoCuenta(d, config.nombre_comercial || config.razon_social || 'Mi negocio');
    const tel = telefonoWhatsapp(cuenta.cliente_telefono);
    if (tel) {
      window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
      toast.info('Se abrió WhatsApp con el mensaje listo. Falta que usted lo envíe desde allí.');
    } else {
      try { await navigator.clipboard.writeText(msg); toast.aviso('Este cliente no tiene un teléfono válido. Copié el estado de cuenta: péguelo en WhatsApp.'); }
      catch { toast.aviso('Este cliente no tiene un teléfono válido. Copie el texto de la ventana y péguelo en WhatsApp.'); }
      setTexto(msg);
    }
  };

  const hecho = async (r: ResultadoCierre) => {
    setCerrando(false);
    setFactura({ ventaId: r.ventaId, mensaje: r.sri.mensaje ?? null });
    toast.ok(`Cuenta cerrada. Factura ${r.numero}${r.sri.sri_estado === 'autorizada' ? (Number(config.ambiente_sri) === 1 ? ' autorizada solo en PRUEBAS (no es válida)' : ' autorizada por el SRI') : ' registrada (pendiente de autorización del SRI)'}.`);
    await recargar();
  };

  return (
    <>
      <EncabezadoPagina
        atras={{ href: '/cuentas', texto: 'Cuentas' }}
        titulo={cuenta.cliente_nombre ?? 'Cuenta'}
        subtitulo={<>{cuenta.cliente_identificacion} · Cuenta N.º {cuenta.id}{cuenta.cliente_telefono ? ` · ${cuenta.cliente_telefono}` : ''}</>}
        acciones={(
          <>
            {abierta ? <Pildora estado={estadoAntiguedad(cuenta.dias_abierta)}>{cuenta.dias_abierta <= 0 ? 'Abierta hoy' : `Abierta hace ${textoDias(cuenta.dias_abierta)}`}</Pildora> : <Pildora estado="ok">Cerrada</Pildora>}
            <Boton variante="secundario" onClick={whatsapp} data-testid="whatsapp">Enviar estado de cuenta por WhatsApp</Boton>
          </>
        )}
      />
      {cuenta.nota ? <p className="-mt-2 mb-3 text-base text-suave">Nota: {cuenta.nota}</p> : null}

      {/* Totales siempre a la vista */}
      <div className="sticky top-[var(--alto-encabezado,64px)] z-20 -mx-4 mb-4 border-b-2 border-borde bg-white px-4 py-2 md:-mx-8 md:px-8" data-testid="barra-totales">
        <div className="grid grid-cols-3 items-end gap-2 text-center sm:text-left">
          <div><p className="text-sm font-semibold uppercase text-suave">Total</p><Dinero valor={cuenta.total} grande /></div>
          <div><p className="text-sm font-semibold uppercase text-suave">Abonado</p><Dinero valor={cuenta.abonado} grande /></div>
          <div><p className="text-sm font-semibold uppercase text-suave">{cerrada ? 'Cobrado al cerrar' : 'Saldo'}</p><span className={`whitespace-nowrap text-2xl font-extrabold tabular-nums sm:text-3xl ${cerrada ? 'text-tinta' : 'text-marca'}`} data-testid="saldo">{dinero(cuenta.saldo)}</span></div>
        </div>
      </div>

      {!abierta ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-ok bg-ok-claro p-4">
          <p className="text-lg font-semibold">Cuenta cerrada el {fechaCorta(cuenta.cerrada_en)}{d.numeroFactura ? ` · Factura ${d.numeroFactura}` : ''}</p>
          {cuenta.venta_id ? <Boton variante="secundario" onClick={() => setFactura({ ventaId: cuenta.venta_id!, mensaje: null })} data-testid="ver-factura">Ver factura e imprimir</Boton> : null}
        </div>
      ) : (
        <div className="mb-4"><BuscadorAgregar cuentaId={cuenta.id} onAgregado={recargar} /></div>
      )}

      <div className="space-y-4">
        <Tarjeta titulo={`Artículos (${items.length})`}>
          <ItemsCuenta items={items} nombres={nombres} editable={abierta} onQuitar={quitar} />
        </Tarjeta>

        <Tarjeta titulo="Totales">
          <dl className="space-y-1 text-lg" data-testid="totales">
            <div className="flex justify-between"><dt>Subtotal</dt><dd className="tabular-nums">{dinero(cuenta.subtotal)}</dd></div>
            <div className="flex justify-between"><dt>IVA</dt><dd className="tabular-nums">{dinero(cuenta.iva)}</dd></div>
            <div className="flex justify-between font-bold"><dt>Total</dt><dd className="tabular-nums">{dinero(cuenta.total)}</dd></div>
            <div className="flex justify-between"><dt>Abonado</dt><dd className="tabular-nums">− {dinero(cuenta.abonado)}</dd></div>
            <div className="flex justify-between border-t-2 border-borde-fuerte pt-2 text-2xl font-extrabold"><dt>{cerrada ? 'Cobrado al cerrar' : 'Saldo'}</dt><dd className="tabular-nums">{dinero(cuenta.saldo)}</dd></div>
          </dl>
        </Tarjeta>

        <AbonosCuenta detalle={d} editable={abierta} onCambio={recargar} />

        {abierta ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-end">
            <Boton tamano="xl" onClick={() => setCerrando(true)} disabled={items.length === 0} data-testid="cerrar-y-facturar">Cerrar y facturar</Boton>
          </div>
        ) : null}

        <p className="text-base text-suave" data-testid="nota-sri">
          El SRI espera la factura cuando se entrega la mercadería: esta cuenta es solo un control interno, ciérrela y facture seguido (como máximo una vez al mes).
        </p>
      </div>

      {abierta ? <CerrarCuenta detalle={d} abierto={cerrando} onCerrar={() => setCerrando(false)} onHecho={hecho} /> : null}
      <FacturaModal ventaId={factura?.ventaId ?? null} abierto={factura !== null} mensajeSri={factura?.mensaje} onCerrar={() => setFactura(null)} onCambio={() => void recargar()} />

      <Modal
        abierto={texto !== null} onCerrar={() => setTexto(null)} titulo="Estado de cuenta" ancho="md"
        pie={<><Boton variante="secundario" onClick={() => setTexto(null)}>Cerrar</Boton><Boton onClick={() => { void navigator.clipboard?.writeText(texto ?? '').then(() => toast.ok('Texto copiado'), () => toast.aviso('No se pudo copiar: seleccione el texto y cópielo.')); }}>Copiar texto</Boton></>}
      >
        <textarea readOnly value={texto ?? ''} rows={14} className="w-full rounded-lg border-2 border-borde-fuerte p-3 font-mono text-sm" aria-label="Texto del estado de cuenta" onFocus={(e) => e.currentTarget.select()} />
      </Modal>
    </>
  );
}
