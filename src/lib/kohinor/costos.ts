import type { DecisionCosto } from './tipos';
import { dinero, fechaCorta, mediana } from './util';

/**
 * Reglas de costo. Todo el razonamiento queda escrito en `motivo_costo` para que el dueño
 * pueda ver, producto por producto, de dónde salió el número.
 */

/** Relación costo/precio razonable para un repuesto (mediana real ≈ 0,56–0,63). */
export const RATIO_MIN = 0.35;
export const RATIO_MAX = 1.05;
/** Si no hay ninguna evidencia de costo: precio × 0,63 (la mediana observada). */
export const FACTOR_ESTIMADO = 0.63;
/** Una compra es atípica si su costo está a más de este factor de la mediana de las compras del producto. */
export const FACTOR_MEDIANA = 3;
/** Tolerancia de cantidad × costo contra el total de la línea. */
export const TOL_TOTAL = 0.02;
/** Hasta cuántas veces el precio de lista puede quedar el costo para suponer "precio desactualizado". */
export const MAX_PRECIO_DESACTUALIZADO = 2;

export interface LineaCosto {
  /** Número interno de la factura de compra (para desempatar y mostrar). */
  numero?: string;
  fecha: string;
  proveedor: string;
  cantidad: number;
  /** Costo unitario sin IVA y ya neto de descuento. */
  costo_unit: number;
  /** Total de la línea sin IVA, tal como lo imprime la factura. */
  total: number;
}

export interface EvaluacionLinea {
  atipico: boolean;
  motivo?: string;
  /** El costo supera el precio de lista pero se aceptó porque hay evidencia de que el precio quedó viejo. */
  precio_desactualizado?: boolean;
}

export interface ContextoLineas {
  /** Precio de lista sin IVA (por la unidad del producto). */
  precio?: number | null;
  /** Mediana del precio unitario al que realmente se vendió en el año (líneas facturadas). */
  precio_venta_real?: number | null;
}

const ok = (): EvaluacionLinea => ({ atipico: false });

/**
 * Marca las compras atípicas de UN producto. Reglas:
 *  1. costo ≤ 0.
 *  2. cantidad × costo no coincide (±2 %, mínimo un centavo) con el total de la línea.
 *  3. Frente a las demás compras del mismo producto:
 *     - 3 o más compras: costo > 3× o < 1/3 de la mediana.
 *     - 2 compras que difieren más de 3×: se descarta la más alejada del precio de lista (o del
 *       precio de venta real); sin precio, la más cara.
 *  4. costo > 1,05 × precio de lista, SALVO que haya evidencia de que el precio simplemente quedó
 *     viejo: (a) el producto se vendió en el año a un precio unitario ≥ ese costo, o (b) otra compra
 *     de otra factura cuesta casi lo mismo (±30 %) y el costo no pasa de 2× el precio. Un costo
 *     de 5× o 30× el precio (cajas/galones ingresados como unidades) nunca se justifica así.
 */
export function clasificarLineas(lineas: LineaCosto[], ctx: ContextoLineas = {}): EvaluacionLinea[] {
  const res: EvaluacionLinea[] = lineas.map(ok);
  const precio = ctx.precio && ctx.precio > 0 ? ctx.precio : null;
  const real = ctx.precio_venta_real && ctx.precio_venta_real > 0 ? ctx.precio_venta_real : null;

  // 1 y 2
  lineas.forEach((l, i) => {
    if (!(l.costo_unit > 0) || !Number.isFinite(l.costo_unit)) {
      res[i] = { atipico: true, motivo: 'costo cero o negativo' };
      return;
    }
    const esperado = l.cantidad * l.costo_unit;
    const tol = Math.max(Math.abs(l.total) * TOL_TOTAL, 0.011);
    if (Math.abs(esperado - l.total) > tol) {
      res[i] = { atipico: true, motivo: `cantidad × costo (${dinero(esperado)}) no cuadra con el total de la línea (${dinero(l.total)})` };
    }
  });

  // 3
  const validas = lineas.map((l, i) => i).filter((i) => !res[i].atipico);
  if (validas.length >= 3) {
    const med = mediana(validas.map((i) => lineas[i].costo_unit));
    for (const i of validas) {
      const c = lineas[i].costo_unit;
      if (c > FACTOR_MEDIANA * med) res[i] = { atipico: true, motivo: `costo ${dinero(c)} es más de 3× la mediana de sus compras (${dinero(med)})` };
      else if (c < med / FACTOR_MEDIANA) res[i] = { atipico: true, motivo: `costo ${dinero(c)} es menos de 1/3 de la mediana de sus compras (${dinero(med)})` };
    }
  } else if (validas.length === 2) {
    const [a, b] = validas;
    const ca = lineas[a].costo_unit;
    const cb = lineas[b].costo_unit;
    if (Math.max(ca, cb) / Math.min(ca, cb) > FACTOR_MEDIANA) {
      const ref = precio ? precio * 0.6 : real ? real * 0.6 : null;
      let peor: number;
      if (ref) peor = Math.abs(Math.log(ca / ref)) > Math.abs(Math.log(cb / ref)) ? a : b;
      else peor = ca > cb ? a : b;
      const otro = peor === a ? b : a;
      res[peor] = {
        atipico: true,
        motivo: `costo ${dinero(lineas[peor].costo_unit)} difiere más de 3× de la otra compra (${dinero(lineas[otro].costo_unit)}) y es el menos creíble${ref ? ' frente al precio' : ''}`,
      };
    }
  }

  // 4
  if (precio) {
    lineas.forEach((l, i) => {
      if (res[i].atipico) return;
      const c = l.costo_unit;
      if (c <= RATIO_MAX * precio) return;
      const ventaRespalda = real !== null && real >= c * 0.95;
      const otras = lineas.filter((o, j) => j !== i && !res[j].atipico && o.numero !== l.numero && o.costo_unit >= c / 1.3 && o.costo_unit <= c * 1.3);
      const repetida = otras.length >= 1 && c <= MAX_PRECIO_DESACTUALIZADO * precio;
      if (ventaRespalda || repetida) {
        res[i] = { atipico: false, precio_desactualizado: true };
      } else {
        res[i] = {
          atipico: true,
          motivo: `costo ${dinero(c)} supera el precio de lista (${dinero(precio)}) y nada indica que el precio esté viejo (${(c / precio).toFixed(1)}× el precio)`,
        };
      }
    });
  }
  return res;
}

export interface EntradaCosto {
  /** Precio de lista sin IVA (ya convertido a la unidad del producto). */
  precio?: number | null;
  /** Costo promedio que imprime Kohinor (por la unidad del producto). */
  costo_kohinor?: number | null;
  /** Compras 2026 de este producto. */
  lineas?: LineaCosto[];
  precio_venta_real?: number | null;
  /** Si no se subió el reporte de costos de Kohinor, no se evalúa su promedio. */
  hay_costos_kohinor?: boolean;
}

export interface DecisionCostoDetallada extends DecisionCosto {
  evaluacion: EvaluacionLinea[];
  /** Cuántas compras se descartaron por atípicas. */
  descartadas: number;
}

const fmtProveedor = (p: string) => p.replace(/\s+/g, ' ').trim() || 'proveedor sin nombre';

/**
 * Decide costo_ultimo, costo_promedio, confiabilidad y fuente de UN producto.
 *  (a) costo_ultimo = costo unitario de la compra NO atípica más reciente.
 *  (b) costo_promedio = promedio de Kohinor si es plausible (0,35 ≤ costo/precio ≤ 1,05); si no, media
 *      ponderada por cantidad de las compras no atípicas; si no, nada.
 *  (c) sin ninguno de los dos: ambos = precio × 0,63, `costo_confiable = false`, fuente 'estimado'.
 * Si hay promedio de Kohinor pero ninguna compra, costo_ultimo toma ese mismo valor (fuente 'kohinor'),
 * para que todo producto tenga un costo utilizable.
 */
export function decidirCosto(e: EntradaCosto): DecisionCostoDetallada {
  const precio = e.precio && e.precio > 0 ? e.precio : null;
  const lineas = e.lineas ?? [];
  const evaluacion = clasificarLineas(lineas, { precio, precio_venta_real: e.precio_venta_real });
  const buenas = lineas.map((l, i) => ({ l, i })).filter(({ i }) => !evaluacion[i].atipico);
  const descartadas = lineas.length - buenas.length;
  const precioViejo = evaluacion.some((x) => x.precio_desactualizado);
  const notas: string[] = [];
  if (descartadas) notas.push(`${descartadas} compra${descartadas > 1 ? 's' : ''} descartada${descartadas > 1 ? 's' : ''} por atípica${descartadas > 1 ? 's' : ''}`);
  if (precioViejo) notas.push('el costo supera el precio de lista: revisar el precio');

  // (a)
  let ultima: { l: LineaCosto; i: number } | undefined;
  for (const x of buenas) {
    if (!ultima || x.l.fecha > ultima.l.fecha || (x.l.fecha === ultima.l.fecha && (x.l.numero ?? '') >= (ultima.l.numero ?? ''))) ultima = x;
  }

  // (b)
  const kohinor = e.costo_kohinor && e.costo_kohinor > 0 ? e.costo_kohinor : null;
  let kohinorPlausible = false;
  let kohinorSinValidar = false;
  if (kohinor !== null) {
    if (precio) {
      const r = kohinor / precio;
      kohinorPlausible = r >= RATIO_MIN && r <= RATIO_MAX;
    } else kohinorSinValidar = true;
  }
  let promedio: number | undefined;
  let origenPromedio = '';
  if (kohinorPlausible) {
    promedio = kohinor!;
    origenPromedio = 'Promedio de Kohinor';
  } else if (buenas.length) {
    const cant = buenas.reduce((a, x) => a + Math.max(x.l.cantidad, 0), 0);
    promedio = cant > 0 ? buenas.reduce((a, x) => a + Math.max(x.l.cantidad, 0) * x.l.costo_unit, 0) / cant : buenas.reduce((a, x) => a + x.l.costo_unit, 0) / buenas.length;
    origenPromedio = 'Promedio ponderado de las compras';
  } else if (kohinorSinValidar) {
    promedio = kohinor!;
    origenPromedio = 'Promedio de Kohinor (sin precio para validarlo)';
  }

  const base = { precio_desactualizado: precioViejo, descartadas, evaluacion };
  const textoKohinorMalo = kohinor !== null && !kohinorPlausible && !kohinorSinValidar && precio
    ? `el promedio de Kohinor (${dinero(kohinor)}) no es creíble frente al precio (${dinero(precio)})`
    : '';

  if (ultima) {
    if (textoKohinorMalo) notas.push(textoKohinorMalo);
    const motivo = `Última compra a ${fmtProveedor(ultima.l.proveedor)} el ${fechaCorta(ultima.l.fecha)}` + (notas.length ? '; ' + notas.join('; ') : '');
    return {
      ...base,
      costo_ultimo: ultima.l.costo_unit,
      costo_promedio: promedio,
      costo_confiable: true,
      costo_fuente: 'compra',
      motivo_costo: motivo,
      ultima_compra: ultima.l.fecha,
      ultimo_proveedor: ultima.l.proveedor,
    };
  }
  if (promedio !== undefined) {
    const sinValidar = origenPromedio.includes('sin precio');
    return {
      ...base,
      costo_ultimo: promedio,
      costo_promedio: promedio,
      costo_confiable: !sinValidar,
      costo_fuente: 'kohinor',
      motivo_costo: origenPromedio + (notas.length ? '; ' + notas.join('; ') : ''),
    };
  }
  // (c)
  if (precio) {
    const est = precio * FACTOR_ESTIMADO;
    const antes = kohinor !== null
      ? `Kohinor tenía ${dinero(kohinor)} y el precio es ${dinero(precio)}`
      : lineas.length
        ? `todas las compras eran atípicas y Kohinor no tiene costo (precio ${dinero(precio)})`
        : `sin compras ni costo en Kohinor (precio ${dinero(precio)})`;
    return {
      ...base,
      costo_ultimo: est,
      costo_promedio: est,
      costo_confiable: false,
      costo_fuente: 'estimado',
      motivo_costo: `Estimado: ${antes}; se usó precio × ${FACTOR_ESTIMADO}` + (notas.length ? '; ' + notas.join('; ') : ''),
    };
  }
  return {
    ...base,
    costo_confiable: false,
    motivo_costo: 'Sin costo, sin compras y sin precio: no se puede estimar' + (notas.length ? '; ' + notas.join('; ') : ''),
  };
}
