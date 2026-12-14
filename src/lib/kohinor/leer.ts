import * as XLSX from 'xlsx';
import type { Celda, Identificacion, Matriz } from './tipos';
import { normalizar, txt, vacia } from './util';
import { buscarEncabezado, type EspecColumna } from './columnas';

/**
 * Lee un libro de Excel (.xls BIFF o .xlsx) desde un ArrayBuffer y devuelve la primera
 * hoja con datos como matriz de celdas. Las fechas llegan como número de serie de Excel
 * (así las entrega Kohinor); los vacíos como ''.
 */
export function leerLibro(data: ArrayBuffer | Uint8Array, opciones: { hoja?: number | string } = {}): Matriz {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const wb = abrirLibro(bytes);
  const nombres = wb.SheetNames;
  let nombre: string | undefined;
  if (typeof opciones.hoja === 'string') nombre = nombres.find((n) => n === opciones.hoja);
  else if (typeof opciones.hoja === 'number') nombre = nombres[opciones.hoja];
  const candidatas = nombre ? [nombre] : nombres;
  for (const n of candidatas) {
    const ws = wb.Sheets[n];
    if (!ws) continue;
    const crudo = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: '', blankrows: true });
    const m: Matriz = crudo.map((fila) => fila.map(normalizarCelda));
    if (m.some((f) => f.some((c) => !vacia(c)))) return m;
  }
  return [];
}

const OPC_LECTURA = {
  type: 'array' as const,
  dense: true,
  cellFormula: false,
  cellHTML: false,
  cellNF: false,
  cellStyles: false,
  cellText: false,
  bookVBA: false,
};

/**
 * Los .xls de Kohinor traen decenas de miles de registros "MergeCells" (celdas combinadas del
 * reporte impreso) y SheetJS 0.18 los acumula con `concat`, que es cuadrático: un archivo de
 * 2 MB tarda 2-6 s. Las combinadas no sirven para nada aquí (el valor está en la celda de la
 * esquina), así que se vacían antes de leer. Si algo falla se usa la lectura normal.
 */
function abrirLibro(bytes: Uint8Array): XLSX.WorkBook {
  const esCFB = bytes.length > 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
  if (esCFB) {
    try {
      const cfb = XLSX.CFB.read(bytes, { type: 'array' });
      const entrada = XLSX.CFB.find(cfb, '/Workbook') ?? XLSX.CFB.find(cfb, '/Book');
      const c = entrada?.content as ArrayLike<number> & { [i: number]: number } | undefined;
      if (c) {
        let pos = 0;
        while (pos + 4 <= c.length) {
          const id = c[pos] | (c[pos + 1] << 8);
          const largo = c[pos + 2] | (c[pos + 3] << 8);
          if (id === 0x00e5 && largo >= 2) {
            c[pos + 4] = 0; // cantidad de rangos combinados = 0
            c[pos + 5] = 0;
          }
          pos += 4 + largo;
        }
        // parse_xlscfb no está en los tipos publicados pero sí exportado
        const parse = (XLSX as unknown as { parse_xlscfb: (cfb: unknown, o: unknown) => XLSX.WorkBook }).parse_xlscfb;
        return parse(cfb, OPC_LECTURA);
      }
    } catch {
      /* se cae a la lectura normal */
    }
  }
  return XLSX.read(bytes, OPC_LECTURA);
}

function normalizarCelda(v: unknown): Celda {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? v : '';
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
}

// ---------------------------------------------------------------- identificación

const ES = (campo: string, re: RegExp): EspecColumna => ({ campo, etiqueta: re });

/** Etiquetas de cabecera propias de cada reporte. */
const ETQ = {
  articulos: [ES('codigo', /^CODIGO$/), ES('nombre', /^NOMBRE$/), ES('clase', /^CLASE$/), ES('familia', /^FAMILIA$/), ES('marca', /^MARCA$/)],
  precios: [ES('codigo', /^CODIGO$/), ES('existencia', /^EXISTENCIA$/), ES('p1', /^PRECIO 0?1$/), ES('p2', /^PRECIO 0?2$/)],
  costos: [ES('codigo', /^CODIGO$/), ES('existencia', /^EXISTENCIA$/), ES('prom', /^COSTO PROMEDIO$/), ES('total', /^COSTO TOTAL$/)],
  existencias: [ES('codigo', /^CODIGO$/), ES('alterno', /^ALTERNO$/), ES('existencia', /^EXISTENCIA$/)],
  clientes: [ES('codigo', /^CODIGO$/), ES('telefono', /^TELEFONO$/), ES('email', /^E-?MAIL$/), ES('direccion', /^DIRECCION$/)],
  facturas: [ES('numero', /^N[ºO°]$/), ES('fecha', /^FECHA$/), ES('cliente', /^CLIENTE$/), ES('neto', /^NETO$/), ES('total', /^TOTAL$/)],
  movimientos: [ES('fecha', /^FECHA$/), ES('origen', /^ORIGEN$/), ES('codigo', /^CODIGO$/), ES('cantidad', /^CANTIDAD$/), ES('venta', /^VENTA TOTAL$/)],
};

/** Reportes de Kohinor que se reconocen pero no alimentan la migración. */
const NO_USADOS: { re: RegExp; nombre: string; motivo: string }[] = [
  { re: /^GANANCIAS BRUTAS$/, nombre: 'GANANCIAS BRUTAS', motivo: 'sale del costo promedio dañado de Kohinor; no se importa' },
  { re: /^KARDEX/, nombre: 'KARDEX', motivo: 'historial de movimientos por artículo; no se importa (el stock sale de existencias)' },
  { re: /^LISTA DE INGRESOS$/, nombre: 'LISTA DE INGRESOS (egresos internos)', motivo: 'documentos de egreso interno; ya vienen en MOVIMIENTOS DE ARTICULOS (origen EGR)' },
  { re: /^LISTA DE MOVIMIENTOS$/, nombre: 'LISTA DE MOVIMIENTOS (pagos a proveedores)', motivo: 'abonos y facturas de proveedores; el saldo sale de ESTADO DE CUENTA' },
];

function titulos(m: Matriz): string[] {
  const out: string[] = [];
  for (let r = 0; r < Math.min(m.length, 12); r++) {
    for (const c of m[r]) {
      if (typeof c === 'string' && !vacia(c)) out.push(normalizar(txt(c)));
    }
  }
  return out;
}

/** Variantes de "código" que aceptamos en una hoja libre. */
export const ETIQUETA_CODIGO = /^(CODIGO|COD\.?|CODIGO DE (ARTICULO|PRODUCTO)|CODIGO ARTICULO|ITEM|SKU|REFERENCIA|REF\.?)$/;

/** Decide qué reporte es mirando el título impreso y las etiquetas del encabezado, nunca el nombre del archivo. */
export function identificarReporte(m: Matriz): Identificacion {
  if (!m.length || !m.some((f) => f.some((c) => !vacia(c)))) {
    return { tipo: 'desconocido', razones: ['El archivo está vacío (sin ninguna celda con datos).'] };
  }
  const tit = titulos(m);
  const tiene = (re: RegExp) => tit.find((t) => re.test(t));
  const razones: string[] = [];
  const hit = (tipo: Identificacion['tipo'], razon: string, titulo?: string): Identificacion => {
    razones.push(razon);
    return { tipo, razones, titulo };
  };

  // 1) Reportes de bloques (no son tablas): se reconocen por su título.
  let t = tiene(/^LISTA DE FACTURAS DE COMPRAS?$/);
  if (t) return hit('compras', `Título "${t}" y bloques "PROVEEDOR:" con detalle de artículos.`, t);
  t = tiene(/^ESTADO DE CUENTA$/);
  if (t) return hit('proveedores_saldo', `Título "${t}" (estado de cuenta de proveedores).`, t);

  // 2) Reportes ya conocidos que no se usan.
  for (const nu of NO_USADOS) {
    const x = tiene(nu.re);
    if (x) {
      razones.push(`Título "${x}": reporte de Kohinor reconocido (${nu.nombre}) pero ${nu.motivo}.`);
      return { tipo: 'desconocido', razones, titulo: x };
    }
  }

  // 3) Reportes tabulares: título + etiquetas de encabezado.
  const probar = (tipo: Identificacion['tipo'], specs: EspecColumna[], minimo: number, titulo: RegExp | null, extra?: string) => {
    const enc = buscarEncabezado(m, specs, minimo);
    if (!enc) return null;
    const tt = titulo ? tiene(titulo) : undefined;
    if (titulo && !tt) return null;
    const hallados = Object.keys(enc.etiquetas).join(', ');
    razones.push(
      (tt ? `Título "${tt}". ` : '') + `Encabezado en la fila ${enc.fila + 1} con las etiquetas: ${hallados}.` + (extra ? ' ' + extra : ''),
    );
    return { tipo, razones, titulo: tt } as Identificacion;
  };

  const orden: [Identificacion['tipo'], EspecColumna[], number, RegExp | null][] = [
    ['movimientos', ETQ.movimientos, 4, /^MOVIMIENTOS DE ARTICULOS$/],
    ['costos', ETQ.costos, 3, /^COSTOS DE ARTICULOS$/],
    ['precios', ETQ.precios, 3, /^PRECIOS ARTICULOS$/],
    ['existencias', ETQ.existencias, 3, /^RESUMEN DE EXISTENCIAS$/],
    ['clientes', ETQ.clientes, 3, /^LISTA DE CLIENTES$/],
    ['facturas', ETQ.facturas, 4, /^LISTA DE FACTURAS$/],
    ['articulos', ETQ.articulos, 4, /^ARTICULOS$/],
  ];
  for (const [tipo, specs, min, re] of orden) {
    const r = probar(tipo, specs, min, re);
    if (r) return r;
  }
  // Variante sin título (cabecera reconocible por sí sola)
  for (const [tipo, specs, min] of orden) {
    if (tipo === 'facturas' || tipo === 'movimientos') continue; // demasiado genéricas sin título
    const r = probar(tipo, specs, min + 1, null);
    if (r) {
      r.razones.push('(sin título reconocible: se decidió solo por las etiquetas)');
      return r;
    }
  }

  // 4) Un reporte de Kohinor con título conocido pero otras columnas NO es una hoja libre: es otra
  // versión del reporte (por ejemplo LISTA DE FACTURAS "con detalle", que trae CODIGO y CANTIDAD
  // por factura). Tomarla como hoja libre pisaría nombres y stock con cantidades vendidas.
  const conocido = tiene(/^(LISTA DE FACTURAS|MOVIMIENTOS DE ARTICULOS|ARTICULOS|PRECIOS ARTICULOS|COSTOS DE ARTICULOS|RESUMEN DE EXISTENCIAS|LISTA DE CLIENTES)$/);
  if (conocido) {
    razones.push(`Título "${conocido}": es un reporte de Kohinor, pero con otras columnas (otra versión o con detalle). No se usa: baje la versión de "${conocido}" indicada en la guía de importación.`);
    return { tipo: 'desconocido', razones, titulo: conocido };
  }

  // 5) Hoja libre: columna de código + columnas con nombre.
  const gen = buscarEncabezado(m, [ES('codigo', ETIQUETA_CODIGO)], 1, 15);
  if (gen) {
    const fila = m[gen.fila];
    const otras = fila.filter((c, i) => i !== gen.etiquetas.codigo && !vacia(c)).length;
    if (otras >= 1) {
      razones.push(`Hoja libre: la fila ${gen.fila + 1} tiene una columna de código ("${txt(fila[gen.etiquetas.codigo])}") y ${otras} columna(s) más con nombre.`);
      return { tipo: 'generico', razones };
    }
  }
  razones.push('No coincide con ningún reporte de Kohinor conocido ni tiene una columna "código" con columnas con nombre.');
  return { tipo: 'desconocido', razones, titulo: tit[0] };
}
