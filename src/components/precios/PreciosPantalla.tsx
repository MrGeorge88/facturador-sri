'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { cantidad, dinero, porcentaje, redondear } from '../../lib/formato';
import { useConfig } from '../../lib/datos';
import { Boton, Chips, EncabezadoPagina, Tarjeta, Cargando, cx } from '../ui';
import { BuscarProducto } from '../compras/BuscarProducto';
import { Calculadora } from './Calculadora';
import { ConvieneEmpujar } from './ConvieneEmpujar';
import { CostosPorRevisar } from './CostosPorRevisar';
import { FilaListado, ListaTarjeta } from './FilaListado';
import { MargenCategorias } from './MargenCategorias';
import { PildoraMargen } from './PildoraMargen';
import { StockQuieto } from './StockQuieto';
import { ETIQUETA_PERIODO, useFilasProducto, useMas, useReporteMargen, type Periodo } from './datos';

type Seccion = 'empujar' | 'categorias' | 'quieto' | 'costos';
type Filtro = 'bajo' | 'perdida' | 'estimado' | null;

export function PreciosPantalla() {
  const { config } = useConfig();
  const router = useRouter();
  const params = useSearchParams();
  const { filas, porId, listo } = useFilasProducto();
  const [periodo, setPeriodo] = useState<Periodo>('anio');
  const rep = useReporteMargen(periodo);
  const [seccion, setSeccion] = useState<Seccion>('empujar');
  const [filtro, setFiltro] = useState<Filtro>(null);
  const [calc, setCalc] = useState<number | null>(null);

  // /precios?producto=<id> abre la calculadora.
  const pedido = params.get('producto');
  useEffect(() => {
    const id = pedido ? Number(pedido) : NaN;
    if (Number.isFinite(id) && id > 0) setCalc(id);
  }, [pedido]);
  const cerrarCalc = () => { setCalc(null); if (pedido) router.replace('/precios'); };

  const resumen = useMemo(() => {
    let venta = 0, ventaCC = 0, ganancia = 0;
    const bajo = [], perdida = [];
    for (const r of rep.filas) {
      if (!(r.venta > 0) && !(r.unidades > 0)) continue;
      venta += r.venta; ventaCC += r.venta_con_costo; ganancia += r.ganancia;
      if (r.margen !== null && r.margen < config.margen_defecto) bajo.push(r);
      if (r.ganancia < 0) perdida.push(r);
    }
    bajo.sort((a, b) => b.venta - a.venta);
    perdida.sort((a, b) => a.ganancia - b.ganancia);
    // El margen se mide solo sobre lo vendido con costo registrado (lo demás no tiene ganancia conocida).
    return { venta, ventaCC, ganancia, margen: ventaCC > 0 ? (ganancia / ventaCC) * 100 : null, bajo, perdida };
  }, [rep.filas, config.margen_defecto]);
  const estimados = useMemo(() => filas.filter((f) => f.p.stock > 0 && f.estimado).sort((a, b) => b.valorCosto - a.valorCosto), [filas]);

  const lBajo = useMas(resumen.bajo, 15, filtro);
  const lPerdida = useMas(resumen.perdida, 15, filtro);
  const lEstimado = useMas(estimados, 15, filtro);
  const textoPeriodo = ETIQUETA_PERIODO[periodo];
  const margenes = rep.filas;
  const alternar = (f: Exclude<Filtro, null>) => setFiltro((x) => (x === f ? null : f));

  return (
    <>
      <EncabezadoPagina titulo="Precios" subtitulo="Cuánto gana en cada artículo, qué precios conviene mover y qué stock está parado." />

      <div className="mb-5 space-y-3">
        <p className="text-lg font-semibold">Calcular el precio de un artículo</p>
        <BuscarProducto onElegir={(p) => setCalc(p.id)} placeholder="Escriba el código o el nombre del artículo" />
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <span className="text-lg font-semibold">Ventas de:</span>
        <Chips<Periodo> etiqueta="Período" valor={periodo} onCambio={(v) => { setPeriodo(v); setFiltro(null); }} opciones={(Object.keys(ETIQUETA_PERIODO) as Periodo[]).map((k) => ({ valor: k, etiqueta: ETIQUETA_PERIODO[k] }))} />
      </div>

      {rep.error ? <p role="alert" className="mb-4 rounded-lg bg-peligro-claro p-3 text-base font-medium text-peligro-oscuro">{rep.error}</p> : null}

      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="resumen-precios">
        <Tile t="Ganancia bruta" v={rep.cargando ? '…' : dinero(resumen.ganancia)} nota="Ventas menos costo, sin IVA" testid="tile-ganancia" />
        <Tile t="Margen promedio" v={rep.cargando ? '…' : resumen.margen === null ? '—' : porcentaje(redondear(resumen.margen, 1))} nota={`Sobre ${dinero(resumen.ventaCC)} vendidos sin IVA con costo registrado${resumen.venta - resumen.ventaCC > 0.004 ? ` (otros ${dinero(resumen.venta - resumen.ventaCC)} sin costo no cuentan)` : ''}. Margen = lo que gana sobre el precio de venta, sin IVA.`} testid="tile-margen" />
        <Tile t={`Se venden con margen bajo`} v={rep.cargando ? '…' : String(resumen.bajo.length)} nota={`Menos de ${config.margen_defecto} % (su margen por defecto). Toque para ver.`} testid="tile-bajo" activo={filtro === 'bajo'} onClick={() => alternar('bajo')} />
        <Tile t="Vendidos bajo el costo" v={rep.cargando ? '…' : String(resumen.perdida.length)} nota="Pierde plata con cada uno. Toque para ver." testid="tile-perdida" activo={filtro === 'perdida'} onClick={() => alternar('perdida')} peligro={resumen.perdida.length > 0} />
        <Tile t="Con costo estimado y stock" v={listo ? String(estimados.length) : '…'} nota="Su costo no está confirmado. Toque para ver." testid="tile-estimado" activo={filtro === 'estimado'} onClick={() => alternar('estimado')} />
      </div>

      {filtro ? (
        <Tarjeta
          titulo={filtro === 'bajo' ? `Margen bajo (menos de ${config.margen_defecto} %)` : filtro === 'perdida' ? 'Vendidos por debajo del costo' : 'Costo estimado, con stock'}
          acciones={<Boton variante="secundario" onClick={() => setFiltro(null)}>Quitar filtro</Boton>}
        >
          <div data-testid="lista-filtro" data-filtro={filtro}>
            {filtro !== 'estimado' ? (
              <>
                <p className="mb-3 text-base text-suave">{filtro === 'bajo' ? 'Los que más se venden, primero.' : 'Los que más plata pierden, primero.'} Toque uno para calcular su precio.</p>
                <ListaTarjeta>
                  {(filtro === 'bajo' ? lBajo : lPerdida).visibles.map((f) => (
                    <FilaListado key={f.producto_id} codigo={f.codigo} nombre={f.nombre} onClick={() => setCalc(f.producto_id)} detalle={`${cantidad(f.unidades)} vendidas · ${dinero(f.venta)} en ventas`}
                      derecha={<><PildoraMargen valor={f.margen} /><span className={cx('text-base font-semibold tabular-nums', f.ganancia < 0 && 'text-peligro')}>{f.ganancia < 0 ? 'Perdió' : 'Ganó'} {dinero(Math.abs(f.ganancia))}</span></>} />
                  ))}
                </ListaTarjeta>
                {(filtro === 'bajo' ? lBajo : lPerdida).hayMas ? <div className="mt-3"><Boton variante="secundario" onClick={(filtro === 'bajo' ? lBajo : lPerdida).verMas}>Ver más ({(filtro === 'bajo' ? lBajo : lPerdida).faltan})</Boton></div> : null}
                {(filtro === 'bajo' ? resumen.bajo : resumen.perdida).length === 0 ? <p className="text-lg text-ok-oscuro">Ninguno en este período.</p> : null}
              </>
            ) : (
              <>
                <p className="mb-3 text-base text-suave">Con más plata parada primero. Para confirmarlos use la sección “Costos por revisar”.</p>
                <ListaTarjeta>
                  {lEstimado.visibles.map((f) => (
                    <FilaListado key={f.p.id} codigo={f.p.codigo} nombre={f.p.nombre} onClick={() => setCalc(f.p.id)} detalle={`Hay ${cantidad(f.p.stock)} · costo ${dinero(f.costo, 4)} (estimado)`}
                      derecha={<span className="text-base font-semibold tabular-nums">{dinero(f.valorCosto)} parados</span>} />
                  ))}
                </ListaTarjeta>
                {lEstimado.hayMas ? <div className="mt-3"><Boton variante="secundario" onClick={lEstimado.verMas}>Ver más ({lEstimado.faltan})</Boton></div> : null}
              </>
            )}
          </div>
        </Tarjeta>
      ) : null}

      <div className="my-5">
        <Chips<Seccion>
          etiqueta="Sección" valor={seccion} onCambio={setSeccion}
          opciones={[{ valor: 'empujar', etiqueta: 'Qué conviene empujar' }, { valor: 'categorias', etiqueta: 'Margen por categoría' }, { valor: 'quieto', etiqueta: 'Stock quieto' }, { valor: 'costos', etiqueta: 'Costos por revisar' }]}
        />
      </div>

      {!listo ? <Cargando texto="Cargando el catálogo…" /> : null}
      {listo && seccion === 'empujar' ? (rep.cargando ? <Cargando texto="Calculando ventas y márgenes…" /> : <ConvieneEmpujar filas={margenes} periodoTexto={textoPeriodo} onAbrir={setCalc} />) : null}
      {listo && seccion === 'categorias' ? <MargenCategorias filas={filas} margenes={margenes} periodoTexto={textoPeriodo} /> : null}
      {listo && seccion === 'quieto' ? <StockQuieto filas={filas} /> : null}
      {listo && seccion === 'costos' ? <CostosPorRevisar filas={filas} onAbrir={setCalc} /> : null}

      {calc !== null && porId.has(calc) ? <Calculadora productoId={calc} onCerrar={cerrarCalc} /> : null}
    </>
  );
}

function Tile({ t, v, nota, onClick, activo, testid, peligro }: { t: string; v: string; nota: string; onClick?: () => void; activo?: boolean; testid?: string; peligro?: boolean }) {
  const contenido = (
    <>
      <span className="block text-sm font-semibold uppercase tracking-wide text-suave">{t}</span>
      <span className={cx('block text-4xl font-bold leading-tight tabular-nums', peligro && 'text-peligro')} data-testid={testid ? `${testid}-valor` : undefined}>{v}</span>
      <span className="block text-[0.95rem] text-suave">{nota}</span>
    </>
  );
  const base = 'rounded-xl border bg-white p-4 text-left shadow-tarjeta';
  return onClick ? (
    <button type="button" onClick={onClick} aria-pressed={activo} data-testid={testid} className={cx(base, 'min-h-control border-2 hover:bg-fondo-suave', activo ? 'border-marca' : 'border-borde')}>{contenido}</button>
  ) : <div data-testid={testid} className={cx(base, 'border-borde')}>{contenido}</div>;
}
