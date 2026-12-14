import type {
  ArticuloFila, ClienteFila, CompraFila, CompraLineaFila, CostoFila, ExistenciaFila, FacturaFila,
  GenericoFila, GenericoResultado, Matriz, MovimientoFila, PrecioFila, ProveedorDocumento, ProveedorSaldoFila,
  Reporte, Resultado, TipoReporte,
} from './tipos';
import { buscarEncabezado, resolverColumnas, valorDerecha, numerosDeFila, type EspecColumna } from './columnas';
import { ETIQUETA_CODIGO, identificarReporte } from './leer';
import { fechaISO, normalizar, num, redondear, txt, vacia, esNumero } from './util';

/** Un parser por reporte. Cada uno devuelve filas tipadas + avisos (filas omitidas y por qué). */

/**
 * `k` = columna donde cae el dato en los archivos reales; `h` = columna donde cae su etiqueta.
 * (El dato casi nunca queda justo debajo de la etiqueta: en el reporte impreso se alinean distinto.)
 */
const E = (campo: string, etiqueta: RegExp, k?: number, h?: number, opcional = false): EspecColumna => ({
  campo, etiqueta, conocidas: k === undefined ? undefined : [k], desfase: k !== undefined && h !== undefined ? k - h : undefined, opcional,
});
/** Columna numérica (cantidades, precios, fechas en serie…). */
const N = (campo: string, etiqueta: RegExp, k?: number, h?: number): EspecColumna => ({ ...E(campo, etiqueta, k, h), tipo: 'numero' });

function nuevo<T>(): Resultado<T> {
  return { filas: [], avisos: [], controles: [], saltadas: { encabezados: 0, totales: 0, otras: 0 } };
}

class SinEncabezado extends Error {}

function encabezadoOError(m: Matriz, specs: EspecColumna[], minimo: number, reporte: string) {
  const enc = buscarEncabezado(m, specs, minimo);
  if (!enc) {
    throw new SinEncabezado(`No se encontró el encabezado de "${reporte}" (se esperaban las columnas: ${specs.map((s) => s.campo).join(', ')}).`);
  }
  return enc;
}

const celda = (fila: Matriz[number], c: number | undefined) => (c === undefined ? '' : (fila[c] ?? ''));

/** Fila de totales impresa al pie ("TOTAL:", "TOTALES:"): devuelve sus números en orden. */
function filaTotales(m: Matriz, desde: number, patron = /^TOTAL(ES)?\s*:?$/): number[] | null {
  for (let r = m.length - 1; r >= desde; r--) {
    for (const c of m[r]) {
      if (typeof c === 'string' && patron.test(normalizar(txt(c)))) return numerosDeFila(m[r]);
    }
  }
  return null;
}

function control(res: Resultado<unknown>, nombre: string, declarado: number | undefined, calculado: number, tol = 0.011) {
  if (declarado === undefined || !Number.isFinite(declarado)) return;
  const ok = Math.abs(declarado - calculado) <= tol;
  res.controles.push({ nombre, declarado, calculado: redondear(calculado, 4), ok });
  if (!ok) {
    res.avisos.push({
      tipo: 'control',
      mensaje: `${nombre}: el reporte imprime ${declarado} pero las filas leídas suman ${redondear(calculado, 2)}. Puede faltar alguna fila.`,
    });
  }
}

const esEncabezadoRepetido = (v: unknown, re: RegExp) => typeof v === 'string' && re.test(normalizar(txt(v)));
/** ¿Alguna celda de la fila es la etiqueta del encabezado? (la etiqueta casi nunca cae en la misma columna que el dato) */
const filaEsEncabezado = (f: Matriz[number], re: RegExp) => f.some((v) => esEncabezadoRepetido(v, re));

// ================================================================ ARTICULOS
const SPEC_ARTICULOS: EspecColumna[] = [
  E('codigo', /^CODIGO$/, 2, 2),
  E('nombre', /^NOMBRE$/, 4, 4),
  E('clase', /^CLASE$/, 5, 5),
  E('familia_cod', /^FAMILIA$/, 7, 7),
  E('familia', /^FAMILIA$/, 9, 7),
  E('marca', /^MARCA$/, 10, 10),
  E('modelo', /^MODELO$/, 13, 13),
  E('unidad', /^(UND\.?|UNIDAD)$/, 17, 17),
  // Aún no viene en las exportaciones; la exportación futura con "Observaciones" lo llenará.
  E('aplicacion', /^(OBSERVACIONES?|APLICACIONES?|APLICACION VEHICULAR)$/, undefined, undefined, true),
];

export function parsearArticulos(m: Matriz): Resultado<ArticuloFila> {
  const res = nuevo<ArticuloFila>();
  const enc = encabezadoOError(m, SPEC_ARTICULOS, 4, 'ARTICULOS');
  const col = resolverColumnas(m, enc, SPEC_ARTICULOS);
  const vistos = new Map<string, number>();
  for (let r = enc.fila + 1; r < m.length; r++) {
    const f = m[r];
    const codigo = txt(celda(f, col.codigo));
    const nombre = txt(celda(f, col.nombre));
    if (filaEsEncabezado(f, /^CODIGO$/)) { res.saltadas.encabezados++; continue; }
    if (!codigo) { if (f.some((c) => !vacia(c))) res.saltadas.otras++; continue; }
    if (!nombre) {
      res.avisos.push({ tipo: 'omitida', fila: r + 1, clave: codigo, mensaje: `Fila ${r + 1}: el código "${codigo}" no tiene nombre; se omitió.` });
      continue;
    }
    if (vistos.has(codigo)) {
      res.avisos.push({ tipo: 'omitida', fila: r + 1, clave: codigo, mensaje: `Fila ${r + 1}: el código "${codigo}" está repetido (ya salió en la fila ${vistos.get(codigo)}); se dejó la primera.` });
      continue;
    }
    vistos.set(codigo, r + 1);
    const fila: ArticuloFila = {
      fila: r + 1, codigo, nombre,
      clase: txt(celda(f, col.clase)), familia_cod: txt(celda(f, col.familia_cod)), familia: txt(celda(f, col.familia)),
      marca: txt(celda(f, col.marca)), modelo: txt(celda(f, col.modelo)), unidad: txt(celda(f, col.unidad)).toUpperCase(),
    };
    if (col.aplicacion !== undefined) {
      const ap = txt(celda(f, col.aplicacion));
      if (ap) fila.aplicacion = ap;
    }
    res.filas.push(fila);
  }
  return res;
}

// ================================================================ PRECIOS
const SPEC_PRECIOS: EspecColumna[] = [
  E('codigo', /^CODIGO$/, 0, 1),
  E('nombre', /^NOMBRE$/, 4, 4),
  N('existencia', /^EXISTENCIA$/, 6, 6),
  N('p1', /^PRECIO 0?1$/, 8, 9),
  N('p2', /^PRECIO 0?2$/, 10, 11),
  N('p3', /^PRECIO 0?3$/, 12, 13),
  N('p4', /^PRECIO 0?4$/, 17, 18),
];

export function parsearPrecios(m: Matriz): Resultado<PrecioFila> {
  const res = nuevo<PrecioFila>();
  const enc = encabezadoOError(m, SPEC_PRECIOS, 3, 'PRECIOS ARTICULOS');
  const col = resolverColumnas(m, enc, SPEC_PRECIOS);
  const vistos = new Map<string, number>();
  for (let r = enc.fila + 1; r < m.length; r++) {
    const f = m[r];
    const codigo = txt(celda(f, col.codigo));
    if (filaEsEncabezado(f, /^CODIGO$/)) { res.saltadas.encabezados++; continue; }
    const stock = num(celda(f, col.existencia));
    if (!codigo || stock === null) {
      if (f.some((c) => !vacia(c))) res.saltadas.otras++;
      continue;
    }
    if (vistos.has(codigo)) {
      res.avisos.push({ tipo: 'omitida', fila: r + 1, clave: codigo, mensaje: `Fila ${r + 1}: el código "${codigo}" está repetido en precios (primera vez en la fila ${vistos.get(codigo)}); se dejó la primera.` });
      continue;
    }
    vistos.set(codigo, r + 1);
    res.filas.push({
      fila: r + 1, codigo, nombre: txt(celda(f, col.nombre)), stock,
      precio1: num(celda(f, col.p1)) ?? 0, precio2: num(celda(f, col.p2)) ?? 0,
      precio3: num(celda(f, col.p3)) ?? 0, precio4: num(celda(f, col.p4)) ?? 0,
    });
  }
  return res;
}

// ================================================================ COSTOS
const SPEC_COSTOS: EspecColumna[] = [
  E('codigo', /^CODIGO$/, 0, 0),
  E('nombre', /^NOMBRE$/, 3, 3),
  N('existencia', /^EXISTENCIA$/, 6, 7),
  N('prom', /^COSTO PROMEDIO$/, 8, 9),
  N('total', /^COSTO TOTAL$/, 10, 12),
];

export function parsearCostos(m: Matriz): Resultado<CostoFila> {
  const res = nuevo<CostoFila>();
  const enc = encabezadoOError(m, SPEC_COSTOS, 3, 'COSTOS DE ARTICULOS');
  const col = resolverColumnas(m, enc, SPEC_COSTOS);
  const vistos = new Map<string, number>();
  for (let r = enc.fila + 1; r < m.length; r++) {
    const f = m[r];
    const codigo = txt(celda(f, col.codigo));
    if (filaEsEncabezado(f, /^CODIGO$/)) { res.saltadas.encabezados++; continue; }
    const stock = num(celda(f, col.existencia));
    if (!codigo || stock === null) {
      if (f.some((c) => normalizar(txt(c)).startsWith('TOTAL'))) res.saltadas.totales++;
      else if (f.some((c) => !vacia(c))) res.saltadas.otras++;
      continue;
    }
    if (vistos.has(codigo)) {
      res.avisos.push({ tipo: 'omitida', fila: r + 1, clave: codigo, mensaje: `Fila ${r + 1}: el código "${codigo}" está repetido en costos; se dejó la primera.` });
      continue;
    }
    vistos.set(codigo, r + 1);
    res.filas.push({
      fila: r + 1, codigo, nombre: txt(celda(f, col.nombre)), stock,
      costo_promedio: num(celda(f, col.prom)) ?? 0, costo_total: num(celda(f, col.total)) ?? 0,
    });
  }
  const tot = filaTotales(m, enc.fila + 1);
  if (tot && tot.length >= 3) {
    control(res, 'Costos: existencia total', tot[0], res.filas.reduce((a, x) => a + x.stock, 0), 0.5);
    control(res, 'Costos: costo total', tot[2], res.filas.reduce((a, x) => a + x.costo_total, 0), 0.5);
  }
  return res;
}

// ================================================================ EXISTENCIAS
const SPEC_EXISTENCIAS: EspecColumna[] = [
  E('codigo', /^CODIGO$/, 0, 0),
  E('nombre', /^NOMBRE$/, 4, 4),
  E('alterno', /^ALTERNO$/, 11, 12),
  N('existencia', /^EXISTENCIA$/, 21, 23),
];

export function parsearExistencias(m: Matriz): Resultado<ExistenciaFila> {
  const res = nuevo<ExistenciaFila>();
  const enc = encabezadoOError(m, SPEC_EXISTENCIAS, 3, 'RESUMEN DE EXISTENCIAS');
  const col = resolverColumnas(m, enc, SPEC_EXISTENCIAS);
  const vistos = new Map<string, number>();
  for (let r = enc.fila + 1; r < m.length; r++) {
    const f = m[r];
    const codigo = txt(celda(f, col.codigo));
    if (filaEsEncabezado(f, /^CODIGO$/)) { res.saltadas.encabezados++; continue; }
    const stock = num(celda(f, col.existencia));
    if (!codigo || stock === null) {
      if (f.some((c) => normalizar(txt(c)).startsWith('TOTAL'))) res.saltadas.totales++;
      else if (f.some((c) => !vacia(c))) res.saltadas.otras++;
      continue;
    }
    if (vistos.has(codigo)) {
      res.avisos.push({ tipo: 'omitida', fila: r + 1, clave: codigo, mensaje: `Fila ${r + 1}: el código "${codigo}" está repetido en existencias; se dejó la primera.` });
      continue;
    }
    vistos.set(codigo, r + 1);
    res.filas.push({ fila: r + 1, codigo, nombre: txt(celda(f, col.nombre)), alterno: txt(celda(f, col.alterno)), stock });
  }
  const tot = filaTotales(m, enc.fila + 1);
  if (tot && tot.length >= 1) control(res, 'Existencias: unidades', tot[0], res.filas.reduce((a, x) => a + x.stock, 0), 0.5);
  return res;
}

// ================================================================ CLIENTES
const SPEC_CLIENTES: EspecColumna[] = [
  E('codigo', /^CODIGO$/, 0, 0),
  E('nombre', /^NOMBRE$/, 3, 3),
  E('telefono', /^TELEFONO$/, 5, 5),
  E('direccion', /^DIRECCION$/, 11, 11),
  E('email', /^E-?MAIL$/, 16, 16),
];

export function parsearClientes(m: Matriz): Resultado<ClienteFila> {
  const res = nuevo<ClienteFila>();
  const enc = encabezadoOError(m, SPEC_CLIENTES, 3, 'LISTA DE CLIENTES');
  const col = resolverColumnas(m, enc, SPEC_CLIENTES);
  let grupo = '';
  for (let r = enc.fila + 1; r < m.length; r++) {
    const f = m[r];
    const nombre = txt(celda(f, col.nombre));
    if (filaEsEncabezado(f, /^NOMBRE$/)) { res.saltadas.encabezados++; continue; }
    if (!nombre) {
      const g = txt(celda(f, col.codigo));
      if (g && /-/.test(g) && f.filter((c) => !vacia(c)).length === 1) grupo = g; // "01 - CLIENTES NACIONALES"
      else if (f.some((c) => !vacia(c))) res.saltadas.otras++;
      continue;
    }
    res.filas.push({
      fila: r + 1, identificacion: txt(celda(f, col.codigo)), nombre,
      telefono: txt(celda(f, col.telefono)), direccion: txt(celda(f, col.direccion)), email: txt(celda(f, col.email)), grupo,
    });
  }
  return res;
}

// ================================================================ COMPRAS (bloques por factura)
const SPEC_COMPRAS: EspecColumna[] = [
  E('codigo', /^CODIGO$/, 2, 2),
  E('articulo', /^ARTICULO$/, 8, 8),
  E('unidad', /^UNIDAD$/, 22, 21),
  N('cantidad', /^CANTIDAD$/, 26, 26),
  N('precio', /^PRECIO UNIT\.?$/, 31, 32),
  N('descto', /^DESCTO\.?$/, 38, 39),
  N('total', /^TOTAL$/, 45, 47),
  N('iva', /^(I\.?V\.?A\.?|IVA %?)$/, 49), // sin etiqueta en el reporte: solo posición
];

/** Pares "ETIQUETA: valor" de una fila. */
function pares(f: Matriz[number]): { etiqueta: string; col: number; valor: string | number }[] {
  const out: { etiqueta: string; col: number; valor: string | number }[] = [];
  for (let c = 0; c < f.length; c++) {
    const v = f[c];
    if (typeof v === 'string' && /:\s*$/.test(v.trim())) out.push({ etiqueta: normalizar(txt(v)).replace(/\s*:$/, ''), col: c, valor: valorDerecha(f, c) });
  }
  return out;
}

export function parsearCompras(m: Matriz): Resultado<CompraFila> {
  const res = nuevo<CompraFila>();
  // Encabezado de las líneas (se repite en cada factura; las columnas no cambian).
  const enc = buscarEncabezado(m, SPEC_COMPRAS, 5);
  if (!enc) throw new SinEncabezado('No se encontró el encabezado de líneas de "LISTA DE FACTURAS DE COMPRAS" (CODIGO, ARTICULO, CANTIDAD, PRECIO UNIT., TOTAL).');
  // El IVA no tiene etiqueta propia: se toma de la posición conocida si hay datos.
  const col = resolverColumnas(m, { fila: enc.fila, etiquetas: { ...enc.etiquetas } }, SPEC_COMPRAS);
  let cur: CompraFila | null = null;
  const cerrar = (finalizadaPorTotales: boolean) => {
    if (!cur) return;
    if (!finalizadaPorTotales) {
      cur.neto = redondear(cur.lineas.reduce((a, l) => a + l.total, 0), 2);
      res.avisos.push({ tipo: 'dato', fila: cur.fila, clave: cur.numero, mensaje: `Factura ${cur.numero}: no se encontró su fila de totales; se calculó el neto sumando las líneas.` });
    }
    const suma = cur.lineas.reduce((a, l) => a + l.total, 0);
    if (Math.abs(suma - cur.neto) > 0.02) {
      res.avisos.push({ tipo: 'control', fila: cur.fila, clave: cur.numero, mensaje: `Factura ${cur.numero}: las líneas suman ${redondear(suma, 2)} pero el neto impreso es ${cur.neto}.` });
    }
    if (Math.abs(cur.neto - cur.descuento + cur.iva - cur.total) > 0.02) {
      res.avisos.push({ tipo: 'control', fila: cur.fila, clave: cur.numero, mensaje: `Factura ${cur.numero}: neto − descuento + IVA (${redondear(cur.neto - cur.descuento + cur.iva, 2)}) no cuadra con el total impreso ${cur.total}.` });
    }
    res.filas.push(cur);
    cur = null;
  };
  let finalizada = false;
  for (let r = 0; r < m.length; r++) {
    const f = m[r];
    if (!f.some((c) => !vacia(c))) continue;
    const ps = pares(f);
    const num0 = ps.find((p) => /^N[º°O]$/.test(p.etiqueta));
    if (num0 && /^\d{3,}-\d+/.test(txt(num0.valor))) {
      cerrar(finalizada);
      finalizada = false;
      cur = { fila: r + 1, numero: txt(num0.valor), fecha: '', factura: '', proveedor_id: '', proveedor: '', neto: 0, descuento: 0, iva: 0, total: 0, lineas: [] };
      for (const p of ps) {
        if (p.etiqueta === 'FECHA') cur.fecha = fechaISO(p.valor);
        else if (/^N[º°O] FAC\.?$/.test(p.etiqueta)) cur.factura = txt(p.valor);
      }
      if (!cur.fecha) res.avisos.push({ tipo: 'dato', fila: r + 1, clave: cur.numero, mensaje: `Factura ${cur.numero}: no se pudo leer la fecha.` });
      continue;
    }
    if (ps.some((p) => p.etiqueta === 'TOTALES')) {
      const nums = numerosDeFila(f);
      // TOTALES: cantidad, neto, descuento, iva, total
      const suma = (k: (c: CompraFila) => number) => res.filas.reduce((a, c) => a + k(c), 0);
      if (nums.length >= 5) {
        control(res, 'Compras: unidades', nums[0], suma((c) => c.lineas.reduce((a, l) => a + l.cantidad, 0)), 0.5);
        control(res, 'Compras: neto', nums[1], suma((c) => c.neto));
        control(res, 'Compras: IVA', nums[3], suma((c) => c.iva));
        control(res, 'Compras: total', nums[4], suma((c) => c.total));
      }
      res.saltadas.totales++;
      continue;
    }
    if (!cur) continue;
    const prov = ps.find((p) => p.etiqueta === 'PROVEEDOR');
    if (prov) {
      cur.proveedor_id = txt(prov.valor);
      const nom = ps.find((p) => p.etiqueta === 'NOMBRE');
      if (nom) cur.proveedor = txt(nom.valor);
      continue;
    }
    const tn = ps.find((p) => /^TOTAL NETO$/.test(p.etiqueta));
    if (tn) {
      cur.neto = num(tn.valor) ?? 0;
      for (const p of ps) {
        if (p.etiqueta === 'DESCUENTO') cur.descuento = num(p.valor) ?? 0;
        else if (/^I\.?V\.?A\.?$/.test(p.etiqueta)) cur.iva = num(p.valor) ?? 0;
        else if (p.etiqueta === 'TOTAL') cur.total = num(p.valor) ?? 0;
      }
      finalizada = true;
      cerrar(true);
      finalizada = false;
      continue;
    }
    if (filaEsEncabezado(f, /^CODIGO$/)) { res.saltadas.encabezados++; continue; }
    const codigo = txt(celda(f, col.codigo));
    const cant = num(celda(f, col.cantidad));
    if (codigo && cant !== null) {
      const linea: CompraLineaFila = {
        fila: r + 1, codigo, descripcion: txt(celda(f, col.articulo)), unidad: txt(celda(f, col.unidad)).toUpperCase(),
        cantidad: cant, precio_unit: num(celda(f, col.precio)) ?? 0, descuento: num(celda(f, col.descto)) ?? 0,
        total: num(celda(f, col.total)) ?? 0, iva_pct: num(celda(f, col.iva)) ?? 15,
      };
      cur.lineas.push(linea);
    } else if (codigo) {
      res.avisos.push({ tipo: 'omitida', fila: r + 1, clave: codigo, mensaje: `Fila ${r + 1} (factura ${cur.numero}): la línea "${codigo}" no tiene cantidad numérica; se omitió.` });
    }
  }
  cerrar(finalizada);
  return res;
}

// ================================================================ ESTADO DE CUENTA DE PROVEEDORES
const SPEC_ESTADO: EspecColumna[] = [
  E('doc', /^N[º°O] DOC\.?$/, 0, 0),
  E('tp', /^TP$/, 5, 5),
  E('comp', /^COMP\.?$/, 6, 6),
  N('emision', /^EMISION$/, 8, 8),
  N('vence', /^VENCE$/, 11, 11),
  E('factura', /^FACTURA$/, 14, 14),
  E('concepto', /^CONCEPTO$/, 18, 18),
  N('debito', /^DEBITO$/, 23, 23),
  N('credito', /^CREDITO$/, 26, 26),
  N('saldo', /^SALDO$/, 31, 31),
];

export function parsearEstadoProveedores(m: Matriz): Resultado<ProveedorSaldoFila> {
  const res = nuevo<ProveedorSaldoFila>();
  const enc = encabezadoOError(m, SPEC_ESTADO, 5, 'ESTADO DE CUENTA');
  const col = resolverColumnas(m, enc, SPEC_ESTADO);
  let cur: ProveedorSaldoFila | null = null;
  for (let r = 0; r < m.length; r++) {
    const f = m[r];
    if (!f.some((c) => !vacia(c))) continue;
    const ps = pares(f.map((c) => (typeof c === 'string' ? c.replace(/\s*:\s*$/, ':') : c)));
    const cod = ps.find((p) => p.etiqueta === 'CODIGO');
    if (cod) {
      if (cur) res.avisos.push({ tipo: 'dato', fila: cur.fila, clave: cur.id, mensaje: `Proveedor ${cur.id}: el bloque no tiene fila "Saldo Actual"; no se pudo leer su saldo.` });
      cur = { fila: r + 1, id: txt(cod.valor), nombre: '', saldo_anterior: 0, debitos: 0, creditos: 0, saldo_actual: 0, documentos: [] };
      continue;
    }
    const primera = normalizar(txt(f.find((c) => !vacia(c)) ?? ''));
    if (/^TOTALES/.test(primera)) {
      const n = numerosDeFila(f);
      if (n.length >= 3) {
        control(res, 'Estado de cuenta: débitos', n[0], res.filas.reduce((a, x) => a + x.debitos, 0));
        control(res, 'Estado de cuenta: créditos', n[1], res.filas.reduce((a, x) => a + x.creditos, 0));
        control(res, 'Estado de cuenta: saldo', n[2], res.filas.reduce((a, x) => a + x.saldo_actual, 0));
      }
      res.saltadas.totales++;
      continue;
    }
    if (!cur) continue;
    const nom = ps.find((p) => p.etiqueta === 'NOMBRE');
    if (nom) {
      cur.nombre = txt(nom.valor);
      const sa = ps.find((p) => /^SALDO ANTERIOR$/.test(p.etiqueta));
      cur.saldo_anterior = sa ? (num(sa.valor) ?? 0) : 0;
      continue;
    }
    if (/^SALDO ACTUAL/.test(primera)) {
      const n = numerosDeFila(f);
      cur.debitos = n[0] ?? 0;
      cur.creditos = n[1] ?? 0;
      cur.saldo_actual = n[2] ?? 0;
      res.filas.push(cur);
      cur = null;
      continue;
    }
    const doc = txt(celda(f, col.doc));
    if (/^\d{3,}-\d+/.test(doc)) {
      const d: ProveedorDocumento = {
        numero: doc, tipo: txt(celda(f, col.tp)), comprobante: txt(celda(f, col.comp)),
        emision: fechaISO(celda(f, col.emision)), vence: fechaISO(celda(f, col.vence)),
        factura: txt(celda(f, col.factura)), concepto: txt(celda(f, col.concepto)),
        debito: num(celda(f, col.debito)) ?? 0, credito: num(celda(f, col.credito)) ?? 0, saldo: num(celda(f, col.saldo)) ?? 0,
      };
      cur.documentos.push(d);
    } else if (filaEsEncabezado(f, /^N[º°O] DOC\.?$/)) res.saltadas.encabezados++;
  }
  if (cur) {
    res.avisos.push({ tipo: 'dato', fila: cur.fila, clave: cur.id, mensaje: `Proveedor ${cur.id}: el bloque no tiene fila "Saldo Actual"; no se pudo leer su saldo.` });
  }
  return res;
}

// ================================================================ FACTURAS DE VENTA
const SPEC_FACTURAS: EspecColumna[] = [
  E('numero', /^N[º°O]$/, 0, 1),
  N('fecha', /^FECHA$/, 10, 10),
  E('cliente_id', /^CLIENTE$/, 14, 15),
  E('cliente', /^CLIENTE$/, 18, 15),
  N('neto', /^NETO$/, 22, 23),
  N('base0', /^BASE 0$/, 24, 25),
  N('base_iva', /^BASE IMP\.?$/, 27, 27),
  N('dscto', /^(DSTO|DESCTO|DESCUENTO)\.?$/, 28, 29),
  N('iva', /^I\.?V\.?A\.?$/, 32, 34),
  N('total', /^TOTAL$/, 35, 37),
];

export function parsearFacturas(m: Matriz): Resultado<FacturaFila> {
  const res = nuevo<FacturaFila>();
  const enc = encabezadoOError(m, SPEC_FACTURAS, 5, 'LISTA DE FACTURAS');
  const col = resolverColumnas(m, enc, SPEC_FACTURAS);
  const vistos = new Map<string, number>();
  for (let r = enc.fila + 1; r < m.length; r++) {
    const f = m[r];
    const numero = txt(celda(f, col.numero));
    if (!/^\d{3,}-\d+$/.test(numero)) {
      if (filaEsEncabezado(f, /^N[º°O]$/)) res.saltadas.encabezados++;
      else if (f.some((c) => normalizar(txt(c)).startsWith('TOTAL'))) res.saltadas.totales++;
      else if (f.some((c) => !vacia(c))) res.saltadas.otras++;
      continue;
    }
    if (vistos.has(numero)) {
      res.avisos.push({ tipo: 'omitida', fila: r + 1, clave: numero, mensaje: `Fila ${r + 1}: la factura ${numero} está repetida; se dejó la primera.` });
      continue;
    }
    vistos.set(numero, r + 1);
    const fecha = fechaISO(celda(f, col.fecha));
    if (!fecha) res.avisos.push({ tipo: 'dato', fila: r + 1, clave: numero, mensaje: `Fila ${r + 1}: la factura ${numero} no tiene fecha legible.` });
    res.filas.push({
      fila: r + 1, numero, fecha, cliente_id: txt(celda(f, col.cliente_id)), cliente: txt(celda(f, col.cliente)),
      neto: num(celda(f, col.neto)) ?? 0, base0: num(celda(f, col.base0)) ?? 0, base_iva: num(celda(f, col.base_iva)) ?? 0,
      descuento: num(celda(f, col.dscto)) ?? 0, iva: num(celda(f, col.iva)) ?? 0, total: num(celda(f, col.total)) ?? 0,
    });
  }
  const tot = filaTotales(m, enc.fila + 1, /^TOTAL(ES)?\s*:?$/);
  if (tot && tot.length >= 7) {
    control(res, 'Facturas: cantidad', tot[0], res.filas.length, 0.5);
    control(res, 'Facturas: neto', tot[1], res.filas.reduce((a, x) => a + x.neto, 0));
    control(res, 'Facturas: IVA', tot[5], res.filas.reduce((a, x) => a + x.iva, 0));
    control(res, 'Facturas: total', tot[6], res.filas.reduce((a, x) => a + x.total, 0));
  }
  return res;
}

// ================================================================ MOVIMIENTOS DE ARTICULOS
const SPEC_MOV: EspecColumna[] = [
  N('fecha', /^FECHA$/, 0, 1),
  E('tipo', /^TIPO$/, 6, 6),
  E('numero', /^NUMERO$/, 8, 9),
  E('origen', /^ORIGEN$/, 14, 12),
  E('codigo', /^CODIGO$/, 15, 15),
  E('nombre', /^NOMBRE( DEL ARTICULO)?$/, 19, 19),
  E('vendedor', /^VENDEDOR$/, 23, 21),
  E('cliente', /^PROV\/CTE$/, 25, 26),
  E('unidad', /^UND\.?$/, 29, 29),
  N('cantidad', /^CANTIDAD$/, 30, 31),
  N('costo', /^COSTO TOTAL$/, 35, 34),
  N('venta', /^VENTA TOTAL$/, 38, 38),
];

export function parsearMovimientos(m: Matriz): Resultado<MovimientoFila> {
  const res = nuevo<MovimientoFila>();
  const enc = encabezadoOError(m, SPEC_MOV, 5, 'MOVIMIENTOS DE ARTICULOS');
  const col = resolverColumnas(m, enc, SPEC_MOV);
  for (let r = enc.fila + 1; r < m.length; r++) {
    const f = m[r];
    const fecha = fechaISO(celda(f, col.fecha));
    const codigo = txt(celda(f, col.codigo));
    if (!esNumero(celda(f, col.fecha)) || !fecha || !codigo) {
      if (filaEsEncabezado(f, /^FECHA$/)) res.saltadas.encabezados++;
      else if (f.some((c) => normalizar(txt(c)).startsWith('TOTAL'))) res.saltadas.totales++;
      else if (f.some((c) => !vacia(c))) res.saltadas.otras++;
      continue;
    }
    const cantidad = num(celda(f, col.cantidad));
    if (cantidad === null) {
      res.avisos.push({ tipo: 'omitida', fila: r + 1, clave: codigo, mensaje: `Fila ${r + 1}: el movimiento de "${codigo}" no tiene cantidad; se omitió.` });
      continue;
    }
    res.filas.push({
      fila: r + 1, fecha, tipo: txt(celda(f, col.tipo)), numero: txt(celda(f, col.numero)), origen: txt(celda(f, col.origen)).toUpperCase(),
      codigo, nombre: txt(celda(f, col.nombre)), vendedor: txt(celda(f, col.vendedor)), cliente_id: txt(celda(f, col.cliente)),
      unidad: txt(celda(f, col.unidad)).toUpperCase(), cantidad,
      costo_total: num(celda(f, col.costo)) ?? 0, venta_total: num(celda(f, col.venta)) ?? 0,
    });
  }
  const tot = filaTotales(m, enc.fila + 1);
  if (tot && tot.length >= 3) {
    control(res, 'Movimientos: cantidad', tot[0], res.filas.reduce((a, x) => a + x.cantidad, 0), 0.5);
    control(res, 'Movimientos: costo total', tot[1], res.filas.reduce((a, x) => a + x.costo_total, 0), 0.05);
    control(res, 'Movimientos: venta total', tot[2], res.filas.reduce((a, x) => a + x.venta_total, 0), 0.05);
  }
  return res;
}

// ================================================================ HOJA LIBRE
const ALIAS_GENERICO: { campo: Exclude<keyof GenericoFila, 'fila' | 'codigo'>; re: RegExp }[] = [
  { campo: 'nombre', re: /^(NOMBRE|DESCRIPCION|ARTICULO|PRODUCTO|DETALLE)$/ },
  { campo: 'alterno', re: /^(ALTERNO|ALTERNOS|EQUIVALENCIAS?|CODIGO ALTERNO|CODIGOS ALTERNOS)$/ },
  { campo: 'aplicacion', re: /^(APLICACIONES?|OBSERVACIONES?|COMPATIBILIDAD|VEHICULOS?|USO|APLICA A)$/ },
  { campo: 'categoria', re: /^(CATEGORIA|FAMILIA|LINEA|GRUPO)$/ },
  { campo: 'unidad', re: /^(UNIDAD|UND\.?|U\.?M\.?)$/ },
  { campo: 'precio', re: /^(PRECIO|PRECIO 0?1|PVP|PRECIO (DE )?(LISTA|VENTA)|PRECIO SIN IVA)$/ },
  { campo: 'stock', re: /^(STOCK|EXISTENCIAS?|CANTIDAD|SALDO)$/ },
  { campo: 'costo_ultimo', re: /^(COSTO ULTIMO|ULTIMO COSTO|COSTO ULT\.?|COSTO)$/ },
  { campo: 'costo_promedio', re: /^(COSTO PROMEDIO|COSTO PROM\.?)$/ },
];
const NUMERICOS = new Set(['precio', 'stock', 'costo_ultimo', 'costo_promedio']);

/**
 * Importador genérico: cualquier hoja con una columna "código" y columnas con nombre
 * (código + observaciones, código + precio, etc.). Una celda vacía = "no tocar ese dato".
 */
export function parsearGenerico(m: Matriz): GenericoResultado {
  const res = { ...nuevo<GenericoFila>(), columnas: {} as Record<string, string>, ignoradas: [] as string[] };
  const enc = buscarEncabezado(m, [E('codigo', ETIQUETA_CODIGO)], 1, 15);
  if (!enc) throw new SinEncabezado('No se encontró una columna de código (CÓDIGO, COD, SKU, REFERENCIA…) en las primeras filas.');
  const fe = m[enc.fila];
  const colCodigo = enc.etiquetas.codigo;
  const mapa = new Map<number, string>();
  for (let c = 0; c < fe.length; c++) {
    if (c === colCodigo || vacia(fe[c])) continue;
    const etq = normalizar(txt(fe[c]));
    const a = ALIAS_GENERICO.find((x) => x.re.test(etq) && ![...mapa.values()].includes(x.campo));
    if (a) {
      mapa.set(c, a.campo);
      res.columnas[txt(fe[c])] = a.campo;
    } else res.ignoradas.push(txt(fe[c]));
  }
  res.columnas[txt(fe[colCodigo])] = 'codigo';
  if (mapa.size === 0) {
    res.avisos.push({ tipo: 'dato', mensaje: `Ninguna columna del archivo (${res.ignoradas.join(', ') || 'ninguna'}) se reconoce como dato de producto; no se importa nada.` });
    return res;
  }
  const vistos = new Map<string, number>();
  for (let r = enc.fila + 1; r < m.length; r++) {
    const f = m[r];
    const codigo = txt(f[colCodigo]);
    if (!codigo) { if (f.some((c) => !vacia(c))) res.saltadas.otras++; continue; }
    if (esEncabezadoRepetido(f[colCodigo], ETIQUETA_CODIGO)) { res.saltadas.encabezados++; continue; }
    if (vistos.has(codigo)) {
      res.avisos.push({ tipo: 'omitida', fila: r + 1, clave: codigo, mensaje: `Fila ${r + 1}: el código "${codigo}" está repetido (primera vez en la fila ${vistos.get(codigo)}); se dejó la primera.` });
      continue;
    }
    vistos.set(codigo, r + 1);
    const fila: GenericoFila = { fila: r + 1, codigo };
    for (const [c, campo] of mapa) {
      const v = f[c];
      if (vacia(v)) continue;
      if (NUMERICOS.has(campo)) {
        const n = num(v);
        if (n === null) {
          res.avisos.push({ tipo: 'dato', fila: r + 1, clave: codigo, mensaje: `Fila ${r + 1}: "${txt(v)}" no es un número válido para ${campo} del código "${codigo}"; se ignoró ese dato.` });
          continue;
        }
        (fila as unknown as Record<string, unknown>)[campo] = n;
      } else (fila as unknown as Record<string, unknown>)[campo] = campo === 'unidad' ? txt(v).toUpperCase() : txt(v);
    }
    res.filas.push(fila);
  }
  return res;
}

// ================================================================ despacho

/**
 * Parsea una matriz según su tipo (o lo identifica si no se pasa). Devuelve `null` en `reporte`
 * cuando el tipo no se importa (desconocido), con el motivo en `razones`.
 */
export function parsearReporte(
  m: Matriz,
  tipo?: TipoReporte,
): { tipo: TipoReporte; razones: string[]; reporte: Reporte | null; error?: string } {
  const id = tipo ? { tipo, razones: [] as string[] } : identificarReporte(m);
  try {
    switch (id.tipo) {
      case 'articulos': return { ...id, reporte: { tipo: 'articulos', ...parsearArticulos(m) } };
      case 'precios': return { ...id, reporte: { tipo: 'precios', ...parsearPrecios(m) } };
      case 'costos': return { ...id, reporte: { tipo: 'costos', ...parsearCostos(m) } };
      case 'existencias': return { ...id, reporte: { tipo: 'existencias', ...parsearExistencias(m) } };
      case 'clientes': return { ...id, reporte: { tipo: 'clientes', ...parsearClientes(m) } };
      case 'compras': return { ...id, reporte: { tipo: 'compras', ...parsearCompras(m) } };
      case 'proveedores_saldo': return { ...id, reporte: { tipo: 'proveedores_saldo', ...parsearEstadoProveedores(m) } };
      case 'facturas': return { ...id, reporte: { tipo: 'facturas', ...parsearFacturas(m) } };
      case 'movimientos': return { ...id, reporte: { tipo: 'movimientos', ...parsearMovimientos(m) } };
      case 'generico': return { ...id, reporte: { tipo: 'generico', ...parsearGenerico(m) } };
      default: return { ...id, reporte: null };
    }
  } catch (e) {
    if (e instanceof SinEncabezado) return { ...id, reporte: null, error: e.message };
    throw e;
  }
}

