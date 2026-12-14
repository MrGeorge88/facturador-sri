# Importar datos (desde Kohinor o desde una hoja de Excel)

Guía para quien ayuda al dueño a cargar sus productos, clientes, proveedores y compras en Facturador SRI.
Hay dos caminos, en la misma pantalla (**Ajustes → Importar datos**):

- **«Importar desde Kohinor (si vienes de ese sistema)»**: el dueño sube en el navegador los reportes
  de Excel que exporta Kohinor; Facturador SRI los reconoce, corrige los problemas conocidos de los datos
  y los carga (secciones 1 a 5 y 7).
- **Hoja libre**: cualquier hoja de Excel con una columna de código y columnas con nombre
  (sección 6). Sirve si el negocio viene de otro sistema o lleva su inventario en Excel.

En los dos casos el sistema muestra **qué va a cambiar** y recién entonces aplica. Nada se aplica
sin que el dueño revise la pantalla de diferencias.

Hay dos momentos: la **carga inicial** (para dejar el sistema listo) y el **día del cambio** (un
archivo fresco, para no perder lo vendido entre una y otra).

---

## 1. Qué reportes exportar

Kohinor guarda cada reporte como un archivo `.xls` con un nombre al azar
(por ejemplo `7dd48292-articulos.xls`). **El nombre no importa**: el sistema reconoce cada reporte por lo que
trae adentro (el título impreso y los nombres de las columnas). No hay que renombrar, abrir en Excel
ni guardar de nuevo: se suben tal como salen de Kohinor.

Los nombres de menú de Kohinor no se pueden deducir de los archivos; lo que sí identifica a cada
reporte es el **título impreso en la primera hoja**. Busquen en Kohinor el reporte con ese título.

| Título impreso del reporte | Rango / parámetro | Qué alimenta en el sistema nuevo |
|---|---|---|
| **ARTICULOS** | todos | Catálogo: código, nombre, unidad, familia (→ categoría). Cuando Kohinor lo exporte con **Observaciones**, llena `aplicación` (vehículos compatibles). |
| **PRECIOS ARTICULOS** | todos | Precio de lista (PRECIO 01, sin IVA) y existencia. |
| **COSTOS DE ARTICULOS** | todos | Costo promedio de Kohinor (se valida, ver sección 4). |
| **RESUMEN DE EXISTENCIAS** | `HASTA:` el día del corte | Stock por producto y el código **alterno** (equivalencias de proveedor). |
| **LISTA DE CLIENTES** | todos | Clientes (cédula/RUC/pasaporte, nombre, teléfono, correo, dirección). |
| **LISTA DE FACTURAS DE COMPRAS** | 1 de enero del año en curso hasta el día del corte | Historial de compras y **último costo** de cada producto. |
| **ESTADO DE CUENTA** (proveedores) | 1 de enero del año en curso hasta el día del corte | Proveedores y su saldo (lo que se les debe). |
| **MOVIMIENTOS DE ARTICULOS** | 1 de enero del año en curso hasta el día del corte | Unidades vendidas en el año y fecha de la última venta (solo ventas facturadas, origen `PVE`). |
| **LISTA DE FACTURAS** (de venta) | 1 de enero del año en curso hasta el día del corte | Solo control: se compara con el total de ventas. No crea nada. |

Los demás reportes que Kohinor ofrece (**KARDEX**, **GANANCIAS BRUTAS**, **LISTA DE INGRESOS**,
**LISTA DE MOVIMIENTOS**) el sistema los reconoce y los **ignora** a propósito: el de ganancias se
calcula con el costo promedio guardado, que puede venir distorsionado (ver sección 4), y los otros
ya están representados arriba. Si suben uno, el sistema avisa "reporte reconocido pero no se importa".

Además se acepta **cualquier hoja de Excel con una columna `Código`** y otras columnas con nombre
(ver sección 6): sirve para subir, por ejemplo, solo `Código` + `Observaciones`.

## 2. Carga inicial

Subir los 9 reportes de la tabla (todos menos LISTA DE FACTURAS, que es opcional) en cualquier orden,
de una vez. El sistema los junta y los deja listos. Como el sistema nuevo está vacío, todo aparece
como "nuevo".

## 3. Lista del día del cambio

1. **Cerrar el día en Kohinor**: que no quede ninguna venta, compra ni ajuste pendiente. Anotar el
   último número de factura de Kohinor (solo hace falta si Facturador SRI va a seguir con el mismo
   punto de emisión; ver `docs/PUESTA-EN-MARCHA.md` §7).
2. **Exportar estos 8 reportes**, con fecha final = hoy, y guardar la carpeta del día:
   1. RESUMEN DE EXISTENCIAS (`HASTA:` hoy) — **obligatorio**: es el stock real.
   2. LISTA DE FACTURAS DE COMPRAS (1 de enero del año en curso–hoy).
   3. COSTOS DE ARTICULOS.
   4. PRECIOS ARTICULOS — solo si no corrigieron precios en el sistema nuevo; si ya los corrigieron,
      **no lo suban** o apliquen "todo menos precios".
   5. LISTA DE CLIENTES.
   6. ESTADO DE CUENTA (proveedores).
   7. MOVIMIENTOS DE ARTICULOS (1 de enero del año en curso–hoy).
   8. LISTA DE FACTURAS (control).
3. **Subir** los archivos en la pantalla de importación (todos juntos).
4. **Revisar las diferencias** (sección 5). Elegir qué aplicar: lo habitual es **"Solo stock"**
   (si los precios ya están corregidos) o **"Todo menos precios"**.
5. **Aplicar.** El sistema envía los datos en tandas de hasta 1.000 filas. Cada cambio queda
   registrado (quién, cuándo, valor antes y después); un cambio de stock queda como movimiento
   `carga` en el kardex.
6. **Desde ese momento se vende solo en Facturador SRI.** Kohinor queda de consulta; si se vuelve a
   vender allí, el stock del sistema nuevo deja de ser el real.

> Si en el paso 5 algo no cuadra: no se borra nada (los datos del sistema nuevo no se eliminan nunca).
> Se corrige con un ajuste de inventario o repitiendo la importación con otro archivo.

## 4. Reglas de limpieza (en palabras sencillas)

Los datos que un negocio acumula en años de uso suelen traer casos que no se pueden cargar tal cual. Estas son las reglas
que aplica el sistema; en la pantalla de diferencias se ve cuántos casos hubo de cada una.

**Catálogo**
- Si un código sale dos veces, se deja la primera fila y se avisa. Los códigos se respetan tal
  cual; solo se quita el relleno de espacios que Kohinor agrega.
- El nombre en Kohinor suele ser un tipo genérico ("RULIMANES"); lo que identifica al producto es el
  código. Los nombres se pasan a letra legible ("Pastillas de freno").
- **Categoría**: cuando Kohinor deja los artículos en una familia genérica ("MERCADERIAS"), la
  categoría se deduce del nombre con palabras clave. La lista que trae el sistema está pensada
  para un almacén de repuestos (pastillas, zapatas/frenos, filtros, aceites y lubricantes,
  baterías, rulimanes, bandas, bujías y encendido, eléctrico, mangueras, retenedores y empaques,
  cauchos y bujes, suspensión y dirección, limpieza y plumas, bombas, embrague, otros); si el nombre
  no dice nada se usa la familia de Kohinor. Lo que no encaja queda en "Otros" y el dueño lo puede
  reclasificar luego. Para otro giro de negocio, las palabras clave se ajustan en
  `src/lib/kohinor/categorias.ts`.
- **Alterno**: si es igual al código no sirve y se descarta. Si es una equivalencia de proveedor
  como `11674=PROVEEDOR` se conserva.
- **Aplicación (vehículos u otro uso)**: no viene en las exportaciones normales. Cuando exporten
  ARTICULOS con la columna Observaciones, se llena sola.

**Existencias**
- Los productos con **stock negativo** se importan con **0** y se avisa cuál era.
- El stock sale de RESUMEN DE EXISTENCIAS (que solo lista lo que tiene stock: lo que no aparece queda
  en 0). El stock que trae COSTOS DE ARTICULOS no se usa: puede estar desactualizado.

**Unidades por longitud ("CMS")**
- Los artículos con unidad CMS (cables, mangueras, cañerías…) Kohinor los guarda con **precio por
  metro** pero stock y ventas en **centímetros**. Se pasan a unidad `cm` y el **precio se divide
  entre 100**. El costo promedio puede venir ya por cm; el sistema decide si dividirlo o no según la
  relación costo/precio. Sin esta corrección el inventario "a precio" sale muy inflado.

**Costos** (la parte más delicada)
El costo promedio de Kohinor puede estar dañado en artículos comprados por caja o galón e
ingresados como unidades (por ejemplo, un artículo con costo $100 que en realidad cuesta $2). Por
eso el sistema no lo copia a ciegas: decide el costo de cada producto así, en este orden, y
**escribe el motivo** para que se vea en pantalla:

1. **Último costo** = lo que costó la compra **más reciente que no sea atípica** (neto de
   descuento, sin IVA). Motivo, por ejemplo: *"Última compra a PROVEEDOR el 14/10/2026"*.
2. **Costo promedio** = el promedio de Kohinor **si es creíble** (entre 35 % y 105 % del precio de
   lista). Si no, el promedio ponderado (por cantidad) de las compras no atípicas. Si no hay, nada.
3. Si no hay ni compras creíbles ni promedio creíble: costo = **precio × 0,63** (factor fijo
   `FACTOR_ESTIMADO` en `src/lib/kohinor/costos.ts`), marcado **"no confiable"** y fuente
   "estimado". Motivo, por ejemplo: *"Estimado: Kohinor tenía $100.00 y el precio es $3.50"*.
   **No usar un costo no confiable para fijar precios sin confirmarlo** (la pantalla lo advierte).
4. Si hay promedio de Kohinor creíble pero ninguna compra, el último costo toma ese mismo valor
   (fuente "kohinor").

Una **compra es atípica** (no entra a costos ni promedios y se marca en el historial) cuando:
- su costo unitario es más de **3 veces** o menos de **1/3** de la mediana de las compras de ese
  producto (con solo dos compras muy distintas se descarta la menos creíble frente al precio);
- su costo es **mayor que el precio de lista × 1,05**, salvo que haya señal de que **el precio
  quedó viejo**: el producto se vendió este año a un precio mayor que ese costo, o otra compra de
  otra factura cuesta casi lo mismo (±30 %) y el costo no pasa del doble del precio. Un costo de
  5 o 30 veces el precio (caja ingresada como unidad) **nunca** se justifica así. Cuando se acepta
  por precio viejo, el producto queda marcado "revisar precio";
- cantidad × costo no coincide con el total de la línea (más de 2 %, o un centavo).

**Ventas del año**: `vendido_anio` y `ultima_venta` se calculan **solo** con las ventas facturadas
(origen `PVE`). Los egresos internos (`EGR`: salidas a nombre del propio negocio) no cuentan.

**Clientes**
- Se **omite** "consumidor final" (`9999999999` y `9999999999999`).
- Solo se aceptan identificaciones de **10 dígitos** (cédula), **13 dígitos** (RUC) o que parezcan
  **pasaporte** (letras y números, 6 a 12 caracteres). El resto se omite y **se lista** (por
  ejemplo "500", o un nombre escrito en el campo de la cédula). Esos clientes hay que corregirlos
  en Kohinor o crearlos a mano.
- **Correos de relleno**: si un mismo correo aparece en **3 o más clientes** se trata como vacío
  (suele ser el correo del propio negocio puesto por defecto).
- Teléfonos de menos de 6 dígitos (por ejemplo "2") se descartan. Un correo mal escrito se deja vacío.
- Si una persona aparece con cédula y también con RUC se avisa, pero se importan ambos.

**Proveedores y compras**: Kohinor a veces guarda solo un código interno de proveedor en vez del
RUC; se importa tal cual y queda marcado como "sin RUC válido". Las compras viajan como **historial
(origen `kohinor`)**: no mueven stock ni costos por sí mismas.

## 5. Pantalla de diferencias: qué revisar antes de aplicar

Para productos y clientes el sistema compara lo subido contra lo que ya hay y muestra:
**nuevos**, **cambian** (campo por campo: antes → después), **iguales** y **desaparecen**
(están en el sistema pero no en el archivo). Tolerancias: precios y costos 0,0001; stock 0,01.
Un dato que el archivo no trae **no se toca**.

Se marcan para revisar (aparecen en una lista aparte):
- un **precio** que cambia más de **50 %**;
- un **stock** que cambia en más de **100 unidades** o **cambia de signo**;
- un **costo** que pasa a "no confiable";
- que el archivo traiga **menos de la mitad** de los productos que ya existen (probablemente
  subieron el reporte equivocado o incompleto);
- clientes cuyo nombre cambia casi por completo con la misma identificación.

Qué aplicar: **Todo**, **Solo stock**, **Stock y ventas del año**, **Todo menos precios**,
**Solo precios**, **Solo costos**, **Solo aplicación (vehículos)**, **Solo datos del producto**,
o elegir campo por campo. En el día del cambio, con "Solo stock" se puede además proponer **stock 0**
a los productos que el archivo no trae (RESUMEN DE EXISTENCIAS solo lista lo que tiene stock).

## 6. Hoja libre (código + columnas)

Una hoja de Excel cualquiera con una columna de código (`Código`, `Cod`, `SKU`, `Referencia`…) y
columnas con estos nombres se importa sin más:

| Columna | Campo |
|---|---|
| Nombre / Descripción / Producto | nombre |
| Alterno / Equivalencias | alterno |
| Aplicación / Observaciones / Compatibilidad / Vehículos | aplicación |
| Categoría / Familia / Línea | categoría |
| Unidad / Und | unidad |
| Precio / PVP / Precio lista (sin IVA) | precio |
| Stock / Existencia | stock |
| Costo / Costo último | costo último |
| Costo promedio | costo promedio |

Una celda vacía significa "no tocar ese dato". Las columnas que no se reconocen se muestran como
ignoradas. Un número mal escrito ("abc") se ignora y se avisa con su fila.

## 7. Qué más conviene exportar de Kohinor

- **ARTICULOS con la columna Observaciones** (aplicación / vehículos): es el dato que más valor
  agrega al buscar en el facturador y hoy no está en ninguna exportación.
- **Un reporte de compras de años anteriores**: con más historial los costos atípicos se
  detectan mejor y los productos que hoy quedan "estimados" tendrían una compra real.
- **Ubicación / bodega** de cada artículo, si Kohinor la maneja.
- **Cuentas por cobrar de clientes** (créditos pendientes), si el negocio fía.
- **Lista de proveedores con RUC, teléfono y correo** (el estado de cuenta solo trae código y nombre).
- **Stock mínimo** por artículo, si lo tienen cargado.

## 8. Cuidado con los datos

Los reportes contienen datos personales (clientes) y del negocio (costos, proveedores). Guárdelos
fuera del repositorio. Si los pone en la carpeta `datos-kohinor/` para probar en local, esa carpeta
**no se sube a git** (ni a un fork público) ni se copia a pruebas. Las pruebas automáticas que usan
archivos reales leen esa carpeta y se saltan solas si no existe.

---

## Anexo técnico (para quien programa)

Código en `src/lib/kohinor/` (corre en el navegador; usa SheetJS `xlsx`).

```ts
import { procesarArchivos, compararProductos, payloadDeDiff, lotesProductos } from '@/lib/kohinor';

const { archivos, consolidado } = procesarArchivos(files.map(f => ({ nombre: f.name, datos: await f.arrayBuffer() })));
// archivos[i] → { tipo, razones, avisos, error?, reporte }   consolidado → { productos, clientes, proveedores, compras, avisos, resumen }
const diff = compararProductos(consolidado.productos, actualesPorCodigo, { preset: 'solo_stock', ausentesStockCero: true });
for (const lote of lotesProductos(payloadDeDiff(diff))) await supabase.rpc('importar_productos', { p_importacion_id, p: lote });
```

- `leerLibro(ArrayBuffer) → Matriz`; `identificarReporte(Matriz) → {tipo, razones}`;
  `parsearReporte(Matriz, tipo?)`; parsers por reporte (`parsearPrecios`, …) devuelven
  `{filas, avisos, controles, saltadas}`. Los `controles` comparan lo leído con la fila de totales que
  imprime el propio reporte (si no cuadra, hay un aviso).
- Las columnas se ubican por la **etiqueta del encabezado** (con la distancia típica entre etiqueta
  y dato como pista y un desplazamiento global de ±3 si el archivo corre las columnas); los
  encabezados de página repetidos y las filas de totales se saltan.
- `consolidar(reportes, opciones)` acepta cualquier subconjunto de reportes; un dato que ningún
  reporte aporta queda `undefined` ("no tocar"), nunca `null`.
- `decidirCosto` y `clasificarLineas` (reglas de costo) se pueden usar solas.
- `diferencias.ts`: `compararProductos`, `compararClientes`, `compararProveedores`, `PRESETS`.
- `lotes.ts`: `dividirEnLotes(filas, 1000)`, `lotesProductos/Clientes/Proveedores/Compras`.
- Rendimiento: leer y consolidar un juego completo de reportes toma unos segundos. SheetJS 0.18 tarda varios
  segundos en los `.xls` de Kohinor por los registros de celdas combinadas (algoritmo cuadrático);
  `leerLibro` los vacía antes de leer.
- Pruebas: `npm run test:unit` (`tests/unit/kohinor-sintetico.test.ts` no necesita archivos;
  las pruebas con archivos reales se omiten en la versión abierta).
