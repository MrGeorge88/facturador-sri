'use client';
import { useMemo, useState } from 'react';
import { Boton, EncabezadoPagina } from '../ui';
import { hoyGuayaquil } from '../../lib/formato';
import { Compras } from './Compras';
import { IvaDelMes } from './IvaMes';
import { ListaDocumentos } from './ListaDocumentos';
import { Margenes } from './Margenes';
import { Pendientes } from './Pendientes';
import { SelectorPeriodo } from './piezas';
import { calcularPeriodo, errorDePeriodo, type IdPeriodo } from './periodo';
import { Resumen } from './Resumen';
import { cx } from '../ui';

type Vista = 'resumen' | 'ventas' | 'nc' | 'compras' | 'iva' | 'margenes';
const VISTAS: { id: Vista; titulo: string }[] = [
  { id: 'resumen', titulo: 'Resumen' },
  { id: 'ventas', titulo: 'Ventas' },
  { id: 'nc', titulo: 'Notas de crédito' },
  { id: 'compras', titulo: 'Compras' },
  { id: 'iva', titulo: 'IVA del mes' },
  { id: 'margenes', titulo: 'Márgenes' },
];

export function Hub() {
  const hoy = useMemo(() => hoyGuayaquil(), []);
  const [id, setId] = useState<IdPeriodo>('hoy');
  const [rango, setRango] = useState({ desde: hoy, hasta: hoy });
  const [vista, setVista] = useState<Vista>('resumen');
  const periodo = useMemo(() => calcularPeriodo(id, hoy, rango), [id, hoy, rango]);
  const errPeriodo = id === 'rango' ? errorDePeriodo(periodo) : null;

  return (
    <div className="space-y-5">
      <EncabezadoPagina titulo="Reportes" subtitulo="Cómo va el negocio, la caja y los impuestos."
        acciones={<Boton href="/reportes/caja" icono="caja" variante="secundario">Cierre de caja</Boton>} />
      <Pendientes />

      <div role="tablist" aria-label="Reportes" className="flex gap-2 overflow-x-auto pb-1">
        {VISTAS.map((v) => (
          <button key={v.id} role="tab" type="button" aria-selected={vista === v.id} onClick={() => setVista(v.id)}
            className={cx('min-h-control flex-none rounded-lg border-2 px-4 text-base font-semibold transition-colors',
              vista === v.id ? 'border-marca bg-marca text-white' : 'border-borde-fuerte bg-white text-tinta hover:bg-fondo-suave')}>
            {v.titulo}
          </button>
        ))}
      </div>

      {vista !== 'iva' ? (
        <SelectorPeriodo periodo={periodo} onCambio={(nuevo, r) => { setId(nuevo); if (r) setRango(r); }} />
      ) : null}

      <div role="tabpanel" aria-label={VISTAS.find((v) => v.id === vista)?.titulo}>
        {vista === 'iva' ? <IvaDelMes />
          : errPeriodo ? <p className="rounded-xl bg-aviso-claro px-4 py-3 text-lg text-aviso-oscuro" role="alert">{errPeriodo}</p>
          : vista === 'resumen' ? <Resumen periodo={periodo} />
          : vista === 'ventas' ? <ListaDocumentos tipo="ventas" periodo={periodo} />
          : vista === 'nc' ? <ListaDocumentos tipo="nc" periodo={periodo} />
          : vista === 'compras' ? <Compras periodo={periodo} />
          : <Margenes periodo={periodo} />}
      </div>
    </div>
  );
}
