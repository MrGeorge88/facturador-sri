// Tipos de filas y de cargas JSON. Reflejan docs/ESPEC.md (secciones 2, 3 y 4).
// Si algo no coincide con la base, gana la especificación.

export type Rol = 'propietario' | 'cajero' | 'contadora';
export type MetodoPago = 'efectivo' | 'transferencia' | 'tarjeta' | 'credito';
export type TipoId = 'cedula' | 'ruc' | 'pasaporte';
export type EstadoVenta = 'emitida' | 'anulada';
export type EstadoSri = 'pendiente' | 'enviada' | 'autorizada' | 'rechazada' | 'no_aplica';
export type EstadoCuenta = 'abierta' | 'cerrada' | 'anulada';
export type TipoMovimiento =
  | 'venta' | 'cuenta' | 'devolucion' | 'compra' | 'ajuste' | 'conteo' | 'carga' | 'anulacion';
export type FuenteCosto = 'compra' | 'kohinor' | 'estimado' | 'manual';
export type OrigenCompra = 'manual' | 'xml' | 'sri' | 'kohinor';
export type EstadoConteo = 'abierto' | 'aplicado' | 'descartado';

/** Timestamp ISO devuelto por PostgREST (timestamptz). */
export type Marca = string;
/** Fecha 'YYYY-MM-DD'. */
export type Fecha = string;

// ---------------------------------------------------------------- Filas

export interface Perfil {
  id: string;
  nombre: string;
  rol: Rol;
  activo: boolean;
  creado_en?: Marca;
}

export interface Config {
  id: number;
  razon_social: string | null;
  nombre_comercial: string | null;
  ruc: string | null;
  direccion: string | null;
  telefono: string | null;
  email: string | null;
  establecimiento: string;
  punto_emision: string;
  secuencial_factura: number;
  secuencial_nc: number;
  iva_pct: number;
  margenes: number[];
  margen_defecto: number;
  /** % máximo bajo el precio de lista que puede dar un cajero. */
  descuento_max_cajero: number;
  permitir_stock_negativo: boolean;
  /** 1 pruebas, 2 producción. */
  ambiente_sri: 1 | 2;
  obligado_contabilidad: boolean;
  leyenda_regimen: string | null;
  ruc_proveedor_sistema: string | null;
  /** El cajero puede vender a crédito (por defecto no: para fiar está la cuenta abierta). */
  cajero_puede_fiar: boolean;
  /** Horas sin uso tras las que la app cierra la sesión sola (equipo compartido). */
  sesion_horas: number;
}

export interface Producto {
  id: number;
  codigo: string;
  nombre: string;
  alterno: string | null;
  aplicacion: string | null;
  categoria: string | null;
  unidad: string;
  ubicacion: string | null;
  /** Precio de lista SIN IVA (4 decimales). */
  precio: number;
  /** Precio de liquidación SIN IVA; null = sin oferta. */
  precio_oferta: number | null;
  iva_pct: number;
  stock: number;
  stock_min: number | null;
  ultima_venta: Fecha | null;
  vendido_anio: number | null;
  activo: boolean;
  creado_en?: Marca;
  updated_at: Marca;
}

/** Solo lo reciben propietario y contadora. */
export interface ProductoCosto {
  producto_id: number;
  costo_ultimo: number | null;
  costo_promedio: number | null;
  /** false = estimado o atípico: no usar para fijar precio sin confirmar. */
  confiable: boolean;
  fuente: FuenteCosto | null;
  ultima_compra: Fecha | null;
  ultimo_proveedor: string | null;
  updated_at: Marca;
}

export interface Cliente {
  id: number;
  identificacion: string;
  tipo_id: TipoId | null;
  nombre: string;
  telefono: string | null;
  email: string | null;
  direccion: string | null;
  activo: boolean;
  updated_at: Marca;
}

export interface Proveedor {
  id: number;
  ruc: string | null;
  nombre: string;
  telefono: string | null;
  email: string | null;
  updated_at: Marca;
}

export interface PagoVenta {
  metodo: MetodoPago;
  monto: number;
}

export interface Venta {
  id: number;
  numero: string;
  fecha: Marca;
  usuario_id: string | null;
  cliente_id: number | null;
  cliente_identificacion: string | null;
  cliente_nombre: string | null;
  cliente_email: string | null;
  cliente_direccion: string | null;
  subtotal_iva: number;
  subtotal_0: number;
  descuento: number;
  iva: number;
  total: number;
  pagos: PagoVenta[] | null;
  cuenta_id: number | null;
  estado: EstadoVenta;
  anulada_en: Marca | null;
  anulada_por: string | null;
  anulada_motivo: string | null;
  sri_estado: EstadoSri;
  clave_acceso: string | null;
  sri_mensaje: string | null;
  sri_autorizada_en: Marca | null;
  /** Ambiente de la clave de acceso: 1 pruebas (no vale como factura), 2 producción. */
  sri_ambiente?: 1 | 2 | null;
  /** El XML pudo llegar al SRI: no se anula sin "Consultar en el SRI". */
  sri_enviado?: boolean;
}

export interface VentaItem {
  id: number;
  venta_id: number;
  producto_id: number | null;
  codigo: string;
  descripcion: string;
  cantidad: number;
  precio_unit: number;
  descuento: number;
  iva_pct: number;
  /** Sin IVA, ya con descuento. */
  total: number;
}

export interface VentaItemCosto {
  venta_item_id: number;
  costo_unit: number | null;
}

/** Misma forma que Venta, con venta_id y motivo (sin pagos ni cuenta). */
export interface NotaCredito {
  id: number;
  numero: string;
  venta_id: number;
  fecha: Marca;
  usuario_id: string | null;
  motivo: string;
  cliente_id: number | null;
  cliente_identificacion: string | null;
  cliente_nombre: string | null;
  subtotal_iva: number;
  subtotal_0: number;
  iva: number;
  total: number;
  sri_estado: EstadoSri;
  clave_acceso: string | null;
  sri_mensaje: string | null;
  sri_autorizada_en: Marca | null;
  /** Ambiente de la clave de acceso: 1 pruebas (no vale como factura), 2 producción. */
  sri_ambiente?: 1 | 2 | null;
  /** El XML pudo llegar al SRI: no se anula sin "Consultar en el SRI". */
  sri_enviado?: boolean;
}

export interface NotaCreditoItem {
  id: number;
  nc_id: number;
  venta_item_id: number | null;
  producto_id: number | null;
  codigo: string;
  descripcion: string;
  cantidad: number;
  precio_unit: number;
  iva_pct: number;
  total: number;
  devuelve_stock: boolean;
}

export interface Cuenta {
  id: number;
  cliente_id: number;
  estado: EstadoCuenta;
  nota: string | null;
  abierta_en: Marca;
  abierta_por: string | null;
  cerrada_en: Marca | null;
  venta_id: number | null;
}

export interface CuentaItem {
  id: number;
  cuenta_id: number;
  producto_id: number | null;
  codigo: string;
  descripcion: string;
  cantidad: number;
  precio_unit: number;
  iva_pct: number;
  fecha: Marca;
  usuario_id: string | null;
  quitado: boolean;
  quitado_en: Marca | null;
}

export interface CuentaAbono {
  id: number;
  cuenta_id: number;
  monto: number;
  metodo: MetodoPago;
  fecha: Marca;
  usuario_id: string | null;
  /** Anulado por el propietario (queda el registro con su motivo; no cuenta como pago). */
  anulado?: boolean;
  anulado_motivo?: string | null;
}

/** Vista v_cuentas: cuenta + cliente + total (con IVA) + abonado + saldo + ítems + días abierta.
 *  Los nombres de columnas extra son una suposición razonable; ver docs/UI.md. */
export interface VistaCuenta {
  id: number;
  cliente_id: number;
  cliente_nombre?: string | null;
  cliente_identificacion?: string | null;
  estado: EstadoCuenta;
  nota: string | null;
  abierta_en: Marca;
  total: number;
  abonado: number;
  saldo: number;
  n_items: number;
  dias_abierta: number;
}

export interface Compra {
  id: number;
  proveedor_id: number | null;
  numero_factura: string | null;
  clave_acceso: string | null;
  fecha: Fecha;
  subtotal: number;
  iva: number;
  total: number;
  origen: OrigenCompra;
  usuario_id: string | null;
  creado_en: Marca;
}

export interface CompraItem {
  id: number;
  compra_id: number;
  producto_id: number | null;
  codigo_proveedor: string | null;
  descripcion: string;
  cantidad: number;
  costo_unit: number;
  iva_pct: number;
  total: number;
  atipico: boolean;
}

/** Vista v_producto_compras. */
export interface VistaProductoCompra {
  producto_id: number;
  fecha: Fecha;
  proveedor: string | null;
  cantidad: number;
  costo: number;
  atipico: boolean;
}

export interface Movimiento {
  id: number;
  producto_id: number;
  fecha: Marca;
  tipo: TipoMovimiento;
  /** Con signo. */
  cantidad: number;
  stock_despues: number;
  ref_tabla: string | null;
  ref_id: number | null;
  usuario_id: string | null;
  nota: string | null;
}

export interface Conteo {
  id: number;
  nombre: string;
  estado: EstadoConteo;
  /** A ciegas: el cajero no ve el stock del sistema (ni en pantalla ni por REST) mientras esté abierto. */
  ciego: boolean;
  /** Qué se espera contar: una categoría o una ubicación; null = lo que tiene stock. */
  alcance: { cat?: string; ub?: string } | null;
  /** Solo en la vista v_conteos. */
  n_items?: number;
  creado_por: string | null;
  creado_en: Marca;
  aplicado_en: Marca | null;
  aplicado_por: string | null;
}

export interface ConteoItem {
  conteo_id: number;
  producto_id: number;
  contado: number;
  /** Stock al momento de contar (vista v_conteo_items: null para el cajero en un conteo a ciegas abierto). */
  stock_sistema: number | null;
  contado_por: string | null;
  contado_en: Marca;
}

export interface Importacion {
  id: number;
  tipo: string;
  archivo: string | null;
  resumen: Record<string, unknown> | null;
  usuario_id: string | null;
  creado_en: Marca;
}

export interface ImportacionCambio {
  id: number;
  importacion_id: number;
  entidad: string;
  clave: string;
  campo: string;
  antes: string | null;
  despues: string | null;
}

// ------------------------------------------------------- Cargas y resultados de RPC

export interface ItemVentaPayload {
  producto_id: number;
  cantidad: number;
  /** Sin IVA. */
  precio_unit: number;
  descuento?: number;
}

export interface ClienteNuevoPayload {
  identificacion: string;
  nombre: string;
  telefono?: string;
  email?: string;
  direccion?: string;
}

export interface VentaCrearPayload {
  cliente_id?: number;
  cliente?: ClienteNuevoPayload;
  /** Obligatorio true si no hay cliente. */
  consumidor_final?: boolean;
  items: ItemVentaPayload[];
  pagos: PagoVenta[];
  /** Uso interno de cuenta_cerrar. */
  cuenta_id?: number;
  /** Clave de idempotencia (uuid) del intento de venta: el reintento con la misma clave devuelve la venta ya hecha. */
  idem?: string;
}
export interface VentaCrearResultado {
  venta_id: number;
  numero: string;
  total: number;
  /** Solo si el rol ve costos. */
  ganancia?: number;
  /** true si la base ya tenía una venta con esa clave (reintento): no se facturó otra. */
  repetida?: boolean;
}

export interface NcItemPayload {
  venta_item_id: number;
  cantidad: number;
  devuelve_stock: boolean;
}
export interface NcCrearPayload {
  venta_id: number;
  motivo: string;
  items: NcItemPayload[];
}
export interface NcCrearResultado {
  nc_id: number;
  numero: string;
}

export interface Ok {
  ok: boolean;
}

export interface CuentaAbrirResultado { cuenta_id: number }
export interface CuentaAgregarResultado { item_id: number }
export interface CuentaAbonarResultado { abono_id: number; saldo: number }
export interface CuentaCerrarResultado { venta_id: number; numero: string; total?: number; repetida?: boolean }

/**
 * Campos editables de `productos` (sin stock). Con `id` edita y solo cambia lo enviado
 * (la base mezcla con la fila existente); sin `id` crea (exige codigo y nombre).
 */
export interface ProductoGuardarPayload {
  id?: number;
  codigo?: string;
  nombre?: string;
  alterno?: string | null;
  aplicacion?: string | null;
  categoria?: string | null;
  unidad?: string;
  ubicacion?: string | null;
  precio?: number;
  precio_oferta?: number | null;
  iva_pct?: number;
  stock_min?: number | null;
  activo?: boolean;
}
export interface ProductoGuardarResultado { producto_id: number }

export interface PrecioAplicar { producto_id: number; precio: number }
export interface OfertaFijar { producto_id: number; precio_oferta: number | null }
export interface ResultadoN { n: number }

export interface CompraItemPayload {
  producto_id: number | null;
  codigo_proveedor?: string;
  descripcion: string;
  cantidad: number;
  costo_unit: number;
  iva_pct: number;
}
export interface CompraIngresarPayload {
  proveedor: { ruc: string; nombre: string };
  numero_factura: string;
  clave_acceso?: string;
  fecha: Fecha;
  origen: OrigenCompra;
  items: CompraItemPayload[];
}
export interface AlertaCompra {
  producto_id: number;
  codigo: string;
  costo_antes: number | null;
  costo_nuevo: number;
  /** null si el costo es atípico. */
  margen_ahora: number | null;
  precio_sugerido: number | null;
}
export interface CompraIngresarResultado {
  compra_id: number;
  alertas: AlertaCompra[];
}

export interface ConteoAbrirResultado { conteo_id: number }
export interface ConteoAplicarResultado { ajustados: number; sin_cambio: number }

export interface ImportacionAbrirResultado { importacion_id: number }
export interface ImportarProductoFila {
  codigo: string;
  nombre?: string;
  alterno?: string;
  aplicacion?: string;
  categoria?: string;
  unidad?: string;
  precio?: number;
  stock?: number;
  costo_ultimo?: number;
  costo_promedio?: number;
  costo_confiable?: boolean;
  costo_fuente?: FuenteCosto;
  vendido_anio?: number;
  ultima_venta?: Fecha;
}
export interface ImportarResultado {
  nuevos: number;
  cambiados: number;
  iguales: number;
}

export interface ReporteVentasDia {
  fecha: Fecha;
  n: number;
  subtotal: number;
  iva: number;
  total: number;
}
export interface ReporteVentas {
  dias: ReporteVentasDia[];
  por_metodo: { metodo: MetodoPago; monto: number }[];
  por_usuario: { usuario_id?: string; nombre?: string; n?: number; total?: number }[];
  anuladas: unknown;
  notas_credito: unknown;
  /** Solo si el rol ve costos. */
  ganancia?: number;
}
export interface ReporteCaja {
  ventas: unknown;
  abonos: unknown;
  por_metodo: { metodo: MetodoPago; monto: number }[];
  total: number;
}
export interface ReporteIva {
  ventas_15: number;
  ventas_0: number;
  iva_ventas: number;
  compras: number;
  iva_compras: number;
}

/** Suposición: campos de `clientes` editables; con `id` edita, sin `id` crea/actualiza por identificación. */
export interface ClienteGuardarPayload {
  id?: number;
  identificacion: string;
  tipo_id?: TipoId;
  nombre: string;
  telefono?: string | null;
  email?: string | null;
  direccion?: string | null;
  activo?: boolean;
}
export interface ClienteGuardarResultado { cliente_id: number }

export type ConfigGuardarPayload = Partial<Omit<Config, 'id' | 'secuencial_factura' | 'secuencial_nc'>>;

/** Fila de reporte_margen. Las líneas sin costo no entran a costo/ganancia/margen (van en venta_sin_costo). */
export interface FilaReporteMargen {
  producto_id: number;
  codigo: string;
  nombre: string;
  unidades: number;
  /** Venta sin IVA de todas las líneas (menos notas de crédito). */
  venta: number;
  venta_con_costo: number;
  venta_sin_costo: number;
  costo: number;
  /** null si ninguna línea del período tiene costo. */
  ganancia: number | null;
  /** % sobre venta_con_costo; null si no se puede calcular. */
  margen: number | null;
  lineas_sin_costo: number;
}
