// Funciones puras del delta de sincronización (las usa local.ts; tienen prueba en tests/unit/solape.test.ts).
export interface Cursor {
  t: string;
  id: number;
}

// ---------------------------------------------------------------- Solape del delta (ESPEC §8)
// `updated_at` se fija con clock_timestamp() dentro de la transacción: una venta larga que confirma
// DESPUÉS de que el celular pidió el delta puede traer un updated_at ANTERIOR al último que vimos.
// Por eso el delta vuelve a pedir desde (cursor − 60 s) y se fusiona por id: lo que llega igual se ignora.
export const SOLAPE_MS = 60_000;

/** Marca de tiempo de PostgREST → [ms desde 1970, microsegundos], para comparar sin perder precisión. */
export function partesMarca(t: string): [number, number] {
  const m = /^(.*?T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(t.trim());
  if (!m) return [Date.parse(t), 0];
  const ms = Date.parse(`${m[1]}${m[3] ?? 'Z'}`);
  return [ms, Number((m[2] ?? '').padEnd(6, '0').slice(0, 6))];
}

/** Compara dos cursores (updated_at, id). */
export function compararCursor(a: Cursor, b: Cursor): number {
  const [am, au] = partesMarca(a.t);
  const [bm, bu] = partesMarca(b.t);
  return am - bm || au - bu || a.id - b.id;
}

/** Desde cuándo pedir el delta: el cursor menos el solape, en ISO (UTC). */
export function desdeConSolape(cursor: Cursor, solapeMs = SOLAPE_MS): string {
  const [ms, us] = partesMarca(cursor.t); // ms = segundos enteros; us = fracción en microsegundos
  const d = new Date(ms - solapeMs);
  return d.toISOString().replace(/\.\d{3}Z$/, `.${String(us).padStart(6, '0')}Z`);
}

/**
 * Fusión por id: de lo que llegó, solo lo que es nuevo o cambió respecto de lo guardado
 * (mismo id con el mismo updated_at = ya lo teníamos, llegó por el solape).
 */
export function filtrarCambiados<T extends Record<string, unknown>>(
  filas: T[], guardado: (id: number) => string | undefined, clave: string,
): T[] {
  return filas.filter((f) => guardado(Number(f[clave])) !== String(f.updated_at));
}

