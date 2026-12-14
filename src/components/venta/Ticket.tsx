'use client';
// Ticket de 80 mm. Lo usan la caja (después de facturar) y el historial (reimpresión).
// Al imprimir sale SOLO el ticket: se pinta una copia en un contenedor propio del <body> y el CSS de
// impresión (incluido aquí, acotado a esta clase) oculta todo lo demás.
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useConfig } from '../../lib/datos';
import { cantidad, dinero, fechaHora, formatearIdentificacion } from '../../lib/formato';
import type { EstadoSri, MetodoPago, PagoVenta, Venta, VentaItem } from '../../lib/tipos';

export interface TicketDatos {
  numero: string;
  fecha: string;
  cliente_nombre: string | null;
  cliente_identificacion: string | null;
  items: Pick<VentaItem, 'codigo' | 'descripcion' | 'cantidad' | 'precio_unit' | 'descuento' | 'total'>[];
  subtotal_iva: number;
  subtotal_0: number;
  descuento: number;
  iva: number;
  total: number;
  pagos: PagoVenta[] | null;
  sri_estado: EstadoSri;
  clave_acceso: string | null;
  anulada?: boolean;
  recibido?: number | null;
  cambio?: number | null;
}

export type VentaConItems = Venta & { venta_items: VentaItem[] };

export function ticketDesdeVenta(v: VentaConItems, extra: { recibido?: number | null; cambio?: number | null } = {}): TicketDatos {
  return {
    numero: v.numero, fecha: v.fecha, cliente_nombre: v.cliente_nombre, cliente_identificacion: v.cliente_identificacion,
    items: [...(v.venta_items ?? [])].sort((a, b) => a.id - b.id),
    subtotal_iva: v.subtotal_iva, subtotal_0: v.subtotal_0, descuento: v.descuento, iva: v.iva, total: v.total,
    pagos: v.pagos, sri_estado: v.sri_estado, clave_acceso: v.clave_acceso, anulada: v.estado === 'anulada',
    recibido: extra.recibido ?? null, cambio: extra.cambio ?? null,
  };
}

export const ETIQUETA_METODO: Record<MetodoPago, string> = {
  efectivo: 'Efectivo', transferencia: 'Transferencia', tarjeta: 'Tarjeta', credito: 'Crédito',
};

const CSS_IMPRESION = `
.facturador-ticket-impresion{display:none}
@media print{
  @page{size:80mm auto;margin:0}
  html,body{background:#fff!important;margin:0!important;padding:0!important;height:auto!important;overflow:visible!important}
  body>*:not(.facturador-ticket-impresion){display:none!important}
  .facturador-ticket-impresion{display:block!important;width:80mm;margin:0;padding:3mm 4mm;color:#000;background:#fff}
}`;

/** Encabezado gráfico del ticket. Vacío a propósito: el ticket muestra el nombre del negocio de Ajustes.
 *  Para poner el logo propio del negocio, dibújelo aquí en negro (el ticket se imprime en blanco y negro). */
function LogoNegro() {
  return null;
}

/** Precio unitario sin IVA: 2 decimales, o hasta 4 si hacen falta (venta al corte). */
const precioTicket = (v: number) => `$${v.toFixed(4).replace(/(\.\d{2}\d*?)0+$/, '$1')}`;
const grupos4 = (c: string) => c.replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim();

function Linea({ izq, der, fuerte }: { izq: ReactNode; der: ReactNode; fuerte?: boolean }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontWeight: fuerte ? 700 : 400 }}>
      <span>{izq}</span><span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{der}</span>
    </div>
  );
}
const Raya = () => <div style={{ borderTop: '1px dashed #000', margin: '6px 0' }} />;

function Contenido({ d }: { d: TicketDatos }) {
  const { config } = useConfig();
  const autorizada = d.sri_estado === 'autorizada';
  const negocio = config.nombre_comercial || config.razon_social || 'Mi negocio';
  return (
    <div style={{ fontSize: 12, lineHeight: 1.35, color: '#000', fontFamily: 'var(--font-cuerpo), system-ui, sans-serif' }}>
      <LogoNegro />
      <div style={{ textAlign: 'center', marginTop: 6 }}>
        <div style={{ fontWeight: 700 }}>{config.razon_social || negocio}</div>
        {config.ruc ? <div>RUC {config.ruc}</div> : null}
        {config.direccion ? <div>{config.direccion}</div> : null}
        {config.telefono ? <div>Tel. {config.telefono}</div> : null}
        {config.obligado_contabilidad ? <div>Obligado a llevar contabilidad</div> : null}
        {config.leyenda_regimen ? <div>{config.leyenda_regimen}</div> : null}
      </div>
      <Raya />
      <div style={{ textAlign: 'center', fontWeight: 700, fontSize: 13 }}>FACTURA {d.numero}</div>
      {d.anulada ? <div style={{ textAlign: 'center', fontWeight: 800, border: '2px solid #000', margin: '4px 0', padding: 2 }}>ANULADA</div> : null}
      <div>Fecha: {fechaHora(d.fecha)}</div>
      <div>Cliente: {d.cliente_nombre || 'CONSUMIDOR FINAL'}</div>
      <div>Identificación: {d.cliente_identificacion ? formatearIdentificacion(d.cliente_identificacion) : '9999999999999'}</div>
      <Raya />
      {d.items.map((it, i) => (
        <div key={i} style={{ marginBottom: 4 }}>
          <div>{it.codigo} · {it.descripcion}</div>
          <Linea izq={`${cantidad(it.cantidad)} × ${precioTicket(it.precio_unit)}`} der={dinero(it.total)} />
          {it.descuento > 0 ? <Linea izq="Descuento" der={`-${dinero(it.descuento)}`} /> : null}
        </div>
      ))}
      <Raya />
      <Linea izq="Subtotal 15%" der={dinero(d.subtotal_iva)} />
      <Linea izq="Subtotal 0%" der={dinero(d.subtotal_0)} />
      {d.descuento > 0 ? <Linea izq="Descuento" der={dinero(d.descuento)} /> : null}
      <Linea izq="IVA 15%" der={dinero(d.iva)} />
      <div style={{ fontSize: 15 }}><Linea izq="TOTAL" der={dinero(d.total)} fuerte /></div>
      <Raya />
      {(d.pagos ?? []).map((p, i) => <Linea key={i} izq={ETIQUETA_METODO[p.metodo] ?? p.metodo} der={dinero(p.monto)} />)}
      {d.recibido != null && d.recibido > 0 ? <Linea izq="Recibido" der={dinero(d.recibido)} /> : null}
      {d.cambio != null && d.cambio > 0 ? <Linea izq="Cambio" der={dinero(d.cambio)} fuerte /> : null}
      <Raya />
      {autorizada && d.clave_acceso ? (
        <div style={{ wordBreak: 'break-word' }}>
          <div style={{ fontWeight: 700 }}>Clave de acceso:</div>
          <div style={{ fontVariantNumeric: 'tabular-nums' }}>{grupos4(d.clave_acceso)}</div>
          {d.clave_acceso.charAt(23) === '1' ? (
            <div style={{ marginTop: 4, border: '2px solid #000', padding: 4, textAlign: 'center', fontWeight: 800 }}>
              AMBIENTE DE PRUEBAS — NO ES UNA FACTURA VÁLIDA
            </div>
          ) : null}
        </div>
      ) : (
        <div style={{ border: '2px solid #000', padding: 4, textAlign: 'center', fontWeight: 800 }}>
          NO ES UNA FACTURA VÁLIDA TODAVÍA — FALTA LA AUTORIZACIÓN DEL SRI
        </div>
      )}
      {!autorizada && d.clave_acceso ? (
        <div style={{ wordBreak: 'break-word', marginTop: 4 }}>Clave de acceso: {grupos4(d.clave_acceso)}</div>
      ) : null}
      <div style={{ textAlign: 'center', marginTop: 8 }}>¡Gracias por su compra!</div>
    </div>
  );
}

/**
 * Ticket de 80 mm. `<Ticket datos={ticketDesdeVenta(venta)} />`. Use una sola instancia a la vez por pantalla
 * (la copia de impresión se agrega al <body>).
 */
export function Ticket({ datos, className }: { datos: TicketDatos; className?: string }) {
  const [montado, setMontado] = useState(false);
  useEffect(() => setMontado(true), []);
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: CSS_IMPRESION }} />
      <div
        data-testid="ticket" className={className}
        style={{ width: 302, maxWidth: '100%', margin: '0 auto', background: '#fff', color: '#000', padding: '12px 14px', border: '1px solid #E4DDD5', boxShadow: '0 1px 2px rgba(31,27,24,.1)' }}
      >
        <Contenido d={datos} />
      </div>
      {montado ? createPortal(<div className="facturador-ticket-impresion" data-testid="ticket-impresion"><Contenido d={datos} /></div>, document.body) : null}
    </>
  );
}
