# Facturador SRI

**Punto de venta, inventario y facturación electrónica del SRI para pequeños negocios en Ecuador.
Código abierto y sin mensualidad.**

> Facturador SRI es un proyecto independiente de código abierto. No es un producto del Servicio de
> Rentas Internas (SRI) ni está afiliado a él; usa los servicios web públicos del SRI para autorizar
> las facturas, como cualquier sistema de facturación.

Facturador SRI nació para ayudar a un almacén de barrio en Quito que pagaba $130 al mes por su sistema de
facturación. Desde noviembre de 2026 factura en el ambiente de Producción del SRI. Lo publicamos para
que cualquier negocio pequeño pueda usarlo y cualquier técnico pueda instalarlo.

Creado por [mentoria.build](https://mentoria.build).

---

## Para el dueño del negocio: qué hace

| Necesita | Facturador SRI lo hace así |
|---|---|
| **Facturar rápido** | Busca el producto escribiendo lo que pide el cliente, pone la cédula y cobra. La factura sale autorizada por el SRI en menos de un minuto. |
| **Imprimir o mandar la factura** | Ticket de 80 mm para impresora térmica, o envío por WhatsApp. |
| **Notas de crédito** | Devoluciones con nota de crédito electrónica. |
| **Saber qué tiene** | Inventario con stock, tomas de inventario (conteos) y ajustes con motivo. |
| **Registrar compras** | Carga la factura del proveedor desde el XML del SRI y suma el stock. |
| **Fiar y cobrar** | Cuentas abiertas con abonos. |
| **Cuadrar la caja** | Cierre de caja, reporte de IVA del mes y márgenes por producto. |
| **Que cada quien vea lo suyo** | Tres perfiles: dueño, cajero y contadora. El cajero nunca ve costos. |
| **Venir de otro sistema** | Importa productos, clientes y compras desde una hoja de Excel o desde los reportes de Kohinor. |
| **Usarlo en el celular** | Funciona en la PC y en el teléfono, como aplicación. Buscar productos funciona aunque se caiga el internet. |

Está pensado para personas que no son técnicas: letra grande, botones grandes y pocos pasos.

### Lo que sí cuesta (y lo que no)

- **El programa: $0.** No hay licencia ni mensualidad.
- **La firma electrónica (.p12): la paga usted a la entidad que la emite**, como con cualquier sistema.
  Con Facturador SRI, usted mismo la sube en *Ajustes → Facturación electrónica*: elige el archivo, escribe
  la clave y listo. Nadie tiene que cobrarle por ese paso.
- **El servidor:** con los planes gratuitos de Supabase y Vercel puede costar $0. Lea
  [«Lo que limitan los planes gratuitos»](docs/PUESTA-EN-MARCHA.md#lo-que-limitan-los-planes-gratuitos):
  el plan gratuito de Vercel es para uso no comercial, y ahí explicamos las alternativas.

### Lo que necesita para empezar

1. Su RUC y su clave del SRI en Línea.
2. Su firma electrónica en archivo (.p12) y su clave.
3. Un correo de Gmail (para las cuentas gratuitas y los respaldos).
4. Una persona que sepa de computadoras para la instalación, una sola vez.

### Importante

- **Usted es el emisor.** Las facturas salen a su nombre y con su firma, como con cualquier sistema.
  Este proyecto no es un proveedor de facturación ni da soporte contratado.
- **Pruebe primero.** La guía empieza en el ambiente de **pruebas** del SRI y solo después pasa a
  Producción. Consulte con su contador o contadora antes del cambio.
- **Respaldos.** Descargue el respaldo cada semana y guárdelo en su Google Drive
  (*Ajustes → Respaldo*).

---

## Para el técnico: cómo instalarlo

Toda la instalación está en **[`docs/PUESTA-EN-MARCHA.md`](docs/PUESTA-EN-MARCHA.md)**, paso a paso:

1. Crear el proyecto en Supabase y cerrar los registros públicos.
2. Correr `supabase/instalar.sql` en el SQL Editor, con el correo del dueño.
3. Publicar en Vercel con cuatro variables (ver `.env.example`).
4. Primer ingreso del dueño, datos del negocio y firma.
5. Carga inicial de productos y clientes.
6. Primera factura en el ambiente de pruebas del SRI.
7. Día del cambio a Producción.

**Stack:** Next.js 14, Supabase (Postgres con RLS y funciones RPC), firma XAdES-BES en el servidor con
`node-forge`, catálogo local en IndexedDB.

### Documentación

| Archivo | Para qué |
|---|---|
| [`docs/PUESTA-EN-MARCHA.md`](docs/PUESTA-EN-MARCHA.md) | Despliegue real, revisiones y límites conocidos |
| [`docs/ESPEC.md`](docs/ESPEC.md) | El contrato: roles, tablas, funciones y reglas del SRI |
| [`docs/UI.md`](docs/UI.md) | Kit de interfaz y capa de datos |
| [`docs/IMPORTACION.md`](docs/IMPORTACION.md) | Importar desde Excel o Kohinor |
| [`src/lib/sri/README.md`](src/lib/sri/README.md) | Facturación electrónica: qué está verificado |
| [`dev/README.md`](dev/README.md) | Base de datos local sin Docker |

### Desarrollo local

Requisitos: Node 20 o superior y Postgres 16 (para la pila local).

```bash
npm install
npm run pila              # base de datos local (Postgres + PostgREST), ver dev/
cp dev/claves.env .env.local
npm run dev               # http://localhost:3000
```

Usuarios de prueba de la pila local: `propietario@facturador.test`, `cajero@facturador.test`,
`contadora@facturador.test` (contraseña `facturador1234`). Las claves de `dev/` son solo para su
computadora; nunca las use en un servidor real.

| Comando | Qué hace |
|---|---|
| `npm run typecheck` | Revisa los tipos |
| `npm run test:unit` | Pruebas de librerías: precios, búsqueda, SRI, importación, CSV |
| `npm run test:db` | Pruebas de las funciones SQL |
| `npm run build` | Compila para producción |
| `npm run test:e2e` | Pruebas de punta a punta sobre el build (reinicia la base local) |
| `node scripts/armar-instalar.mjs` | Regenera `supabase/instalar.sql` desde las migraciones |

### Instalar en el teléfono

Abra la dirección en Chrome o Safari y use *Añadir a pantalla de inicio*.

---

## Seguridad

- La firma .p12 se guarda cifrada (AES-256-GCM) con la clave `SRI_FIRMA_SECRETO`, que solo vive en el
  servidor. Nunca suba un .p12, una clave ni un archivo `.env` a este repositorio.
- Si encuentra una falla de seguridad, no abra un issue público: escriba por mentoria.build.

## Licencia

[GNU AGPL v3](LICENSE). Puede usarlo, copiarlo, modificarlo e instalarlo para sus clientes, gratis.
Si lo ofrece como servicio en línea con cambios, tiene que publicar esos cambios con la misma
licencia. Así nadie puede cerrarlo y volver a cobrarlo como un sistema privado.

Se entrega **sin garantía**. Usted responde por sus facturas ante el SRI, como con cualquier sistema.

---

Creado por [mentoria.build](https://mentoria.build): mentoría y co-construcción con IA para dueños de
negocio.
