'use client';
import { useMemo } from 'react';
import { Cargando, SoloRol, Tabla, Tarjeta, Vacio, type Columna } from '../ui';
import { dinero, porcentaje } from '../../lib/formato';
import { reporteVentas } from '../../lib/datos';
import { GraficoDias, completarDias } from './GraficoDias';
import { cambioPorcentual, etiquetaPeriodo, periodoAnterior, type Periodo } from './periodo';
import { Cifra, ErrorCarga, EtiquetaPeriodo, etiquetaMetodo } from './piezas';
import { useCarga } from './useCarga';

export interface ReporteVentasCompleto {
  desde: string; hasta: string;
  dias: { fecha: string; n: number; subtotal: number; iva: number; total: number }[];
  por_metodo: { metodo: string; monto: number }[];
  por_usuario: { usuario_id?: string; nombre?: string; n: number; total: number }[];
  totales: { n: number; subtotal: number; iva: number; total: number };
  anuladas: { n: number; total: number };
  notas_credito: { n: number; total: number };
  ganancia?: number;
}

const cargarRV = (d: string, h: string) => reporteVentas(d, h) as unknown as Promise<ReporteVentasCompleto>;

export function Resumen({ periodo }: { periodo: Periodo }) {
  const ant = useMemo(() => periodoAnterior(periodo), [periodo]);
  const { datos: r, error, cargando, recargar } = useCarga(
    () => Promise.all([cargarRV(periodo.desde, periodo.hasta), cargarRV(ant.desde, ant.hasta)]),
    [periodo.desde, periodo.hasta],
  );

  if (cargando) return <Cargando texto="Calculando el resumen…" />;
  if (error || !r) return <ErrorCarga mensaje={error ?? 'Sin datos'} onReintentar={recargar} />;
  const [act, previo] = r;
  const t = act.totales;
  const ticket = t.n > 0 ? t.total / t.n : 0;
  const cambio = cambioPorcentual(t.total, previo.totales.total);
  const dias = completarDias(act.dias.map((d) => ({ fecha: d.fecha, total: Number(d.total), n: d.n })), periodo.desde, periodo.hasta);
  const sumaMetodos = act.por_metodo.reduce((s, m) => s + Number(m.monto), 0);

  const colsMetodo: Columna<{ metodo: string; monto: number }>[] = [
    { clave: 'metodo', titulo: 'Forma de pago', principal: true, render: (m) => etiquetaMetodo(m.metodo) },
    { clave: 'monto', titulo: 'Monto', numerica: true, render: (m) => dinero(m.monto) },
    { clave: 'pct', titulo: '% del total', numerica: true, render: (m) => (sumaMetodos > 0 ? porcentaje(Math.round((m.monto / sumaMetodos) * 1000) / 10) : '—') },
  ];
  const colsUsuario: Columna<ReporteVentasCompleto['por_usuario'][number]>[] = [
    { clave: 'nombre', titulo: 'Vendedor', principal: true },
    { clave: 'n', titulo: 'Ventas', numerica: true },
    { clave: 'total', titulo: 'Total', numerica: true, render: (u) => dinero(u.total) },
  ];

  return (
    <div className="space-y-5" data-testid="resumen">
      <EtiquetaPeriodo p={periodo} />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Cifra etiqueta="Total vendido (con IVA)" grande nota={`${t.n} ${t.n === 1 ? 'venta' : 'ventas'}`} className="lg:col-span-2">
          <span data-testid="r-total">{dinero(t.total)}</span>
        </Cifra>
        <Cifra etiqueta="Ventas sin IVA" nota={`IVA cobrado: ${dinero(t.iva)}`}><span data-testid="r-subtotal">{dinero(t.subtotal)}</span></Cifra>
        <Cifra etiqueta="Venta promedio" nota="Total ÷ número de ventas"><span data-testid="r-ticket">{dinero(ticket)}</span></Cifra>
        <SoloRol roles={['propietario', 'contadora']}>
          <Cifra etiqueta="Ganancia bruta" nota="Lo vendido menos lo que costó, sin IVA. No cuenta artículos sin costo registrado." className="lg:col-span-2">
            <span data-testid="r-ganancia">{dinero(act.ganancia ?? 0)}</span>
          </Cifra>
          <Cifra etiqueta="Margen" nota="Ganancia ÷ ventas sin IVA (aproximado)">
            <span data-testid="r-margen">{t.subtotal > 0 ? porcentaje(Math.round(((act.ganancia ?? 0) / t.subtotal) * 1000) / 10) : '—'}</span>
          </Cifra>
        </SoloRol>
        <Cifra etiqueta="Ventas anuladas" nota={`${act.anuladas.n} ${act.anuladas.n === 1 ? 'factura' : 'facturas'}`}><span data-testid="r-anuladas">{dinero(act.anuladas.total)}</span></Cifra>
        <Cifra etiqueta="Notas de crédito" nota={`${act.notas_credito.n} ${act.notas_credito.n === 1 ? 'nota' : 'notas'} (devoluciones)`}><span data-testid="r-nc">{dinero(act.notas_credito.total)}</span></Cifra>
      </div>

      <p className="rounded-xl bg-fondo-suave px-4 py-3 text-lg" data-testid="comparacion">
        {cambio === null
          ? <>No hubo ventas en {ant.nombre} ({etiquetaPeriodo(ant)}): no hay con qué comparar.</>
          : <>
              <strong className={cambio >= 0 ? 'text-ok-oscuro' : 'text-peligro-oscuro'}>{cambio >= 0 ? '+' : '−'}{Math.abs(cambio).toFixed(1)} %</strong>
              {' '}frente a {ant.nombre} ({etiquetaPeriodo(ant)}: {dinero(previo.totales.total)}).
            </>}
      </p>

      <Tarjeta titulo="Ventas por día">
        {t.n === 0 ? <Vacio titulo="Sin ventas en este período" texto="Cuando haya ventas, aquí verá una barra por cada día." />
          : <GraficoDias puntos={dias} />}
      </Tarjeta>

      <div className="grid gap-5 lg:grid-cols-2">
        <Tarjeta titulo="Cómo pagaron" relleno="ninguno">
          <Tabla columnas={colsMetodo} filas={act.por_metodo} idFila={(m) => m.metodo} vacio={<Vacio titulo="Sin ventas" />} className="border-0" />
          {act.por_metodo.length > 0 ? (
            <p className="flex justify-between border-t border-borde px-4 py-3 text-lg font-bold"><span>Total</span><span className="tabular-nums">{dinero(sumaMetodos)}</span></p>
          ) : null}
        </Tarjeta>
        <Tarjeta titulo="Por vendedor" relleno="ninguno">
          <Tabla columnas={colsUsuario} filas={act.por_usuario} idFila={(u) => u.usuario_id ?? u.nombre ?? 'x'} vacio={<Vacio titulo="Sin ventas" />} className="border-0" />
        </Tarjeta>
      </div>
    </div>
  );
}
