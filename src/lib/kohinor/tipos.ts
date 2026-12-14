/**
 * Tipos compartidos de la librería de importación de Kohinor.
 * No usa APIs de Node: corre igual en el navegador.
 */

/** Una celda ya normalizada: texto, número o vacío ('' ). */
export type Celda = string | number;
/** Hoja completa como matriz de filas (índice de fila 0 = primera fila de Excel). */
export type Matriz = Celda[][];

export type TipoReporte =
  | 'articulos'
  | 'precios'
  | 'costos'
  | 'existencias'
  | 'clientes'
  | 'compras'
  | 'proveedores_saldo'
  | 'facturas'
  | 'movimientos'
  | 'generico'
  | 'desconocido';

export interface Identificacion {
  tipo: TipoReporte;
  /** Por qué se decidió ese tipo (para mostrarlo al usuario / depurar). */
  razones: string[];
  /** Título impreso del reporte, si se encontró (ej. "PRECIOS ARTICULOS"). */
  titulo?: string;
}

export type TipoAviso =
  | 'omitida' // fila descartada
  | 'corregido' // dato corregido o normalizado
  | 'control' // diferencia contra el total impreso en el reporte
  | 'dato' // dato dudoso que el dueño debe revisar
  | 'info';

export interface Aviso {
  tipo: TipoAviso;
  /** Número de fila de Excel (1 = primera), si aplica. */
  fila?: number;
  /** Código / identificación afectada, si aplica. */
  clave?: string;
  mensaje: string;
}

/** Control cruzado: lo que el propio reporte dice (fila TOTAL) contra lo que sumamos. */
export interface Control {
  nombre: string;
  declarado: number;
  calculado: number;
  ok: boolean;
}

export interface Resultado<T> {
  filas: T[];
  avisos: Aviso[];
  controles: Control[];
  /** Cantidad de encabezados de página repetidos / filas de total saltadas (informativo). */
  saltadas: { encabezados: number; totales: number; otras: number };
}

// ---------------------------------------------------------------- filas por reporte

export interface ArticuloFila {
  fila: number;
  codigo: string;
  nombre: string;
  clase: string;
  familia_cod: string;
  familia: string;
  marca: string;
  modelo: string;
  unidad: string;
  /** Solo si el reporte trae columna Observaciones / Aplicación. */
  aplicacion?: string;
}

export interface PrecioFila {
  fila: number;
  codigo: string;
  nombre: string;
  stock: number;
  precio1: number;
  precio2: number;
  precio3: number;
  precio4: number;
}

export interface CostoFila {
  fila: number;
  codigo: string;
  nombre: string;
  stock: number;
  costo_promedio: number;
  costo_total: number;
}

export interface ExistenciaFila {
  fila: number;
  codigo: string;
  nombre: string;
  /** Texto crudo de "alterno" (puede ser igual al código). */
  alterno: string;
  stock: number;
}

export interface ClienteFila {
  fila: number;
  /** Identificación tal como viene (puede ser inválida). */
  identificacion: string;
  nombre: string;
  telefono: string;
  direccion: string;
  email: string;
  grupo: string;
}

export interface CompraLineaFila {
  fila: number;
  codigo: string;
  descripcion: string;
  unidad: string;
  cantidad: number;
  precio_unit: number;
  descuento: number;
  total: number;
  iva_pct: number;
}

export interface CompraFila {
  fila: number;
  numero: string;
  fecha: string; // ISO yyyy-mm-dd
  factura: string;
  proveedor_id: string;
  proveedor: string;
  neto: number;
  descuento: number;
  iva: number;
  total: number;
  lineas: CompraLineaFila[];
}

export interface ProveedorDocumento {
  numero: string;
  tipo: string;
  comprobante: string;
  emision: string;
  vence: string;
  factura: string;
  concepto: string;
  debito: number;
  credito: number;
  saldo: number;
}

export interface ProveedorSaldoFila {
  fila: number;
  id: string;
  nombre: string;
  saldo_anterior: number;
  debitos: number;
  creditos: number;
  /** Negativo = le debemos al proveedor (así lo imprime Kohinor). */
  saldo_actual: number;
  documentos: ProveedorDocumento[];
}

export interface FacturaFila {
  fila: number;
  numero: string;
  fecha: string;
  cliente_id: string;
  cliente: string;
  neto: number;
  base0: number;
  base_iva: number;
  descuento: number;
  iva: number;
  total: number;
}

export interface MovimientoFila {
  fila: number;
  fecha: string;
  tipo: string;
  numero: string;
  /** 'PVE' = punto de venta (facturado), 'EGR' = egreso interno. */
  origen: string;
  codigo: string;
  nombre: string;
  vendedor: string;
  cliente_id: string;
  unidad: string;
  cantidad: number;
  costo_total: number;
  venta_total: number;
}

/** Hoja libre: una columna de código y columnas con nombre. */
export interface GenericoFila {
  fila: number;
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
}

export interface GenericoResultado extends Resultado<GenericoFila> {
  /** Columnas del archivo reconocidas → campo. */
  columnas: Record<string, string>;
  /** Columnas del archivo que no se supo usar. */
  ignoradas: string[];
}

/** Reporte ya leído y tipado (entrada de `consolidar`). */
export type Reporte =
  | ({ tipo: 'articulos' } & Resultado<ArticuloFila>)
  | ({ tipo: 'precios' } & Resultado<PrecioFila>)
  | ({ tipo: 'costos' } & Resultado<CostoFila>)
  | ({ tipo: 'existencias' } & Resultado<ExistenciaFila>)
  | ({ tipo: 'clientes' } & Resultado<ClienteFila>)
  | ({ tipo: 'compras' } & Resultado<CompraFila>)
  | ({ tipo: 'proveedores_saldo' } & Resultado<ProveedorSaldoFila>)
  | ({ tipo: 'facturas' } & Resultado<FacturaFila>)
  | ({ tipo: 'movimientos' } & Resultado<MovimientoFila>)
  | ({ tipo: 'generico' } & GenericoResultado);

// ---------------------------------------------------------------- formas destino (RPC)

export type FuenteCosto = 'compra' | 'kohinor' | 'estimado' | 'manual';

/** Forma de `importar_productos`. Un campo `undefined` = "no tocar" (no se envía). */
export interface ProductoImportar {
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
  ultima_venta?: string;
  // ---- solo para la pantalla (no se envía a la base, ver `aPayloadProductos`)
  motivo_costo?: string;
  /** Precio de lista que parece desactualizado (el costo real lo supera). */
  precio_desactualizado?: boolean;
}

export interface ClienteImportar {
  identificacion: string;
  tipo_id: 'cedula' | 'ruc' | 'pasaporte';
  nombre: string;
  telefono?: string;
  email?: string;
  direccion?: string;
}

export interface ProveedorImportar {
  /** RUC o, si Kohinor solo guardó un código interno, ese código tal cual. */
  ruc: string;
  nombre: string;
  telefono?: string;
  email?: string;
  /** Saldo del estado de cuenta (negativo = se le debe). Solo informativo. */
  saldo_kohinor?: number;
  /** true si `ruc` parece un RUC/cédula real (10 o 13 dígitos). */
  ruc_valido: boolean;
}

export interface CompraItemImportar {
  /** Código del artículo en el negocio (Kohinor lo guarda así en sus compras); la base liga la línea por él. */
  codigo: string;
  descripcion: string;
  cantidad: number;
  costo_unit: number;
  iva_pct: number;
  total: number;
  atipico: boolean;
  /** Por qué es atípico (se muestra en pantalla y se guarda con la línea). */
  motivo_atipico?: string;
}

export interface CompraImportar {
  proveedor: { ruc: string; nombre: string };
  numero_factura: string;
  /** Número interno de Kohinor (001101-06005841). */
  numero_kohinor: string;
  fecha: string;
  subtotal: number;
  descuento: number;
  iva: number;
  total: number;
  items: CompraItemImportar[];
}

export interface DecisionCosto {
  costo_ultimo?: number;
  costo_promedio?: number;
  costo_confiable: boolean;
  costo_fuente?: FuenteCosto;
  motivo_costo: string;
  precio_desactualizado: boolean;
  /** Fecha ISO de la última compra no atípica, si existe. */
  ultima_compra?: string;
  ultimo_proveedor?: string;
}
