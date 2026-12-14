'use client';
import { useState } from 'react';
import { cantidad, dinero, redondear } from '../../lib/formato';
import { useCatalogo, useCosto, useProducto } from '../../lib/datos';
import type { Producto } from '../../lib/tipos';
import { Boton, CampoNumero, Pildora, cx } from '../ui';
import { BuscarProducto } from './BuscarProducto';
import { avisoDeCosto, cambioDeCosto, type LineaRevision } from './tipos';

const ETIQUETA: Record<LineaRevision['estado'], { texto: string; estado: 'ok' | 'aviso' | 'peligro' | 'neutro' }> = {
  emparejado: { texto: 'Emparejado', estado: 'ok' },
  sugerido: { texto: 'Sugerido: confirme', estado: 'aviso' },
  sin: { texto: 'Sin emparejar', estado: 'peligro' },
  gasto: { texto: 'No es inventario', estado: 'neutro' },
};
const BORDE: Record<LineaRevision['estado'], string> = {
  emparejado: 'border-l-ok', sugerido: 'border-l-aviso', sin: 'border-l-peligro', gasto: 'border-l-borde-fuerte',
};
const COMO: Record<NonNullable<LineaRevision['como']>, string> = {
  equivalencia: 'por compras anteriores de este proveedor', codigo: 'por el código', alterno: 'por el código del proveedor guardado en el artículo',
  elegido: 'elegido por usted', nuevo: 'artículo nuevo', sugerencia: 'confirmado por usted',
};

export function LineaRevisionCard({
  numero, linea, onCambio, onCrearNuevo, onQuitar,
}: {
  numero: number; linea: LineaRevision; onCambio: (patch: Partial<LineaRevision>) => void;
  onCrearNuevo: () => void; onQuitar?: () => void;
}) {
  const { obtener } = useCatalogo();
  const producto = useProducto(linea.productoId);
  const costoAct = useCosto(linea.productoId)?.costo_ultimo ?? null;
  const [buscando, setBuscando] = useState(false);
  const [porCaja, setPorCaja] = useState<number | null>(null);
  const et = ETIQUETA[linea.estado];
  const total = linea.cantidad && linea.costo !== null ? redondear(linea.cantidad * linea.costo, 2) : null;
  const cambio = linea.estado === 'emparejado' || linea.estado === 'sugerido' ? cambioDeCosto(costoAct, linea.costo) : null;
  const aviso = linea.estado === 'emparejado' && !linea.avisoVisto ? avisoDeCosto(producto, costoAct, linea.costo, dinero) : null;
  const sugeridos = linea.sugerencias.map((id) => obtener(id)).filter((p): p is Producto => Boolean(p));

  const elegir = (p: Producto) => { setBuscando(false); onCambio({ productoId: p.id, estado: 'emparejado', como: 'elegido', avisoVisto: false }); };
  const aplicarCaja = () => {
    if (!porCaja || porCaja < 2 || linea.costo === null || !linea.cantidad) return;
    onCambio({
      cajaDe: porCaja, antesCaja: { cantidad: linea.cantidad, costo: linea.costo },
      costo: redondear(linea.costo / porCaja, 4), cantidad: redondear(linea.cantidad * porCaja, 2),
    });
    setPorCaja(null);
  };
  const deshacerCaja = () => {
    if (linea.antesCaja) onCambio({ cantidad: linea.antesCaja.cantidad, costo: linea.antesCaja.costo, cajaDe: undefined, antesCaja: undefined });
  };

  return (
    <li
      data-testid="linea-revision" data-estado={linea.estado} data-codigo-proveedor={linea.codigoProveedor}
      className={cx('rounded-xl border border-borde border-l-[6px] bg-white p-4 shadow-tarjeta', BORDE[linea.estado])}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold uppercase tracking-wide text-suave">Línea {numero} · código del proveedor</p>
          <p className="break-all text-lg font-bold text-tinta">{linea.codigoProveedor || '(sin código)'}</p>
          <p className="text-base text-tinta">{linea.descripcion}</p>
        </div>
        <div className="flex items-center gap-2">
          <Pildora estado={et.estado}>{et.texto}</Pildora>
          {onQuitar ? <Boton variante="fantasma" onClick={onQuitar} aria-label={`Quitar línea ${numero}`}>Quitar</Boton> : null}
        </div>
      </div>

      {/* Emparejamiento */}
      <div className="mt-3 rounded-lg bg-fondo-suave p-3">
        {linea.estado === 'emparejado' && producto ? (
          <div>
            <p className="text-base text-suave">Entra a bodega como {linea.como ? <span>({COMO[linea.como]})</span> : null}</p>
            <p className="text-lg font-bold text-tinta">{producto.codigo} <span className="font-medium">· {producto.nombre}</span></p>
            <p className="text-base text-suave tabular-nums">
              Hay {cantidad(producto.stock)} en bodega{linea.cantidad ? ` → quedarán ${cantidad(producto.stock + linea.cantidad)}` : ''}
              {' · '}Costo actual {costoAct !== null ? dinero(costoAct, 4) : 'sin dato'}
              {cambio && cambio.tipo !== 'igual' ? (
                <span className={cx('ml-1 font-semibold', cambio.tipo === 'sube' ? 'text-peligro' : cambio.tipo === 'baja' ? 'text-ok' : 'text-suave')}>({cambio.texto})</span>
              ) : cambio ? <span className="ml-1 font-semibold">({cambio.texto})</span> : null}
            </p>
            <div className="mt-2"><Boton variante="secundario" onClick={() => setBuscando((b) => !b)}>{buscando ? 'No cambiar' : 'Cambiar artículo'}</Boton></div>
          </div>
        ) : null}

        {linea.estado === 'sugerido' ? (
          <div>
            <p className="text-base font-semibold text-aviso-oscuro">Parece ser uno de estos. Confirme cuál es:</p>
            <ul className="mt-2 space-y-2">
              {sugeridos.map((p, i) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-borde bg-white p-2 pl-3">
                  <span className="min-w-0">
                    <span className="font-semibold">{p.codigo}</span> <span className="text-suave">· {p.nombre}</span>
                    <span className="block text-sm text-suave">Hay {cantidad(p.stock)} en bodega</span>
                  </span>
                  <Boton variante={i === 0 ? 'primario' : 'secundario'} onClick={() => onCambio({ productoId: p.id, estado: 'emparejado', como: 'sugerencia', avisoVisto: false })}>
                    {i === 0 ? 'Sí, es este' : 'Es este'}
                  </Boton>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-base text-suave">Si no es ninguno:</p>
          </div>
        ) : null}

        {linea.estado === 'sin' ? <p className="text-base font-semibold text-peligro-oscuro">No encontramos este artículo en su catálogo. Búsquelo, créelo o márquelo como gasto.</p> : null}

        {linea.estado === 'gasto' ? (
          <p className="text-base text-suave">Es un gasto (flete, servicio…): se anota en la compra pero no mueve el stock ni el costo de nada.</p>
        ) : null}

        {(linea.estado === 'sugerido' || linea.estado === 'sin' || buscando) ? (
          <div className="mt-2 space-y-3">
            <BuscarProducto onElegir={elegir} placeholder="Buscar el artículo por código o nombre" />
            {linea.estado !== 'emparejado' ? (
              <div className="flex flex-wrap gap-2">
                <Boton variante="secundario" onClick={onCrearNuevo}>Crear producto nuevo</Boton>
                <Boton variante="secundario" onClick={() => onCambio({ estado: 'gasto', productoId: null, como: undefined })}>No es inventario</Boton>
              </div>
            ) : null}
          </div>
        ) : null}
        {linea.estado === 'gasto' ? (
          <div className="mt-2"><Boton variante="secundario" onClick={() => onCambio({ estado: 'sin', productoId: null })}>Emparejar con un artículo</Boton></div>
        ) : null}
      </div>

      {/* Cantidades y costo */}
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <CampoNumero label="Cantidad" prefijo="" decimales={2} fijo={false} min={0} valor={linea.cantidad} onCambio={(v) => onCambio({ cantidad: v })} />
        <CampoNumero label="Costo unitario sin IVA" decimales={4} fijo={false} min={0} valor={linea.costo} onCambio={(v) => onCambio({ costo: v })} ayuda="Ya con el descuento" />
        <CampoNumero label="IVA %" prefijo="" sufijo="%" decimales={0} min={0} max={100} valor={linea.ivaPct} onCambio={(v) => onCambio({ ivaPct: v ?? 0 })} />
        <div className="flex flex-col gap-1.5">
          <span className="text-base font-semibold text-tinta">Total sin IVA</span>
          <span className="flex min-h-control items-center text-xl font-bold tabular-nums">{total !== null ? dinero(total) : '—'}</span>
        </div>
      </div>

      {linea.cajaDe ? (
        <p className="mt-3 flex flex-wrap items-center gap-3 text-base text-ok-oscuro">
          <span>Se dividió el costo entre {linea.cajaDe} y la cantidad se multiplicó por {linea.cajaDe}.</span>
          <Boton variante="secundario" onClick={deshacerCaja}>Deshacer</Boton>
        </p>
      ) : null}

      {aviso ? (
        <div role="alert" data-testid="aviso-costo" className="mt-3 rounded-lg border-2 border-aviso bg-aviso-claro/60 p-3">
          <p className="text-base font-semibold text-aviso-oscuro">{aviso.mensaje}</p>
          <div className="mt-2 flex flex-wrap items-end gap-3">
            {aviso.tipo === 'caja' ? (
              <>
                <CampoNumero label="Unidades por caja" prefijo="" decimales={0} min={2} valor={porCaja} onCambio={setPorCaja} claseContenedor="w-44" />
                <Boton onClick={aplicarCaja} disabled={!porCaja || porCaja < 2}>{porCaja && porCaja >= 2 ? `Viene por caja de ${porCaja}` : 'Viene por caja de N'}</Boton>
              </>
            ) : null}
            <Boton variante="secundario" onClick={() => onCambio({ avisoVisto: true })}>Está bien así</Boton>
          </div>
          <p className="mt-2 text-sm text-suave">Si lo deja así, la base no actualizará el costo de este artículo (lo marca como atípico).</p>
        </div>
      ) : null}
    </li>
  );
}
