/**
 * Importación desde Kohinor (reportes .xls "impresos" exportados a Excel).
 * Corre en el navegador: no usa APIs de Node.
 *
 * Flujo típico:
 *   1. `procesarArchivos(archivos)`  → lee, identifica por CONTENIDO, parsea y consolida.
 *   2. `compararProductos(consolidado.productos, actualesDelSistema, { preset: 'solo_stock' })`
 *      → qué es nuevo / cambia / igual / desaparece, con alertas para revisar.
 *   3. `payloadDeDiff(diff)` → filas a enviar; `lotesProductos(filas)` → tandas de ≤ 1.000
 *      para el RPC `importar_productos`. Igual con clientes, proveedores y compras.
 *
 * Piezas sueltas (para pruebas o pantallas intermedias):
 *   leerLibro(ArrayBuffer) → Matriz          identificarReporte(Matriz) → {tipo, razones}
 *   parsearReporte(Matriz[, tipo])           parsearArticulos / …Precios / …Costos / …Existencias /
 *                                            …Clientes / …Compras / …EstadoProveedores / …Facturas /
 *                                            …Movimientos / …Generico
 *   consolidar(Reporte[], opciones)          decidirCosto / clasificarLineas (reglas de costo)
 */
import { leerLibro } from './leer';
import { identificarReporte } from './leer';
import { parsearReporte } from './parsers';
import { consolidar, type Consolidado, type OpcionesConsolidar } from './consolidar';
import type { Aviso, Reporte, TipoReporte } from './tipos';

export * from './tipos';
export { leerLibro, identificarReporte, ETIQUETA_CODIGO } from './leer';
export {
  parsearReporte, parsearArticulos, parsearPrecios, parsearCostos, parsearExistencias, parsearClientes,
  parsearCompras, parsearEstadoProveedores, parsearFacturas, parsearMovimientos, parsearGenerico,
} from './parsers';
export { consolidar, consolidarClientes, margenBruto, costoNetoLinea, tipoIdentificacion } from './consolidar';
export type { Consolidado, OpcionesConsolidar, ResumenCostos } from './consolidar';
export { decidirCosto, clasificarLineas, RATIO_MIN, RATIO_MAX, FACTOR_ESTIMADO } from './costos';
export type { LineaCosto, EntradaCosto, EvaluacionLinea, DecisionCostoDetallada } from './costos';
export { categoriaDe, CATEGORIAS } from './categorias';
export {
  compararProductos, compararClientes, compararProveedores, payloadDeDiff, limpiarProducto,
  PRESETS, CAMPOS_PRODUCTO, CAMPOS_CLIENTE, CAMPOS_PROVEEDOR, TOLERANCIAS, UMBRALES,
} from './diferencias';
export type { ResultadoDiff, OpcionesDiff, AlertaDiff, CambioCampo, FilaCambia, CampoProducto } from './diferencias';
export { dividirEnLotes, lotesProductos, lotesClientes, lotesProveedores, lotesCompras, LOTE_MAX } from './lotes';

export interface ArchivoEntrada {
  nombre: string;
  datos: ArrayBuffer | Uint8Array;
}

export interface ArchivoProcesado {
  nombre: string;
  tipo: TipoReporte;
  razones: string[];
  /** Reporte tipado; `null` si el archivo no se importa (desconocido) o no se pudo leer. */
  reporte: Reporte | null;
  /** Avisos de lectura del reporte (filas omitidas, controles que no cuadran…). */
  avisos: Aviso[];
  error?: string;
}

/**
 * Lee, identifica (por contenido, no por nombre) y parsea cada archivo, y consolida lo que se
 * haya subido. Un archivo que falla no detiene a los demás: queda con `error`.
 */
export function procesarArchivos(
  archivos: ArchivoEntrada[],
  opciones: OpcionesConsolidar = {},
): { archivos: ArchivoProcesado[]; consolidado: Consolidado } {
  const procesados: ArchivoProcesado[] = archivos.map((a) => {
    try {
      const m = leerLibro(a.datos);
      const id = identificarReporte(m);
      const p = parsearReporte(m, id.tipo);
      return { nombre: a.nombre, tipo: id.tipo, razones: id.razones, reporte: p.reporte, avisos: p.reporte?.avisos ?? [], error: p.error };
    } catch (e) {
      return { nombre: a.nombre, tipo: 'desconocido' as const, razones: [], reporte: null, avisos: [], error: `No se pudo leer el archivo: ${(e as Error).message}` };
    }
  });
  const reportes = procesados.flatMap((p) => (p.reporte ? [p.reporte] : []));
  return { archivos: procesados, consolidado: consolidar(reportes, opciones) };
}
