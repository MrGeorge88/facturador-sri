'use client';
// Ticket de la factura de una cuenta ya cerrada: vista previa, impresión de 80 mm y reintento del SRI.
import { useCallback, useEffect, useState } from 'react';
import { mensajeDe, useConfig } from '@/lib/datos';
import { Boton, Cargando, Modal, Pildora, useToast } from '@/components/ui';
import { estadoSri } from '@/lib/sriEstado';
import { cargarVenta, emitirFactura, type VentaCompleta } from './consultas';
import { Ticket, ticketDesdeVenta } from '../venta/Ticket';

export function FacturaModal({ ventaId, abierto, onCerrar, mensajeSri, onCambio }: {
  ventaId: number | null; abierto: boolean; onCerrar: () => void;
  /** Mensaje que devolvió el SRI al emitir (si lo hubo). */
  mensajeSri?: string | null;
  /** Se llama cuando cambia el estado del SRI (para refrescar la pantalla de atrás). */
  onCambio?: () => void;
}) {
  const toast = useToast();
  const { config } = useConfig();
  const [datos, setDatos] = useState<VentaCompleta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reintentando, setReintentando] = useState(false);
  const [mensaje, setMensaje] = useState<string | null>(mensajeSri ?? null);

  const cargar = useCallback(async () => {
    if (!ventaId) return;
    try { setDatos(await cargarVenta(ventaId)); setError(null); } catch (e) { setError(mensajeDe(e)); }
  }, [ventaId]);
  useEffect(() => { if (abierto) { setDatos(null); void cargar(); } }, [abierto, cargar]);
  useEffect(() => { setMensaje(mensajeSri ?? null); }, [mensajeSri, ventaId]);

  const reintentar = async () => {
    if (!ventaId) return;
    setReintentando(true);
    const r = await emitirFactura(ventaId);
    setMensaje(r.mensaje ?? null);
    await cargar();
    setReintentando(false);
    onCambio?.();
    if (r.sri_estado === 'autorizada') toast.ok(config.ambiente_sri === 1 ? 'Autorizada solo en el ambiente de PRUEBAS: no es una factura válida.' : 'El SRI autorizó la factura.'); else toast.aviso('La factura sigue sin autorización del SRI.');
  };

  const estado = datos?.venta.sri_estado ?? 'pendiente';
  const ambiente = datos?.venta.sri_ambiente ?? null;
  const p = estadoSri(estado, ambiente);
  const pie = datos ? (
    <>
      {estado === 'pendiente' || estado === 'rechazada' || estado === 'enviada' ? (
        <Boton variante="secundario" cargando={reintentando} onClick={reintentar}>Reintentar envío al SRI</Boton>
      ) : null}
      <Boton variante="secundario" onClick={onCerrar}>Cerrar</Boton>
      <Boton icono="caja" tamano="lg" onClick={() => window.print()} data-testid="imprimir-ticket">Imprimir ticket</Boton>
    </>
  ) : undefined;

  return (
    <>
      <Modal abierto={abierto} onCerrar={onCerrar} titulo={datos ? `Factura ${datos.venta.numero}` : 'Factura'} ancho="md" pie={pie}>
        {error ? <p role="alert" className="text-base font-medium text-peligro">{error}</p> : null}
        {!datos && !error ? <Cargando texto="Cargando la factura…" /> : null}
        {datos ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Pildora estado={p.tono}>{p.largo}</Pildora>
            </div>
            {estado !== 'autorizada' ? (
              <p className={estado === 'enviada' ? 'text-base text-suave' : 'text-base font-semibold text-peligro-oscuro'} data-testid="factura-no-valida">
                {estado === 'pendiente'
                  ? 'La factura ya quedó registrada en el sistema, pero todavía no llegó al SRI. No la entregue como factura válida hasta que esté autorizada.'
                  : 'Falta la autorización del SRI para que sea una factura válida.'}
                {mensaje ? ` Mensaje: ${mensaje.length > 160 ? `${mensaje.slice(0, 160)}…` : mensaje}` : ''}
              </p>
            ) : null}
            <div className="bg-fondo-suave py-2">
              <Ticket datos={ticketDesdeVenta({ ...datos.venta, venta_items: datos.items })} />
            </div>
          </div>
        ) : null}
      </Modal>
    </>
  );
}
