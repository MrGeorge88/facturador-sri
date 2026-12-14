'use client';
import { useState } from 'react';
import { Boton, Cargando, Selector, Tarjeta, cx, useToast } from '../ui';
import { dinero, hoyGuayaquil } from '../../lib/formato';
import { reporteIva } from '../../lib/datos';
import { useConfig } from '../../lib/datos';
import { aCsv, descargarCsv, monto } from './csv';
import { MESES } from './periodo';
import { ErrorCarga } from './piezas';
import { useCarga } from './useCarga';

export interface IvaMes {
  anio: number; mes: number;
  n_ventas: number; ventas_15: number; ventas_0: number; iva_ventas: number;
  n_nc: number; nc_15: number; nc_0: number; iva_nc: number;
  n_compras: number; compras: number; compras_15: number; compras_0: number; iva_compras: number;
}

interface Linea { id: string; concepto: string; explicacion: string; valor: number; calculada?: boolean; resalte?: boolean }
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Arma la hoja de trabajo. Las filas "calculadas" son sumas o restas de las filas de arriba. */
export function lineasIva(d: IvaMes, tarifa: number): { grupos: { titulo: string; lineas: Linea[] }[]; aPagar: number } {
  const n = (v: number) => Number(v) || 0;
  const ventasNetas15 = r2(n(d.ventas_15) - n(d.nc_15));
  const ventasNetas0 = r2(n(d.ventas_0) - n(d.nc_0));
  const aPagar = r2(n(d.iva_ventas) - n(d.iva_nc) - n(d.iva_compras));
  return {
    aPagar,
    grupos: [
      { titulo: 'Ventas del mes', lineas: [
        { id: 'ventas_15', concepto: `Ventas con IVA (${tarifa} %)`, explicacion: 'Lo vendido que lleva IVA, sin contar el IVA. Facturas emitidas en el mes.', valor: d.ventas_15 },
        { id: 'ventas_0', concepto: 'Ventas con IVA 0 %', explicacion: 'Lo vendido que no lleva IVA (tarifa 0 %).', valor: d.ventas_0 },
        { id: 'iva_ventas', concepto: 'IVA cobrado en ventas', explicacion: 'El IVA que usted cobró a sus clientes en las facturas del mes.', valor: d.iva_ventas },
      ] },
      { titulo: 'Notas de crédito (devoluciones)', lineas: [
        { id: 'nc_15', concepto: `Devoluciones con IVA (${tarifa} %)`, explicacion: 'Lo devuelto por clientes que llevaba IVA, sin contar el IVA.', valor: d.nc_15 },
        { id: 'nc_0', concepto: 'Devoluciones con IVA 0 %', explicacion: 'Lo devuelto por clientes que no llevaba IVA.', valor: d.nc_0 },
        { id: 'iva_nc', concepto: 'IVA de las devoluciones', explicacion: 'El IVA que se devuelve a los clientes; se resta del IVA cobrado.', valor: d.iva_nc },
        { id: 'netas_15', concepto: `Ventas netas con IVA (${tarifa} %)`, explicacion: 'Ventas con IVA menos devoluciones con IVA (calculado).', valor: ventasNetas15, calculada: true },
        { id: 'netas_0', concepto: 'Ventas netas con IVA 0 %', explicacion: 'Ventas 0 % menos devoluciones 0 % (calculado).', valor: ventasNetas0, calculada: true },
      ] },
      { titulo: 'Compras del mes', lineas: [
        { id: 'compras_15', concepto: `Compras con IVA (${tarifa} %)`, explicacion: 'Lo comprado a proveedores que lleva IVA, sin contar el IVA (suma de las líneas de cada factura).', valor: d.compras_15 },
        { id: 'compras_0', concepto: 'Compras con IVA 0 %', explicacion: 'Lo comprado a proveedores que no lleva IVA.', valor: d.compras_0 },
        { id: 'iva_compras', concepto: 'IVA pagado en compras', explicacion: 'El IVA de las facturas de sus proveedores; es crédito tributario a su favor.', valor: d.iva_compras },
      ] },
      { titulo: 'Resultado', lineas: [
        { id: 'resultado', concepto: aPagar >= 0 ? 'IVA a pagar' : 'Crédito tributario a su favor',
          explicacion: 'IVA cobrado − IVA de devoluciones − IVA pagado en compras (calculado). Es una cifra de control, no la declaración.',
          valor: Math.abs(aPagar), calculada: true, resalte: true },
      ] },
    ],
  };
}

export function IvaDelMes() {
  const toast = useToast();
  const { config } = useConfig();
  const hoy = hoyGuayaquil();
  const [anio, setAnio] = useState(Number(hoy.slice(0, 4)));
  const [mes, setMes] = useState(Number(hoy.slice(5, 7)));
  const { datos, error, cargando, recargar } = useCarga(() => reporteIva(anio, mes) as unknown as Promise<IvaMes>, [anio, mes]);
  const tarifa = Number(config.iva_pct) || 15;
  const anioActual = Number(hoy.slice(0, 4));
  const anios = Array.from({ length: 6 }, (_, i) => anioActual - i);
  const etiqueta = `${MESES[mes - 1]} de ${anio}`;

  const exportar = () => {
    if (!datos) return;
    const { grupos, aPagar } = lineasIva(datos, tarifa);
    const filas = grupos.flatMap((g) => g.lineas.map((l) => [g.titulo, l.concepto, monto(l.id === 'resultado' ? aPagar : l.valor), l.explicacion]));
    descargarCsv(`iva_${anio}-${String(mes).padStart(2, '0')}.csv`, aCsv(['Sección', 'Concepto', 'Valor (USD)', 'Explicación'], [
      ['Período', etiqueta, '', ''], ...filas,
      ['Cantidades', 'Facturas de venta', datos.n_ventas, ''], ['Cantidades', 'Notas de crédito', datos.n_nc, ''], ['Cantidades', 'Facturas de compra', datos.n_compras, ''],
    ]));
    toast.ok('Archivo descargado');
  };

  const { grupos } = datos ? lineasIva(datos, tarifa) : { grupos: [] as ReturnType<typeof lineasIva>["grupos"] };
  const difCompras = datos ? r2(Number(datos.compras) - Number(datos.compras_15) - Number(datos.compras_0)) : 0;

  return (
    <div className="space-y-4" data-testid="iva-mes">
      <div className="grid max-w-md grid-cols-[1fr_auto] gap-3">
        <Selector label="Mes" valor={mes} onCambio={setMes} opciones={MESES.map((m, i) => ({ valor: i + 1, etiqueta: m[0].toUpperCase() + m.slice(1) }))} />
        <Selector label="Año" valor={anio} onCambio={setAnio} opciones={anios.map((a) => ({ valor: a, etiqueta: String(a) }))} />
      </div>
      <p className="text-lg font-semibold" data-testid="etiqueta-periodo">IVA de {etiqueta}</p>
      <p className="rounded-lg border-l-[6px] border-l-info bg-info-claro px-4 py-3 text-base text-tinta" data-testid="aviso-iva">
        Cifras de control tomadas de este sistema; la declaración oficial la prepara su contadora con los datos del SRI.
      </p>
      {error ? <ErrorCarga mensaje={error} onReintentar={recargar} /> : cargando || !datos ? <Cargando texto="Calculando el IVA…" /> : (
        <Tarjeta titulo="Hoja de trabajo" acciones={<Boton icono="sync" variante="secundario" onClick={exportar}>Exportar CSV</Boton>} relleno="ninguno">
          <p className="border-b border-borde px-4 py-3 text-base text-suave sm:px-5">
            {datos.n_ventas} facturas de venta · {datos.n_nc} notas de crédito · {datos.n_compras} facturas de compra
          </p>
          {grupos.map((g) => (
            <div key={g.titulo}>
              <h3 className="bg-fondo-suave px-4 py-2 font-display text-lg font-bold uppercase tracking-wide sm:px-5">{g.titulo}</h3>
              <ul>
                {g.lineas.map((l) => (
                  <li key={l.id} data-linea={l.id} className={cx('flex items-start justify-between gap-4 border-b border-borde px-4 py-3 last:border-b-0 sm:px-5', l.resalte && 'bg-marca-claro')}>
                    <div className="min-w-0">
                      <p className={cx('text-lg', l.resalte ? 'font-bold' : 'font-semibold')}>{l.concepto}{l.calculada && !l.resalte ? <span className="ml-2 text-sm font-normal text-suave">(calculado)</span> : null}</p>
                      <p className="text-base text-suave">{l.explicacion}</p>
                    </div>
                    <p className={cx('flex-none whitespace-nowrap text-right tabular-nums', l.resalte ? 'text-3xl font-bold' : 'text-xl font-semibold')} data-valor={l.id}>{dinero(l.valor)}</p>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {Math.abs(difCompras) > 0.01 ? (
            <p className="border-t border-borde bg-aviso-claro px-4 py-3 text-base text-aviso-oscuro sm:px-5">
              Atención: las facturas de compra suman {dinero(datos.compras)} como subtotal, pero la suma de sus líneas es {dinero(Number(datos.compras_15) + Number(datos.compras_0))}. Revise las compras del mes.
            </p>
          ) : null}
        </Tarjeta>
      )}
    </div>
  );
}
