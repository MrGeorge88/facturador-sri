'use client';
// Barras de ventas por día en SVG puro, dibujadas a escala (la barra más alta ocupa todo el alto útil).
import { dinero, fechaCorta } from '../../lib/formato';
import { diasEntre, sumarDias } from './periodo';

export interface PuntoDia { fecha: string; total: number; n: number }

/** Completa con ceros los días sin ventas entre desde y hasta. */
export function completarDias(dias: PuntoDia[], desde: string, hasta: string): PuntoDia[] {
  const porFecha = new Map(dias.map((d) => [d.fecha, d]));
  const n = diasEntre(desde, hasta);
  return Array.from({ length: n }, (_, i) => {
    const f = sumarDias(desde, i);
    return porFecha.get(f) ?? { fecha: f, total: 0, n: 0 };
  });
}

/** Valor corto para la etiqueta sobre la barra: $1,234 (sin centavos desde $100). */
const corto = (v: number) => (v >= 100 ? dinero(Math.round(v)).replace('.00', '') : dinero(v));

export function GraficoDias({ puntos }: { puntos: PuntoDia[] }) {
  const ranura = 54;          // ancho de cada día
  const alto = 250;
  const arriba = 26;          // espacio para la etiqueta de valor
  const abajo = 38;           // etiquetas de fecha
  const util = alto - arriba - abajo;
  const ancho = puntos.length * ranura;
  const max = Math.max(...puntos.map((p) => p.total), 0);
  const escala = max > 0 ? util / max : 0;
  const mostrarValores = puntos.length <= 31;
  const cadaCuantas = puntos.length > 14 ? Math.ceil(puntos.length / 14) : 1;

  return (
    <div className="overflow-x-auto" data-testid="grafico-dias">
      <svg role="img" aria-label={`Ventas por día, de ${fechaCorta(puntos[0]?.fecha)} a ${fechaCorta(puntos[puntos.length - 1]?.fecha)}`}
        viewBox={`0 0 ${ancho} ${alto}`} width="100%" style={{ minWidth: `${Math.min(ancho, puntos.length * 44)}px`, maxHeight: 320 }}>
        <line x1={0} x2={ancho} y1={arriba + util} y2={arriba + util} stroke="#9a8f86" strokeWidth={1} />
        {puntos.map((p, i) => {
          const h = Math.round(p.total * escala * 100) / 100;
          const x = i * ranura + 8;
          const w = ranura - 16;
          const y = arriba + util - h;
          return (
            <g key={p.fecha} data-dia={p.fecha} data-total={p.total}>
              <title>{`${fechaCorta(p.fecha)}: ${dinero(p.total)} (${p.n} ventas)`}</title>
              {p.total > 0 ? <rect x={x} y={y} width={w} height={Math.max(h, 1)} rx={3} fill="#C8102E" /> : null}
              {mostrarValores ? (
                <text x={x + w / 2} y={(p.total > 0 ? y : arriba + util) - 6} textAnchor="middle" fontSize={13} fontWeight={600} fill="#1F1B18" className="tabular-nums">
                  {corto(p.total)}
                </text>
              ) : null}
              {i % cadaCuantas === 0 ? (
                <text x={x + w / 2} y={arriba + util + 22} textAnchor="middle" fontSize={13} fill="#5C5249">
                  {fechaCorta(p.fecha).slice(0, 5)}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
