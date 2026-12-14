'use client';
// Una línea de la venta: cantidad, precio, total, quitar y avisos. El control de precio del propietario vive en PanelPrecio.
import { useEffect, useRef, useState } from 'react';
import { Icono, SoloRol, cx } from '../ui';
import { precioMinimoCajero, useConfig } from '../../lib/datos';
import { cantidad as fmtCantidad, dinero, leerNumero, redondear } from '../../lib/formato';
import type { Producto } from '../../lib/tipos';
import {
  cantidadMinima, decimalesCantidad, dineroUnidad, esCm, precioDesdePvpUnidad, pvpUnidad, type LineaVenta,
} from './calculo';
import { InfoMargenLinea, PanelPrecio } from './PanelPrecio';

function Cantidad({ valor, unidad, onCambio }: { valor: number; unidad: string; onCambio: (n: number) => void }) {
  const dec = decimalesCantidad(unidad);
  const min = cantidadMinima(unidad);
  const paso = esCm(unidad) ? 10 : 1;
  // Mientras se tipea se muestra lo tipeado; si no, siempre el valor real (sin esperar a un efecto).
  const [texto, setTexto] = useState<string | null>(null);
  const cambiar = (t: string) => {
    if (!/^[\d.,]*$/.test(t)) return;
    setTexto(t);
    const n = leerNumero(t);
    if (n !== null && n >= min) onCambio(redondear(n, dec));
  };
  return (
    <div className="flex items-center" role="group" aria-label="Cantidad">
      <button
        type="button" aria-label="Quitar uno" disabled={valor <= min} data-testid="menos"
        onClick={() => onCambio(redondear(Math.max(min, valor - paso), dec))}
        className="flex h-12 w-12 flex-none items-center justify-center rounded-l-lg border-2 border-borde-fuerte bg-white text-2xl font-bold hover:bg-fondo-suave disabled:opacity-40"
      >−</button>
      <input
        type="text" inputMode={dec > 0 ? 'decimal' : 'numeric'} aria-label="Cantidad" data-testid="cantidad"
        value={texto ?? fmtCantidad(valor)} autoComplete="off"
        onFocus={(e) => { setTexto(fmtCantidad(valor)); e.currentTarget.select(); }}
        onBlur={() => setTexto(null)}
        onChange={(e) => cambiar(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.currentTarget as HTMLInputElement).blur(); } }}
        className="h-12 w-[4.25rem] border-y-2 border-borde-fuerte bg-white text-center text-xl font-bold tabular-nums text-tinta"
      />
      <button
        type="button" aria-label="Agregar uno" data-testid="mas"
        onClick={() => onCambio(redondear(valor + paso, dec))}
        className="flex h-12 w-12 flex-none items-center justify-center rounded-r-lg border-2 border-borde-fuerte bg-white text-2xl font-bold hover:bg-fondo-suave"
      >+</button>
    </div>
  );
}

/** Precio editable del cajero: solo hasta el piso que permite la configuración. */
function PrecioCajero({ linea, producto, onPrecio }: { linea: LineaVenta; producto: Producto | undefined; onPrecio: (p: number) => void }) {
  const { config } = useConfig();
  const limite = config.descuento_max_cajero ?? 0;
  const actual = pvpUnidad(linea.precio, linea.iva, linea.unidad);
  const [texto, setTexto] = useState(actual.toFixed(esCm(linea.unidad) ? 4 : 2));
  const [aviso, setAviso] = useState<string | null>(null);
  const enfocado = useRef(false);
  useEffect(() => { if (!enfocado.current) setTexto(actual.toFixed(esCm(linea.unidad) ? 4 : 2)); }, [actual, linea.unidad]);

  if (!(limite > 0) || !producto) {
    return <span className="text-xl font-bold tabular-nums" data-testid="precio-fijo">{dineroUnidad(actual, linea.unidad)}</span>;
  }
  const piso = precioMinimoCajero(producto, limite);
  const pisoPvp = pvpUnidad(piso, linea.iva, linea.unidad);
  const confirmar = () => {
    enfocado.current = false;
    const v = leerNumero(texto);
    if (v === null || v < 0) { setTexto(actual.toFixed(esCm(linea.unidad) ? 4 : 2)); return; }
    let precio = precioDesdePvpUnidad(v, linea.iva, linea.unidad);
    if (precio < piso) { precio = piso; setAviso(`El precio mínimo es ${dineroUnidad(pisoPvp, linea.unidad)}.`); } else setAviso(null);
    onPrecio(precio);
    setTexto(pvpUnidad(precio, linea.iva, linea.unidad).toFixed(esCm(linea.unidad) ? 4 : 2));
  };
  return (
    <div className="flex flex-col items-start">
      <label className="relative block">
        <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center font-semibold text-suave">$</span>
        <input
          type="text" inputMode="decimal" aria-label="Precio con IVA" data-testid="precio-cajero" value={texto} autoComplete="off"
          onFocus={(e) => { enfocado.current = true; e.currentTarget.select(); }}
          onChange={(e) => { if (/^[\d.,]*$/.test(e.target.value)) setTexto(e.target.value); }}
          onBlur={confirmar}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.currentTarget as HTMLInputElement).blur(); } }}
          className="h-12 w-28 rounded-lg border-2 border-borde-fuerte bg-white pl-6 pr-2 text-right text-xl font-bold tabular-nums text-tinta"
        />
      </label>
      <span className={cx('text-sm', aviso ? 'font-semibold text-aviso-oscuro' : 'text-tenue')} data-testid="piso-precio" role={aviso ? 'alert' : undefined}>
        {aviso ?? `Mínimo ${dineroUnidad(pisoPvp, linea.unidad)}`}
      </span>
    </div>
  );
}

export function FilaVenta({
  linea, producto, totalLinea, precioAbierto, onPrecioAbierto, onCambiar, onQuitar,
}: {
  linea: LineaVenta;
  producto: Producto | undefined;
  /** Total de la línea con IVA (vista previa). */
  totalLinea: number;
  precioAbierto: boolean;
  onPrecioAbierto: (abrir: boolean) => void;
  onCambiar: (patch: Partial<LineaVenta>) => void;
  onQuitar: () => void;
}) {
  const { config } = useConfig();
  const exceso = producto ? linea.cantidad > producto.stock : false;
  const permitido = config.permitir_stock_negativo;
  const pvpU = pvpUnidad(linea.precio, linea.iva, linea.unidad);
  const vigenteU = producto ? pvpUnidad(producto.precio_oferta ?? producto.precio, linea.iva, linea.unidad) : pvpU;
  const cambiado = Math.abs(pvpU - vigenteU) > 0.00005;
  return (
    <li className="px-3 py-2 sm:px-4" data-testid="fila-venta" data-codigo={linea.codigo}>
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate" title={`${linea.codigo} · ${linea.nombre}`}>
          <span className="text-lg font-bold tabular-nums text-tinta">{linea.codigo}</span>
          <span className="text-base text-suave"> · {linea.nombre}</span>
        </p>
        <button
          type="button" onClick={onQuitar} aria-label={`Quitar ${linea.codigo} de la venta`} data-testid="quitar-linea"
          className="-mr-1 flex h-10 w-10 flex-none items-center justify-center rounded-lg text-suave hover:bg-peligro-claro hover:text-peligro"
        >
          <Icono nombre="cerrar" tam={20} />
        </button>
      </div>

      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <Cantidad valor={linea.cantidad} unidad={linea.unidad} onCambio={(n) => onCambiar({ cantidad: n })} />
        <div className="flex items-start gap-3">
          <div className="flex flex-col items-end">
            <SoloRol roles={['propietario']} fallback={<PrecioCajero linea={linea} producto={producto} onPrecio={(p) => onCambiar({ precio: p })} />}>
              <button
                type="button" onClick={() => onPrecioAbierto(!precioAbierto)} aria-expanded={precioAbierto} data-testid="abrir-precio"
                aria-label={`Precio de ${linea.codigo}: ${dineroUnidad(pvpU, linea.unidad)}. Tocar para cambiar`}
                className={cx(
                  'flex min-h-12 items-center gap-1.5 rounded-lg border-2 px-3 text-xl font-bold tabular-nums',
                  precioAbierto ? 'border-tinta bg-fondo-suave' : cambiado ? 'border-aviso bg-aviso-claro/60' : 'border-borde-fuerte bg-white hover:bg-fondo-suave',
                )}
              >
                {dineroUnidad(pvpU, linea.unidad)}
                <Icono nombre="abajo" tam={18} className={cx('text-suave transition-transform', precioAbierto && 'rotate-180')} />
              </button>
            </SoloRol>
            {cambiado ? <span className="text-sm tabular-nums text-suave line-through">{dineroUnidad(vigenteU, linea.unidad)}</span> : null}
          </div>
          <p className="min-w-[5.5rem] pt-2.5 text-right text-xl font-bold tabular-nums text-tinta" data-testid="total-linea">{dinero(totalLinea)}</p>
        </div>
      </div>

      {exceso && producto ? (
        <p
          className={cx('mt-1.5 rounded-md px-2 py-1 text-[0.95rem] font-semibold', permitido ? 'bg-aviso-claro text-aviso-oscuro' : 'bg-peligro-claro text-peligro-oscuro')}
          role="alert" data-testid="aviso-stock"
        >
          {permitido
            ? `Solo hay ${fmtCantidad(producto.stock)} en stock. Se puede vender igual y quedará en negativo.`
            : `No alcanza el stock: solo hay ${fmtCantidad(producto.stock)}.`}
        </p>
      ) : null}

      <SoloRol roles={['propietario']}>
        <InfoMargenLinea linea={linea} />
        {precioAbierto ? (
          <PanelPrecio producto={producto} linea={linea} onPrecio={(p) => onCambiar({ precio: p })} onCerrar={() => onPrecioAbierto(false)} />
        ) : null}
      </SoloRol>
    </li>
  );
}
