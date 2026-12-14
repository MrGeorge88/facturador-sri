# Puesta en marcha — Facturador SRI

Guía para el técnico que deja **Facturador SRI** funcionando en internet para un negocio: base de datos
en Supabase, la app en Vercel, la firma electrónica del SRI, la carga de datos y el día del cambio.
Está pensada para hacerse con cuentas gratuitas (Supabase Free, Vercel Hobby y Google Drive para los
respaldos); lea antes **«Lo que limitan los planes gratuitos»**, al final, porque el plan Hobby de
Vercel tiene una condición de uso que importa para un negocio.

Siga los pasos en orden. Cada paso dice qué debe ver al terminar; si no lo ve, vaya a
**«Si algo falla»**.

> **¿Sin técnico?** Hay una vía más corta, con un botón de Vercel que crea la base de Supabase y pone
> las variables solo: [`docs/INSTALACION-FACIL.md`](INSTALACION-FACIL.md). Reemplaza los pasos 1 a 6
> de esta guía (el paso 2, cerrar los registros, se hace al final). Esta guía es la vía manual.

**Necesita**

- La cuenta de Google (o el correo) **del dueño del negocio**: las cuentas de Supabase y Vercel
  conviene que queden a su nombre, no al del técnico.
- Una copia del repositorio de Facturador SRI en GitHub (un *fork* en la cuenta del dueño o del negocio).
- El archivo `.p12` de la firma electrónica del negocio y su clave.
- El RUC del negocio, su establecimiento y el punto de emisión que va a usar (paso 7).
- Los datos para la carga inicial: reportes de Kohinor si el negocio viene de ese sistema, o una hoja
  de Excel con sus productos (ver `docs/IMPORTACION.md`).
- Una terminal con `openssl` o Node.js (solo para generar una clave en el paso 5).

---

## 1. Crear el proyecto de Supabase (la base de datos)

1. Entre a <https://supabase.com> → **Start your project** → **Continue with Google** (o con GitHub)
   usando la cuenta del dueño.
2. Si pide una organización: el nombre del negocio, tipo **Personal**, plan **Free**.
3. **New project**:
   - Name: `facturador` (o el que prefiera).
   - Database Password: pulse **Generate a password** y guárdela en un lugar seguro (la app no la
     pide, pero sirve para soporte).
   - Region: **East US (North Virginia)**. Queda junto a la región por defecto de Vercel
     (Washington, D. C.) y con buena latencia desde Ecuador.
   - Plan: **Free**.
4. Espere a que diga *Project is ready* (1–2 minutos).

## 2. Cerrar los registros públicos (antes de cualquier otra cosa)

Cualquiera que conozca la dirección del proyecto podría crearse un usuario. El sistema no deja que
un extraño se haga propietario (solo el correo que usted indique en el paso 3), pero igual hay que
cerrar la puerta:

1. **Authentication → Sign In / Providers** (en algunas versiones: *Authentication → Providers*).
2. Apague **Allow new users to sign up** → **Save**.
3. Deje encendido el proveedor **Email** (es el que usa la app). Los usuarios los crea el
   propietario desde la app (Ajustes → Usuarios), ya confirmados.

Debe ver: *Allow new users to sign up* apagado.

## 3. Instalar la base (`supabase/instalar.sql`)

1. En su computador, abra el archivo `supabase/instalar.sql` del repositorio. Es un solo archivo con
   todo el esquema, las reglas de seguridad y las funciones (se genera con
   `node scripts/armar-instalar.mjs` a partir de `supabase/migrations/`).
2. Busque al inicio la línea marcada con **⚠⚠⚠**:
   ```sql
   select set_config('facturador.correo_propietario', 'ESCRIBA-AQUI-EL-CORREO-DEL-DUENO@gmail.com', true);
   ```
   Cambie el correo entre comillas por el correo con el que **el dueño** va a ingresar a la app.
   Solo ese correo podrá quedar como propietario.
3. En Supabase: **SQL Editor → New query**. Pegue **todo** el archivo y pulse **Run**.
4. Debe terminar con *Success. No rows returned*. Si sale un error, **no se aplicó nada** (todo va en
   una sola transacción): lea el mensaje, corrija y vuelva a correr el archivo entero.
5. Compruebe (New query, Run):
   ```sql
   select propietario_email, ambiente_sri from public.config;   -- el correo del dueño, 1
   select count(*) from information_schema.tables where table_schema = 'public';  -- 29 (tablas y vistas)
   ```

Corra `instalar.sql` **una sola vez** y solo en un proyecto nuevo. Si lo corre otra vez, se detiene
solo con «Esta base ya tiene el sistema instalado».

### Revisiones de la primera instalación (copie y pegue; cada una debe dar lo indicado)

Supabase cambia su plataforma con el tiempo. Estas consultas confirman que la instalación quedó
como el sistema espera. Si alguna da otra cosa, no siga: revise el mensaje o reporte el caso en el
repositorio.

```sql
-- a) Postgres 15 o más (las vistas usan security_invoker).            → 15.x o 17.x
select current_setting('server_version');

-- b) Todo es del usuario postgres (las funciones "security definer" corren como él). → 0 filas
select p.proname, pg_get_userbyid(p.proowner) from pg_proc p
 where p.pronamespace = 'public'::regnamespace and pg_get_userbyid(p.proowner) <> 'postgres';
select c.relname, pg_get_userbyid(c.relowner) from pg_class c
 where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v') and pg_get_userbyid(c.relowner) <> 'postgres';

-- c) anon no puede nada; authenticated solo leer (RLS filtra).            → 0 filas
select table_name, grantee, privilege_type from information_schema.role_table_grants
 where table_schema = 'public' and (grantee = 'anon' or (grantee = 'authenticated' and privilege_type <> 'SELECT'));

-- d) Ninguna tabla sin RLS.                                                  → 0 filas
select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity;

-- e) anon no ejecuta ninguna función; las internas (_…) nadie.              → 0 filas
select proname from pg_proc where pronamespace = 'public'::regnamespace
   and (has_function_privilege('anon', oid, 'execute')
        or (proname like '\_%' and has_function_privilege('authenticated', oid, 'execute')));

-- f) El cajero no puede leer stock_sistema de la tabla de conteos.          → false
select has_column_privilege('authenticated', 'public.conteo_items', 'stock_sistema', 'select');

-- g) Las funciones del sistema pueden leer auth.users (mi_perfil).         → un número
select count(*) from auth.users;
```

En **Advisors → Security Advisor** aparecerá *Security Definer View* para `v_conteo_items`: es a
propósito. Es la única vista que corre como su dueño, para ocultar el stock del sistema al cajero
en un conteo a ciegas, y filtra ella misma por usuario activo. Los demás avisos, revíselos.

## 4. Copiar las claves de Supabase

**Project Settings → API** (o *Data API* / *API Keys*):

| Dato | Dónde | Va en Vercel como |
|---|---|---|
| Project URL (`https://xxxx.supabase.co`) | *Project URL* | `NEXT_PUBLIC_SUPABASE_URL` |
| `anon` `public` | *Project API keys* | `NEXT_PUBLIC_SUPABASE_ANON_KEY` |
| `service_role` `secret` (pulse *Reveal*) | *Project API keys* | `SUPABASE_SERVICE_ROLE_KEY` |

La `service_role` es la llave maestra de la base: va **solo** en Vercel, nunca en un mensaje, un
correo ni el repositorio. Si su panel muestra las claves nuevas (*publishable* `sb_publishable_…` /
*secret* `sb_secret_…`), también sirven: póngalas como `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` y
`SUPABASE_SECRET_KEY` en lugar de las dos de arriba. Si existen las dos formas, la app usa la *legacy*
(el orden está en `src/lib/servidor/entorno.ts`).

## 5. Publicar en Vercel

1. <https://vercel.com> → **Continue with GitHub** (o con la cuenta de Google del dueño y luego
   conecte GitHub).
2. **Add New → Project** → importe su copia del repositorio. *Framework Preset*: **Next.js** (lo
   detecta solo). No cambie *Build Command* ni *Output Directory*.
3. Antes de **Deploy**, abra **Environment Variables** y agregue las cuatro:

   | Nombre | Valor |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | la Project URL |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | la `anon` |
   | `SUPABASE_SERVICE_ROLE_KEY` | la `service_role` |
   | `SRI_FIRMA_SECRETO` | 32 bytes al azar, ver abajo |

   Para generar `SRI_FIRMA_SECRETO`, en una terminal:
   ```bash
   openssl rand -base64 32
   # o, sin openssl:
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```
   **Guárdelo** junto a la clave de la base: con él se cifra la firma electrónica guardada. Si se
   pierde o se cambia, hay que volver a subir el `.p12` en Ajustes (nada más se pierde).

   Si no pone `SRI_FIRMA_SECRETO`, la clave se deriva sola (siempre la misma) de `SUPABASE_JWT_SECRET`
   o, si esa no existe, de la llave de servicio. Es lo que usa la instalación fácil. La consecuencia es
   la misma: si se cambia (rota) esa variable, o si después agrega `SRI_FIRMA_SECRETO`, hay que volver
   a subir el `.p12`.

   No agregue `SRI_URL_RECEPCION` ni `SRI_URL_AUTORIZACION`: son solo para pruebas automáticas.
4. **Deploy**. Al terminar, abra la dirección que le dé Vercel (por ejemplo
   `https://facturador-sri-xxxx.vercel.app`).
5. Compruebe: abra `https://SU-DIRECCION/api/salud`. Debe decir `"ok":true` y las cuatro variables en
   `true`; `SRI_URL_RECEPCION` y `SRI_URL_AUTORIZACION` en `false`. `SRI_FIRMA_CLAVE_DESDE` dice de qué
   variable sale la clave de la firma (nunca su valor). Cada campo está en `true` también si existe su
   equivalente con el nombre nuevo de Supabase.

Si cambia una variable después, en Vercel hay que hacer **Redeploy** (Deployments → ⋯ → Redeploy).

## 6. Primer ingreso: el dueño queda como propietario

1. En Supabase: **Authentication → Users → Add user → Create new user**: el correo **del paso 3**,
   una contraseña, y marque **Auto Confirm User**.
2. Abra la app e ingrese con ese correo y contraseña.
3. Aparece «Primera vez en el sistema»: escriba el nombre del dueño → **Configurar como
   propietario**. Entra a la caja.

Si aparece «este correo no es el que se indicó al instalarlo», está ingresando con otro correo.

## 7. Ajustes (con el dueño)

**Ajustes → Negocio**: razón social, RUC (13 dígitos), dirección, teléfono, correo, establecimiento
y punto de emisión (ver abajo), IVA 15 %, márgenes, descuento máximo del cajero, «Permitir vender
sin stock», «El cajero puede vender a crédito» (apagado recomendado), «Cerrar la sesión sola
después de» (10 h por defecto), *Obligado a llevar contabilidad* y la leyenda de régimen (RIMPE…)
según el RUC. **Guardar datos del negocio**.

**Establecimiento y punto de emisión**: use un **punto de emisión nuevo**, que ningún otro sistema
(ni facturero físico) esté usando en ese establecimiento, solo para Facturador SRI. Así la numeración
empieza limpia en `000000001` y no choca con la de otro programa. El código de establecimiento
(`001`, `002`…) es el que consta en el RUC. Pida o defina ese punto de emisión en el SRI antes de
pasar a Producción; si tiene dudas de cómo hacerlo para su caso, confírmelo con la contadora.

**Numeración**: solo si decide **seguir con un punto de emisión que ya se usaba**, ponga aquí el
último número de factura (y de nota de crédito) emitido con él, para continuar desde ahí. Solo se
puede subir, nunca bajar. Con un punto de emisión nuevo, déjela en 0.

**Ajustes → Usuarios**: cree el cajero y la contadora (correo, nombre, rol, contraseña). No se
pueden registrar solos (paso 2).

**Ajustes → Facturación electrónica**: suba el `.p12` y su clave. Debe mostrar el titular, el RUC y
la fecha de vencimiento. Deje el ambiente en **Pruebas**.

## 8. Carga inicial de datos

Elija una:

- **«Importar desde Kohinor (si vienes de ese sistema)»**: siga `docs/IMPORTACION.md` §1–2.
  **Ajustes → Importar datos**, suba los reportes tal como salen de Kohinor, revise la pantalla de
  diferencias y **Aplicar**. El historial de compras queda ligado a los productos: «lo que pagó
  antes» se ve en Inventario → producto → Costos.
- **Hoja de Excel propia**: una hoja con una columna `Código` y las demás con nombres reconocibles
  (nombre, precio, stock, costo…), en la misma pantalla. Ver `docs/IMPORTACION.md` §6.
- **A mano**: Inventario → producto nuevo, y Clientes. Sirve para negocios con pocos productos.

## 9. Primera factura en el ambiente de pruebas del SRI

Mientras el ambiente sea **Pruebas**, todas las pantallas muestran arriba la franja roja
**«MODO PRUEBAS: estas facturas no son válidas»**, y lo autorizado se marca «Solo PRUEBAS: no válida».

Antes: en el portal del SRI (SRI en línea → Facturación electrónica), con el RUC del negocio,
aceptar el acuerdo de medios electrónicos y **solicitar el ambiente de pruebas**.

Lista (detalle técnico en `src/lib/sri/README.md`, «Checklist de la primera prueba real»):

1. Vender a una **cédula real** (por ejemplo la del dueño), una línea con IVA 15 % y otra con 0 %,
   valor pequeño → debe quedar «Factura autorizada… solo en el ambiente de PRUEBAS».
2. Si sale **39 firma inválida**, **35 estructura**, **43** o **52**, vea la tabla del README.
3. Emitir una **nota de crédito** sobre esa factura (Ventas → la factura → Nota de crédito).
4. Una factura a **consumidor final** (≤ $50).
5. Comparar en el portal del SRI (pruebas) el comprobante con el ticket.
6. **Anular** en el sistema esas ventas de prueba (Ventas → la venta → Anular venta): el stock
   vuelve. Una autorización de pruebas no vale como factura, por eso se pueden anular aquí.

## 10. Día del cambio (pasar a Producción)

1. **Si se hicieron pruebas** (ventas, cuentas, conteos, compras de ensayo): corra una vez
   `supabase/limpiar-pruebas.sql` en el SQL Editor (pegue todo el archivo → Run). Borra solo lo
   transaccional de prueba y deja productos, clientes, proveedores, usuarios, datos del negocio y
   la firma; la numeración vuelve a 0. No corre si el sistema ya está en Producción. No corrige el
   stock ni los costos que movieron las pruebas: eso lo arregla la carga del punto 2.
2. **Stock real del día**: si viene de Kohinor, siga la «Lista del día del cambio» de
   `docs/IMPORTACION.md` §3 (cerrar el día allá, exportar los reportes frescos, subirlos, revisar y
   aplicar «Solo stock» o «Todo menos precios»; si corrió la limpieza, aplique «Todo menos precios»
   y marque «Poner stock 0 a lo que el archivo no trae»). Si no, cargue el stock con una hoja de
   Excel (código + stock) o haga un conteo de inventario.
3. **Ajustes → Negocio → Numeración**: revise que corresponda al punto de emisión que va a usar
   (0 si es nuevo; el último número emitido si continúa uno que ya se usaba).
4. **Ajustes → Facturación → Ambiente: Producción** (pide confirmación). La franja roja desaparece.
5. Haga una venta pequeña real y verifique que diga «Factura autorizada por el SRI». Desde ese
   momento se vende solo en Facturador SRI.

**Qué pasa con las facturas de pruebas al pasar a Producción**: no son facturas (el SRI de
producción no las conoce). Si quedó alguna sin anular, el sistema la muestra en rojo («Solo PRUEBAS:
no válida»); anúlela. **No pulse «Reintentar envío»** sobre ellas: el sistema las mandaría a
producción como facturas nuevas con su fecha vieja. Si no corrió `limpiar-pruebas.sql`, los números
usados en pruebas quedan sin usar en producción (un salto en la numeración). El SRI no exige
numeración sin saltos en comprobantes electrónicos, pero conviene que la contadora lo sepa.

## 11. Uso diario y respaldos

- Cada equipo: abra la dirección en Chrome y **Instalar** / *Añadir a pantalla de inicio*.
- Si nadie usa la app durante las horas configuradas, se cierra la sesión sola y borra lo guardado
  en el equipo.
- **Ajustes → Respaldo**: descargue un respaldo **cada semana** y guárdelo en el Google Drive del
  dueño (u otro lugar seguro). El plan Free de Supabase no guarda copias que usted pueda bajar, y
  la copia automática a Google Drive todavía no existe en esta versión.

---

## Si algo falla

**`https://SU-DIRECCION/api/salud`** dice qué variables faltan (nunca muestra sus valores).

| Lo que ve | Qué es | Qué hacer |
|---|---|---|
| La app no carga o dice que falta configurar | Faltan variables `NEXT_PUBLIC_…` | Agréguelas en Vercel y **Redeploy** |
| «No hay conexión con el servidor» en todo | El proyecto de Supabase está **pausado** (7 días sin uso en el plan Free) | Supabase → el proyecto → **Restore project**; tarda unos minutos |
| «Correo o contraseña incorrectos» | Usuario mal escrito, o no existe | El propietario lo revisa en Ajustes → Usuarios |
| «Su usuario aún no tiene acceso» | Usuario de Supabase sin perfil | El propietario lo crea desde Ajustes → Usuarios (no desde Supabase) |
| «Este correo no es el que se indicó al instalarlo» | Ingresó con otro correo en el primer uso | Ingrese con el correo del paso 3; si se equivocó de correo, en SQL Editor: `update public.config set propietario_email = 'correo@correcto.com';` |
| Las facturas quedan «Pendiente» con «Falta cargar la firma» | No hay `.p12` | Ajustes → Facturación → subir la firma |
| «No se pudo descifrar la firma» | Cambió `SRI_FIRMA_SECRETO` (o la variable de la que se deriva, ver paso 5) | Vuelva a subir el `.p12` |
| «No hay conexión con el SRI» | El SRI no responde | Reintentar desde Ventas más tarde; la venta ya está guardada |
| «Pudo llegar al SRI… Consultar en el SRI» | Se cortó la red después de enviar | En la venta: **Consultar en el SRI**, luego anular o reenviar |
| 39, 35, 43, 52 del SRI | Firma, estructura, clave repetida, redondeo | `src/lib/sri/README.md` |
| Un error rojo con un mensaje en español | Regla del negocio (stock, precio mínimo, permisos…) | Leer el mensaje: dice qué hacer |

Para soporte: Vercel → Project → **Logs** (errores de las rutas `/api`), Supabase → **Logs**
(Postgres y API).

## Lo que limitan los planes gratuitos

Los límites de cada plan los fija cada proveedor y pueden cambiar; revise sus páginas de precios y
términos antes de instalar.

**Supabase Free**
- El proyecto se **pausa después de 7 días sin uso**. Con el negocio abriendo a diario no pasa; tras
  unas vacaciones largas, al volver: *Restore project*.
- **500 MB** de base de datos. Para un negocio pequeño suele alcanzar varios años (las ventas, el
  kardex y los XML firmados son lo que más crece); revise *Reports → Database* cada semestre.
- Sin copias de seguridad descargables: use **Ajustes → Respaldo** (paso 11).
- Número limitado de proyectos gratuitos activos por cuenta.

**Vercel Hobby**
- **Solo para uso personal, no comercial.** Los términos de Vercel limitan el plan Hobby a proyectos
  personales y no comerciales, y el punto de venta de un negocio es uso comercial. La app funciona
  en Hobby, pero así se incumplen esos términos y Vercel puede suspender el proyecto. Dígaselo al
  dueño y decidan juntos. Las salidas honestas:
  - **Vercel Pro** (de pago; vea el precio vigente en la página de Vercel). No hay que cambiar nada
    de la app.
  - **Otro hospedaje** que permita uso comercial en su plan y corra Next.js 14 con funciones de
    servidor en **Node** (las rutas `/api/sri/*` usan `node:crypto` y no funcionan en un runtime
    Edge): por ejemplo **Netlify**, o **Cloudflare** con el adaptador de OpenNext, o un servidor
    propio con `npm run build && npm start`. Lea los términos y límites del plan que elija y
    pruebe `/api/salud` y una factura en el ambiente de Pruebas antes de usarlo en el negocio.
- Las funciones de servidor tienen un **tiempo máximo** que depende del plan. El envío al SRI está
  hecho para terminar en ~8,5 s; si el SRI tarda más, la factura queda «Enviada» y se consulta
  después.

**Google Drive**: el respaldo es un archivo que se descarga a mano; ocupa poco frente al espacio
gratuito de una cuenta de Google.

## Límites conocidos (decididos, no olvidados)

De la revisión de seguridad independiente, lo que **no** se cambió en esta versión:

- **El cajero puede deducir márgenes**: `config.margenes` y `margen_defecto` son legibles por todos los
  usuarios (los usan las pantallas). No son costos, pero con el precio dan una idea. Moverlos a una
  tabla solo para propietario/contadora queda pendiente.
- **Movimientos (kardex)**: el cajero ve la nota de los movimientos de compra («Fact. … · PROVEEDOR»):
  ve a quién se compró, no a cuánto.
- **Conteo a ciegas**: el cajero no ve el stock del sistema en la pantalla del conteo ni por la API del
  conteo, pero su catálogo local trae el stock de cada producto (lo necesita para vender).
- **Ventas a crédito**: el sistema no lleva el cobro posterior de una venta a crédito (no hay libro
  de cobros). Por eso, por defecto, solo el propietario vende a crédito; para fiar a clientes
  frecuentes (por ejemplo, talleres) use la cuenta abierta, que sí lleva abonos.
- **Cierre de caja y notas de crédito**: si se devuelve dinero por una nota de crédito, el cierre de
  caja del día no lo resta (anótelo aparte).
- **Cambio de RUC** después de emitir: los XML ya firmados con el RUC anterior no se reutilizan bien;
  no cambie el RUC con facturas pendientes.
- **Librería de Excel (SheetJS 0.18.5)** tiene avisos de seguridad públicos; solo la usa el
  propietario para leer archivos de Excel (reportes de Kohinor u hojas propias) en su propio
  navegador. Actualizar a SheetJS ≥ 0.20.2 requiere bajarla de cdn.sheetjs.com (no está en npm);
  queda pendiente.
- **Sesión en un equipo compartido**: la sesión dura hasta que se pulsa *Salir* o pasan las horas
  configuradas sin uso. En el computador del facturador, que cada persona use su usuario y pulse
  *Salir* al irse.
- Al **salir** con artículos de un conteo todavía sin enviar, esos conteos del equipo se borran (la
  pantalla avisa «No cierre esta pantalla» mientras haya pendientes).
