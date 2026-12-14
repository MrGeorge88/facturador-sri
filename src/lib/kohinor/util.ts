import type { Celda } from './tipos';

/** Texto limpio: recorta y colapsa espacios. Los números enteros no llevan ".0". */
export function txt(v: Celda | null | undefined): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  return v.replace(/[\s ]+/g, ' ').trim();
}

export function vacia(v: Celda | null | undefined): boolean {
  return v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
}

/** Número tolerante: acepta "1,234.50", "1.234,50", "12,5", "$ 3.00". Devuelve null si no es número. */
export function num(v: Celda | null | undefined): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  let s = v.replace(/[\s $]/g, '');
  if (s === '' || !/^[-+]?[\d.,]+$/.test(s)) return null;
  const tienePunto = s.includes('.');
  const tieneComa = s.includes(',');
  if (tienePunto && tieneComa) {
    // el último separador es el decimal
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (tieneComa) {
    s = /^[-+]?\d+,\d{1,3}$/.test(s) && !/^[-+]?\d{1,3},\d{3}$/.test(s) ? s.replace(',', '.') : s.replace(/,/g, '');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function esNumero(v: Celda | null | undefined): boolean {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Serial de Excel (días desde 1899-12-30) → "yyyy-mm-dd". También acepta "dd/mm/yyyy" e ISO. */
export function fechaISO(v: Celda | null | undefined): string {
  if (typeof v === 'number' && Number.isFinite(v) && v > 20000 && v < 80000) {
    const ms = Math.round((Math.floor(v + 1e-9) - 25569) * 86400000);
    return new Date(ms).toISOString().slice(0, 10);
  }
  if (typeof v === 'string') {
    const s = v.trim();
    let m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(s);
    if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  }
  return '';
}

/** dd/mm/yyyy desde ISO. */
export function fechaCorta(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

/** Mayúsculas sin acentos, para comparar etiquetas. */
export function normalizar(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[\s ]+/g, ' ')
    .trim();
}

const SIGLAS = new Set(['SA', 'SAS', 'CIA', 'LTDA', 'CA', 'SRL', 'EP', 'ABS', 'NGK', 'GP', 'HP', 'KIA', 'VW', 'GM', 'CV', 'LED', 'USA', 'ATF', 'DOT', 'SAE', 'API']);

function sinVocales(t: string): boolean {
  return t.length >= 2 && t.length <= 4 && !/[AEIOUÁÉÍÓÚ]/i.test(t) && /^[A-ZÑ]+$/i.test(t);
}

function esSigla(t: string): boolean {
  const u = t.toUpperCase().replace(/\.$/, '');
  return SIGLAS.has(u) || (/\d/.test(u) && u.length <= 7) || sinVocales(u);
}

/** true si el texto está (casi) todo en mayúsculas: hay que normalizar su caja. */
function esMayusculas(t: string): boolean {
  const bajas = (t.match(/[a-zñáéíóú]/g) ?? []).length;
  const altas = (t.match(/[A-ZÑÁÉÍÓÚ]/g) ?? []).length;
  return altas > 0 && bajas <= altas;
}

/** "PASTILLAS DE FRENO" → "Pastillas de freno" (las siglas y los tokens con números quedan en mayúscula). */
export function nombreLegible(s: string): string {
  const t = txt(s);
  if (!t) return '';
  // Si ya viene en minúsculas/mixto razonable, solo se limpian espacios.
  if (!esMayusculas(t)) return t;
  let primero = true;
  return t
    .split(/(\s+|[-/(),])/)
    .map((p) => {
      if (!/[A-Za-zÁÉÍÓÚÑ]/.test(p)) return p;
      if (esSigla(p)) {
        primero = false;
        return p.toUpperCase();
      }
      const l = p.toLowerCase();
      if (primero) {
        primero = false;
        return l.charAt(0).toUpperCase() + l.slice(1);
      }
      return l;
    })
    .join('');
}

/** "MUÑOZ MUÑOZ PEDRO" → "Muñoz Muñoz Pedro". */
export function nombrePropio(s: string): string {
  const t = txt(s);
  if (!t) return '';
  const bajas = (t.match(/[a-zñáéíóú]/g) ?? []).length;
  const altas = (t.match(/[A-ZÑÁÉÍÓÚ]/g) ?? []).length;
  if (bajas > 0 && altas > 0 && bajas > altas) return t; // ya viene en caja mixta
  return t
    .split(/(\s+|-)/)
    .map((p) => {
      if (!/[A-Za-zÁÉÍÓÚÑ]/.test(p)) return p;
      if (SIGLAS.has(p.toUpperCase()) || p.includes('.') || /\d/.test(p)) return p.toUpperCase();
      const l = p.toLowerCase();
      return l.charAt(0).toUpperCase() + l.slice(1);
    })
    .join('');
}

export function mediana(xs: number[]): number {
  if (!xs.length) return NaN;
  const a = [...xs].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

export function redondear(n: number, dec: number): number {
  const f = 10 ** dec;
  return Math.round((n + Number.EPSILON) * f) / f;
}

/** Dinero con 2 decimales para mensajes. */
export function dinero(n: number): string {
  return '$' + n.toFixed(Math.abs(n) < 0.1 && n !== 0 ? 4 : 2);
}

export function cercano(a: number, b: number, tol: number): boolean {
  return Math.abs(a - b) <= tol;
}
