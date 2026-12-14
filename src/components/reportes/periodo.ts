// Períodos de los reportes. Funciones puras; todas las fechas son 'YYYY-MM-DD' de Guayaquil.
import type { Fecha } from '../../lib/tipos';
import { fechaCorta } from '../../lib/formato';

export type IdPeriodo = 'hoy' | 'ayer' | 'semana' | 'mes' | 'mes_pasado' | 'rango';

export interface Periodo {
  id: IdPeriodo;
  desde: Fecha;
  hasta: Fecha;
}

export interface PeriodoAnterior extends Periodo {
  /** Cómo se nombra en la frase de comparación: "ayer", "el mes pasado (mismos días)"… */
  nombre: string;
}

export const MAX_DIAS = 400;

const aUtc = (f: Fecha) => {
  const [a, m, d] = f.split('-').map(Number);
  return Date.UTC(a, m - 1, d);
};
const deUtc = (t: number): Fecha => new Date(t).toISOString().slice(0, 10);

export const sumarDias = (f: Fecha, n: number): Fecha => deUtc(aUtc(f) + n * 86_400_000);
export const diasEntre = (desde: Fecha, hasta: Fecha) => Math.round((aUtc(hasta) - aUtc(desde)) / 86_400_000) + 1;
const primerDiaMes = (f: Fecha): Fecha => `${f.slice(0, 7)}-01`;
const mesAnterior = (f: Fecha): Fecha => { const p = primerDiaMes(f); return primerDiaMes(sumarDias(p, -1)); };
const ultimoDiaMes = (f: Fecha): Fecha => sumarDias(primerDiaMes(sumarDias(primerDiaMes(f), 32)), -1);
const lunesDe = (f: Fecha): Fecha => { const dia = new Date(aUtc(f)).getUTCDay(); return sumarDias(f, -((dia + 6) % 7)); };

export const ETIQUETAS_PERIODO: Record<IdPeriodo, string> = {
  hoy: 'Hoy', ayer: 'Ayer', semana: 'Esta semana', mes: 'Este mes', mes_pasado: 'Mes pasado', rango: 'Otro rango',
};

export function calcularPeriodo(id: IdPeriodo, hoy: Fecha, rango?: { desde: Fecha; hasta: Fecha }): Periodo {
  switch (id) {
    case 'hoy': return { id, desde: hoy, hasta: hoy };
    case 'ayer': { const a = sumarDias(hoy, -1); return { id, desde: a, hasta: a }; }
    case 'semana': return { id, desde: lunesDe(hoy), hasta: hoy };
    case 'mes': return { id, desde: primerDiaMes(hoy), hasta: hoy };
    case 'mes_pasado': { const d = mesAnterior(hoy); return { id, desde: d, hasta: ultimoDiaMes(d) }; }
    default: return { id: 'rango', desde: rango?.desde ?? hoy, hasta: rango?.hasta ?? hoy };
  }
}

/** Mensaje de error si el período no sirve para consultar, o null. */
export function errorDePeriodo(p: Periodo): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.desde) || !/^\d{4}-\d{2}-\d{2}$/.test(p.hasta)) return 'Elija las dos fechas.';
  if (p.hasta < p.desde) return 'La fecha "hasta" no puede ser anterior a la fecha "desde".';
  if (diasEntre(p.desde, p.hasta) > MAX_DIAS) return `El rango máximo es de ${MAX_DIAS} días.`;
  return null;
}

/** "Del 01/11/2026 al 14/11/2026" (un solo día: "El 14/11/2026"). */
export function etiquetaPeriodo(p: { desde: Fecha; hasta: Fecha }): string {
  return p.desde === p.hasta ? `El ${fechaCorta(p.desde)}` : `Del ${fechaCorta(p.desde)} al ${fechaCorta(p.hasta)}`;
}

/** Período equivalente inmediatamente anterior (para comparar). */
export function periodoAnterior(p: Periodo): PeriodoAnterior {
  const n = diasEntre(p.desde, p.hasta);
  switch (p.id) {
    case 'hoy': { const a = sumarDias(p.desde, -1); return { id: 'ayer', desde: a, hasta: a, nombre: 'ayer' }; }
    case 'ayer': { const a = sumarDias(p.desde, -1); return { id: 'rango', desde: a, hasta: a, nombre: 'anteayer' }; }
    case 'semana': { const d = sumarDias(p.desde, -7); return { id: 'rango', desde: d, hasta: sumarDias(d, n - 1), nombre: 'la semana pasada (mismos días)' }; }
    case 'mes': {
      const d = mesAnterior(p.desde); const tope = ultimoDiaMes(d); const h = sumarDias(d, n - 1);
      return { id: 'rango', desde: d, hasta: h > tope ? tope : h, nombre: 'el mes pasado (mismos días)' };
    }
    case 'mes_pasado': { const d = mesAnterior(p.desde); return { id: 'rango', desde: d, hasta: ultimoDiaMes(d), nombre: 'el mes anterior' }; }
    default: return { id: 'rango', desde: sumarDias(p.desde, -n), hasta: sumarDias(p.desde, -1), nombre: `los ${n} días anteriores` };
  }
}

/** Cambio porcentual con signo, o null si no hay base para comparar. */
export function cambioPorcentual(actual: number, anterior: number): number | null {
  if (!(anterior > 0)) return null;
  return Math.round(((actual - anterior) / anterior) * 1000) / 10;
}

export const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
