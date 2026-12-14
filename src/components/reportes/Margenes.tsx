'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Boton, Campo, Cargando, Chips, Pildora, Selector, Tabla, Tarjeta, Vacio, useToast, type Columna } from '../ui';
import { dinero, numero, porcentaje } from '../../lib/formato';
import { reporteMargen } from '../../lib/datos';
import type { FilaReporteMargen } from '../../lib/tipos';
import { aCsv, descargarCsv, monto } from './csv';
import type { Periodo } from './periodo';
import { Cifra, ErrorCarga, EtiquetaPeriodo, Paginador } from './piezas';
import { useCarga } from './useCarga';

export type FilaMargen = FilaReporteMargen;
type Orden = 'ganancia' | 'venta' | 'unidades' | 'margen' | 'nombre';
const TAM = 50;
const r2 = (n: number) => Math.round(n * 100) / 100;
const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const enlace = (f: FilaMargen, txt: string) => (
  <Link href={`/precios?producto=${f.producto_id}`} className="font-semibold text-marca-oscuro underline-offset-2 hover:underline">{txt}</Link>
);

function totalesDe(filas: FilaMargen[]) {
  const unidades = r2(filas.reduce((s, f) => s + Number(f.unidades), 0));
  const venta = r2(filas.reduce((s, f) => s + Number(f.venta), 0));
  const ventaConCosto = r2(filas.reduce((s, f) => s + Number(f.venta_con_costo), 0));
  const ventaSinCosto = r2(filas.reduce((s, f) => s + Number(f.venta_sin_costo), 0));
  const costo = r2(filas.reduce((s, f) => s + Number(f.costo), 0));
  const ganancia = r2(filas.reduce((s, f) => s + Number(f.ganancia ?? 0), 0));
  return { unidades, venta, ventaSinCosto, costo, ganancia, margen: ventaConCosto > 0 ? r2((ganancia / ventaConCosto) * 100) : null };
}

export function Margenes({ periodo }: { periodo: Periodo }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [orden, setOrden] = useState<Orden>('ganancia');
  const [asc, setAsc] = useState<'desc' | 'asc'>('desc');
  const [pagina, setPagina] = useState(0);
  const { datos, error, cargando, recargar } = useCarga(
    () => reporteMargen(periodo.desde, periodo.hasta), [periodo.desde, periodo.hasta]);

  const todas = useMemo(() => datos ?? [], [datos]);
  const filtradas = useMemo(() => {
    const t = sinTildes(q.trim()).split(/\s+/).filter(Boolean);
    const lista = t.length ? todas.filter((f) => { const h = sinTildes(`${f.codigo} ${f.nombre}`); return t.every((x) => h.includes(x)); }) : todas;
    const dir = asc === 'asc' ? 1 : -1;
    return [...lista].sort((a, b) => {
      if (orden === 'nombre') return a.nombre.localeCompare(b.nombre, 'es') * dir;
      const va = a[orden] ?? -Infinity; const vb = b[orden] ?? -Infinity;
      return (Number(va) - Number(vb)) * dir;
    });
  }, [todas, q, orden, asc]);
  const tot = useMemo(() => totalesDe(todas), [todas]);
  const totBusq = useMemo(() => totalesDe(filtradas), [filtradas]);
  const top10 = useMemo(() => todas.filter((f) => f.ganancia !== null).sort((a, b) => Number(b.ganancia) - Number(a.ganancia)).slice(0, 10), [todas]);
  const bajoCosto = useMemo(() => todas.filter((f) => f.ganancia !== null && Number(f.ganancia) < 0), [todas]);
  const sinCosto = useMemo(() => todas.filter((f) => f.lineas_sin_costo > 0), [todas]);

  if (cargando) return <Cargando texto="Calculando márgenes…" />;
  if (error) return <ErrorCarga mensaje={error} onReintentar={recargar} />;

  const exportar = () => {
    descargarCsv(`margenes_${periodo.desde}_${periodo.hasta}.csv`, aCsv(
      ['Código', 'Producto', 'Unidades', 'Venta (sin IVA)', 'Venta sin costo registrado', 'Costo', 'Ganancia', 'Margen %', 'Líneas sin costo'],
      todas.map((f) => [f.codigo, f.nombre, f.unidades, monto(f.venta), monto(f.venta_sin_costo), monto(f.costo), f.ganancia === null ? '' : monto(f.ganancia), f.margen === null ? '' : f.margen, f.lineas_sin_costo])));
    toast.ok(`Archivo descargado: ${todas.length} productos`);
  };

  const cols: Columna<FilaMargen>[] = [
    { clave: 'nombre', titulo: 'Producto', principal: true, render: (f) => <span>{enlace(f, f.nombre)}<br /><span className="text-sm text-suave">{f.codigo}</span></span> },
    { clave: 'unidades', titulo: 'Unidades', numerica: true, render: (f) => numero(f.unidades, f.unidades % 1 === 0 ? 0 : 2) },
    { clave: 'venta', titulo: 'Venta', numerica: true, render: (f) => dinero(f.venta) },
    { clave: 'costo', titulo: 'Costo', numerica: true, render: (f) => dinero(f.costo) },
    { clave: 'ganancia', titulo: 'Ganancia', numerica: true, render: (f) => (f.ganancia === null ? '—' : <strong className={Number(f.ganancia) < 0 ? 'text-peligro' : undefined}>{dinero(f.ganancia)}</strong>) },
    { clave: 'margen', titulo: 'Margen', numerica: true, render: (f) => (f.margen === null ? '—' : porcentaje(f.margen)) },
    { clave: 'aviso', titulo: 'Aviso', render: (f) => (f.ganancia !== null && Number(f.ganancia) < 0 ? <Pildora estado="peligro">Bajo el costo</Pildora> : f.lineas_sin_costo > 0 ? <Pildora estado="aviso">{f.ganancia === null ? 'Sin costo: no se calcula' : 'Parte sin costo'}</Pildora> : null), ocultarMovil: false },
  ];
  const colsResumen: Columna<FilaMargen>[] = [
    { clave: 'nombre', titulo: 'Producto', principal: true, render: (f) => <span>{enlace(f, f.nombre)}<br /><span className="text-sm text-suave">{f.codigo}</span></span> },
    { clave: 'unidades', titulo: 'Unidades', numerica: true, render: (f) => numero(f.unidades, f.unidades % 1 === 0 ? 0 : 2) },
    { clave: 'ganancia', titulo: 'Ganancia', numerica: true, render: (f) => (f.ganancia === null ? '—' : <strong>{dinero(f.ganancia)}</strong>) },
    { clave: 'venta', titulo: 'Venta', numerica: true, render: (f) => dinero(f.venta), ocultarMovil: true },
    { clave: 'margen', titulo: 'Margen', numerica: true, render: (f) => (f.margen === null ? '—' : porcentaje(f.margen)) },
  ];

  return (
    <div className="space-y-5" data-testid="margenes">
      <EtiquetaPeriodo p={periodo} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Cifra etiqueta="Productos vendidos"><span data-testid="m-n">{todas.length}</span></Cifra>
        <Cifra etiqueta="Venta (sin IVA)"><span data-testid="m-venta">{dinero(tot.venta)}</span></Cifra>
        <Cifra etiqueta="Costo"><span data-testid="m-costo">{dinero(tot.costo)}</span></Cifra>
        <Cifra etiqueta="Ganancia"><span data-testid="m-ganancia">{dinero(tot.ganancia)}</span></Cifra>
        <Cifra etiqueta="Margen"><span data-testid="m-margen">{tot.margen === null ? '—' : porcentaje(tot.margen)}</span></Cifra>
      </div>
      <p className="text-base text-suave">
        Ventas emitidas menos notas de crédito del período. Ganancia y margen se calculan solo con lo vendido que tiene costo registrado
        {tot.ventaSinCosto > 0 ? <> (quedan fuera <strong className="text-tinta" data-testid="m-sin-costo">{dinero(tot.ventaSinCosto)}</strong> vendidos sin costo)</> : null}.
      </p>

      {todas.length === 0 ? <Vacio icono="reportes" titulo="Sin ventas en este período" texto="Cuando se venda algo, aquí verá cuánto se gana en cada producto." /> : (
        <>
          <div className="grid gap-5 lg:grid-cols-2">
            <Tarjeta titulo="Los 10 que más ganan" relleno="ninguno"><Tabla columnas={colsResumen} filas={top10} idFila={(f) => f.producto_id} className="border-0" /></Tarjeta>
            <div className="space-y-5">
              <Tarjeta titulo="Vendidos bajo el costo" realce={bajoCosto.length ? 'peligro' : undefined} relleno={bajoCosto.length ? 'ninguno' : 'md'}>
                {bajoCosto.length === 0 ? <p className="text-base text-suave" data-testid="sin-bajo-costo">Ninguno: no se vendió nada por debajo de su costo.</p>
                  : <Tabla columnas={colsResumen} filas={bajoCosto.slice(0, 10)} idFila={(f) => f.producto_id} className="border-0" />}
              </Tarjeta>
              <Tarjeta titulo="Sin costo registrado" realce={sinCosto.length ? 'aviso' : undefined} relleno={sinCosto.length ? 'ninguno' : 'md'}>
                <p className="px-4 pt-3 text-base text-tinta sm:px-5">
                  Estas ventas no tienen costo registrado, así que no entran en la ganancia ni en el margen de arriba. Registre el costo en Precios para que cuenten.
                </p>
                {sinCosto.length === 0 ? <p className="px-4 pb-3 pt-1 text-base text-suave sm:px-5">Ninguno: todo lo vendido tiene costo.</p>
                  : <Tabla columnas={colsResumen} filas={sinCosto.slice(0, 10)} idFila={(f) => f.producto_id} className="mt-2 border-0" />}
                {sinCosto.length > 10 ? <p className="px-4 pb-3 text-sm text-suave sm:px-5">Se muestran 10 de {sinCosto.length}; la tabla de abajo marca todos.</p> : null}
              </Tarjeta>
            </div>
          </div>

          <Tarjeta titulo="Todos los productos" acciones={<Boton icono="sync" variante="secundario" onClick={exportar}>Exportar CSV</Boton>}>
            <div className="mb-4 grid gap-3 md:grid-cols-[minmax(0,1fr)_14rem_auto] md:items-end">
              <Campo label="Buscar por código o nombre" value={q} onChange={(e) => { setQ(e.target.value); setPagina(0); }} placeholder="Ej. filtro aceite" />
              <Selector label="Ordenar por" valor={orden} onCambio={(o) => { setOrden(o); setPagina(0); }}
                opciones={[{ valor: 'ganancia', etiqueta: 'Ganancia' }, { valor: 'venta', etiqueta: 'Venta' }, { valor: 'unidades', etiqueta: 'Unidades' }, { valor: 'margen', etiqueta: 'Margen' }, { valor: 'nombre', etiqueta: 'Nombre' }]} />
              <Chips etiqueta="Sentido" valor={asc} onCambio={(v) => { setAsc(v); setPagina(0); }} opciones={[{ valor: 'desc', etiqueta: 'Mayor primero' }, { valor: 'asc', etiqueta: 'Menor primero' }]} />
            </div>
            <Tabla columnas={cols} filas={filtradas.slice(pagina * TAM, (pagina + 1) * TAM)} idFila={(f) => f.producto_id}
              vacio={<Vacio titulo="Ningún producto coincide" texto="Pruebe con otra palabra." />} />
            <Paginador pagina={pagina} total={filtradas.length} tam={TAM} onCambio={setPagina} />
            {q.trim() ? (
              <p className="mt-3 text-base" data-testid="m-busqueda">
                La búsqueda muestra {filtradas.length} productos: venta {dinero(totBusq.venta)}, ganancia {dinero(totBusq.ganancia)}{totBusq.margen === null ? '' : `, margen ${porcentaje(totBusq.margen)}`}.
              </p>
            ) : null}
          </Tarjeta>
        </>
      )}
    </div>
  );
}
