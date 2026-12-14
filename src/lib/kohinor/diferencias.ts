import type { ClienteImportar, ProductoImportar, ProveedorImportar } from './tipos';
import { normalizar, num, txt } from './util';

/**
 * Diferencias entre lo que se va a importar y lo que el sistema nuevo ya tiene.
 * Sirve para que el dueño revise ANTES de aplicar, y para elegir qué campos aplicar
 * (el día del cambio: "solo stock", "todo menos precios"…).
 */

export type CampoProducto = Exclude<keyof ProductoImportar, 'codigo' | 'motivo_costo' | 'precio_desactualizado'>;

export const CAMPOS_PRODUCTO: CampoProducto[] = [
  'nombre', 'alterno', 'aplicacion', 'categoria', 'unidad', 'precio', 'stock',
  'costo_ultimo', 'costo_promedio', 'costo_confiable', 'costo_fuente', 'vendido_anio', 'ultima_venta',
];
export const CAMPOS_CLIENTE = ['nombre', 'tipo_id', 'telefono', 'email', 'direccion'] as const;
export const CAMPOS_PROVEEDOR = ['nombre', 'telefono', 'email'] as const;

/** Tolerancias numéricas: precios y costos 0,0001; stock y cantidades 0,01. */
export const TOLERANCIAS: Record<string, number> = {
  precio: 0.0001,
  costo_ultimo: 0.0001,
  costo_promedio: 0.0001,
  stock: 0.01,
  vendido_anio: 0.01,
};
const TOL_DEFECTO = 0.0001;

/** Umbrales de las alertas. */
export const UMBRALES = {
  precio_relativo: 0.5, // cambio de precio > 50 %
  stock_absoluto: 100, // cambio de stock > 100 unidades
  archivo_parcial: 0.5, // el archivo trae menos de la mitad de lo que hay
};

export const PRESETS: Record<string, { titulo: string; descripcion: string; campos: CampoProducto[] }> = {
  todo: { titulo: 'Todo', descripcion: 'Aplica todos los campos que traiga el archivo.', campos: [...CAMPOS_PRODUCTO] },
  solo_stock: { titulo: 'Solo stock', descripcion: 'Solo las existencias. Precios, costos y datos quedan como están en el sistema nuevo.', campos: ['stock'] },
  stock_y_ventas: { titulo: 'Stock y ventas del año', descripcion: 'Existencias, unidades vendidas y última venta.', campos: ['stock', 'vendido_anio', 'ultima_venta'] },
  todo_menos_precios: { titulo: 'Todo menos precios', descripcion: 'Todo excepto el precio de lista (para no pisar precios ya corregidos).', campos: CAMPOS_PRODUCTO.filter((c) => c !== 'precio') },
  solo_precios: { titulo: 'Solo precios', descripcion: 'Solo el precio de lista.', campos: ['precio'] },
  solo_costos: { titulo: 'Solo costos', descripcion: 'Costos, su confiabilidad y su fuente.', campos: ['costo_ultimo', 'costo_promedio', 'costo_confiable', 'costo_fuente'] },
  solo_aplicacion: { titulo: 'Solo aplicación (vehículos)', descripcion: 'Solo la compatibilidad con vehículos.', campos: ['aplicacion'] },
  solo_datos: { titulo: 'Solo datos del producto', descripcion: 'Nombre, alterno, aplicación, categoría y unidad.', campos: ['nombre', 'alterno', 'aplicacion', 'categoria', 'unidad'] },
};

export interface OpcionesDiff<C extends string = string> {
  /** Solo estos campos. */
  campos?: C[];
  /** Todos menos estos. */
  excluir?: C[];
  /** Nombre de un preset de `PRESETS` (solo productos). */
  preset?: keyof typeof PRESETS;
  /**
   * Productos que el archivo no trae y que hoy tienen stock: proponer stock 0. Sirve con el reporte
   * "existencias", que solo lista lo que tiene stock. Por defecto false.
   */
  ausentesStockCero?: boolean;
  /** 'todos' (por defecto) crea los nuevos con todos sus campos; 'ninguno' no crea. */
  nuevos?: 'todos' | 'ninguno';
}

export interface CambioCampo {
  campo: string;
  antes: unknown;
  despues: unknown;
}

export interface AlertaDiff {
  tipo: 'precio' | 'stock' | 'costo' | 'archivo_parcial' | 'nombre' | 'nuevo_sin_nombre';
  /** Clave de la fila (código / identificación); ausente en las alertas globales. */
  clave?: string;
  mensaje: string;
}

export interface FilaCambia {
  clave: string;
  campos: CambioCampo[];
  alertas: AlertaDiff[];
  /** true si el archivo no traía esta fila y el cambio se propuso por `ausentesStockCero`. */
  ausente?: boolean;
}

export interface ResultadoDiff<T> {
  nuevos: T[];
  cambian: (FilaCambia & { codigo?: string; identificacion?: string; ruc?: string })[];
  iguales: number;
  desaparecen: { clave: string; nombre?: string; stock?: number }[];
  resumen: {
    nuevos: number;
    cambian: number;
    iguales: number;
    desaparecen: number;
    /** Cuántas filas cambian en cada campo. */
    porCampo: Record<string, number>;
    alertas: number;
  };
  /** Todas las alertas (globales y por fila), para mostrar "revisa esto antes de aplicar". */
  alertas: AlertaDiff[];
  /** Campos que se compararon. */
  campos: string[];
}

type Mapa = Record<string, Record<string, unknown>> | Map<string, Record<string, unknown>> | Record<string, unknown>[];

function aMapa(actuales: Mapa | undefined, campoClave: string): Map<string, Record<string, unknown>> {
  const out = new Map<string, Record<string, unknown>>();
  if (!actuales) return out;
  if (actuales instanceof Map) return new Map(actuales);
  if (Array.isArray(actuales)) {
    for (const f of actuales) {
      const k = txt(f[campoClave] as string | number);
      if (k) out.set(k, f);
    }
    return out;
  }
  for (const [k, v] of Object.entries(actuales)) out.set(k, { ...v, [campoClave]: v?.[campoClave] ?? k });
  return out;
}

function vacioVal(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

function iguales(campo: string, antes: unknown, despues: unknown): boolean {
  if (vacioVal(antes) && vacioVal(despues)) return true;
  if (vacioVal(antes) || vacioVal(despues)) return false;
  if (typeof despues === 'number') {
    const a = num(antes as string | number);
    return a !== null && Math.abs(a - despues) <= (TOLERANCIAS[campo] ?? TOL_DEFECTO);
  }
  if (typeof despues === 'boolean') return antes === despues || (antes === 1 && despues) || (antes === 0 && !despues);
  return txt(antes as string) === txt(despues as string);
}

function camposElegidos<C extends string>(todos: readonly C[], op: OpcionesDiff<C> | undefined, presets?: Record<string, { campos: C[] }>): C[] {
  let cs: C[] = [...todos];
  if (op?.preset && presets?.[op.preset as string]) cs = presets[op.preset as string].campos.filter((c) => todos.includes(c));
  if (op?.campos) cs = cs.filter((c) => op.campos!.includes(c));
  if (op?.excluir) cs = cs.filter((c) => !op.excluir!.includes(c));
  return cs;
}

const fmt = (v: unknown) => (typeof v === 'number' ? String(Math.round(v * 10000) / 10000) : String(v ?? '(vacío)'));

interface Config<T> {
  campoClave: string;
  /** Nombre de la propiedad de clave en `cambian` ("codigo", "identificacion", "ruc"). */
  nombreClave: 'codigo' | 'identificacion' | 'ruc';
  campos: string[];
  alertasFila?: (clave: string, cambios: CambioCampo[], nuevo: T, actual: Record<string, unknown>) => AlertaDiff[];
  nombreDe: (a: Record<string, unknown>) => string | undefined;
}

function comparar<T extends object>(nuevos: T[], actuales: Mapa | undefined, op: OpcionesDiff | undefined, cfg: Config<T>): ResultadoDiff<T> {
  const act = aMapa(actuales, cfg.campoClave);
  const vistos = new Set<string>();
  const res: ResultadoDiff<T> = {
    nuevos: [], cambian: [], iguales: 0, desaparecen: [],
    resumen: { nuevos: 0, cambian: 0, iguales: 0, desaparecen: 0, porCampo: {}, alertas: 0 },
    alertas: [], campos: cfg.campos,
  };
  for (const n of nuevos) {
    const clave = txt((n as Record<string, unknown>)[cfg.campoClave] as string);
    if (!clave) continue;
    vistos.add(clave);
    const a = act.get(clave);
    if (!a) {
      if (op?.nuevos === 'ninguno') continue;
      res.nuevos.push(n);
      if (cfg.campoClave === 'codigo' && vacioVal((n as Record<string, unknown>).nombre)) {
        res.alertas.push({ tipo: 'nuevo_sin_nombre', clave, mensaje: `El producto nuevo "${clave}" no trae nombre; no se podrá crear.` });
      }
      continue;
    }
    const cambios: CambioCampo[] = [];
    for (const campo of cfg.campos) {
      const despues = (n as Record<string, unknown>)[campo];
      if (despues === undefined) continue; // el archivo no trae ese dato: no se toca
      if (!iguales(campo, a[campo], despues)) cambios.push({ campo, antes: vacioVal(a[campo]) ? null : a[campo], despues });
    }
    if (!cambios.length) {
      res.iguales++;
      continue;
    }
    const alertas = cfg.alertasFila?.(clave, cambios, n, a) ?? [];
    res.cambian.push({ clave, [cfg.nombreClave]: clave, campos: cambios, alertas } as FilaCambia & Record<string, string>);
    for (const c of cambios) res.resumen.porCampo[c.campo] = (res.resumen.porCampo[c.campo] ?? 0) + 1;
    res.alertas.push(...alertas);
  }
  // Los que el sistema tiene y el archivo no trae.
  const proponerCero = !!op?.ausentesStockCero && cfg.campos.includes('stock');
  for (const [clave, a] of act) {
    if (vistos.has(clave)) continue;
    const stock = num(a.stock as string | number) ?? undefined;
    if (proponerCero && stock !== undefined && Math.abs(stock) > TOLERANCIAS.stock) {
      const cambios: CambioCampo[] = [{ campo: 'stock', antes: stock, despues: 0 }];
      const alertas = cfg.alertasFila?.(clave, cambios, { stock: 0 } as unknown as T, a) ?? [];
      res.cambian.push({ clave, [cfg.nombreClave]: clave, campos: cambios, alertas, ausente: true } as FilaCambia & Record<string, string>);
      res.resumen.porCampo.stock = (res.resumen.porCampo.stock ?? 0) + 1;
      res.alertas.push(...alertas);
    } else {
      res.desaparecen.push({ clave, nombre: cfg.nombreDe(a), stock });
    }
  }
  // Alerta global: el archivo es mucho más chico que lo que hay.
  if (act.size > 0 && nuevos.length < UMBRALES.archivo_parcial * act.size) {
    res.alertas.unshift({
      tipo: 'archivo_parcial',
      mensaje: `El archivo trae ${nuevos.length} registros y el sistema tiene ${act.size} (menos de la mitad). Revisa que sea el reporte completo antes de aplicar.`,
    });
  }
  res.resumen.nuevos = res.nuevos.length;
  res.resumen.cambian = res.cambian.length;
  res.resumen.iguales = res.iguales;
  res.resumen.desaparecen = res.desaparecen.length;
  res.resumen.alertas = res.alertas.length;
  return res;
}

// ---------------------------------------------------------------- productos

/**
 * Compara productos nuevos (de `consolidar`) contra los actuales del sistema.
 * `actuales`: `{ codigo → {nombre, precio, stock, costo_ultimo, …} }` (también acepta un Map o un array con `codigo`).
 */
export function compararProductos(
  nuevos: ProductoImportar[],
  actuales: Mapa | undefined,
  opciones?: OpcionesDiff<CampoProducto>,
): ResultadoDiff<ProductoImportar> {
  const campos = camposElegidos(CAMPOS_PRODUCTO, opciones, PRESETS);
  return comparar(nuevos, actuales, opciones as OpcionesDiff, {
    campoClave: 'codigo',
    nombreClave: 'codigo',
    campos,
    nombreDe: (a) => (typeof a.nombre === 'string' ? a.nombre : undefined),
    alertasFila: (clave, cambios) => {
      const out: AlertaDiff[] = [];
      for (const c of cambios) {
        if (c.campo === 'precio') {
          const antes = num(c.antes as number);
          const despues = c.despues as number;
          if (antes !== null && antes > 0) {
            const rel = (despues - antes) / antes;
            if (Math.abs(rel) > UMBRALES.precio_relativo) {
              out.push({ tipo: 'precio', clave, mensaje: `${clave}: el precio pasa de $${fmt(antes)} a $${fmt(despues)} (${rel > 0 ? '+' : ''}${Math.round(rel * 100)} %).` });
            }
          }
        } else if (c.campo === 'stock') {
          const antes = num(c.antes as number) ?? 0;
          const despues = c.despues as number;
          const cambioSigno = (antes < 0 && despues > 0) || (antes > 0 && despues < 0);
          if (Math.abs(despues - antes) > UMBRALES.stock_absoluto || cambioSigno) {
            out.push({
              tipo: 'stock',
              clave,
              mensaje: `${clave}: el stock pasa de ${fmt(antes)} a ${fmt(despues)}${cambioSigno ? ' (cambia de signo)' : ` (${despues - antes > 0 ? '+' : ''}${fmt(despues - antes)} unidades)`}.`,
            });
          }
        } else if (c.campo === 'costo_confiable') {
          if (c.despues === false && c.antes !== false) {
            out.push({ tipo: 'costo', clave, mensaje: `${clave}: el costo pasa a "no confiable" (estimado o atípico); no lo uses para fijar precio sin confirmar.` });
          }
        }
      }
      return out;
    },
  });
}

// ---------------------------------------------------------------- clientes y proveedores

function parecidos(a: string, b: string): number {
  const ta = new Set(normalizar(a).split(' ').filter((t) => t.length > 1));
  const tb = new Set(normalizar(b).split(' ').filter((t) => t.length > 1));
  if (!ta.size || !tb.size) return 1;
  let comunes = 0;
  for (const t of ta) if (tb.has(t)) comunes++;
  return comunes / Math.max(ta.size, tb.size);
}

/** Compara clientes por identificación. Alerta si el nombre cambia por completo (otra persona con la misma cédula). */
export function compararClientes(
  nuevos: ClienteImportar[],
  actuales: Mapa | undefined,
  opciones?: OpcionesDiff<(typeof CAMPOS_CLIENTE)[number]>,
): ResultadoDiff<ClienteImportar> {
  const campos = camposElegidos(CAMPOS_CLIENTE, opciones);
  return comparar(nuevos, actuales, opciones as OpcionesDiff, {
    campoClave: 'identificacion',
    nombreClave: 'identificacion',
    campos,
    nombreDe: (a) => (typeof a.nombre === 'string' ? a.nombre : undefined),
    alertasFila: (clave, cambios) => {
      const c = cambios.find((x) => x.campo === 'nombre');
      if (c && typeof c.antes === 'string' && parecidos(c.antes, String(c.despues)) < 0.34) {
        return [{ tipo: 'nombre', clave, mensaje: `${clave}: el nombre cambia de "${c.antes}" a "${c.despues}" (casi no se parecen).` }];
      }
      return [];
    },
  });
}

/** Compara proveedores por RUC / código. */
export function compararProveedores(
  nuevos: ProveedorImportar[],
  actuales: Mapa | undefined,
  opciones?: OpcionesDiff<(typeof CAMPOS_PROVEEDOR)[number]>,
): ResultadoDiff<ProveedorImportar> {
  const campos = camposElegidos(CAMPOS_PROVEEDOR, opciones);
  return comparar(nuevos, actuales, opciones as OpcionesDiff, {
    campoClave: 'ruc',
    nombreClave: 'ruc',
    campos,
    nombreDe: (a) => (typeof a.nombre === 'string' ? a.nombre : undefined),
  });
}

// ---------------------------------------------------------------- aplicar

/**
 * Filas listas para `importar_productos`: los nuevos completos y, de los que cambian, solo el
 * código y los campos que cambiaron (y fueron elegidos). Un campo sin cambio no se envía.
 */
export function payloadDeDiff(d: ResultadoDiff<ProductoImportar>): Partial<ProductoImportar>[] {
  const out: Partial<ProductoImportar>[] = d.nuevos.map(limpiarProducto);
  for (const c of d.cambian) {
    const fila: Record<string, unknown> = { codigo: c.clave };
    for (const x of c.campos) fila[x.campo] = x.despues;
    out.push(fila as Partial<ProductoImportar>);
  }
  return out;
}

/** Quita lo que es solo para la pantalla. */
export function limpiarProducto(p: ProductoImportar): ProductoImportar {
  const { motivo_costo: _m, precio_desactualizado: _d, ...resto } = p;
  void _m;
  void _d;
  return resto;
}
