import type { Matriz } from './tipos';
import { normalizar, vacia, txt } from './util';

/**
 * Los reportes de Kohinor son "reportes impresos" exportados a Excel: la etiqueta del
 * encabezado y el dato casi nunca caen en la misma columna (y cambian de un archivo a otro).
 * Aquí se ubican las columnas a partir de las etiquetas del encabezado y, si hay duda,
 * de las posiciones conocidas.
 */

export interface EspecColumna {
  campo: string;
  /** Etiqueta del encabezado (se compara sin acentos y en mayúsculas). */
  etiqueta: RegExp;
  /** Columnas donde se ha visto el dato en los archivos reales (0-based); sirve si falta la etiqueta. */
  conocidas?: number[];
  /** Columna del dato − columna de la etiqueta, tal como en los archivos reales. */
  desfase?: number;
  /** Si falta el encabezado, la columna no existe (en vez de usar las conocidas). */
  opcional?: boolean;
  /** Qué clase de dato lleva: así un "TOTAL:" suelto no se confunde con una columna numérica. */
  tipo?: 'numero' | 'texto';
}

export interface Encabezado {
  /** Fila (0-based) del encabezado. */
  fila: number;
  /** Columna de cada etiqueta encontrada. */
  etiquetas: Record<string, number>;
}

/** Busca la fila de encabezado: la primera donde coinciden al menos `minimo` etiquetas distintas. */
export function buscarEncabezado(m: Matriz, specs: EspecColumna[], minimo: number, maxFilas = 60): Encabezado | null {
  const limite = Math.min(m.length, maxFilas);
  for (let r = 0; r < limite; r++) {
    const fila = m[r];
    const hallados: Record<string, number> = {};
    for (const s of specs) {
      for (let c = 0; c < fila.length; c++) {
        if (vacia(fila[c])) continue;
        if (s.etiqueta.test(normalizar(txt(fila[c])))) {
          hallados[s.campo] = c;
          break;
        }
      }
    }
    if (Object.keys(hallados).length >= minimo) return { fila: r, etiquetas: hallados };
  }
  return null;
}

const esNumerico = (v: unknown) => typeof v === 'number' || (typeof v === 'string' && /^[-+]?\d+([.,]\d+)?$/.test(v.trim()));

/** Cuántas filas (desde `desde`) tienen dato en cada columna, por clase de dato. */
export function densidad(m: Matriz, desde: number, hasta = m.length): { todo: number[]; numero: number[]; texto: number[] } {
  const todo: number[] = [];
  const numero: number[] = [];
  const texto: number[] = [];
  for (let r = desde; r < hasta; r++) {
    const fila = m[r];
    for (let c = 0; c < fila.length; c++) {
      const v = fila[c];
      if (vacia(v)) continue;
      todo[c] = (todo[c] ?? 0) + 1;
      if (esNumerico(v)) numero[c] = (numero[c] ?? 0) + 1;
      else texto[c] = (texto[c] ?? 0) + 1;
    }
  }
  return { todo, numero, texto };
}

/** Quita las columnas con muy pocos datos (una fila de totales o un título suelto no son una columna). */
function umbral(d: number[]): number[] {
  const max = d.reduce((a, x) => Math.max(a, x ?? 0), 0);
  const min = Math.max(1, Math.floor(max * 0.05));
  return d.map((x) => ((x ?? 0) >= min ? x : 0));
}

/** Desplazamientos globales que se prueban (respecto de lo visto en los archivos reales), del más probable al menos. */
const DESPLAZAMIENTOS = [0, -1, 1, -2, 2, -3, 3];

/**
 * Decide la columna de cada campo.
 *  - Cada campo sabe dónde cae su dato respecto de su etiqueta en los archivos reales (`desfase`:
 *    columna del dato − columna de la etiqueta; en Kohinor casi siempre 0, −1 o −2).
 *  - Si un archivo corre las columnas, se prueba un desplazamiento global (±3) y gana el que
 *    hace coincidir más campos con columnas que sí tienen datos.
 *  - Si algún campo no calza se toma la columna con datos más cercana a su etiqueta.
 *  - Sin etiqueta: la posición conocida, si tiene datos (y el campo no es opcional).
 */
export function resolverColumnas(
  m: Matriz,
  enc: Encabezado,
  specs: EspecColumna[],
): Record<string, number | undefined> {
  const d = densidad(m, enc.fila + 1);
  const dTodo = umbral(d.todo);
  const dNum = umbral(d.numero);
  const dTxt = umbral(d.texto);
  const densDe = (s: EspecColumna) => (s.tipo === 'numero' ? dNum : s.tipo === 'texto' ? dTxt : dTodo);

  let mejorD = 0;
  let mejorPuntos = -1;
  for (const dd of DESPLAZAMIENTOS) {
    let puntos = 0;
    for (const s of specs) {
      const h = enc.etiquetas[s.campo];
      if (h === undefined || s.desfase === undefined) continue;
      if ((densDe(s)[h + s.desfase + dd] ?? 0) > 0) puntos++;
    }
    if (puntos > mejorPuntos) {
      mejorPuntos = puntos;
      mejorD = dd;
    }
  }

  const usadas = new Set<number>();
  const res: Record<string, number | undefined> = {};
  for (const s of specs) {
    const h = enc.etiquetas[s.campo];
    const dens = densDe(s);
    const libre = (c: number) => c >= 0 && (dens[c] ?? 0) > 0 && !usadas.has(c);
    let elegida: number | undefined;
    if (h !== undefined) {
      if (s.desfase !== undefined && libre(h + s.desfase + mejorD)) elegida = h + s.desfase + mejorD;
      else if (s.desfase === undefined && libre(h + mejorD)) elegida = h + mejorD;
      if (elegida === undefined) {
        // la columna con datos más cercana a donde se esperaba (a la izquierda gana los empates)
        const centro = h + (s.desfase ?? 0) + mejorD;
        let mejor = Infinity;
        for (let c = Math.max(0, centro - 3); c <= centro + 3; c++) {
          if (!libre(c)) continue;
          const dist = Math.abs(c - centro) + (c > centro ? 0.5 : 0);
          if (dist < mejor) {
            mejor = dist;
            elegida = c;
          }
        }
      }
    } else if (!s.opcional) {
      elegida = (s.conocidas ?? []).map((c) => c + mejorD).find(libre) ?? (s.conocidas ?? []).find(libre);
    }
    if (elegida !== undefined) usadas.add(elegida);
    res[s.campo] = elegida;
  }
  return res;
}

/** Primer valor no vacío a la derecha de una celda-etiqueta (para bloques "Etiqueta: valor"). */
export function valorDerecha(fila: Matriz[number], col: number): string | number {
  for (let c = col + 1; c < fila.length; c++) if (!vacia(fila[c])) return fila[c];
  return '';
}

/** Columna de la primera celda cuyo texto normalizado cumple el patrón. */
export function columnaDe(fila: Matriz[number], patron: RegExp): number {
  for (let c = 0; c < fila.length; c++) {
    if (!vacia(fila[c]) && patron.test(normalizar(txt(fila[c])))) return c;
  }
  return -1;
}

/** Números (no vacíos) de una fila, en orden de columna. */
export function numerosDeFila(fila: Matriz[number]): number[] {
  const out: number[] = [];
  for (const v of fila) {
    if (typeof v === 'number') out.push(v);
    else if (typeof v === 'string' && /^[-+]?\d+(\.\d+)?$/.test(v.trim())) out.push(Number(v));
  }
  return out;
}
