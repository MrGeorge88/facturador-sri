'use client';
// Control de precio de una línea. SOLO PROPIETARIO: se monta únicamente dentro de <SoloRol roles={['propietario']}>,
// así los costos y márgenes no se leen ni se calculan para el cajero.
import { useState } from 'react';
import { Boton, CampoNumero, Chips, Modal, Pildora } from '../ui';
import {
  margen, precioDesdePvp, precioParaMargen, pvp, redondearPvp, useConfig, useCosto, enOferta,
} from '../../lib/datos';
import { dinero, porcentaje, redondear } from '../../lib/formato';
import type { Producto } from '../../lib/tipos';
import { baseLinea, dineroUnidad, esCm, pvpUnidad, type LineaVenta } from './calculo';

/** Costo de referencia: el último o, si no hay, el promedio (igual que la base). */
export function useCostoReferencia(productoId: number) {
  const c = useCosto(productoId);
  const ref = c?.costo_ultimo ?? c?.costo_promedio ?? null;
  return { costo: c, ref };
}

/** Línea de información de margen y ganancia de la línea (propietario). */
export function InfoMargenLinea({ linea }: { linea: LineaVenta }) {
  const { ref, costo } = useCostoReferencia(linea.productoId);
  if (ref === null) return <p className="text-[0.95rem] text-tenue" data-testid="margen-linea">Sin costo registrado</p>;
  const m = margen(linea.precio, ref);
  const ganancia = redondear(baseLinea(linea.cantidad, linea.precio) - linea.cantidad * ref, 2);
  const bajoCosto = linea.precio < ref;
  return (
    <p className={bajoCosto ? 'text-[0.95rem] font-semibold text-peligro' : 'text-[0.95rem] text-suave'} data-testid="margen-linea">
      Margen {m === null ? '—' : porcentaje(redondear(m, 1))} · Ganancia {dinero(ganancia)}
      {costo && !costo.confiable ? ' · costo estimado' : ''}
    </p>
  );
}

type Atajo = string;

export function PanelPrecio({
  producto, linea, onPrecio, onCerrar,
}: {
  producto: Producto | undefined;
  linea: LineaVenta;
  onPrecio: (precioSinIva: number) => void;
  onCerrar: () => void;
}) {
  const { config } = useConfig();
  const { costo, ref } = useCostoReferencia(linea.productoId);
  const cm = esCm(linea.unidad);
  const iva = linea.iva;
  const [descuento, setDescuento] = useState<number | null>(null);

  const pvpActual = pvpUnidad(linea.precio, iva, linea.unidad);
  const precioLista = producto?.precio ?? linea.precio;
  const precioVigente = producto && enOferta(producto) ? (producto.precio_oferta as number) : precioLista;

  const desdePvp = (v: number) => precioDesdePvp(v, iva);

  // Atajos: un toque deja el precio. Cada uno muestra el PVP con IVA resultante.
  const atajos: { id: Atajo; etiqueta: string; precio: number }[] = [];
  if (ref !== null) {
    for (const m of config.margenes) {
      const p4 = precioParaMargen(ref, m);
      if (p4 === null) continue;
      const v = redondearPvp(pvp(p4, iva), linea.unidad);
      atajos.push({ id: `m${m}`, etiqueta: `${m}%${m === config.margen_defecto ? ' ★' : ''}`, precio: desdePvp(v) });
    }
  }
  if (producto && enOferta(producto)) atajos.push({ id: 'oferta', etiqueta: 'Oferta', precio: precioVigente });
  atajos.push({ id: 'lista', etiqueta: 'Precio de lista', precio: precioLista });

  const seleccionado = atajos.find((a) => Math.abs(a.precio - linea.precio) < 0.00005)?.id ?? null;

  const m = ref !== null ? margen(linea.precio, ref) : null;
  const ganancia = ref !== null ? redondear(baseLinea(linea.cantidad, linea.precio) - linea.cantidad * ref, 2) : null;
  const bajoCosto = ref !== null && linea.precio < ref;

  return (
    <Modal
      abierto onCerrar={onCerrar} ancho="sm" titulo={`Precio · ${linea.codigo}`}
      pie={<Boton tamano="lg" onClick={onCerrar} data-testid="cerrar-precio">Listo</Boton>}
    >
    <div data-testid="panel-precio">
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-base">
        <p><span className="text-suave">Costo último</span> <span className="font-semibold tabular-nums" data-testid="costo-ultimo">{costo?.costo_ultimo != null ? dinero(costo.costo_ultimo, 4) : '—'}</span></p>
        <p><span className="text-suave">Costo promedio</span> <span className="font-semibold tabular-nums">{costo?.costo_promedio != null ? dinero(costo.costo_promedio, 4) : '—'}</span></p>
      </div>
      <p className="text-[0.9rem] text-tenue">Los costos son sin IVA, por unidad.</p>
      {ref === null ? (
        <p className="mt-2 text-base font-medium text-aviso-oscuro">No hay costo registrado para este artículo: no se puede calcular el margen.</p>
      ) : costo && !costo.confiable ? (
        <p className="mt-2 flex items-start gap-2 rounded-lg bg-aviso-claro px-3 py-2 text-base font-medium text-aviso-oscuro" data-testid="costo-estimado">
          <Pildora estado="aviso">Estimado</Pildora>
          <span>Este costo es estimado y puede no ser real. Confírmelo antes de fijar el precio.</span>
        </p>
      ) : null}

      <div className="mt-3">
        <p className="mb-1.5 text-base font-semibold text-tinta">Precio con IVA (por {cm ? 'cm' : 'unidad'})</p>
        <Chips
          etiqueta="Precio rápido" valor={seleccionado}
          onCambio={(id) => { const a = atajos.find((x) => x.id === id); if (a) onPrecio(a.precio); }}
          opciones={atajos.map((a) => ({
            valor: a.id,
            etiqueta: (
              <span className="flex flex-col items-center leading-tight" data-testid={`atajo-${a.id}`}>
                <span>{a.etiqueta}</span>
                <span className="text-[0.95rem] font-medium tabular-nums opacity-90">{dineroUnidad(pvpUnidad(a.precio, iva, linea.unidad), linea.unidad)}</span>
              </span>
            ),
          }))}
        />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3">
        <CampoNumero
          label="Otro precio con IVA" valor={pvpActual} decimales={cm ? 4 : 2} min={0}
          onCambio={(v) => { if (v !== null) { onPrecio(desdePvp(v)); setDescuento(null); } }}
          id={`precio-libre-${linea.clave}`}
        />
        <CampoNumero
          label="Descuento" prefijo="" sufijo="%" decimales={1} fijo={false} min={0} max={100} valor={descuento}
          placeholder="0"
          onCambio={(d) => {
            setDescuento(d);
            if (d !== null) {
              const base = pvpUnidad(precioVigente, iva, linea.unidad);
              onPrecio(desdePvp(cm ? redondear(base * (1 - d / 100), 4) : redondear(base * (1 - d / 100), 2)));
            }
          }}
          id={`descuento-${linea.clave}`}
        />
      </div>

      <div className="mt-3" aria-live="polite">
        {bajoCosto ? (
          <p role="alert" className="rounded-lg bg-peligro-claro px-3 py-2 text-lg font-bold text-peligro-oscuro" data-testid="bajo-costo">
            Está vendiendo por debajo del costo
          </p>
        ) : null}
        {ref !== null ? (
          <p className="mt-1 text-lg" data-testid="margen-panel">
            Margen <strong className="tabular-nums">{m === null ? '—' : porcentaje(redondear(m, 1))}</strong>
            {' · '}Ganancia de la línea <strong className="tabular-nums">{dinero(ganancia)}</strong>
          </p>
        ) : null}
      </div>

    </div>
    </Modal>
  );
}
