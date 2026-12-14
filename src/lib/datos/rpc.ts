// Una función tipada por cada RPC de docs/ESPEC.md §4. Todas lanzan `ErrorNegocio`
// con el mensaje en español de la base. Después de una RPC que cambia stock,
// llame a `sincronizar()` (una sola consulta de delta).
import { supabase } from '../supabase';
import { aErrorNegocio } from './errores';
import type {
  AlertaCompra, ClienteGuardarPayload, ClienteGuardarResultado, CompraIngresarPayload,
  CompraIngresarResultado, ConfigGuardarPayload, ConteoAbrirResultado, ConteoAplicarResultado,
  CuentaAbonarResultado, CuentaAbrirResultado, CuentaAgregarResultado, CuentaCerrarResultado,
  Fecha, ImportacionAbrirResultado, ImportarProductoFila, ImportarResultado, MetodoPago,
  NcCrearPayload, NcCrearResultado, OfertaFijar, Ok, PagoVenta, Perfil, PrecioAplicar,
  ProductoGuardarPayload, ProductoGuardarResultado, ReporteCaja, ReporteIva, ReporteVentas,
  ResultadoN, VentaCrearPayload, VentaCrearResultado, FilaReporteMargen,
} from '../tipos';

export type { AlertaCompra };

/** Llama a una función de Postgres y devuelve su jsonb ya tipado. */
export async function llamar<T>(nombre: string, args: Record<string, unknown> = {}): Promise<T> {
  let res;
  try {
    res = await supabase.rpc(nombre, args);
  } catch (e) {
    throw aErrorNegocio(e);
  }
  if (res.error) throw aErrorNegocio(res.error);
  return res.data as T;
}

// ---------------------------------------------------------------- Perfil
/** Perfil del usuario actual o null (sin perfil). Si la función no existe, el llamador usa la tabla `perfiles`. */
export const miPerfil = () => llamar<Perfil | null>('mi_perfil');
export const reclamarPropietario = (nombre: string) =>
  llamar<unknown>('reclamar_propietario', { p_nombre: nombre });

// ---------------------------------------------------------------- Ventas
export const ventaCrear = (p: VentaCrearPayload) => llamar<VentaCrearResultado>('venta_crear', { p });
export const ventaAnular = (ventaId: number, motivo: string) =>
  llamar<Ok>('venta_anular', { p_venta_id: ventaId, p_motivo: motivo });
export const ncCrear = (p: NcCrearPayload) => llamar<NcCrearResultado>('nc_crear', { p });

// ---------------------------------------------------------------- Cuentas abiertas
export const cuentaAbrir = (clienteId: number, nota?: string | null) =>
  llamar<CuentaAbrirResultado>('cuenta_abrir', { p_cliente_id: clienteId, p_nota: nota ?? null });
export const cuentaAgregar = (cuentaId: number, productoId: number, cantidad: number, precioUnit: number) =>
  llamar<CuentaAgregarResultado>('cuenta_agregar', {
    p_cuenta_id: cuentaId, p_producto_id: productoId, p_cantidad: cantidad, p_precio_unit: precioUnit,
  });
export const cuentaQuitar = (itemId: number) => llamar<Ok>('cuenta_quitar', { p_item_id: itemId });
/** Propietario: anula un abono de una cuenta abierta (queda registrado con el motivo). */
export const abonoAnular = (abonoId: number, motivo: string) => llamar<Ok>('abono_anular', { p_abono_id: abonoId, p_motivo: motivo });
export const cuentaAbonar = (cuentaId: number, monto: number, metodo: MetodoPago) =>
  llamar<CuentaAbonarResultado>('cuenta_abonar', { p_cuenta_id: cuentaId, p_monto: monto, p_metodo: metodo });
/** `idem`: la misma clave en un reintento devuelve la venta ya creada (ver `nuevaClaveIdem`). */
export const cuentaCerrar = (cuentaId: number, pagos: PagoVenta[], idem?: string | null) =>
  llamar<CuentaCerrarResultado>('cuenta_cerrar', { p_cuenta_id: cuentaId, p_pagos: pagos, p_idem: idem ?? null });

// ---------------------------------------------------------------- Productos, precios y costos
export const productoGuardar = (p: ProductoGuardarPayload) =>
  llamar<ProductoGuardarResultado>('producto_guardar', { p });
export const stockAjustar = (productoId: number, nuevoStock: number, nota: string) =>
  llamar<Ok>('stock_ajustar', { p_producto_id: productoId, p_nuevo_stock: nuevoStock, p_nota: nota });
export const preciosAplicar = (lista: PrecioAplicar[]) => llamar<ResultadoN>('precios_aplicar', { p: lista });
export const ofertaFijar = (lista: OfertaFijar[]) => llamar<ResultadoN>('oferta_fijar', { p: lista });
export const costoGuardar = (productoId: number, costo: number, confiable: boolean) =>
  llamar<Ok>('costo_guardar', { p_producto_id: productoId, p_costo: costo, p_confiable: confiable });

// ---------------------------------------------------------------- Compras
export const compraIngresar = (p: CompraIngresarPayload) =>
  llamar<CompraIngresarResultado>('compra_ingresar', { p });

// ---------------------------------------------------------------- Toma de inventario
export const conteoAbrir = (nombre: string, ciego = true, alcance: { cat?: string; ub?: string } | null = null) =>
  llamar<ConteoAbrirResultado>('conteo_abrir', { p_nombre: nombre, p_ciego: ciego, p_alcance: alcance });
export const conteoRegistrar = (conteoId: number, productoId: number, contado: number) =>
  llamar<Ok>('conteo_registrar', { p_conteo_id: conteoId, p_producto_id: productoId, p_contado: contado });
export const conteoAplicar = (conteoId: number) =>
  llamar<ConteoAplicarResultado>('conteo_aplicar', { p_conteo_id: conteoId });
export const conteoDescartar = (conteoId: number) => llamar<Ok>('conteo_descartar', { p_conteo_id: conteoId });

// ---------------------------------------------------------------- Importación (propietario)
export const importacionAbrir = (tipo: string, archivo: string) =>
  llamar<ImportacionAbrirResultado>('importacion_abrir', { p_tipo: tipo, p_archivo: archivo });
/** Máximo 1.000 filas por llamada. */
export const importarProductos = (importacionId: number, filas: ImportarProductoFila[]) =>
  llamar<ImportarResultado>('importar_productos', { p_importacion_id: importacionId, p: filas });
export const importarClientes = (importacionId: number, filas: Record<string, unknown>[]) =>
  llamar<ImportarResultado>('importar_clientes', { p_importacion_id: importacionId, p: filas });
export const importarProveedores = (importacionId: number, filas: Record<string, unknown>[]) =>
  llamar<ImportarResultado>('importar_proveedores', { p_importacion_id: importacionId, p: filas });
/** Origen 'kohinor'; sin efecto en stock ni costos. */
export const importarComprasHistorial = (importacionId: number, filas: Record<string, unknown>[]) =>
  llamar<unknown>('importar_compras_historial', { p_importacion_id: importacionId, p: filas });
export const importacionCerrar = (importacionId: number, resumen: Record<string, unknown>) =>
  llamar<Ok>('importacion_cerrar', { p_importacion_id: importacionId, p_resumen: resumen });

// ---------------------------------------------------------------- Reportes y configuración
export const reporteVentas = (desde: Fecha, hasta: Fecha) =>
  llamar<ReporteVentas>('reporte_ventas', { p_desde: desde, p_hasta: hasta });
export const reporteCaja = (fecha: Fecha) => llamar<ReporteCaja>('reporte_caja', { p_fecha: fecha });
/** Margen por producto (propietario y contadora). */
export const reporteMargen = (desde: Fecha, hasta: Fecha) =>
  llamar<FilaReporteMargen[]>('reporte_margen', { p_desde: desde, p_hasta: hasta });
export const reporteIva = (anio: number, mes: number) =>
  llamar<ReporteIva>('reporte_iva', { p_anio: anio, p_mes: mes });
export const configGuardar = (p: ConfigGuardarPayload) => llamar<unknown>('config_guardar', { p });

// ---------------------------------------------------------------- Clientes
export const clienteGuardar = (p: ClienteGuardarPayload) =>
  llamar<ClienteGuardarResultado>('cliente_guardar', { p });
