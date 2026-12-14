// Recibo de abono de 80 mm (el ticket de la factura es el de la caja: ../venta/Ticket). Es solo presentación;
// se muestra en pantalla (vista previa) y dentro de <Imprimible> para imprimir.
import { dinero, fechaHora } from '@/lib/formato';
import type { Config, CuentaAbono } from '@/lib/tipos';
import type { FilaCuenta } from './consultas';
import { nombreMetodo } from './util';

type Negocio = Pick<Config, 'razon_social' | 'nombre_comercial' | 'ruc' | 'direccion' | 'telefono'>;

function Cabecera({ n }: { n: Negocio }) {
  return (
    <div className="text-center">
      <p className="text-[1.05em] font-bold uppercase">{n.nombre_comercial || n.razon_social || 'Mi negocio'}</p>
      {n.razon_social && n.nombre_comercial && n.razon_social !== n.nombre_comercial ? <p>{n.razon_social}</p> : null}
      {n.ruc ? <p>RUC {n.ruc}</p> : null}
      {n.direccion ? <p>{n.direccion}</p> : null}
      {n.telefono ? <p>Tel. {n.telefono}</p> : null}
    </div>
  );
}
const Raya = () => <p className="my-1.5 border-t border-dashed border-black" aria-hidden="true" />;
const Fila = ({ a, b, fuerte }: { a: string; b: string; fuerte?: boolean }) => (
  <p className={`flex justify-between gap-2 tabular-nums ${fuerte ? 'font-bold' : ''}`}><span>{a}</span><span>{b}</span></p>
);

export function ReciboAbono({ negocio, cuenta, abono, usuario }: {
  negocio: Negocio; cuenta: FilaCuenta; abono: CuentaAbono; usuario: string | null;
}) {
  return (
    <div className="font-mono text-[12px] leading-snug text-black" data-testid="recibo-abono">
      <Cabecera n={negocio} />
      <Raya />
      <p className="text-center font-bold uppercase">Recibo de abono N.º {abono.id}</p>
      <p className="text-center">{fechaHora(abono.fecha)}</p>
      <Raya />
      <p>Cliente: {cuenta.cliente_nombre}</p>
      {cuenta.cliente_identificacion ? <p>Identificación: {cuenta.cliente_identificacion}</p> : null}
      <p>Cuenta N.º {cuenta.id}</p>
      <Raya />
      <Fila a={`Pago en ${nombreMetodo(abono.metodo).toLowerCase()}`} b={dinero(abono.monto)} fuerte />
      <Fila a="Total de la cuenta" b={dinero(cuenta.total)} />
      <Fila a="Abonado hasta hoy" b={dinero(cuenta.abonado)} />
      <Fila a="Saldo actual" b={dinero(cuenta.saldo)} fuerte />
      <Raya />
      {usuario ? <p>Recibido por: {usuario}</p> : null}
      <p className="mt-1 text-center">Este recibo no es una factura.</p>
    </div>
  );
}
