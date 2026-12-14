'use client';
import { useMemo, useState } from 'react';
import { cantidad, dinero } from '../../lib/formato';
import { Boton, Chips, Tarjeta } from '../ui';
import { PildoraMargen } from './PildoraMargen';
import { FilaListado, ListaTarjeta } from './FilaListado';
import { agruparEmpujar, grupoDe, UMBRAL_MARGEN_BUENO, type GrupoEmpujar, type MargenRealizado } from './calculos';
import { useMas } from './datos';

const GRUPOS: Record<GrupoEmpujar, { titulo: string; explica: string; clase: string }> = {
  estrellas: { titulo: 'Estrellas', explica: 'Se venden mucho y dejan buen margen. Que nunca falten en bodega.', clase: 'fill-ok' },
  mueven: { titulo: 'Mueven caja con margen bajo', explica: 'Se venden mucho pero ganan poco. Un aumento pequeño de precio rinde bastante.', clase: 'fill-aviso' },
  buenMargen: { titulo: 'Buen margen y se venden poco', explica: 'Ganan bien pero salen poco. Ofrézcalos en el facturador.', clase: 'fill-info' },
  revisar: { titulo: 'Revisar', explica: 'Se venden poco y ganan poco. Revise si vale la pena tenerlos.', clase: 'fill-peligro' },
};
const ORDEN: GrupoEmpujar[] = ['estrellas', 'mueven', 'buenMargen', 'revisar'];

export function ConvieneEmpujar({ filas, periodoTexto, onAbrir }: { filas: MargenRealizado[]; periodoTexto: string; onAbrir: (productoId: number) => void }) {
  const { grupos, mediana, vendidas } = useMemo(() => agruparEmpujar(filas), [filas]);
  const [g, setG] = useState<GrupoEmpujar>('estrellas');
  const lista = grupos[g];
  const { visibles, hayMas, faltan, verMas } = useMas(lista, 10, g);

  return (
    <Tarjeta titulo="Qué conviene empujar">
      <p className="mb-3 text-base text-suave">
        Los artículos que se vendieron ({periodoTexto.toLowerCase()}), separados por cuánto venden (más o menos que la mitad de los artículos: {dinero(mediana)} sin IVA) y por su margen ({UMBRAL_MARGEN_BUENO} % o más es bueno). Toque uno para calcular su precio.
      </p>
      <Chips<GrupoEmpujar>
        etiqueta="Grupo" valor={g} onCambio={setG}
        opciones={ORDEN.map((k) => ({ valor: k, etiqueta: `${GRUPOS[k].titulo} (${grupos[k].length})` }))}
      />
      <p className="my-3 text-lg font-semibold" data-testid="grupo-explica">{GRUPOS[g].explica}</p>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div>
          {lista.length === 0 ? <p className="rounded-xl border border-dashed border-borde-fuerte p-6 text-center text-lg text-suave">No hay artículos en este grupo.</p> : (
            <ListaTarjeta testid="lista-empujar">
              {visibles.map((f) => (
                <FilaListado
                  key={f.producto_id} codigo={f.codigo} nombre={f.nombre} onClick={() => onAbrir(f.producto_id)}
                  detalle={`${cantidad(f.unidades)} vendidas · ${dinero(f.venta)} en ventas`}
                  derecha={<><PildoraMargen valor={f.margen} /><span className="text-base font-semibold tabular-nums">Ganó {dinero(f.ganancia)}</span></>}
                />
              ))}
            </ListaTarjeta>
          )}
          {hayMas ? <div className="mt-3"><Boton variante="secundario" onClick={verMas}>Ver más ({faltan} restantes)</Boton></div> : null}
        </div>
        <div className="hidden lg:block"><Dispersion filas={vendidas} mediana={mediana} onAbrir={onAbrir} /></div>
      </div>
    </Tarjeta>
  );
}

/** Gráfico de dispersión en SVG: eje x = ventas (escala log), eje y = margen. Solo en pantallas anchas; las listas dicen lo mismo. */
function Dispersion({ filas, mediana, onAbrir }: { filas: MargenRealizado[]; mediana: number; onAbrir: (id: number) => void }) {
  const W = 620, H = 380, L = 48, R = 12, T = 14, B = 44;
  const xmin = 1, xmax = Math.max(1000, ...filas.map((f) => f.venta));
  const ymin = -50, ymax = 90;
  const lx = (v: number) => L + ((Math.log10(Math.max(xmin, v)) - Math.log10(xmin)) / (Math.log10(xmax) - Math.log10(xmin))) * (W - L - R);
  const ly = (m: number) => T + (1 - (Math.min(ymax, Math.max(ymin, m)) - ymin) / (ymax - ymin)) * (H - T - B);
  const puntos = useMemo(() => filas.map((f) => ({ f, x: lx(f.venta), y: ly(f.margen ?? ymin), g: grupoDe(f, mediana) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filas, mediana]);
  const marcasX = [1, 10, 100, 1000, 10000].filter((v) => v <= xmax);
  return (
    <figure className="rounded-xl border border-borde p-2" data-testid="dispersion">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Gráfico: cada punto es un artículo. Horizontal, lo vendido (escala logarítmica). Vertical, el margen. Las listas de al lado dicen lo mismo en texto.">
        {[-50, 0, 30, 60, 90].map((v) => (
          <g key={v}><line x1={L} x2={W - R} y1={ly(v)} y2={ly(v)} className="stroke-borde" /><text x={L - 6} y={ly(v) + 5} fontSize="13" textAnchor="end" className="fill-suave">{v}%</text></g>
        ))}
        {marcasX.map((v) => (
          <g key={v}><line x1={lx(v)} x2={lx(v)} y1={T} y2={H - B} className="stroke-borde" /><text x={lx(v)} y={H - B + 18} fontSize="13" textAnchor={lx(v) > W - 40 ? "end" : "middle"} className="fill-suave">${v.toLocaleString('en-US')}</text></g>
        ))}
        <line x1={lx(Math.max(1, mediana))} x2={lx(Math.max(1, mediana))} y1={T} y2={H - B} className="stroke-borde-fuerte" strokeDasharray="4 4" />
        <line x1={L} x2={W - R} y1={ly(UMBRAL_MARGEN_BUENO)} y2={ly(UMBRAL_MARGEN_BUENO)} className="stroke-borde-fuerte" strokeDasharray="4 4" />
        <text x={W - R - 4} y={T + 16} fontSize="14" fontWeight="700" textAnchor="end" className="fill-ok-oscuro">Estrellas</text>
        <text x={W - R - 4} y={H - B - 8} fontSize="14" fontWeight="700" textAnchor="end" className="fill-aviso-oscuro">Mueven caja</text>
        <text x={L + 6} y={T + 16} fontSize="14" fontWeight="700" className="fill-info">Buen margen, poca venta</text>
        <text x={L + 6} y={H - B - 8} fontSize="14" fontWeight="700" className="fill-peligro-oscuro">Revisar</text>
        <text x={L + (W - L - R) / 2} y={H - 6} fontSize="13" textAnchor="middle" className="fill-suave">Ventas sin IVA (escala logarítmica)</text>
        {puntos.map(({ f, x, y, g }) => (
          <circle key={f.producto_id} cx={x} cy={y} r={4.5} className={`${GRUPOS[g].clase} cursor-pointer opacity-80 hover:opacity-100`} onClick={() => onAbrir(f.producto_id)}>
            <title>{`${f.codigo} · ${f.nombre}: vendió ${dinero(f.venta)}, margen ${f.margen === null ? '—' : Math.round(f.margen)} %`}</title>
          </circle>
        ))}
      </svg>
      <figcaption className="px-2 pb-1 text-sm text-suave">Cada punto es un artículo; toque uno para calcular su precio. Línea punteada vertical: la mitad de los artículos; horizontal: {UMBRAL_MARGEN_BUENO} % de margen.</figcaption>
    </figure>
  );
}
