# Guía de la interfaz y la capa de datos

Para quien construya pantallas. Todo está en español. Las pantallas son componentes de cliente
(`'use client'`) y reemplazan solo el contenido de su `src/app/(app)/<ruta>/page.tsx`: el marco
(barra lateral, barra inferior, encabezado, sesión y guardia de rol) ya lo pone `src/app/(app)/layout.tsx`.

```tsx
'use client';
import { EncabezadoPagina, Boton, Tarjeta } from '@/components/ui';
import { useSesion } from '@/lib/sesion';
import { useCatalogo, ventaCrear, sincronizar } from '@/lib/datos';
```

Alias `@/` = `src/`. Importe SIEMPRE el kit desde `@/components/ui` y los datos desde `@/lib/datos`.

## 1. Reglas de diseño (no las rompa)

- Fondo blanco, acento rojo de marca `#C8102E` (clase `marca`), tinta cálida `tinta`, texto secundario `suave`.
- Estados: `ok` (verde), `aviso` (ámbar), `peligro` (vino, más oscuro que el rojo de marca), `info` (azul).
  Nunca comunique algo solo con color: siempre con texto (`<Pildora>`).
- Texto base 17 px. Controles de 48 px mínimo. Acción principal de la pantalla: `<Boton tamano="xl">`.
- Dinero siempre con `<Dinero>` o `dinero()` → `$1,234.56`. Cifras con `tabular-nums` (clase `num`).
- Botones con verbo: "Facturar", "Buscar", "Anular venta". Sin "usted" ni "Aceptar".
- Una sola acción primaria roja por pantalla; el resto `secundario` o `fantasma`. Acciones destructivas: `peligro` + `<Confirmacion>`.
- Tema claro únicamente (a propósito). Sin librerías de componentes ni de estado.
- Teléfono (< 640 px) y escritorio: pruebe ambos. Tabla se vuelve tarjetas sola.

Colores Tailwind: `marca` `marca-oscuro` `marca-claro` · `tinta` `suave` `tenue` · `borde` `borde-fuerte` ·
`fondo` `fondo-suave` `fondo-hundido` · `ok` `aviso` `peligro` `info` (cada uno con `-claro` / `-oscuro`).
Tipografías: `font-display` (Barlow Condensed, títulos en mayúsculas) y `font-cuerpo` (Barlow).

## 2. Kit de componentes (`@/components/ui`)

| Componente | Para qué |
|---|---|
| `Boton` | Botón (variantes, tamaños, cargando). Con `href` es un enlace. |
| `Campo` | Texto con etiqueta, ayuda y error (también área de texto). |
| `CampoNumero` | Dinero o cantidad; acepta coma o punto. |
| `Selector` | Lista desplegable. |
| `Casilla` | Casilla grande con texto. |
| `Chips` | Selección única en botones (método de pago, margen). |
| `Pildora` | Etiqueta de estado. |
| `Tarjeta` | Contenedor con título y acciones. |
| `Tabla` | Tabla que en teléfono son tarjetas. |
| `Modal` | Ventana (centrada en escritorio, hoja inferior en teléfono). |
| `Confirmacion` | Confirmación en la página con el verbo explícito. |
| `ToastProvider` / `useToast` | Avisos breves. |
| `Vacio` | Estado vacío. |
| `Cargando` | Indicador de carga. |
| `EncabezadoPagina` | Título de pantalla + acciones. |
| `Buscador` / `useNavegacionLista` | Búsqueda grande con teclado (↑ ↓ Enter Esc). |
| `Dinero` | Importe `$1,234.56`. |
| `SoloRol` | Muestra contenido solo a ciertos roles. |
| `Logo`, `Icono`, `EnvoltorioCampo`, `cx` | Auxiliares. |

### Boton
```tsx
<Boton variante="primario|secundario|peligro|fantasma" tamano="md|lg|xl" cargando={guardando}
       icono="vender" bloque href="/ruta" onClick={…} disabled>Facturar</Boton>
```
Es `type="button"` por defecto (dentro de un `<form>` use `type="submit"`). `cargando` lo bloquea y muestra un giro.
`peligro` es un botón con borde vino que se rellena al pasar el cursor. Iconos: ver `NombreIcono` en `Icono.tsx`
(`vender cuentas inventario compras precios clientes reportes ajustes masOpciones agregar buscar cerrar check alerta info sync salir ojo ojoCerrado atras abajo candado caja`).

### Campo
```tsx
<Campo label="Nombre" value={n} onChange={(e) => setN(e.target.value)} requerido
       ayuda="Como aparece en la factura" error={errores.nombre} prefijo="$" sufijo="kg" lineas={3} />
```
Es un `<input>` con todas las props nativas (`type`, `inputMode`, `autoComplete`…); `lineas` lo vuelve `<textarea>`. Acepta `ref`.

### CampoNumero
```tsx
const [precio, setPrecio] = useState<number | null>(null);
<CampoNumero label="Precio sin IVA" valor={precio} onCambio={setPrecio} />                  // $ y 2 decimales fijos
<CampoNumero label="Cantidad" prefijo="" decimales={2} fijo={false} min={0} valor={q} onCambio={setQ} onEnter={agregar} />
<CampoNumero label="Unidades" prefijo="" decimales={0} valor={u} onCambio={setU} />
```
`valor` es `number | null` (vacío = null). Lee "12,50", "12.50", "$ 1,234.56" y "1.234,56". Un solo separador se toma como
decimal ("1,234" = 1.234). Al salir del campo redondea a `decimales`, respeta `min`/`max` y reformatea. Selecciona todo al enfocar.

### Selector, Casilla, Chips
```tsx
<Selector label="Método" opciones={[{ valor: 'efectivo', etiqueta: 'Efectivo' }]} valor={m} onCambio={setM} placeholder="Elija…" />
<Casilla marcada={devuelve} onCambio={setDevuelve} etiqueta="Devuelve stock" descripcion="Suma de nuevo al inventario" />
<Chips etiqueta="Margen" opciones={[{ valor: 30, etiqueta: '30%' }, { valor: 35, etiqueta: '35%' }]} valor={margen} onCambio={setMargen} bloque />
```
`Chips` es un grupo de radio: flechas ← → cambian la opción.

Estado SRI: use `PildoraSri` (`src/components/venta/PildoraSri.tsx`) o `estadoSri()` de `src/lib/sriEstado.ts`:
mismo color y texto en todas las pantallas (pendiente/rechazada en rojo «no es válida todavía»; autorizada en
PRUEBAS en rojo «Solo PRUEBAS»). Barras pegajosas bajo el encabezado: `top-[var(--alto-encabezado,64px)]`.

### Pildora, Tarjeta, Vacio, Cargando, EncabezadoPagina, Dinero
```tsx
<Pildora estado="ok|aviso|peligro|neutro">Autorizada</Pildora>
<Tarjeta titulo="Cliente" acciones={<Boton variante="secundario">Editar</Boton>} realce="aviso">…</Tarjeta>
<Vacio icono="cuentas" titulo="Sin cuentas abiertas" texto="Abra una desde Clientes." accion={<Boton href="/clientes">Ir a Clientes</Boton>} />
<Cargando texto="Buscando…" />
<EncabezadoPagina titulo="Cuentas" subtitulo="Clientes con saldo" acciones={<Boton icono="agregar">Nueva</Boton>} atras={{ href: '/cuentas', texto: 'Cuentas' }} />
<Dinero valor={total} grande negativoEnVino />
```

### Tabla
```tsx
const columnas: Columna<Producto>[] = [
  { clave: 'codigo', titulo: 'Código', principal: true },
  { clave: 'nombre', titulo: 'Nombre' },
  { clave: 'stock', titulo: 'Stock', numerica: true, render: (p) => cantidad(p.stock) },
  { clave: 'pvp', titulo: 'PVP', numerica: true, render: (p) => <Dinero valor={pvpVigente(p)} /> },
  { clave: 'ubic', titulo: 'Ubicación', ocultarMovil: true },
];
<Tabla columnas={columnas} filas={lista} idFila={(p) => p.id} onFila={abrir} filaResaltada={(p) => p.stock <= 0} cargando={cargando} vacio={<Vacio titulo="Sin resultados" />} />
```
Desde 640 px es tabla; debajo, cada fila es una tarjeta (`principal` = título de la tarjeta, las demás "etiqueta: valor").
Para listas largas pagine o limite (se pinta todo el arreglo).

### Modal y Confirmacion
```tsx
<Modal abierto={cobrando} onCerrar={() => setCobrando(false)} titulo="Cobrar" ancho="md|sm|lg|xl" modo="auto|centro|hoja"
       pie={<><Boton variante="secundario" onClick={cerrar}>Volver</Boton><Boton tamano="lg" onClick={facturar} cargando={x}>Facturar</Boton></>}>
  …contenido…
</Modal>

{pidiendo && (
  <Confirmacion peligro verbo="Anular venta" titulo="¿Anular la venta 001-001-000000123?"
    mensaje="Se devolverá el stock. Esto no se puede deshacer." cargando={anulando}
    onConfirmar={anular} onCancelar={() => setPidiendo(false)} />
)}
```
`Modal` atrapa el foco, Esc cierra (aunque el foco se haya perdido; solo la ventana de arriba; no si un control de adentro ya usó la tecla con `preventDefault`), devuelve el foco al cerrar y bloquea el scroll del fondo. El primer campo recibe el foco
(o el elemento con `data-foco-inicial`). `Confirmacion` va EN la página (donde estaba el botón), el foco inicia en "No, volver".

### Toast
```tsx
const toast = useToast();
toast.ok('Venta 001-001-000000123 guardada');
try { await ventaAnular(id, motivo); } catch (e) { toast.error(e); }   // ErrorNegocio → mensaje de la base tal cual
toast.aviso('Stock negativo'); toast.info('…');
```

### Buscador
```tsx
const [q, setQ] = useState('');
const { buscar } = useCatalogo();
const res = useMemo(() => buscar(q, { limite: 30, soloConStock: false }), [q, buscar]);
const lista = useNavegacionLista(res.length, (i) => agregar(res[i]), q);

<Buscador valor={q} onCambio={setQ} placeholder="Código o nombre" autoEnfocar {...lista.props} />
{res.map((p, i) => <div key={p.id} data-activo={i === lista.indice} onClick={() => agregar(p)}>…</div>)}
```
`lista.indice` es la fila resaltada (↑ ↓ la mueven, Enter la elige, Esc borra el texto). Resalte la fila usted mismo.

### SoloRol y roles
```tsx
<SoloRol roles={['propietario']}><Boton variante="peligro">Anular</Boton></SoloRol>
<SoloRol roles={['propietario', 'contadora']} fallback={<span>—</span>}>…costos…</SoloRol>
```

## 3. Sesión, roles y guardia

```tsx
const { usuario, perfil, rol, cargando, salir } = useSesion();   // rol: 'propietario' | 'cajero' | 'contadora' | null
```

Cómo se protege:
1. **Layout `(app)`**: sin sesión → `/login?volver=…`; sin perfil / desactivado / error → pantalla de bloqueo
   (incluye "Primera vez": quien no tenga perfil y el sistema no tenga propietario puede reclamarlo con su nombre).
2. **Por ruta**: `src/lib/navegacion.ts` (`ITEMS_NAV`) lista qué roles ven cada ruta; el layout muestra "No tiene acceso"
   si el rol no corresponde (también para subrutas: `/inventario/conteo` hereda de `/inventario`). Para cambiar quién ve qué, edite SOLO ese archivo.
3. **Por pantalla o sección**: `usePermiso(['propietario'])` devuelve `null` si pasa, o la página "No tiene acceso":
   ```tsx
   const sinAcceso = usePermiso(['propietario']);
   if (sinAcceso) return sinAcceso;     // antes de cualquier otro return
   ```
4. **Botones y datos**: `<SoloRol>`. La base es la autoridad real: aunque un botón se vea, la RPC valida el rol.

| Ruta | Roles |
|---|---|
| `/vender`, `/cuentas` | propietario, cajero |
| `/inventario`, `/clientes` | propietario, cajero, contadora (la contadora solo lee) |
| `/compras`, `/reportes` | propietario, contadora |
| `/precios`, `/ajustes` | propietario |

Inicio por rol: cajero y propietario → `/vender`; contadora → `/reportes`.

## 4. Capa de datos (`@/lib/datos`)

### Tipos (`@/lib/tipos`)
Filas (`Producto`, `ProductoCosto`, `Cliente`, `Venta`, `VentaItem`, `Cuenta`, `VistaCuenta`, `Compra`, `Movimiento`, `Conteo`, …),
cargas (`VentaCrearPayload`, `NcCrearPayload`, `CompraIngresarPayload`, `ImportarProductoFila`, …) y resultados
(`VentaCrearResultado`, `CompraIngresarResultado`, `ReporteVentas`, …) tal como en `docs/ESPEC.md`.

### RPC tipadas (`rpc.ts`) — todas lanzan `ErrorNegocio` con el mensaje en español de la base
```ts
ventaCrear(p: VentaCrearPayload): Promise<{ venta_id; numero; total; ganancia?; repetida? }>   // p.idem = nuevaClaveIdem() por intento
nuevaClaveIdem(): string                       // uuid del intento de venta (la caja lo conserva hasta «Nueva venta»)
ventaAnular(ventaId: number, motivo: string): Promise<{ ok }>
ncCrear(p: NcCrearPayload): Promise<{ nc_id; numero }>
cuentaAbrir(clienteId: number, nota?: string | null): Promise<{ cuenta_id }>
cuentaAgregar(cuentaId, productoId, cantidad, precioUnit): Promise<{ item_id }>
cuentaQuitar(itemId): Promise<{ ok }>
cuentaAbonar(cuentaId, monto, metodo: MetodoPago): Promise<{ abono_id; saldo }>
cuentaCerrar(cuentaId, pagos: PagoVenta[], idem?): Promise<{ venta_id; numero; repetida? }>
abonoAnular(abonoId, motivo): Promise<{ ok }>     // propietario
productoGuardar(p: ProductoGuardarPayload): Promise<{ producto_id }>     // con id: solo cambia lo enviado
stockAjustar(productoId, nuevoStock, nota): Promise<{ ok }>
preciosAplicar(lista: { producto_id; precio }[]): Promise<{ n }>
ofertaFijar(lista: { producto_id; precio_oferta: number | null }[]): Promise<{ n }>
costoGuardar(productoId, costo, confiable): Promise<{ ok }>
compraIngresar(p: CompraIngresarPayload): Promise<{ compra_id; alertas: AlertaCompra[] }>
conteoAbrir(nombre, ciego = true, alcance: { cat? } | { ub? } | null = null): Promise<{ conteo_id }>
// conteo_items.stock_sistema solo se lee por la vista v_conteo_items; la lista de conteos por v_conteos
conteoRegistrar(conteoId, productoId, contado): Promise<{ ok }>
conteoAplicar(conteoId): Promise<{ ajustados; sin_cambio }>
conteoDescartar(conteoId): Promise<{ ok }>
importacionAbrir(tipo, archivo): Promise<{ importacion_id }>
importarProductos(importacionId, filas: ImportarProductoFila[]): Promise<{ nuevos; cambiados; iguales }>   // máx. 1.000 por llamada
importarClientes(importacionId, filas) · importarProveedores(importacionId, filas) · importarComprasHistorial(importacionId, filas)
importacionCerrar(importacionId, resumen): Promise<{ ok }>
reporteVentas(desde: Fecha, hasta: Fecha): Promise<ReporteVentas>
reporteCaja(fecha: Fecha): Promise<ReporteCaja>
reporteIva(anio: number, mes: number): Promise<ReporteIva>
reporteMargen(desde: Fecha, hasta: Fecha): Promise<FilaReporteMargen[]>   // ganancia/margen null si no hay costo
configGuardar(p: ConfigGuardarPayload): Promise<unknown>
clienteGuardar(p: ClienteGuardarPayload): Promise<{ cliente_id }>
miPerfil(): Promise<Perfil | null>          reclamarPropietario(nombre): Promise<unknown>
llamar<T>(nombre: string, args): Promise<T>  // genérica, para RPC nuevas
```
Después de una RPC que cambia stock o precios, llame `await sincronizar()` (una consulta de delta) para que el catálogo local se actualice.
Para leer tablas o vistas (ventas, `v_cuentas`, `v_producto_compras`, `movimientos`…) use `supabase.from(...)` de `@/lib/supabase`
(la sesión ya está puesta; RLS decide qué ve cada rol).

```ts
try { const r = await ventaCrear({ items, pagos, consumidor_final: true }); toast.ok(`Venta ${r.numero}`); await sincronizar(); }
catch (e) { toast.error(e); }          // e instanceof ErrorNegocio → e.message listo para mostrar
```
`ErrorNegocio`: `.message` (español), `.codigo` (código Postgres/PostgREST), `.detalle`, `.tecnico` (true si es de red/sesión/permiso).
`mensajeDe(e)` devuelve el texto de cualquier error.

### Catálogo local (`catalogo.ts`, IndexedDB + índice en memoria)
```ts
buscarProductos(texto: string, opciones?: { limite?: number /*50*/; soloConStock?: boolean }): Producto[]
buscarClientes(texto: string, limite = 30): Cliente[]       // dígitos → prefijo de identificación; letras → palabras del nombre
obtenerProducto(id) · obtenerCliente(id) · obtenerCosto(id) · productoPorCodigo(codigo)

useCatalogo(): { listo; total; version; buscar; obtener; costo; todos }
useProducto(id: number | null | undefined): Producto | undefined
useCosto(id): ProductoCosto | undefined           // solo propietario y contadora; el cajero nunca recibe costos
useClientes(): { listo; total; version; buscar; obtener; todos }
```
Búsqueda: sin tildes ni mayúsculas, varias palabras = todas (AND), cada palabra por prefijo, sobre código, nombre, alterno,
aplicación y categoría. Orden: código exacto, código que empieza, nombre que empieza, resto; desempate por `vendido_anio` (más vendido primero).
Responde en milisegundos aun con miles de productos. Los productos inactivos no aparecen. `useCatalogo().version` cambia cuando llega una sincronización
(úselo como dependencia de `useMemo` para repetir la búsqueda).

### Sincronización
```ts
sincronizar(opciones?: { completa?: boolean }): Promise<{ cambios: number }>   // segura de llamar muchas veces: si hay una en curso, espera UNA más que empieza al terminar
// El delta vuelve a pedir desde (último updated_at − 60 s) y fusiona por id (src/lib/datos/solape.ts).
useEstadoSync(): { fase: 'inactivo'|'sincronizando'|'error'|'sin_conexion'; primeraCarga; progreso; ultima: string | null; error }
useConfig(): { config: Config; cargada: boolean; recargar }    // iva_pct, margenes, margen_defecto, descuento_max_cajero…
limpiarLocal() · iniciarDatos(usuarioId, rol) · detenerDatos()  // los usa la sesión; normalmente no hace falta llamarlos
```
La app sincroniza sola al entrar, cada 5 min, al volver a la pestaña y al recuperar internet. Se borra todo al salir o si cambia el usuario.
Los costos solo se descargan si el rol es propietario o contadora.

### Precios (`precio.ts`, funciones puras)
```ts
pvp(precio: number, iva: number): number                    // round(precio × (1 + iva/100), 2)
precioDesdePvp(pvp: number, iva: number): number            // inversa, 4 decimales
margen(precio, costo): number | null                        // % sobre el precio: (precio − costo) / precio × 100
precioParaMargen(costo: number, margenPct: number): number | null   // costo / (1 − m/100), 4 decimales
redondearPvp(valor: number, modo?: string): number          // a $0.05 bajo $5, $0.25 bajo $20, $0.50 desde $20; modo 'cm' → $0.01
precioVigente(p): number                                    // oferta si existe, si no lista (sin IVA)
pvpVigente(p, ivaPorDefecto = 15): number
enOferta(p): boolean
precioMinimoCajero(p, descuentoMaxPct): number
```
Flujo típico en Precios: `precioParaMargen(costo, 35)` → `pvp(…, iva)` → `redondearPvp(…, unidad)` → `precioDesdePvp(…, iva)` → `preciosAplicar`.

### Formato (`@/lib/formato`)
```ts
dinero(n) → "$1,234.56"       numero(n, dec = 2) → "1,234.56"      cantidad(n) → "3" | "2.5"      porcentaje(n) → "35%"
leerNumero("12,50") → 12.5    redondear(n, dec)
fechaCorta(v) → "14/11/2026"  fechaHora(v) → "14/11/2026 22:05"    hora(v)     hace(v) → "hace 3 días"
hoyGuayaquil() → "2026-11-14" inicioMes()     // todo en America/Guayaquil
cedulaValida(t) · rucValido(t) · validarIdentificacion(t) → { valido; tipo; mensaje?; aviso? }   // misma regla que la base
formatearIdentificacion("1234567890") → "123456789-0"    limpiarIdentificacion(t)    etiquetaRol(rol)
```

## 5. Revisión visual y pruebas

- Usuarios de la pila local (`dev/`): `propietario@facturador.test`, `cajero@facturador.test`,
  `contadora@facturador.test`, clave `facturador1234`.
- `/kit` muestra todos los componentes (sin sesión). Úselo para revisar escritorio y teléfono.
- `node tests/e2e/shell.mjs` (con `dev/LISTO` y la app en el puerto 3100) prueba login por rol, menú, ruta prohibida, sincronización, búsqueda y cierre de sesión.
  `npm run test:e2e` corre todos los E2E en orden (ver CLAUDE.md). El navegador de prueba corre con la seguridad web normal (CORS incluido).
- En la consola del navegador, `window.__facturador.buscarProductos('texto')` consulta el índice local.
