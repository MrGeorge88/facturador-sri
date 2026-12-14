# Especificación — Facturador SRI (v1)

**Facturador SRI**: punto de venta, inventario, compras y facturación electrónica del SRI para
pequeños negocios en Ecuador (por ejemplo, un almacén de repuestos, una ferretería o una tienda).
Puede importar los datos de Kohinor para quien viene de ese sistema.
Este documento es el **contrato** entre la base de datos y la app. Si algo del código
no coincide con esto, gana este documento (o se corrige aquí primero).

## 0. Principios

- **Costo cero**: cabe en Supabase Free + Vercel Hobby. Pocas consultas, pocas funciones.
  (El plan Hobby de Vercel es solo para uso no comercial: ver `docs/PUESTA-EN-MARCHA.md`.)
- **La base manda**: toda regla de negocio (stock, secuenciales, totales, costos, permisos)
  vive en funciones SQL (`security definer`). El cliente nunca calcula un total "oficial"
  ni escribe directo en tablas de negocio.
- **Nada se borra**: ventas, compras y movimientos son inmutables; se corrigen con
  anulación, nota de crédito o ajuste, y queda quién y cuándo.
- **Catálogo en el dispositivo**: productos y clientes (pensado para miles de cada uno) se
  guardan en IndexedDB y se sincronizan por `updated_at`. Buscar no toca la red.
- **El cajero nunca recibe costos**: los costos viven en tablas aparte con RLS.
- Dinero: `numeric`. Precios y costos **sin IVA** con 4 decimales; totales a 2.
  PVP = `round(precio * (1 + iva_pct/100), 2)`.
- Zona horaria del negocio: `America/Guayaquil`.
- Idioma de UI y de identificadores: español. Usuarios no técnicos, también personas mayores:
  letra grande, botones grandes, alto contraste, fondo blanco, acento rojo `#C8102E`.

## 1. Stack y estructura

Next.js 14 (App Router) + TypeScript + Tailwind 3 + `@supabase/supabase-js` 2.

```
supabase/migrations/NNNN_*.sql   esquema, RLS y funciones (se aplican en orden)
dev/                             pila local sin Docker (Postgres 16 + PostgREST + auth simulado)
src/app/(app)/...                pantallas (todas "use client")
src/app/api/...                  rutas de servidor (solo SRI, usuarios)
src/components/ui/               kit de interfaz compartido
src/lib/supabase.ts              cliente de navegador
src/lib/datos/                   capa de datos: catálogo local, clientes, rpc tipadas
src/lib/tipos.ts                 tipos de filas y de cargas JSON (según este documento)
src/lib/sri/                     XML, clave de acceso, firma, envío, lectura de comprobantes
src/lib/kohinor/                 lectores de los reportes .xls de Kohinor + normalización
tests/db/                        pruebas de las funciones SQL (node:test + pg)
tests/unit/                      pruebas de librerías puras
tests/e2e/                       Playwright contra la pila local
```

## 2. Roles

| Rol | Puede | No puede |
|---|---|---|
| `propietario` | Todo | — |
| `cajero` | Vender, cuentas abiertas (abrir, agregar, abonar, cerrar), clientes, ver stock y precios, contar inventario | Ver costos o márgenes, cambiar precios, anular, notas de crédito, compras, ajustes de stock, aplicar conteos, usuarios, configuración, importar |
| `contadora` | Leer ventas, notas de crédito, compras, costos, reportes y exportar | Cualquier escritura |

`perfiles(id uuid pk → auth.users, nombre text, rol text, activo bool default true, creado_en)`.
Funciones auxiliares (esquema `public`, `stable`, `security definer`):
`mi_rol() → text` (null si no hay perfil o está inactivo), `es_propietario()`, `puede_vender()`
(propietario o cajero), `ve_costos()` (propietario o contadora).

`reclamar_propietario(p_nombre text)`: si no existe ningún perfil, crea el del usuario actual
como propietario. Si ya hay perfiles, error. Los demás usuarios los crea el propietario desde
`/api/usuarios` (service role).

## 3. Tablas

Todas con RLS activo. Salvo que se diga otra cosa: **lectura** para cualquier usuario con
perfil activo; **escritura directa prohibida** (solo por funciones).

```sql
config            -- una sola fila (id = 1). Lectura: todos. Cambios: config_guardar (propietario)
  id, razon_social, nombre_comercial, ruc, direccion, telefono, email,
  establecimiento text default '001', punto_emision text default '102',
  secuencial_factura bigint default 0, secuencial_nc bigint default 0,
  iva_pct numeric default 15, margenes int[] default '{30,35,40}', margen_defecto int default 35,
  descuento_max_cajero numeric default 0,        -- % máximo bajo el precio de lista
  permitir_stock_negativo bool default true,
  ambiente_sri smallint default 1,               -- 1 pruebas, 2 producción
  obligado_contabilidad bool default false, leyenda_regimen text, ruc_proveedor_sistema text

productos
  id bigint identity pk, codigo text unique not null, nombre text not null,
  alterno text,            -- códigos de proveedor / equivalencias en texto ("11674=PROVEEDOR")
  aplicacion text,         -- uso o vehículo compatible (en repuestos: "KIA PREGIO - BUSETAS", "UNIVERSAL")
  categoria text, unidad text default 'UND', ubicacion text,
  precio numeric(12,4) not null default 0,       -- lista, sin IVA
  precio_oferta numeric(12,4),                   -- liquidación; null = sin oferta
  iva_pct numeric default 15,
  stock numeric(12,2) not null default 0, stock_min numeric(12,2) default 0,
  ultima_venta date, vendido_anio numeric(12,2) default 0,   -- unidades en el año calendario en curso
  activo bool default true, creado_en, updated_at            -- updated_at por trigger; índice

producto_costos           -- Lectura SOLO ve_costos()
  producto_id pk → productos, costo_ultimo numeric(12,4), costo_promedio numeric(12,4),
  confiable bool default true,   -- false = estimado o atípico: no usar para fijar precio sin confirmar
  fuente text,                   -- 'compra' | 'kohinor' | 'estimado' | 'manual'
  ultima_compra date, ultimo_proveedor text, updated_at

clientes                  -- Escritura directa: NO. Usar cliente_guardar (propietario o cajero)
  id bigint identity pk, identificacion text unique not null, tipo_id text,  -- 'cedula'|'ruc'|'pasaporte'
  nombre text not null, telefono text, email text, direccion text, activo bool, updated_at

proveedores
  id bigint identity pk, ruc text unique, nombre text not null, telefono text, email text, updated_at

producto_equivalencias    -- para emparejar líneas de facturas de compra
  proveedor_id → proveedores, codigo_proveedor text, producto_id → productos, pk(proveedor_id, codigo_proveedor)

ventas                    -- Lectura: todos los roles activos
  id bigint identity pk, numero text unique not null,          -- p. ej. '001-001-000000001'
  fecha timestamptz default now(), usuario_id uuid,
  cliente_id → clientes (null = consumidor final),
  cliente_identificacion text, cliente_nombre text, cliente_email text, cliente_direccion text,  -- copia al facturar
  subtotal_iva numeric(12,2), subtotal_0 numeric(12,2), descuento numeric(12,2),
  iva numeric(12,2), total numeric(12,2),
  pagos jsonb,                                   -- [{metodo:'efectivo'|'transferencia'|'tarjeta'|'credito', monto}]
  cuenta_id → cuentas,                           -- si salió de cerrar una cuenta abierta
  estado text default 'emitida',                 -- 'emitida' | 'anulada'
  anulada_en, anulada_por, anulada_motivo,
  sri_estado text default 'pendiente',           -- 'pendiente'|'enviada'|'autorizada'|'rechazada'|'no_aplica'
  clave_acceso text, sri_mensaje text, sri_autorizada_en timestamptz

venta_items
  id bigint identity pk, venta_id, producto_id, codigo text, descripcion text,
  cantidad numeric(12,2), precio_unit numeric(12,4), descuento numeric(12,2) default 0,
  iva_pct numeric, total numeric(12,2)           -- sin IVA, ya con descuento

venta_item_costos         -- Lectura SOLO ve_costos()
  venta_item_id pk, costo_unit numeric(12,4)

venta_xml                 -- sin políticas: solo service role
  venta_id pk, xml_firmado text, xml_autorizado text

notas_credito / nc_items  -- misma forma que ventas/venta_items, con venta_id, motivo y devuelve_stock por línea

cuentas                   -- cuentas abiertas (clientes frecuentes, p. ej. talleres)
  id bigint identity pk, cliente_id not null, estado text default 'abierta',  -- 'abierta'|'cerrada'|'anulada'
  nota text, abierta_en, abierta_por, cerrada_en, venta_id
cuenta_items
  id, cuenta_id, producto_id, codigo, descripcion, cantidad, precio_unit, iva_pct, fecha, usuario_id,
  quitado bool default false, quitado_en
cuenta_abonos
  id, cuenta_id, monto numeric(12,2), metodo text, fecha, usuario_id

compras                   -- Lectura SOLO ve_costos()
  id, proveedor_id, numero_factura text, clave_acceso text unique, fecha date,
  subtotal, iva, total, origen text,             -- 'manual'|'xml'|'sri'|'kohinor'
  usuario_id, creado_en
compra_items              -- Lectura SOLO ve_costos()
  id, compra_id, producto_id (null si no se emparejó), codigo_proveedor, descripcion,
  cantidad, costo_unit numeric(12,4), iva_pct, total,
  atipico bool default false                     -- costo fuera de rango: no entra a promedios ni reportes

movimientos               -- kardex. Lectura: todos (no lleva costos)
  id bigint identity pk, producto_id, fecha timestamptz default now(),
  tipo text,     -- 'venta'|'cuenta'|'devolucion'|'compra'|'ajuste'|'conteo'|'carga'|'anulacion'
  cantidad numeric(12,2),                        -- con signo
  stock_despues numeric(12,2), ref_tabla text, ref_id bigint, usuario_id, nota

conteos
  id, nombre, estado text default 'abierto',     -- 'abierto'|'aplicado'|'descartado'
  creado_por, creado_en, aplicado_en, aplicado_por
conteo_items
  conteo_id, producto_id, contado numeric(12,2), stock_sistema numeric(12,2),  -- stock al momento de contar
  contado_por, contado_en, pk(conteo_id, producto_id)

importaciones             -- Lectura: propietario
  id, tipo, archivo, resumen jsonb, usuario_id, creado_en
importacion_cambios
  id, importacion_id, entidad text, clave text, campo text, antes text, despues text

sri_firma                 -- sin políticas: solo service role
  id = 1, p12_cifrado text, clave_cifrada text, titular text, vence date, subido_en
```

## 4. Funciones (RPC)

Todas `security definer`, `set search_path = public`, validan rol al entrar y lanzan
`raise exception` con mensaje **en español, apto para mostrar al usuario**.
Devuelven `jsonb`.

### Ventas
- `venta_crear(p jsonb) → {venta_id, numero, total, ganancia?}`
  ```
  p = { cliente_id?: number,                       // o
        cliente?: {identificacion, nombre, telefono?, email?, direccion?},  // lo crea o actualiza
        consumidor_final?: boolean,                 // obligatorio true si no hay cliente
        items: [{producto_id, cantidad, precio_unit, descuento?}],
        pagos: [{metodo, monto}],
        cuenta_id?: number }                        // uso interno de cuenta_cerrar
  ```
  Reglas: `puede_vender()`. Bloquea la fila de `config` y toma el siguiente secuencial.
  Recalcula todo en el servidor. Consumidor final solo si total ≤ 50 (límite del SRI);
  por encima exige cliente. Si el rol es cajero: `precio_unit` ≥ precio vigente
  (oferta si existe, si no lista) × (1 − descuento_max_cajero/100), si no, error
  "Precio por debajo de lo permitido". El propietario puede vender a cualquier precio.
  Stock: si `permitir_stock_negativo` es falso y no alcanza, error con el código del artículo.
  La suma de pagos debe igualar el total (tolerancia 0,01), salvo método `credito`.
  Efectos: descuenta stock, escribe `movimientos`, `venta_item_costos` (costo_ultimo o
  promedio si no hay), actualiza `ultima_venta` y `vendido_anio`. `ganancia` solo se
  devuelve a quien `ve_costos()`.
- `venta_anular(p_venta_id, p_motivo) → {ok}`: propietario. No permite anular una venta a
  consumidor final con `sri_estado = 'autorizada'` (el SRI no lo permite, ni con nota de
  crédito). Devuelve stock con movimientos `anulacion`.
- `nc_crear(p jsonb) → {nc_id, numero}`: propietario. `p = {venta_id, motivo,
  items:[{venta_item_id, cantidad, devuelve_stock}]}`. No aplica a consumidor final.
  No permite devolver más de lo vendido menos lo ya devuelto.
- `venta_marcar_sri(p_venta_id, p_estado, p_clave, p_mensaje)`: solo service role.

### Cuentas abiertas
- `cuenta_abrir(p_cliente_id, p_nota) → {cuenta_id}` (una abierta por cliente)
- `cuenta_agregar(p_cuenta_id, p_producto_id, p_cantidad, p_precio_unit) → {item_id}`:
  descuenta stock (movimiento `cuenta`). Misma regla de precio del cajero.
- `cuenta_quitar(p_item_id) → {ok}`: devuelve stock.
- `cuenta_abonar(p_cuenta_id, p_monto, p_metodo) → {abono_id, saldo}`
- `cuenta_cerrar(p_cuenta_id, p_pagos jsonb) → {venta_id, numero}`: crea la venta con los
  ítems vigentes **sin volver a mover stock**; los abonos cuentan como pagos.
- Vista `v_cuentas` : cuenta + cliente + total (con IVA) + abonado + saldo + n ítems + días abierta.

### Productos, precios y costos
- `producto_guardar(p jsonb) → {producto_id}`: propietario. Crea o edita datos y precio.
  No toca stock.
- `stock_ajustar(p_producto_id, p_nuevo_stock, p_nota) → {ok}`: propietario; movimiento `ajuste`.
- `precios_aplicar(p jsonb) → {n}`: propietario. `p = [{producto_id, precio}]`.
- `oferta_fijar(p jsonb) → {n}`: propietario. `p = [{producto_id, precio_oferta|null}]`.
- `costo_guardar(p_producto_id, p_costo, p_confiable) → {ok}`: propietario (fuente `manual`).

### Compras
- `compra_ingresar(p jsonb) → {compra_id, alertas:[{producto_id, codigo, costo_antes,
  costo_nuevo, margen_ahora, precio_sugerido}]}`: propietario.
  ```
  p = { proveedor:{ruc, nombre}, numero_factura, clave_acceso?, fecha, origen,
        items:[{producto_id|null, codigo_proveedor?, descripcion, cantidad, costo_unit, iva_pct}] }
  ```
  Rechaza una `clave_acceso` ya ingresada. Por cada línea emparejada: suma stock
  (movimiento `compra`), `costo_ultimo = costo_unit`,
  `costo_promedio = (max(stock,0)·prom + cant·costo) / (max(stock,0)+cant)`,
  `confiable = true`, `fuente = 'compra'`, y guarda la equivalencia código-proveedor.
  Marca `atipico` (y no toca costos) si el costo se aleja más de 3× del costo vigente
  confiable o supera el precio de lista; eso va en `alertas` con `margen_ahora = null`.
  `alertas` incluye las líneas cuyo margen con el precio vigente cae bajo `margen_defecto`;
  `precio_sugerido = costo / (1 − margen_defecto/100)`.
- `v_producto_compras`: historial por producto (fecha, proveedor, cantidad, costo, atípico).

### Toma de inventario
- `conteo_abrir(p_nombre) → {conteo_id}`: propietario.
- `conteo_registrar(p_conteo_id, p_producto_id, p_contado) → {ok}`: `puede_vender()`.
  Guarda `stock_sistema` = stock en ese instante. Volver a contar reemplaza.
- `conteo_aplicar(p_conteo_id) → {ajustados, sin_cambio}`: propietario. Por ítem:
  `delta = contado − stock_sistema`; `stock = stock + delta` (así no pisa ventas
  hechas después de contar). Movimiento `conteo`.
- `conteo_descartar(p_conteo_id)`.

### Importación (propietario)
- `importacion_abrir(p_tipo, p_archivo) → {importacion_id}`
- `importar_productos(p_importacion_id, p jsonb) → {nuevos, cambiados, iguales}`:
  `p = [{codigo, nombre?, alterno?, aplicacion?, categoria?, unidad?, precio?, stock?,
  costo_ultimo?, costo_promedio?, costo_confiable?, costo_fuente?, vendido_anio?, ultima_venta?}]`
  (máx. 1.000 por llamada). Empareja por `codigo`. Solo pisa los campos presentes.
  Registra cada cambio en `importacion_cambios`. Un cambio de stock escribe movimiento `carga`.
- `importar_clientes(p_importacion_id, p jsonb)`, `importar_proveedores(...)`: por identificación/RUC.
- `importar_compras_historial(p_importacion_id, p jsonb)`: origen `kohinor`, **sin efecto en stock ni costos**.
- `importacion_cerrar(p_importacion_id, p_resumen jsonb)`.

### Reportes
- `reporte_ventas(p_desde date, p_hasta date) → {dias:[{fecha, n, subtotal, iva, total}],
  por_metodo:[{metodo, monto}], por_usuario:[...], anuladas, notas_credito,
  ganancia?}` (`ganancia` solo si `ve_costos()`).
- `reporte_caja(p_fecha date) → {ventas, abonos, por_metodo, total}`: cierre del día.
- `reporte_iva(p_anio int, p_mes int) → {ventas_15, ventas_0, iva_ventas, compras, iva_compras}`: `ve_costos()`.
- `config_guardar(p jsonb)`: propietario.

## 5. Sincronización del catálogo

El cliente pide `productos?updated_at=gt.<última>&order=updated_at` (páginas de 1.000) y
guarda en IndexedDB. Igual con `clientes` y, si `ve_costos()`, con `producto_costos`.
Tras cada RPC que cambia stock, el cliente vuelve a pedir el delta (una consulta).
No se usa Realtime en v1.

## 6. Rutas de servidor (Node runtime)

Verifican el JWT del llamador y su rol con el cliente de servicio.
- `POST /api/usuarios` crear · `PATCH /api/usuarios` cambiar rol / activar / desactivar / nueva clave (propietario).
- `POST /api/sri/firma` subir .p12 + clave (se cifran con `SRI_FIRMA_SECRETO`, AES-256-GCM).
- `POST /api/sri/emitir {tipo:'factura'|'nc', id}`: arma XML, firma, envía a recepción,
  consulta autorización y guarda el resultado. Idempotente por clave de acceso.
- `POST /api/sri/consultar {claves:[...]}`: baja comprobantes recibidos del servicio público
  de autorización (para compras). Máx. 10 por llamada.

Variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`, `SRI_FIRMA_SECRETO`.

## 7. Reglas del SRI que el sistema respeta

- Factura a **consumidor final**: máximo USD 50 y **no se puede anular ni con nota de crédito**
  (pleno desde 01-01-2026). La caja pide confirmación explícita y sugiere poner la cédula.
- Con datos del cliente: anulación en el portal del SRI hasta el día 7 del mes siguiente;
  después, solo nota de crédito.
- Transmisión inmediata al SRI al emitir.
- `RUC Proveedor` en información adicional (Resolución NAC-DGERCGC26-00000027):
  valor de `config.ruc_proveedor_sistema`; si está vacío no se envía.
- Hasta tener la firma cargada, las ventas quedan con `sri_estado = 'pendiente'` y la
  app lo muestra en rojo: **no son facturas válidas todavía**.

## 8. Adiciones de la base

Lo que la base implementa además de (o precisando) §2–§4. Migraciones en
`supabase/migrations/0001…0009`. Errores: `raise exception` en español (llegan en
`error.message` de supabase-js).

### RPC nuevas
- `mi_perfil() → {id, nombre, rol, activo, email, hay_propietario}`: cualquier usuario con
  sesión. Sin perfil: `rol = null, activo = false` y `hay_propietario` dice si ya hay dueño
  (para ofrecer `reclamar_propietario`).
- `cliente_guardar(p jsonb) → {cliente_id}`: `puede_vender()`. `p = {id?, identificacion,
  tipo_id?, nombre, telefono?, email?, direccion?, activo?}`. Sin `id`, empareja por
  `identificacion` (crea o actualiza). `tipo_id` se infiere si falta (10 dígitos → cedula,
  13 → ruc, otro → pasaporte). Valida al crear o al cambiar la identificación: cédula
  (provincia 01–24 o 30, tercer dígito < 6, módulo 10); RUC 13 dígitos terminado en 001
  (persona natural: los 10 primeros son cédula válida; sociedad/pública: solo la forma);
  pasaporte libre (≥ 3). Rechaza `9999999999999`. Campos ausentes no se tocan; `activo`
  solo lo cambia el propietario. `venta_crear` con `cliente:{…}` usa la misma lógica.
- `reporte_margen(p_desde date, p_hasta date) → [{producto_id, codigo, nombre, unidades,
  venta, venta_con_costo, venta_sin_costo, costo, ganancia, margen, lineas_sin_costo}]`:
  `ve_costos()`. Ventas emitidas menos notas de crédito del rango. Las líneas **sin costo no
  entran** a `costo`, `ganancia` ni `margen` (igual que `reporte_ventas`): su venta va en
  `venta_sin_costo` y se cuentan en `lineas_sin_costo`. `ganancia = venta_con_costo − costo`
  (null si ninguna línea tiene costo); `margen` en % sobre `venta_con_costo` (null si 0).
  Ordenado por ganancia (las null al final). (0010)
- `nc_marcar_sri(p_nc_id, p_estado, p_clave, p_mensaje)`: como `venta_marcar_sri`, solo
  service role.

### Tablas / columnas nuevas
- `nc_xml(nc_id pk, xml_firmado, xml_autorizado)`: sin políticas (solo service role).
- `importaciones.cerrada_en timestamptz` (la pone `importacion_cerrar`; una importación
  cerrada no acepta más lotes).
- `config` se crea con su fila `id = 1` en la migración (valores por defecto); los datos
  del negocio se cargan con `config_guardar`.

### Precisiones de reglas
- **Totales**: línea = `round(cantidad × precio_unit − descuento, 2)` (`descuento` en
  dólares por línea). IVA = Σ por tarifa de `round(Σ bases × tarifa/100, 2)`.
  `ventas.descuento` = suma de descuentos de línea.
- **Piso del cajero**: se compara el total de la línea (ya con descuento) contra
  `round(cantidad × vigente × (1 − descuento_max_cajero/100), 2)`; así el descuento de
  línea no sirve para saltarse el piso. Mismo piso en `cuenta_agregar`.
- **Pagos**: métodos `efectivo|transferencia|tarjeta|credito`, montos > 0. Sin crédito, la
  suma debe igualar el total (±0,01). Con `credito`, su monto se **recalcula** como
  `total − otros pagos` (los otros no pueden superar el total) y exige cliente
  identificado: lo guardado en `ventas.pagos` siempre suma el total. Los pagos que vienen
  de abonos de una cuenta llevan `abono_id`.
- `venta_crear` rechaza `cuenta_id` (las cuentas se facturan con `cuenta_cerrar`) y
  rechaza enviar `consumidor_final: true` junto con un cliente. Rechaza artículos
  desactivados. Máximo 300 líneas.
- `venta_item_costos.costo_unit` = `costo_ultimo`, o `costo_promedio` si no hay; null si no
  hay ninguno (esas líneas no entran a `ganancia`).
- `vendido_anio`: si `ultima_venta` es de un año anterior, la venta arranca el contador
  desde 0. `venta_anular` lo descuenta si la venta es del mismo año.
- `venta_anular`: además de lo de §4, rechaza ventas con notas de crédito emitidas y, si
  la factura está `autorizada`, rechaza pasado el día 7 del mes siguiente a la emisión
  (§7: después solo nota de crédito). Una venta `pendiente` a consumidor final sí se
  puede anular (no llegó al SRI).
- `nc_crear`: el descuento de la línea se prorratea (`round(descuento × cant/vendida, 2)`;
  la última devolución lleva el resto). `devuelve_stock` por defecto `true`. Devuelve
  también `total`.
- **Cuentas**: `cuenta_quitar` — el propietario quita cualquier ítem; el cajero solo los
  que él agregó hoy. `cuenta_abonar` acepta efectivo/transferencia/tarjeta y no permite
  pasar el saldo. `cuenta_cerrar(p_cuenta_id, p_pagos)` acepta `p_pagos` vacío o null si
  los abonos cubren el total. `ultima_venta`/`vendido_anio` se actualizan al cerrar.
  `v_cuentas` columnas: `id, cliente_id, cliente_nombre, cliente_identificacion,
  cliente_telefono, estado, nota, abierta_en, abierta_por, cerrada_en, venta_id, n_items,
  subtotal, iva, total, abonado, saldo, dias_abierta`.
- **Compras** (`compra_ingresar`): `origen` ∈ `manual|xml|sri` (`kohinor` es solo para el
  historial). También rechaza la misma `numero_factura` del mismo proveedor. Si
  `producto_id` es null se intenta emparejar por la equivalencia
  (proveedor, `codigo_proveedor`). Costo de referencia para "atípico":
  `coalesce(costo_promedio, costo_ultimo)` si es confiable; atípico también si
  `costo > precio` (solo con precio > 0). Un atípico sí suma stock (llegó la mercadería),
  pero no toca costos. Si el costo previo no era confiable (o no había), el promedio
  arranca en el costo de la compra. Cada alerta trae además `atipico: bool`; en atípicos
  `margen_ahora` y `precio_sugerido` son null. El margen se mide contra el precio de lista
  (`precio`); con precio 0 va la alerta con `margen_ahora = null` y precio sugerido.
  Devuelve también `total`. Las líneas atípicas sí entran a `reporte_iva` (son compras
  reales); solo se excluyen de costos y márgenes.
- `v_producto_compras` columnas: `producto_id, compra_item_id, compra_id, fecha,
  numero_factura, origen, proveedor_id, proveedor, codigo_proveedor, cantidad,
  costo_unit, atipico`.
- `costo_guardar`: fija `costo_ultimo`; el promedio solo se reemplaza si no había uno
  confiable.
- `producto_guardar(p)`: con `id` edita solo las claves presentes (enviar
  `precio_oferta: null` quita la oferta); ignora `stock`, `vendido_anio`, `ultima_venta`.
- `config_guardar(p)`: solo claves presentes. Permite fijar `secuencial_factura` /
  `secuencial_nc` (para continuar la numeración de un sistema anterior) pero nunca por debajo del
  último número emitido en ese establecimiento/punto. Valida el RUC del negocio.
- `conteo_registrar`: `contado ≥ 0`; espera a una venta en curso del mismo artículo antes
  de leer `stock_sistema`. `conteo_descartar → {ok}`.
- `stock_ajustar` sin diferencia no escribe movimiento.
- `updated_at` usa `clock_timestamp()` y no cambia si la fila no cambió. **Sincronización**:
  por la visibilidad de transacciones concurrentes, el cliente pide
  `updated_at=gte.<última − 60 s>` (un pequeño solape) y fusiona por id (implementado en
  `src/lib/datos/solape.ts`).

### Importación
- "Campo presente" = clave con valor no nulo (texto no vacío). Null o ausente no pisa.
- `importar_productos`: ignora filas sin `codigo`; si un código se repite gana la última
  fila; un artículo nuevo sin `nombre` es error (se revierte el lote). Los nuevos toman el
  IVA de `config`. Cambios en `importacion_cambios(entidad 'producto', clave = codigo,
  campo, antes, despues)` con campos `nombre, alterno, aplicacion, categoria, unidad,
  precio, stock, vendido_anio, ultima_venta, costo_ultimo, costo_promedio,
  costo_confiable, costo_fuente`; un artículo nuevo deja una fila `campo = 'nuevo'`.
  `costo_fuente` por defecto `kohinor` cuando se crea el registro de costos.
- `importar_clientes(p_importacion_id, p) → {nuevos, cambiados, iguales, omitidos}`:
  `p = [{identificacion, nombre, tipo_id?, telefono?, email?, direccion?}]`. Tolerante:
  no valida dígito verificador (datos viejos), solo infiere el tipo; omite vacíos, sin
  nombre y `9999999999999`.
- `importar_proveedores(p_importacion_id, p) → {nuevos, cambiados, iguales, omitidos}`:
  `p = [{ruc, nombre, telefono?, email?}]`; omite filas sin RUC.
- `importar_compras_historial(p_importacion_id, p) → {compras, items, omitidas}`:
  `p = [{proveedor:{ruc, nombre}, numero_factura, clave_acceso?, fecha, subtotal?, iva?,
  total?, items:[{codigo? | producto_id?, codigo_proveedor?, descripcion, cantidad,
  costo_unit, iva_pct?}]}]` (máx. 1.000 facturas). `codigo` es NUESTRO código de
  artículo. Omite facturas ya registradas (clave o proveedor + número). Marca atípicas
  con la misma regla que las compras. Sin efecto en stock ni costos.
- `importacion_cerrar → {ok}`.

### Reportes
- `reporte_ventas`: cualquier perfil activo (ganancia solo `ve_costos()`); máximo 400 días.
  Agrega `desde, hasta, totales:{n, subtotal, iva, total}`. `anuladas` y
  `notas_credito` = `{n, total}`. `por_usuario = [{usuario_id, nombre, n, total}]`.
  `ganancia` descuenta las notas de crédito del rango.
- `reporte_caja(p_fecha)`: cualquier perfil activo. `ventas:{n,total}`,
  `abonos:{n,total}`, `credito` (vendido a crédito ese día), `anuladas:{n,total}`,
  `por_metodo:[{metodo, monto}]` = dinero que entró (pagos de ventas del día sin crédito
  ni la parte ya cobrada como abono, más abonos del día), `total` = suma de `por_metodo`.
- `reporte_iva(p_anio, p_mes)`: además `n_ventas, n_nc, nc_15, nc_0, iva_nc, n_compras,
  compras_15, compras_0`. `ventas_15` = base gravada (tarifa > 0).

### Seguridad (cómo quedó)
- RLS en todas las tablas; políticas solo `to authenticated`. `anon` sin privilegios.
  `authenticated` solo `SELECT` (filtrado por RLS); nada de insert/update/delete.
  `service_role` todo. `perfiles` también es legible por su dueño aunque esté inactivo.
- Funciones con prefijo `_` son internas (nadie las puede ejecutar por RPC). Las RPC:
  `execute` a `authenticated` (y `service_role`); `venta_marcar_sri`/`nc_marcar_sri`
  solo `service_role`. Todas `security definer` con `search_path = public, pg_temp`.
- Vistas con `security_invoker = true` (excepción: `v_conteo_items`, ver §9).
- Bloqueos: fila de `config` (numeración) → productos por id ascendente.

## 9. Cambios de la integración y de la revisión de seguridad (0010, 0011)

Todo lo de esta sección tiene prueba en `tests/db/integracion.test.mjs` y `tests/db/seguridad2.test.mjs`.

### Ventas: idempotencia (0010)
- `ventas.idem uuid unique`. `venta_crear(p)` acepta `p.idem` (uuid del intento de venta). Si ya
  existe una venta con esa clave devuelve **esa** venta (`{venta_id, numero, total, ganancia?,
  repetida: true}`) sin crear otra; el chequeo se hace con la fila de `config` bloqueada, así que
  reintentos simultáneos esperan y reciben la misma. Un texto que no es uuid: error.
- `cuenta_cerrar(p_cuenta_id, p_pagos, p_idem uuid default null)`: igual. La misma clave usada en
  otra cuenta: error.
- La caja genera la clave al empezar la venta y la conserva (también en el borrador) hasta
  «Nueva venta»; cerrar cuenta usa una clave por cuenta.

### Historial de compras de Kohinor (0010)
- `compra_items.codigo` (NUESTRO código, solo historial) y `compra_items.motivo_atipico`.
- `importar_compras_historial`: cada línea trae `codigo` y se liga a `productos.codigo`; respeta
  `atipico`, `total` y `motivo_atipico` de la carga (si `atipico` falta, aplica la regla de
  `compra_ingresar`). Una factura ya registrada se omite, pero sus líneas sin producto se ligan si
  ahora el código existe; devuelve además `ligadas`. Sin efecto en stock ni costos.
- `v_producto_compras` agrega `motivo_atipico` y `total`.

### Conteos (0010, 0011)
- `conteos.ciego boolean default true`, `conteos.alcance jsonb` (`{cat}` o `{ub}`; null = lo que
  tiene stock). `conteo_abrir(p_nombre, p_ciego default true, p_alcance default null)`.
- `authenticated` no tiene SELECT sobre `conteo_items.stock_sistema` (privilegio por columna).
  Se lee por `v_conteo_items` (única vista **sin** `security_invoker`: corre como su dueño y
  filtra por perfil activo), que devuelve `stock_sistema = null` al cajero mientras el conteo esté
  abierto y sea a ciegas. `v_conteos` = conteos + `n_items`.
- `conteo_aplicar` corre el `stock_sistema` del mismo artículo en los **otros** conteos abiertos
  por el delta aplicado: un artículo contado en dos conteos no se ajusta dos veces. (0011)
- Límite conocido: el cajero sigue recibiendo `productos.stock` en su catálogo local (lo necesita
  para vender); el conteo a ciegas oculta el número en pantalla y por REST en el conteo, no en el
  catálogo.

### Números (0011)
- Toda columna `numeric` de `public` tiene `CHECK (col between -1e12 and 1e12)` (rechaza NaN e
  ±Infinity, que `numeric` acepta y que pasaban `cantidad > 0`).
- Las RPC que reciben números los validan antes de tocar tablas (`_validar_numeros` para cargas
  jsonb, `_exigir_numero` para parámetros): NaN, Infinity, notación rara o magnitud > 1.000
  millones → «El valor … no es un número válido».

### Pagos y caja (0011)
- `venta_crear` y `cuenta_cerrar` **descartan** `abono_id` en los pagos que manda la pantalla;
  solo `cuenta_cerrar` agrega los abonos reales de la cuenta. `reporte_caja` descuenta un pago
  como "ya cobrado en abono" solo si ese abono existe, no está anulado y es de la cuenta de la venta.
- Crédito: `config.cajero_puede_fiar boolean default false`. Un cajero no puede usar el método
  `credito` (ni al vender ni al cerrar cuenta) salvo que el propietario lo active. No hay libro de
  cobros de ventas a crédito (límite conocido; para fiar a clientes frecuentes está la cuenta abierta).

### Cuentas (0011)
- `cuenta_abonos.anulado, anulado_en, anulado_por, anulado_motivo`. `abono_anular(p_abono_id,
  p_motivo) → {ok}`: propietario, solo en cuentas abiertas; el abono queda registrado pero no
  cuenta (ni en saldo, ni como pago al cerrar, ni en caja).
- `cuenta_quitar` rechaza quitar un ítem si lo abonado quedaría por encima del total.

### SRI (0011)
- `ventas.sri_ambiente` / `notas_credito.sri_ambiente` (1 pruebas, 2 producción; sale del dígito
  24 de la clave) y `sri_enviado` (el XML pudo llegar al SRI). `venta_marcar_sri` / `nc_marcar_sri`
  aceptan `p_enviado` (default null = no cambia).
- Una autorización de **pruebas** no es una factura válida: la app la muestra en rojo («Solo
  PRUEBAS: no válida»); `/api/sri/emitir` la vuelve a emitir con clave de producción si el sistema
  ya está en producción. Mientras `config.ambiente_sri = 1` todas las pantallas muestran el aviso
  fijo «MODO PRUEBAS: estas facturas no son válidas».
- `venta_anular` rechaza `enviada` y `pendiente` con `sri_enviado` (pudo llegar al SRI): primero
  «Consultar en el SRI» (`/api/sri/emitir {tipo, id, solo_consultar: true}`), que deja
  `autorizada`, `enviada`, `rechazada` o, si el SRI no la tiene, `sri_enviado = false`. El bloqueo
  de consumidor final y el plazo del día 7 aplican solo a autorizaciones de producción.
- `nc_crear` exige que la factura esté autorizada **en el ambiente actual**; lo que no llegó al
  SRI se anula.
- NO AUTORIZADO es definitivo: `sri_mensaje` empieza con «NO AUTORIZADA por el SRI…» y la ruta no
  la reenvía (anular y volver a vender). DEVUELTA sí se reenvía (no existe en el SRI).

### Clientes (0011)
- En un cliente existente, quien no es propietario solo **completa** teléfono, correo o dirección
  vacíos. Con `id` explícito, cambiar identificación, tipo o nombre es error; emparejado por
  identificación (la caja, `venta_crear` con `cliente:{…}`) lo distinto simplemente no se toca.

### Propietario y perfiles (0011)
- `config.propietario_email` (lo fija `supabase/instalar.sql`; `config_guardar` no lo cambia).
  `reclamar_propietario` solo funciona si no hay perfiles **y** el correo del usuario es ese.
  `mi_perfil()` agrega `puede_reclamar`.
- Trigger: siempre debe quedar un propietario activo (también ante cambios simultáneos).
- `alter default privileges in schema public revoke all … from anon, authenticated`.

### Sesión (app)
- `config.sesion_horas int default 10` (1–72): sin uso durante ese tiempo la app cierra la sesión
  sola y borra los datos locales (catálogo, clientes, costos, colas de conteo). Las colas de conteo
  se guardan por usuario.
