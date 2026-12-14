'use client';
import { useEffect, useState } from 'react';
import { cantidad, dinero, fechaCorta } from '../../lib/formato';
import { aErrorNegocio } from '../../lib/datos';
import { supabase } from '../../lib/supabase';
import { Boton, Cargando, Modal, Pildora } from '../ui';
import type { FilaCompra } from './ListaCompras';

interface ItemDetalle {
  id: number; producto_id: number | null; codigo_proveedor: string | null; descripcion: string; cantidad: number;
  costo_unit: number; iva_pct: number; total: number; atipico: boolean; productos: { codigo: string; nombre: string } | null;
}

/** Líneas de una compra: cuáles se emparejaron con un artículo y cuáles salieron atípicas. */
export function DetalleCompra({ compra, onCerrar }: { compra: FilaCompra | null; onCerrar: () => void }) {
  const [items, setItems] = useState<ItemDetalle[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!compra) return;
    let vivo = true;
    setItems(null); setError(null);
    (async () => {
      const { data, error: e } = await supabase
        .from('compra_items').select('id,producto_id,codigo_proveedor,descripcion,cantidad,costo_unit,iva_pct,total,atipico,productos(codigo,nombre)')
        .eq('compra_id', compra.id).order('id');
      if (!vivo) return;
      if (e) setError(aErrorNegocio(e).message); else setItems((data ?? []) as unknown as ItemDetalle[]);
    })();
    return () => { vivo = false; };
  }, [compra]);

  if (!compra) return null;
  return (
    <Modal abierto onCerrar={onCerrar} titulo={`Factura ${compra.numero_factura ?? ''}`} ancho="xl" pie={<Boton variante="secundario" onClick={onCerrar}>Cerrar</Boton>}>
      <div data-testid="detalle-compra">
        <p className="text-lg"><b>{compra.proveedores?.nombre}</b> · {fechaCorta(compra.fecha)} · Total <b>{dinero(Number(compra.total))}</b></p>
        {compra.clave_acceso ? <p className="mb-3 break-all text-sm text-suave tabular-nums">Clave de acceso {compra.clave_acceso}</p> : <div className="mb-3" />}
        {error ? <p role="alert" className="text-peligro">{error}</p> : null}
        {!items && !error ? <Cargando /> : null}
        {items ? (
          <ul className="space-y-2">
            {items.map((it) => (
              <li key={it.id} className="rounded-lg border border-borde p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold">{it.codigo_proveedor ? `${it.codigo_proveedor} · ` : ''}{it.descripcion}</p>
                    <p className="text-base text-suave tabular-nums">{cantidad(Number(it.cantidad))} × {dinero(Number(it.costo_unit), 4)} = <b className="text-tinta">{dinero(Number(it.total))}</b> · IVA {Number(it.iva_pct)} %</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {it.productos ? <Pildora estado="ok">Emparejado: {it.productos.codigo}</Pildora> : <Pildora estado="neutro">No es inventario</Pildora>}
                    {it.atipico ? <Pildora estado="peligro">Costo atípico</Pildora> : null}
                  </div>
                </div>
                {it.atipico ? <p className="mt-1 text-base text-peligro-oscuro">El costo se alejó mucho del normal: el stock entró pero no se tocó el costo del artículo.</p> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Modal>
  );
}
