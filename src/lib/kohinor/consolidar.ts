import type {
  Aviso, ClienteImportar, CompraFila, CompraImportar, FuenteCosto, MovimientoFila, ProductoImportar,
  ProveedorImportar, Reporte, TipoReporte,
} from './tipos';
import { categoriaDe } from './categorias';
import { decidirCosto, clasificarLineas, type LineaCosto } from './costos';
import { mediana, nombreLegible, nombrePropio, redondear, txt } from './util';

export interface OpcionesConsolidar {
  /**
   * Si se subió "existencias" (solo lista lo que tiene stock), el producto del catálogo que no
   * aparece ahí queda con stock 0. Por defecto true.
   */
  ausentesExistenciasCero?: boolean;
  /** Año calendario para `vendido_anio`. Por defecto el año de la última venta del archivo. */
  anio?: number;
}

export interface ResumenCostos {
  /** Productos cuyo costo salió de una compra. */
  compra: number;
  /** Productos cuyo costo salió del promedio de Kohinor (sin compras). */
  kohinor: number;
  /** Productos con costo estimado (precio × 0,63). */
  estimado: number;
  /** Sin costo ni precio: no se pudo estimar. */
  sin_costo: number;
  manual: number;
  /** Productos con `costo_confiable = false`. */
  no_confiables: number;
  /** Productos con stock > 0 y costo no confiable. */
  no_confiables_con_stock: number;
  /** Promedios de Kohinor descartados por no ser creíbles frente al precio. */
  kohinor_descartados: number;
  compras_atipicas: number;
  precios_desactualizados: number;
}

export interface Consolidado {
  productos: ProductoImportar[];
  clientes: ClienteImportar[];
  proveedores: ProveedorImportar[];
  compras: CompraImportar[];
  /** Avisos de la consolidación (los de lectura están en cada reporte). */
  avisos: Aviso[];
  resumen: {
    reportes: TipoReporte[];
    productos: number;
    con_stock: number;
    stock_negativo_en_cero: number;
    unidades: number;
    /** Σ stock × precio de lista (sin IVA). */
    valor_a_precio: number;
    cms_convertidos: number;
    costos: ResumenCostos;
    clientes: { leidos: number; validos: number; sin_identificacion: number; consumidor_final: number; invalidos: number; duplicados: number; correos_repetidos: number };
    compras: { facturas: number; lineas: number; lineas_atipicas: number; total: number };
    proveedores: number;
  };
  /** Qué conjuntos están completos (sirve para decidir si "desaparecen" tiene sentido). */
  alcance: { catalogo_completo: boolean; clientes_completos: boolean };
}

// ---------------------------------------------------------------- utilidades

interface Acc {
  codigo: string;
  nombre?: string;
  familia?: string;
  unidad?: string;
  precio?: number;
  stock_p?: number;
  stock_e?: number;
  stock_g?: number;
  alterno?: string;
  aplicacion?: string;
  categoria?: string;
  costo_kohinor?: number;
  g_costo_ultimo?: number;
  g_costo_promedio?: number;
}

/** Costo unitario neto de descuento. Con descuento 0 (todos los casos reales) es el precio unitario. */
export function costoNetoLinea(precio_unit: number, cantidad: number, descuento: number, total: number): number {
  if (!(descuento > 0) || !(cantidad > 0)) return precio_unit;
  const tol = Math.max(Math.abs(total) * 0.02, 0.011);
  const pct = precio_unit * (1 - descuento / 100);
  if (Math.abs(cantidad * pct - total) <= tol) return pct;
  const monto = precio_unit - descuento / cantidad;
  if (Math.abs(cantidad * monto - total) <= tol) return monto;
  return precio_unit;
}

function ultimoDe<K extends Reporte['tipo']>(reps: Reporte[], tipo: K, avisos: Aviso[]): Extract<Reporte, { tipo: K }> | undefined {
  const l = reps.filter((r) => r.tipo === tipo);
  if (l.length > 1) avisos.push({ tipo: 'info', mensaje: `Se subieron ${l.length} archivos de tipo "${tipo}"; se usó el último.` });
  return l[l.length - 1] as Extract<Reporte, { tipo: K }> | undefined;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CONSUMIDOR_FINAL = /^(9{10}|9{13})$/;
const PASAPORTE = /^(?=.*\d)(?=.*[A-Za-z])[A-Za-z0-9]{6,12}$/;

export function tipoIdentificacion(id: string): 'cedula' | 'ruc' | 'pasaporte' | null {
  if (/^\d{10}$/.test(id)) return 'cedula';
  if (/^\d{13}$/.test(id)) return 'ruc';
  if (PASAPORTE.test(id)) return 'pasaporte';
  return null;
}

// ---------------------------------------------------------------- clientes

export function consolidarClientes(
  filas: import('./tipos').ClienteFila[],
  avisos: Aviso[],
): { clientes: ClienteImportar[]; stats: Consolidado['resumen']['clientes'] } {
  const stats = { leidos: filas.length, validos: 0, sin_identificacion: 0, consumidor_final: 0, invalidos: 0, duplicados: 0, correos_repetidos: 0 };
  // Correos usados por 3 o más clientes = el de la secretaria / uno de relleno: se tratan como vacíos.
  const usos = new Map<string, number>();
  for (const f of filas) {
    const e = f.email.toLowerCase();
    if (e) usos.set(e, (usos.get(e) ?? 0) + 1);
  }
  const repetidos = new Set([...usos].filter(([, n]) => n >= 3).map(([e]) => e));
  for (const e of repetidos) {
    avisos.push({ tipo: 'corregido', mensaje: `El correo ${e} lo usan ${usos.get(e)} clientes; se trató como vacío (no es de ellos).` });
  }
  const vistos = new Map<string, number>();
  const out: ClienteImportar[] = [];
  const invalidos: string[] = [];
  for (const f of filas) {
    const id = f.identificacion.replace(/\s+/g, '');
    if (!id) {
      stats.sin_identificacion++;
      avisos.push({ tipo: 'omitida', fila: f.fila, clave: f.nombre, mensaje: `Fila ${f.fila}: "${f.nombre}" no tiene identificación; se omitió.` });
      continue;
    }
    if (CONSUMIDOR_FINAL.test(id)) {
      stats.consumidor_final++;
      continue;
    }
    const tipo = tipoIdentificacion(id);
    if (!tipo) {
      stats.invalidos++;
      invalidos.push(id);
      avisos.push({ tipo: 'omitida', fila: f.fila, clave: id, mensaje: `Fila ${f.fila}: la identificación "${id}" de "${f.nombre}" no es cédula (10 dígitos), RUC (13 dígitos) ni pasaporte; se omitió.` });
      continue;
    }
    if (vistos.has(id)) {
      stats.duplicados++;
      avisos.push({ tipo: 'omitida', fila: f.fila, clave: id, mensaje: `Fila ${f.fila}: la identificación ${id} ya salió en la fila ${vistos.get(id)}; se dejó la primera.` });
      continue;
    }
    vistos.set(id, f.fila);
    const c: ClienteImportar = { identificacion: id, tipo_id: tipo, nombre: nombrePropio(f.nombre) };
    const tel = f.telefono.replace(/\s+/g, ' ').trim();
    if (tel.replace(/\D/g, '').length >= 6) c.telefono = tel;
    const email = f.email.toLowerCase();
    if (email) {
      if (repetidos.has(email)) stats.correos_repetidos++;
      else if (EMAIL_RE.test(email)) c.email = email;
      else avisos.push({ tipo: 'corregido', fila: f.fila, clave: id, mensaje: `Fila ${f.fila}: el correo "${f.email}" de ${id} no es válido; se dejó vacío.` });
    }
    const dir = nombrePropio(f.direccion);
    if (dir) c.direccion = dir;
    out.push(c);
  }
  stats.validos = out.length;
  // Cédula y RUC de la misma persona: se avisa, no se funde.
  const ids = new Set(out.map((c) => c.identificacion));
  const pares = out.filter((c) => c.tipo_id === 'ruc' && ids.has(c.identificacion.slice(0, 10)));
  if (pares.length) {
    avisos.push({ tipo: 'dato', mensaje: `${pares.length} cliente(s) aparecen dos veces: con cédula y con RUC (${pares.slice(0, 5).map((c) => c.identificacion).join(', ')}${pares.length > 5 ? '…' : ''}). Se importan ambos.` });
  }
  return { clientes: out, stats };
}

// ---------------------------------------------------------------- principal

/**
 * Junta los reportes que se hayan subido (cualquier combinación) en las formas de destino:
 * productos, clientes, proveedores e historial de compras. Un dato que ningún reporte aporta
 * queda `undefined` (= "no tocar" en la base).
 */
export function consolidar(reportes: Reporte[], opciones: OpcionesConsolidar = {}): Consolidado {
  const avisos: Aviso[] = [];
  const ausentesCero = opciones.ausentesExistenciasCero ?? true;
  const arts = ultimoDe(reportes, 'articulos', avisos);
  const prec = ultimoDe(reportes, 'precios', avisos);
  const cost = ultimoDe(reportes, 'costos', avisos);
  const exis = ultimoDe(reportes, 'existencias', avisos);
  const cli = ultimoDe(reportes, 'clientes', avisos);
  const comp = ultimoDe(reportes, 'compras', avisos);
  const prov = ultimoDe(reportes, 'proveedores_saldo', avisos);
  const movs = ultimoDe(reportes, 'movimientos', avisos);
  const gens = reportes.filter((r): r is Extract<Reporte, { tipo: 'generico' }> => r.tipo === 'generico');

  // ---------------- productos: universo y datos base
  const acc = new Map<string, Acc>();
  const orden: string[] = [];
  const obtener = (codigo: string): Acc => {
    let a = acc.get(codigo);
    if (!a) {
      a = { codigo };
      acc.set(codigo, a);
      orden.push(codigo);
    }
    return a;
  };
  for (const f of arts?.filas ?? []) {
    const a = obtener(f.codigo);
    a.nombre = f.nombre;
    a.familia = f.familia;
    if (f.unidad) a.unidad = f.unidad;
    if (f.aplicacion) a.aplicacion = f.aplicacion;
  }
  for (const f of prec?.filas ?? []) {
    const a = obtener(f.codigo);
    a.precio = f.precio1;
    a.stock_p = f.stock;
    a.nombre ??= f.nombre;
  }
  for (const f of exis?.filas ?? []) {
    const a = obtener(f.codigo);
    a.stock_e = f.stock;
    a.nombre ??= f.nombre;
    const alt = f.alterno.trim();
    // "alterno" igual al código no dice nada; "11674=PROMESA" sí.
    if (alt && alt.toLowerCase() !== f.codigo.trim().toLowerCase()) a.alterno = alt;
  }
  for (const f of cost?.filas ?? []) {
    const a = obtener(f.codigo);
    a.costo_kohinor = f.costo_promedio;
    a.nombre ??= f.nombre;
  }
  for (const g of gens) {
    for (const f of g.filas) {
      const a = obtener(f.codigo);
      if (f.nombre !== undefined) a.nombre = f.nombre;
      if (f.alterno !== undefined) a.alterno = f.alterno;
      if (f.aplicacion !== undefined) a.aplicacion = f.aplicacion;
      if (f.categoria !== undefined) a.categoria = f.categoria;
      if (f.unidad !== undefined) a.unidad = f.unidad;
      if (f.precio !== undefined) a.precio = f.precio;
      if (f.stock !== undefined) a.stock_g = f.stock;
      if (f.costo_ultimo !== undefined) { a.g_costo_ultimo = f.costo_ultimo; }
      if (f.costo_promedio !== undefined) { a.g_costo_promedio = f.costo_promedio; }
    }
  }
  const catalogoConocido = !!(arts || prec || cost);

  // ---------------- compras: líneas por código
  const lineasPorCodigo = new Map<string, { l: LineaCosto; compra: CompraFila }[]>();
  const indiceLinea = new Map<string, number>(); // "factura|fila" → posición dentro de las líneas de su código
  let comprasLineasHuerfanas = 0;
  for (const c of comp?.filas ?? []) {
    for (const l of c.lineas) {
      const costo_unit = costoNetoLinea(l.precio_unit, l.cantidad, l.descuento, l.total);
      const x = { l: { numero: c.numero, fecha: c.fecha, proveedor: c.proveedor, cantidad: l.cantidad, costo_unit, total: l.total }, compra: c };
      const arr = lineasPorCodigo.get(l.codigo) ?? [];
      arr.push(x);
      lineasPorCodigo.set(l.codigo, arr);
      indiceLinea.set(c.numero + '|' + l.fila, arr.length - 1);
      if (arts || prec || cost) if (!acc.has(l.codigo)) comprasLineasHuerfanas++;
    }
  }
  if (comprasLineasHuerfanas) {
    avisos.push({ tipo: 'dato', mensaje: `${comprasLineasHuerfanas} línea(s) de compras tienen un código que no está en el catálogo subido; entran al historial pero no a ningún producto.` });
  }

  // ---------------- movimientos: ventas facturadas (PVE)
  interface Venta { cant: number; ultima: string; unit: number[] }
  const ventas = new Map<string, Venta>();
  let anio = opciones.anio;
  const pve: MovimientoFila[] = (movs?.filas ?? []).filter((m) => m.origen === 'PVE');
  if (movs && anio === undefined) {
    const max = pve.reduce((a, m) => (m.fecha > a ? m.fecha : a), '');
    anio = max ? Number(max.slice(0, 4)) : new Date().getFullYear();
  }
  let ventasHuerfanas = 0;
  for (const m of pve) {
    if (catalogoConocido && !acc.has(m.codigo)) { ventasHuerfanas++; continue; }
    const v = ventas.get(m.codigo) ?? { cant: 0, ultima: '', unit: [] };
    if (Number(m.fecha.slice(0, 4)) === anio) v.cant += m.cantidad;
    if (m.fecha > v.ultima) v.ultima = m.fecha;
    if (m.cantidad > 0 && m.venta_total > 0) v.unit.push(m.venta_total / m.cantidad);
    ventas.set(m.codigo, v);
  }
  if (ventasHuerfanas) avisos.push({ tipo: 'dato', mensaje: `${ventasHuerfanas} línea(s) de ventas facturadas tienen un código que no está en el catálogo subido; no suman a ningún producto.` });

  // ---------------- armar productos
  const costos: ResumenCostos = { compra: 0, kohinor: 0, estimado: 0, sin_costo: 0, manual: 0, no_confiables: 0, no_confiables_con_stock: 0, kohinor_descartados: 0, compras_atipicas: 0, precios_desactualizados: 0 };
  let negativos = 0;
  let cms = 0;
  const productos: ProductoImportar[] = [];
  const decidirCostos = !!(cost || comp);
  const evalPorLinea = new Map<string, ReturnType<typeof clasificarLineas>>();

  for (const codigo of orden) {
    const a = acc.get(codigo)!;
    const p: ProductoImportar = { codigo };
    if (a.nombre) p.nombre = nombreLegible(a.nombre);
    if (a.alterno) p.alterno = a.alterno;
    if (a.aplicacion) p.aplicacion = a.aplicacion;
    const cat = a.categoria ?? (a.nombre ? categoriaDe(a.nombre, a.familia ?? '') : undefined);
    if (cat) p.categoria = cat;

    // unidad y conversión CMS (precio por metro → por cm)
    let precio = a.precio;
    let costoK = a.costo_kohinor;
    const esCms = (a.unidad ?? '').toUpperCase() === 'CMS';
    if (a.unidad) p.unidad = esCms ? 'cm' : a.unidad;
    if (esCms) {
      cms++;
      const precioMetro = precio;
      if (precio !== undefined) precio = precio / 100;
      // El promedio de Kohinor puede venir por metro o ya por cm: se decide por la razón costo/precio.
      if (costoK !== undefined && costoK > 0 && precioMetro && precioMetro > 0) {
        const r = costoK / precioMetro;
        if (r >= 0.2 && r <= 1.5) costoK = costoK / 100;
      }
    }
    if (precio !== undefined) p.precio = redondear(precio, 6);

    // stock
    let stock: number | undefined;
    if (a.stock_g !== undefined) stock = a.stock_g;
    else if (a.stock_e !== undefined) stock = a.stock_e;
    else if (exis && ausentesCero && catalogoConocido) stock = 0;
    else if (a.stock_p !== undefined) stock = a.stock_p;
    if (stock !== undefined) {
      if (stock < 0) {
        negativos++;
        avisos.push({ tipo: 'corregido', clave: codigo, mensaje: `Stock negativo en Kohinor (${stock}) para "${codigo}"; se importa 0.` });
        stock = 0;
      }
      p.stock = stock;
    }

    // ventas
    if (movs) {
      const v = ventas.get(codigo);
      p.vendido_anio = redondear(v?.cant ?? 0, 2);
      if (v?.ultima) p.ultima_venta = v.ultima;
    }

    // costos
    if (a.g_costo_ultimo !== undefined || a.g_costo_promedio !== undefined) {
      if (a.g_costo_ultimo !== undefined) p.costo_ultimo = a.g_costo_ultimo;
      if (a.g_costo_promedio !== undefined) p.costo_promedio = a.g_costo_promedio;
      p.costo_confiable = true;
      p.costo_fuente = 'manual';
      p.motivo_costo = 'Costo tomado del archivo subido';
      costos.manual++;
    } else if (decidirCostos) {
      const lineas = lineasPorCodigo.get(codigo) ?? [];
      const venta = ventas.get(codigo);
      const dec = decidirCosto({
        precio: precio ?? null,
        costo_kohinor: costoK ?? null,
        lineas: lineas.map((x) => x.l),
        precio_venta_real: venta && venta.unit.length ? mediana(venta.unit) : null,
      });
      evalPorLinea.set(codigo, dec.evaluacion);
      if (dec.costo_ultimo !== undefined) p.costo_ultimo = redondear(dec.costo_ultimo, 6);
      if (dec.costo_promedio !== undefined) p.costo_promedio = redondear(dec.costo_promedio, 6);
      p.costo_confiable = dec.costo_confiable;
      if (dec.costo_fuente) p.costo_fuente = dec.costo_fuente;
      p.motivo_costo = dec.motivo_costo;
      if (dec.precio_desactualizado) { p.precio_desactualizado = true; costos.precios_desactualizados++; }
      costos.compras_atipicas += dec.descartadas;
      if (dec.costo_fuente === 'compra') costos.compra++;
      else if (dec.costo_fuente === 'kohinor') costos.kohinor++;
      else if (dec.costo_fuente === 'estimado') costos.estimado++;
      else costos.sin_costo++;
      if (costoK && costoK > 0 && precio && precio > 0 && (costoK / precio < 0.35 || costoK / precio > 1.05)) costos.kohinor_descartados++;
    }
    if (p.costo_confiable === false) {
      costos.no_confiables++;
      if ((p.stock ?? 0) > 0) costos.no_confiables_con_stock++;
    }
    productos.push(p);
  }

  // ---------------- clientes
  let clientes: ClienteImportar[] = [];
  let statsCli: Consolidado['resumen']['clientes'] = { leidos: 0, validos: 0, sin_identificacion: 0, consumidor_final: 0, invalidos: 0, duplicados: 0, correos_repetidos: 0 };
  if (cli) {
    const r = consolidarClientes(cli.filas, avisos);
    clientes = r.clientes;
    statsCli = r.stats;
  }

  // ---------------- historial de compras
  const compras: CompraImportar[] = [];
  let lineasAtipicas = 0;
  let lineasTotal = 0;
  // Se evalúa por código con la evaluación de cada producto; los códigos fuera del catálogo se evalúan sin precio.
  const evalHuerfano = (codigo: string) => {
    let e = evalPorLinea.get(codigo);
    if (!e) {
      const ls = (lineasPorCodigo.get(codigo) ?? []).map((x) => x.l);
      e = clasificarLineas(ls, { precio: acc.get(codigo)?.precio ?? null });
      evalPorLinea.set(codigo, e);
    }
    return e;
  };
  for (const c of comp?.filas ?? []) {
    const items = c.lineas.map((l) => {
      const arr = lineasPorCodigo.get(l.codigo)!;
      const i = indiceLinea.get(c.numero + '|' + l.fila)!;
      const ev = evalHuerfano(l.codigo)[i] ?? { atipico: false };
      lineasTotal++;
      if (ev.atipico) lineasAtipicas++;
      return {
        // En Kohinor la línea de compra trae NUESTRO código de artículo: la base liga la línea al producto por él.
        codigo: l.codigo,
        descripcion: nombreLegible(l.descripcion),
        cantidad: l.cantidad,
        costo_unit: redondear(arr[i].l.costo_unit, 6),
        iva_pct: l.iva_pct,
        total: l.total,
        atipico: ev.atipico,
        ...(ev.motivo ? { motivo_atipico: ev.motivo } : {}),
      };
    });
    compras.push({
      proveedor: { ruc: c.proveedor_id, nombre: nombrePropio(c.proveedor) },
      numero_factura: c.factura,
      numero_kohinor: c.numero,
      fecha: c.fecha,
      subtotal: c.neto,
      descuento: c.descuento,
      iva: c.iva,
      total: c.total,
      items,
    });
  }

  // ---------------- proveedores
  const mapaProv = new Map<string, ProveedorImportar>();
  const agregarProv = (id: string, nombre: string, saldo?: number) => {
    const ruc = txt(id);
    if (!ruc) return;
    const ya = mapaProv.get(ruc);
    if (ya) {
      if (saldo !== undefined) ya.saldo_kohinor = saldo;
      if (!ya.nombre && nombre) ya.nombre = nombrePropio(nombre);
      return;
    }
    mapaProv.set(ruc, { ruc, nombre: nombrePropio(nombre), ...(saldo !== undefined ? { saldo_kohinor: saldo } : {}), ruc_valido: /^(\d{10}|\d{13})$/.test(ruc) });
  };
  for (const c of comp?.filas ?? []) agregarProv(c.proveedor_id, c.proveedor);
  for (const p of prov?.filas ?? []) agregarProv(p.id, p.nombre, p.saldo_actual);
  const proveedores = [...mapaProv.values()];
  const sinRuc = proveedores.filter((p) => !p.ruc_valido).length;
  if (sinRuc) {
    avisos.push({ tipo: 'dato', mensaje: `${sinRuc} proveedor(es) solo tienen el código interno de Kohinor (no un RUC de 10 o 13 dígitos); se importan con ese código en "ruc".` });
  }

  const reportesUsados = [...new Set(reportes.map((r) => r.tipo))];
  return {
    productos,
    clientes,
    proveedores,
    compras,
    avisos,
    resumen: {
      reportes: reportesUsados,
      productos: productos.length,
      con_stock: productos.filter((p) => (p.stock ?? 0) > 0).length,
      stock_negativo_en_cero: negativos,
      unidades: redondear(productos.reduce((a, p) => a + (p.stock ?? 0), 0), 2),
      valor_a_precio: redondear(productos.reduce((a, p) => a + (p.stock ?? 0) * (p.precio ?? 0), 0), 2),
      cms_convertidos: cms,
      costos,
      clientes: statsCli,
      compras: { facturas: compras.length, lineas: lineasTotal, lineas_atipicas: lineasAtipicas, total: redondear(compras.reduce((a, c) => a + c.total, 0), 2) },
      proveedores: proveedores.length,
    },
    alcance: { catalogo_completo: !!(arts || prec), clientes_completos: !!cli },
  };
}

// ---------------------------------------------------------------- margen (control de cordura)

/**
 * Margen bruto de las ventas facturadas (PVE) usando el costo_ultimo (o el promedio) de cada producto.
 * Es la prueba de que los costos son sensatos: con los costos dañados de Kohinor daba −$23.459.
 */
export function margenBruto(
  movimientos: MovimientoFila[],
  productos: ProductoImportar[],
  campo: 'costo_ultimo' | 'costo_promedio' = 'costo_ultimo',
): { venta: number; costo: number; ganancia: number; margen: number; lineas: number; sin_costo: number } {
  const costoDe = new Map(productos.map((p) => [p.codigo, p[campo] ?? p.costo_promedio ?? p.costo_ultimo]));
  let venta = 0;
  let costo = 0;
  let lineas = 0;
  let sinCosto = 0;
  for (const m of movimientos) {
    if (m.origen !== 'PVE') continue;
    const c = costoDe.get(m.codigo);
    lineas++;
    venta += m.venta_total;
    if (c === undefined) { sinCosto++; continue; }
    costo += m.cantidad * c;
  }
  const ganancia = venta - costo;
  return { venta: redondear(venta, 2), costo: redondear(costo, 2), ganancia: redondear(ganancia, 2), margen: venta ? ganancia / venta : 0, lineas, sin_costo: sinCosto };
}

export type { FuenteCosto };
