'use client';
// La venta en curso: cliente + líneas (CuerpoVenta) y totales + botón Cobrar (PieVenta).
// En escritorio van juntos en un panel fijo; en el teléfono van en una hoja con el pie pegado abajo.
import { forwardRef, useEffect, useRef, useState } from 'react';
import { Boton, Confirmacion, Icono, SoloRol, cx } from '../ui';
import { obtenerCosto, obtenerProducto, useCatalogo } from '../../lib/datos';
import { dinero, redondear } from '../../lib/formato';
import { baseLinea, type ClienteSel, type LineaVenta, type Totales } from './calculo';
import { FilaVenta } from './FilaVenta';
import { SelectorCliente, type SelectorClienteApi } from './SelectorCliente';

/** Ganancia estimada de la venta. SOLO PROPIETARIO (se monta dentro de SoloRol). */
function GananciaVenta({ lineas }: { lineas: LineaVenta[] }) {
  useCatalogo(); // vuelve a pintar si llegan costos nuevos
  let total = 0; let sinCosto = 0;
  for (const l of lineas) {
    const c = obtenerCosto(l.productoId);
    const ref = c?.costo_ultimo ?? c?.costo_promedio ?? null;
    if (ref === null) { sinCosto++; continue; }
    total += baseLinea(l.cantidad, l.precio) - l.cantidad * ref;
  }
  return (
    <p className="text-[0.95rem] text-suave" data-testid="ganancia-venta">
      Ganancia de esta venta: <span className="font-semibold tabular-nums">{dinero(redondear(total, 2))}</span>
      {sinCosto > 0 ? ` (${sinCosto} sin costo)` : ''}
    </p>
  );
}

export interface PropsCliente {
  cliente: ClienteSel | null;
  consumidorFinal: boolean;
  faltaCliente: boolean;
  onElegir: (c: ClienteSel) => void;
  onConsumidorFinal: () => void;
  onLimpiar: () => void;
}

export const CuerpoVenta = forwardRef<SelectorClienteApi, {
  lineas: LineaVenta[];
  totales: Totales;
  cliente: PropsCliente;
  precioAbierto: string | null;
  onPrecioAbierto: (clave: string | null) => void;
  onCambiarLinea: (clave: string, patch: Partial<LineaVenta>) => void;
  onQuitarLinea: (clave: string) => void;
  /** En escritorio la lista ocupa el alto libre y se desplaza sola. */
  fija?: boolean;
}>(function CuerpoVenta({ lineas, totales, cliente, precioAbierto, onPrecioAbierto, onCambiarLinea, onQuitarLinea, fija }, ref) {
  useCatalogo();
  const lista = useRef<HTMLUListElement>(null);
  const cuantas = useRef(lineas.length);
  // Al agregar un artículo nuevo, la lista baja hasta él.
  useEffect(() => {
    if (lineas.length > cuantas.current) lista.current?.lastElementChild?.scrollIntoView({ block: 'nearest' });
    cuantas.current = lineas.length;
  }, [lineas.length]);
  return (
    <div className={cx('flex flex-col', fija && 'min-h-0 flex-1')}>
      <div className="flex-none border-b border-borde p-3 sm:p-4">
        <SelectorCliente
          ref={ref} cliente={cliente.cliente} consumidorFinal={cliente.consumidorFinal} totalConIva={totales.total}
          falta={cliente.faltaCliente} onElegir={cliente.onElegir} onConsumidorFinal={cliente.onConsumidorFinal} onLimpiar={cliente.onLimpiar}
        />
      </div>
      {lineas.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center" data-testid="venta-vacia">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-fondo-hundido text-suave"><Icono nombre="vender" tam={32} /></span>
          <p className="font-display text-2xl font-bold uppercase tracking-wide text-tinta">Venta vacía</p>
          <p className="max-w-xs text-lg text-suave">Busque un producto y pulse Enter, o toque uno de la lista, para agregarlo.</p>
        </div>
      ) : (
        <ul ref={lista} className={cx('divide-y divide-borde', fija && 'min-h-0 flex-1 overflow-y-auto')} aria-label="Artículos de la venta" data-testid="lineas-venta">
          {lineas.map((l, i) => (
            <FilaVenta
              key={l.clave} linea={l} producto={obtenerProducto(l.productoId)} totalLinea={totales.porLinea[i]?.total ?? 0}
              precioAbierto={precioAbierto === l.clave} onPrecioAbierto={(ab) => onPrecioAbierto(ab ? l.clave : null)}
              onCambiar={(patch) => onCambiarLinea(l.clave, patch)} onQuitar={() => onQuitarLinea(l.clave)}
            />
          ))}
        </ul>
      )}
    </div>
  );
});

export function PieVenta({
  lineas, totales, mensaje, bloqueo, onCobrar, onVaciar,
}: {
  lineas: LineaVenta[];
  totales: Totales;
  /** Aviso que explica por qué no se puede cobrar todavía. */
  mensaje?: string | null;
  bloqueo?: string | null;
  onCobrar: () => void;
  onVaciar: () => void;
}) {
  const [pidiendo, setPidiendo] = useState(false);
  const vacia = lineas.length === 0;
  return (
    <div className="flex-none border-t-2 border-borde bg-fondo-suave p-3 sm:p-4" data-testid="pie-venta">
      {pidiendo ? (
        <Confirmacion
          peligro verbo="Vaciar venta" titulo="¿Vaciar la venta?"
          mensaje="Se quitan todos los artículos y el cliente. Todavía no se ha facturado nada."
          onConfirmar={() => { setPidiendo(false); onVaciar(); }} onCancelar={() => setPidiendo(false)}
        />
      ) : (
        <>
          <p className="flex items-baseline justify-between text-base text-suave">
            <span>Subtotal <span className="tabular-nums" data-testid="subtotal">{dinero(redondear(totales.subtotal15 + totales.subtotal0, 2))}</span></span>
            <span>IVA <span className="tabular-nums" data-testid="iva">{dinero(totales.iva)}</span></span>
          </p>
          <div className="flex items-baseline justify-between">
            <span className="font-display text-2xl font-extrabold uppercase tracking-wide text-tinta">Total</span>
            <span className="text-4xl font-extrabold tabular-nums text-tinta" data-testid="total-venta">{dinero(totales.total)}</span>
          </div>
          {mensaje ? <p className="mt-2 rounded-lg bg-aviso-claro px-3 py-2 text-base font-semibold text-aviso-oscuro" role="alert" data-testid="mensaje-cobro">{mensaje}</p> : null}
          <Boton tamano="xl" bloque className="mt-2" disabled={vacia || Boolean(bloqueo)} onClick={onCobrar} data-testid="cobrar">
            {vacia ? 'Agregue artículos' : `Cobrar ${dinero(totales.total)}`}
          </Boton>
          {bloqueo ? <p className="mt-2 text-center text-base font-semibold text-peligro">{bloqueo}</p> : null}
          <div className="mt-1 flex items-center justify-between gap-2">
            <SoloRol roles={['propietario']} fallback={<span />}><GananciaVenta lineas={lineas} /></SoloRol>
            {!vacia ? <button type="button" onClick={() => setPidiendo(true)} className="min-h-10 shrink-0 whitespace-nowrap rounded-lg px-2 text-base font-semibold text-suave underline underline-offset-2 hover:text-peligro" data-testid="vaciar">Vaciar venta</button> : null}
          </div>
        </>
      )}
    </div>
  );
}
