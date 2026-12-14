# Instalación fácil — Facturador SRI

Guía para instalar **Facturador SRI** usted mismo, sin saber programar, con cuentas gratuitas.
No hay que copiar claves ni escribir comandos: Vercel publica la aplicación, crea la base de datos
en Supabase y conecta las dos. Usted solo inventa una clave y, al final, llena un formulario.

Si prefiere hacerlo a mano o es técnico, use la guía manual:
[`docs/PUESTA-EN-MARCHA.md`](PUESTA-EN-MARCHA.md).

**Antes de empezar, lea esto:**

- **El plan gratuito de Vercel es para uso personal, no comercial.** Un punto de venta de un negocio
  es uso comercial. La aplicación funciona en ese plan, pero así se incumplen los términos de Vercel.
  Lea [«Lo que limitan los planes gratuitos»](PUESTA-EN-MARCHA.md#lo-que-limitan-los-planes-gratuitos)
  y decida con calma (ahí están las alternativas).
- **Las primeras facturas, siempre en el ambiente de pruebas del SRI.** El sistema empieza así.
  Pase a Producción solo después de probar, y consúltelo con su contador o contadora.
- **Usted es el emisor.** Las facturas salen a su nombre y con su firma.

**Necesita:**

- Un correo y una cuenta de **GitHub** (es gratis; Vercel guarda ahí su copia del programa).
- Unos 15 minutos.
- Para facturar después: su firma electrónica (.p12) y su clave.

---

## 1. Pulse el botón «Deploy»

En la página principal del proyecto (el archivo `README.md`), en la sección
**«Instalación fácil»**, pulse el botón **Deploy**.

Se abre la página de Vercel para crear un proyecto nuevo.

## 2. Entre a Vercel y conecte GitHub

Si no tiene cuenta en Vercel, créela. Vercel le pide conectar su cuenta de GitHub: acepte.
Vercel hace una copia del programa en su GitHub (un repositorio a su nombre).

Si le pide un nombre para el repositorio o el proyecto, deje `facturador-sri`.

## 3. Cree la base de datos de Supabase

Vercel le pide agregar **Supabase** (la base de datos) al proyecto. Siga los pasos que le muestra:

- Si le pregunta por un plan, elija el **gratuito**.
- Si le pregunta por la región, elija una del **este de Estados Unidos** (por ejemplo,
  *East US / North Virginia*): queda cerca de Ecuador.

No tiene que copiar nada: Vercel guarda solo los datos de conexión de la base en el proyecto.

## 4. Invente la clave de instalación

Vercel le muestra un campo llamado **`CLAVE_INSTALACION`**, con el texto
*«Inventa una palabra o frase secreta. La vas a escribir una sola vez para instalar el sistema.»*

- Escriba una frase que solo usted sepa, de varias palabras. Por ejemplo, algo como
  `el gato de mi abuela come mote` (no use este ejemplo: invente la suya).
- **Anótela.** La va a necesitar en el paso 6.
- No use su contraseña del banco ni la de su correo.

Pulse **Deploy**.

## 5. Espere a que termine

Vercel prepara la aplicación. Tarda unos minutos. Al terminar, le muestra la dirección de su sistema,
algo como `https://facturador-sri-xxxx.vercel.app`. **Guarde esa dirección**: es la de su sistema.

Ábrala. Como el sistema todavía no está instalado, lo lleva solo a la pantalla
**«Instalar el sistema»**. Si no, escriba al final de la dirección `/instalar`
(por ejemplo `https://facturador-sri-xxxx.vercel.app/instalar`).

## 6. Instale el sistema

En la pantalla **«Instalar el sistema»** llene:

| Campo | Qué escribir |
|---|---|
| **Clave de instalación** | La frase que inventó en el paso 4, igualita. |
| **Correo del dueño** | El correo con el que el dueño va a ingresar al sistema. |
| **Nombre del dueño** | Nombre y apellido. |
| **Contraseña** | Una contraseña nueva, de 8 caracteres o más. Anótela. |

Si quiere ver lo que escribe, marque **«Mostrar lo que escribo»**.

Pulse **Instalar** y espere (puede tardar hasta un minuto; no cierre la pantalla).

Debe ver **«Sistema instalado»**. Pulse **Ir a ingresar** y entre con el correo y la contraseña del
dueño. Usted ya es el **propietario**.

Esto se hace una sola vez. Si alguien vuelve a abrir `/instalar`, verá «El sistema ya está instalado».

## 7. Cierre los registros en Supabase (recomendado, un clic)

El sistema ya impide que un extraño entre o se haga dueño. Aun así, cierre la puerta de los
registros:

1. Abra el panel de Supabase de su base (desde su proyecto en Vercel, en la base de datos de
   Supabase conectada).
2. Vaya a **Authentication → Sign In / Providers**.
3. Apague **Allow new users to sign up** y pulse **Save**.

Los usuarios del negocio (cajero, contadora) los crea usted desde la aplicación, en
**Ajustes → Usuarios**.

## 8. Primeros ajustes y primera factura de prueba

Siga desde el paso 7 de la guía manual: [Ajustes](PUESTA-EN-MARCHA.md#7-ajustes-con-el-dueño),
[Carga inicial de datos](PUESTA-EN-MARCHA.md#8-carga-inicial-de-datos) y
[Primera factura en el ambiente de pruebas](PUESTA-EN-MARCHA.md#9-primera-factura-en-el-ambiente-de-pruebas-del-sri).
En resumen:

1. **Ajustes → Negocio**: datos del negocio, RUC, establecimiento y punto de emisión.
2. **Ajustes → Facturación electrónica**: suba su firma (.p12) y su clave. Deje el ambiente en
   **Pruebas**.
3. Haga una venta de prueba. Mientras esté en Pruebas, arriba sale la franja roja
   «MODO PRUEBAS: estas facturas no son válidas».

**Sobre la firma:** en esta instalación no hace falta crear una clave para guardar la firma: el sistema
la cifra con un secreto que Supabase ya le dio al proyecto en Vercel (`SUPABASE_JWT_SECRET`). Si
algún día ese secreto cambia, el sistema le pedirá volver a subir la firma (.p12) en Ajustes. No se
pierde nada más.

## 9. Respaldos

Cada semana: **Ajustes → Respaldo**, descargue el archivo y guárdelo en su Google Drive.

---

## Si algo falla

Para revisar la configuración, abra `https://SU-DIRECCION/api/salud`: dice qué falta (nunca muestra
claves).

| Lo que ve | Qué hacer |
|---|---|
| «Instalación fácil no activada» | Falta la clave de instalación. En Vercel: su proyecto → **Settings → Environment Variables**, agregue `CLAVE_INSTALACION` con su frase y luego **Deployments → ⋯ → Redeploy**. |
| «La clave de instalación no es correcta» | Escríbala igualita (mayúsculas, tildes y espacios cuentan). La puede ver en Vercel: **Settings → Environment Variables**. Tras cada error, el sistema tarda unos segundos en responder: es a propósito. |
| «No se pudo conectar a la base de datos» | Revise en Vercel que Supabase esté conectado al proyecto. Si el proyecto de Supabase está pausado (pasa tras 7 días sin uso en el plan gratuito), restáurelo desde el panel de Supabase y vuelva a intentar. |
| «La base quedó instalada, pero…» | Pulse **Instalar** otra vez con los **mismos** datos: el sistema completa lo que faltó. |
| «El sistema ya está instalado con otro correo de dueño» | Use el correo que escribió la primera vez. Si ese correo estaba mal escrito, pida ayuda a un técnico (guía manual, «Si algo falla»). |
| «El sistema ya está instalado» | Ya está listo: ingrese en la pantalla de ingreso con el correo y la contraseña del dueño. |
| Olvidó la contraseña del dueño | Pida ayuda a un técnico: se cambia desde el panel de Supabase (Authentication → Users). |
| «No se pudo descifrar la firma» | Cambió el secreto del que se cifra la firma. Vuelva a subir el .p12 en **Ajustes → Facturación electrónica**. |

Más casos en [«Si algo falla» de la guía manual](PUESTA-EN-MARCHA.md#si-algo-falla).
