'use client';
// Facturas emitidas que el SRI todavía no autorizó. Aparece en rojo arriba del hub solo si hay.
import { useState } from 'react';
import { Boton, Tabla, type Columna } from '../ui';
import { dinero, fechaHora } from '../../lib/formato';
import { pendientesSri, type PendienteSri } from './consultas';
import { PildoraSri } from './piezas';
import { useCarga } from './useCarga';


export function Pendientes() {
  const { datos } = useCarga(() => pendientesSri(50), []);
  const [abierta, setAbierta] = useState(false);
  if (!datos || datos.total === 0) return null;
  const sumaVista = Math.round(datos.filas.reduce((s, f) => s + Number(f.total), 0) * 100) / 100;
  const cols: Columna<PendienteSri>[] = [
    { clave: 'numero', titulo: 'Número', principal: true },
    { clave: 'fecha', titulo: 'Fecha', render: (f) => fechaHora(f.fecha) },
    { clave: 'cliente', titulo: 'Cliente', render: (f) => f.cliente_nombre || 'Consumidor final' },
    { clave: 'total', titulo: 'Total', numerica: true, render: (f) => dinero(f.total) },
    { clave: 'sri', titulo: 'Estado', render: (f) => <PildoraSri estado={f.sri_estado} /> },
  ];
  return (
    <section role="alert" data-testid="pendientes-sri" className="rounded-xl border-2 border-peligro bg-peligro-claro p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-80">
          <h2 className="font-display text-xl font-bold uppercase tracking-wide text-peligro-oscuro">
            <span data-testid="pendientes-n">{datos.total}</span> {datos.total === 1 ? 'factura sin autorizar' : 'facturas sin autorizar'} por el SRI
          </h2>
          <p className="text-base text-tinta">
            <strong className="text-peligro-oscuro">Estas ventas aún no son facturas válidas.</strong>{' '}
            Falta enviarlas al SRI y esperar su autorización.{' '}
            <span className="text-suave">{datos.total > datos.filas.length ? `Se listan las ${datos.filas.length} más antiguas.` : `Suman ${dinero(sumaVista)}.`}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Boton variante="secundario" aria-expanded={abierta} onClick={() => setAbierta((t) => !t)}>{abierta ? 'Ocultar la lista' : `Ver la lista (${datos.filas.length})`}</Boton>
          <Boton href="/vender/historial">Ir al historial de ventas</Boton>
        </div>
      </div>
      {abierta ? (
        <div className="mt-3 rounded-xl bg-white" data-testid="pendientes-lista">
          <Tabla columnas={cols} filas={datos.filas} idFila={(f) => f.id} />
        </div>
      ) : null}
    </section>
  );
}
