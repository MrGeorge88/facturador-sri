// Formato de fechas, dinero e identificaciones. Todo en español de Ecuador.
// Funciones puras: se pueden usar en pruebas sin navegador.

export const ZONA = 'America/Guayaquil';

const partes = new Intl.DateTimeFormat('en-GB', {
  timeZone: ZONA,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function partesDe(f: Date) {
  const o: Record<string, string> = {};
  for (const p of partes.formatToParts(f)) o[p.type] = p.value;
  return { aaaa: o.year, mm: o.month, dd: o.day, hh: o.hour, mi: o.minute, ss: o.second };
}

function aFecha(v: string | number | Date | null | undefined): Date | null {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

const SOLO_FECHA = /^(\d{4})-(\d{2})-(\d{2})$/;

/** dd/mm/aaaa en hora de Guayaquil. Acepta 'YYYY-MM-DD' (sin corrimiento de zona) o un instante. */
export function fechaCorta(v: string | number | Date | null | undefined): string {
  if (typeof v === 'string') {
    const m = SOLO_FECHA.exec(v);
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  }
  const d = aFecha(v);
  if (!d) return '—';
  const p = partesDe(d);
  return `${p.dd}/${p.mm}/${p.aaaa}`;
}

/** dd/mm/aaaa HH:mm en hora de Guayaquil. */
export function fechaHora(v: string | number | Date | null | undefined): string {
  const d = aFecha(v);
  if (!d) return '—';
  const p = partesDe(d);
  return `${p.dd}/${p.mm}/${p.aaaa} ${p.hh}:${p.mi}`;
}

/** Solo HH:mm en hora de Guayaquil. */
export function hora(v: string | number | Date | null | undefined): string {
  const d = aFecha(v);
  if (!d) return '—';
  const p = partesDe(d);
  return `${p.hh}:${p.mi}`;
}

/** 'YYYY-MM-DD' de hoy (o de la fecha dada) en Guayaquil. Sirve para reportes y filtros. */
export function hoyGuayaquil(v: Date = new Date()): string {
  const p = partesDe(v);
  return `${p.aaaa}-${p.mm}-${p.dd}`;
}

/** Primer día del mes de la fecha dada ('YYYY-MM-01'), en Guayaquil. */
export function inicioMes(v: Date = new Date()): string {
  const p = partesDe(v);
  return `${p.aaaa}-${p.mm}-01`;
}

/** "hace un momento", "hace 2 min", "hace 3 h", "hace 3 días", "hace 2 meses". */
export function hace(v: string | number | Date | null | undefined, ahora: Date = new Date()): string {
  const d = aFecha(v);
  if (!d) return 'nunca';
  const seg = Math.max(0, Math.floor((ahora.getTime() - d.getTime()) / 1000));
  if (seg < 45) return 'hace un momento';
  const min = Math.round(seg / 60);
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(seg / 3600);
  if (h < 24) return `hace ${h} h`;
  const dias = Math.floor(seg / 86400);
  if (dias < 30) return dias === 1 ? 'hace 1 día' : `hace ${dias} días`;
  const meses = Math.floor(dias / 30);
  if (meses < 12) return meses === 1 ? 'hace 1 mes' : `hace ${meses} meses`;
  const anios = Math.floor(dias / 365);
  return anios <= 1 ? 'hace 1 año' : `hace ${anios} años`;
}

// ---------------------------------------------------------------- Números y dinero

/** Redondeo decimal exacto (mitad hacia arriba, como round() de Postgres en positivos). */
export function redondear(n: number, decimales = 2): number {
  if (!Number.isFinite(n)) return n;
  const signo = n < 0 ? -1 : 1;
  const x = Math.abs(n);
  if (String(x).includes('e')) return signo * (Math.round(x * 10 ** decimales) / 10 ** decimales);
  const r = Number(`${Math.round(Number(`${x}e${decimales}`))}e-${decimales}`);
  return signo * r;
}

/** 1234.5 → "1,234.50" (separadores de miles con coma, decimales con punto). */
export function numero(n: number | null | undefined, decimales = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const r = redondear(n, decimales);
  const neg = r < 0;
  const [ent, dec] = Math.abs(r).toFixed(decimales).split('.');
  const miles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${miles}${dec ? `.${dec}` : ''}`;
}

/** 1234.5 → "$1,234.50"; negativos "-$12.00". */
export function dinero(n: number | null | undefined, decimales = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const s = numero(n, decimales);
  return s.startsWith('-') ? `-$${s.slice(1)}` : `$${s}`;
}

/** Cantidades: sin decimales si es entero ("3"), con hasta 2 si no ("2.5"). */
export function cantidad(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return Number.isInteger(n) ? numero(n, 0) : numero(n, 2).replace(/0+$/, '').replace(/\.$/, '');
}

/**
 * Cantidad con su unidad sin que se confundan: "31 UND", "250 cm", pero "31 × 1/4" cuando la unidad
 * es una fracción o lleva números (Kohinor tiene unidades como "1/4" o "GL 1"): "31 1/4" se leería
 * como treinta y uno y cuarto.
 */
export function cantidadConUnidad(n: number | null | undefined, unidad: string | null | undefined): string {
  const u = (unidad ?? '').trim();
  if (!u) return cantidad(n);
  return /[\d/]/.test(u) ? `${cantidad(n)} × ${u}` : `${cantidad(n)} ${u}`;
}

/** Porcentaje con 1 decimal: 35 → "35%", 33.333 → "33.3%". */
export function porcentaje(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return `${numero(n, 1).replace(/\.0$/, '')}%`;
}

/**
 * Lee lo que tipea una persona: acepta coma o punto como decimal, "$" y espacios.
 * "12,50" → 12.5 · "1,234.56" → 1234.56 · "1.234,56" → 1234.56 · "1.234.567" → 1234567.
 * Un solo separador se toma siempre como decimal ("1,234" → 1.234). Devuelve null si no es número.
 */
export function leerNumero(texto: string | null | undefined): number | null {
  if (texto === null || texto === undefined) return null;
  let t = String(texto).trim().replace(/[\s$]/g, '');
  if (t === '' || t === '-' || t === ',' || t === '.') return null;
  if (!/^-?[\d.,]+$/.test(t)) return null;
  const ultComa = t.lastIndexOf(',');
  const ultPunto = t.lastIndexOf('.');
  const nComas = (t.match(/,/g) ?? []).length;
  const nPuntos = (t.match(/\./g) ?? []).length;
  if (ultComa >= 0 && ultPunto >= 0) {
    const dec = ultComa > ultPunto ? ',' : '.';
    const mil = dec === ',' ? '.' : ',';
    t = t.split(mil).join('').replace(dec, '.');
  } else if (nComas > 1) {
    t = t.split(',').join('');
  } else if (nPuntos > 1) {
    t = t.split('.').join('');
  } else if (nComas === 1) {
    t = t.replace(',', '.');
  }
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

// ---------------------------------------------------------------- Identificaciones

const soloDigitos = (s: string) => s.replace(/\D/g, '');

/** Cédula ecuatoriana: 10 dígitos, provincia 01-24 o 30, tercer dígito < 6, módulo 10. */
export function cedulaValida(texto: string): boolean {
  const c = texto.trim();
  if (!/^\d{10}$/.test(c)) return false;
  const prov = Number(c.slice(0, 2));
  if (!((prov >= 1 && prov <= 24) || prov === 30)) return false;
  if (Number(c[2]) >= 6) return false;
  let suma = 0;
  for (let i = 0; i < 9; i++) {
    let p = Number(c[i]) * (i % 2 === 0 ? 2 : 1);
    if (p > 9) p -= 9;
    suma += p;
  }
  return (10 - (suma % 10)) % 10 === Number(c[9]);
}

/**
 * RUC: 13 dígitos que terminan en 001. Si el tercer dígito es menor que 6 (persona natural),
 * los 10 primeros deben ser una cédula válida; sociedades y entidades públicas: solo la forma.
 * (Igual que `_ruc_valido` en supabase/migrations/0003_catalogo.sql.)
 */
export function rucValido(texto: string): boolean {
  const t = texto.trim();
  if (!/^\d{13}$/.test(t) || !t.endsWith('001')) return false;
  if (Number(t[2]) < 6) return cedulaValida(t.slice(0, 10));
  return true;
}

export interface ResultadoId {
  valido: boolean;
  tipo: 'cedula' | 'ruc' | 'pasaporte' | null;
  mensaje?: string;
  /** Algo que conviene revisar aunque la base lo acepte. */
  aviso?: string;
}

/**
 * Misma regla que la base (`cliente_guardar`): 10 dígitos = cédula (módulo 10), 13 dígitos = RUC,
 * cualquier otra cosa de 3 o más caracteres = pasaporte. El 9999999999999 es consumidor final y no
 * se registra como cliente.
 */
export function validarIdentificacion(texto: string): ResultadoId {
  const t = limpiarIdentificacion(texto);
  if (!t) return { valido: false, tipo: null, mensaje: 'Escriba la cédula o el RUC.' };
  if (t === '9999999999999') {
    return { valido: false, tipo: null, mensaje: 'El 9999999999999 es consumidor final: no se registra como cliente.' };
  }
  if (/^\d{10}$/.test(t)) {
    return cedulaValida(t)
      ? { valido: true, tipo: 'cedula' }
      : { valido: false, tipo: 'cedula', mensaje: 'La cédula no es válida. Revise los números.' };
  }
  if (/^\d{13}$/.test(t)) {
    return rucValido(t)
      ? { valido: true, tipo: 'ruc' }
      : { valido: false, tipo: 'ruc', mensaje: 'El RUC no es válido. Debe terminar en 001 y, si es persona natural, empezar con una cédula válida.' };
  }
  if (t.length < 3) return { valido: false, tipo: null, mensaje: 'La identificación es demasiado corta.' };
  const soloNumeros = /^\d+$/.test(t);
  return {
    valido: true,
    tipo: 'pasaporte',
    aviso: soloNumeros ? 'No tiene 10 ni 13 dígitos: se guardará como pasaporte. Revise si es una cédula o un RUC.' : undefined,
  };
}

/** "1711111110" → "171111111-0"; RUC "1711111110001" → "1711111110-001"; otro: igual. */
export function formatearIdentificacion(texto: string | null | undefined): string {
  if (!texto) return '';
  const t = texto.trim();
  const d = soloDigitos(t);
  if (d === '9999999999999') return d; // consumidor final: no es un RUC, va sin guion
  if (d === t && d.length === 10) return `${d.slice(0, 9)}-${d.slice(9)}`;
  if (d === t && d.length === 13) return `${d.slice(0, 10)}-${d.slice(10)}`;
  return t;
}

/** Quita lo que no es letra o número (para comparar o guardar). */
export function limpiarIdentificacion(texto: string): string {
  return texto.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

/** Etiqueta del rol para mostrar. */
export function etiquetaRol(rol: string | null | undefined): string {
  if (rol === 'propietario') return 'Propietario';
  if (rol === 'cajero') return 'Cajero';
  if (rol === 'contadora') return 'Contadora';
  return '';
}
