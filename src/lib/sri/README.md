# `src/lib/sri` — facturación electrónica (esquema offline del SRI)

Módulos puros de TypeScript (sin Next.js). Se usan desde las rutas de servidor
`/api/sri/*` con runtime **Node** (no Edge: la firma usa `node:crypto` y
`node-forge`).

## Cómo encajan las piezas

```
datos de la venta (ventas + venta_items + config)
   │
   ├─ calcularFactura(datos) ─────────► claveAcceso, totales (para cruzar con la base)
   ├─ construirFacturaXml(datos) ─────► XML sin firmar, canónico, v1.1.0
   │    (construirNotaCreditoXml para NC)
   ├─ firmarXml(xml, p12, clave) ─────► XML firmado XAdES-BES
   ├─ emitir(firmado, clave, ambiente) ► AUTORIZADO | EN_PROCESO | DEVUELTA | NO_AUTORIZADO | ERROR_RED | ERROR_PARSEO
   │    = enviarRecepcion + consultarAutorizacion (con reintentos dentro de ~8,5 s)
   └─ datosRide({ xml, numeroAutorizacion, fechaAutorizacion }) ► textos del ticket de 80 mm

compras: parsearComprobanteXml(xml) · parsearReporteRecibidos(txt) · decodificarReporte(buffer)
config:  leerCertificado(p12, clave) → titular, ruc, emisor, vigencia, serial
```

| Archivo | Qué hace |
|---|---|
| `comun.ts` | Redondeo decimal exacto, fechas de Ecuador (UTC-5 fijo), limpieza y escape de texto |
| `claveAcceso.ts` | Generar / validar (módulo 11) / desarmar la clave de 49 dígitos |
| `comprobante.ts` | Emisor, comprador, tarifas de IVA, cálculo de líneas y totales, infoTributaria, infoAdicional |
| `xmlFactura.ts`, `xmlNotaCredito.ts` | XML de factura (01) y nota de crédito (04), versión 1.1.0 |
| `c14n.ts` | Canonicalización C14N para comprobantes sin espacios de nombres |
| `firma.ts` | Lectura del .p12 y firma XAdES-BES |
| `envio.ts` | SOAP de recepción y autorización, `emitir`, catálogo de errores |
| `recibidos.ts` | XML de proveedores y reporte TXT del portal |
| `ride.ts` | Datos del RIDE |

### Reglas que la ruta `/api/sri/emitir` debe respetar

1. **La clave de acceso se calcula una vez y se guarda** (`ventas.clave_acceso`)
   antes de enviar. En reintentos se pasa `claveAcceso` y la **misma fecha de
   emisión de la venta** (no "ahora"): si algo cambió, `construirFacturaXml`
   lanza error en vez de producir otra clave para el mismo secuencial.
   El código numérico por defecto es determinista (hash de RUC + serie +
   secuencial), así que aun sin guardar la clave sale igual.
2. **Guardar el XML firmado** (`venta_xml.xml_firmado`) y reenviar ESE mismo en
   los reintentos. Si llegó antes, el SRI contesta 43 y `emitir` pasa a
   consultar la autorización: es idempotente.
3. Qué hacer con cada estado:

| `estado` | `sri_estado` sugerido | Acción |
|---|---|---|
| `AUTORIZADO` | `autorizada` | Guardar `numeroAutorizacion`, `fechaAutorizacion`, `xmlAutorizado` |
| `EN_PROCESO` | `enviada` | Consultar luego (`consultarAutorizacion`) |
| `ERROR_RED` | `pendiente` | Reintentar `emitir` con el mismo XML firmado |
| `DEVUELTA` | `rechazada` | No existe en el SRI: corregir y reenviar (misma clave si no cambia la fecha) |
| `NO_AUTORIZADO` | `rechazada` | Ese secuencial queda quemado: corregir y emitir con secuencial nuevo |
| `ERROR_PARSEO` | `pendiente` | Respuesta que no entendemos: revisar `mensajes` (bug nuestro) |

`textoMensajes(r.mensajes)` da una línea para `ventas.sri_mensaje`, con la
explicación en español de los errores conocidos (`ERRORES_SRI`).

4. Totales: pase `totalesEsperados` con lo que calculó la base de datos
   (`subtotal_iva`, `subtotal_0`, `descuento`, `iva`, `total`) y
   `items[].totalEsperado` (`venta_items.total`). Si no coinciden al centavo,
   se lanza `ErrorSri`: el XML nunca dice algo distinto a la venta.

### Cómo lo aplica `/api/sri/emitir` (desde la integración, 0011)

- Antes de enviar marca `sri_enviado = true` (el XML pudo llegar); DEVUELTA lo vuelve `false`.
  Una venta `enviada` o `pendiente` con `sri_enviado` no se anula ni se reenvía desde la pantalla
  sin antes **consultar** (`{tipo, id, solo_consultar: true}` → `consultarAutorizacion` por clave:
  AUTORIZADO / EN PROCESO / NO AUTORIZADO / sin comprobantes = el SRI no la tiene).
- `sri_ambiente` (dígito 24 de la clave). Lo autorizado en **pruebas** no vale en producción: con
  `ambiente_sri = 2` se vuelve a emitir con clave nueva (dígito 2). La app lo muestra en rojo.
- NO AUTORIZADO: `rechazada` con mensaje que empieza «NO AUTORIZADA por el SRI» y no se reenvía
  (el número quedó usado: anular y volver a vender). DEVUELTA sí se reenvía.
- El correo del comprador va una sola vez en `infoAdicional`; el tipo de identificación sale de
  `clientes.tipo_id` (si falta, de la forma del número).
- Pruebas: `tests/e2e/integracion.mjs` recorre caja → firma → envío → autorización → ticket → NC,
  rechazo y consulta contra un SRI falso (`tests/e2e/sri-falso.mjs`).

## Decisiones

- **Versión 1.1.0** (factura y NC): permite 6 decimales en cantidad y precio
  unitario (los precios van con 4), es la más usada y la que la ficha técnica
  documenta como base. La 2.x agrega reembolsos/comercio exterior/subsidios que
  aquí no se usan.
- **Firma hecha a mano con node-forge** en lugar de `ec-sri-invoice-signer`
  (MIT, mantenido, v1.8.3 de nov-2026). Se revisó su código:
  - con un .p12 de **Banco Central con varios key bags** toma el primer
    certificado del archivo como el del firmante, sin comprobar que
    corresponda a la clave elegida (aquí se empareja por módulo RSA);
  - el emisor (`X509IssuerName`) se arma con nombres cortos de forge y solo
    corrige `E=`; los atributos sin nombre RFC 2253 salen como
    `2.5.4.97=texto` (organizationIdentifier, p. ej. Uanataca) o
    `serialName=…` (serialNumber, p. ej. ANF). Probado con Java 21:
    `new X500Principal("…,2.5.4.97=VATEC-…,…").equals(emisorReal)` da
    **false** y `serialName=` lanza excepción. Aquí se emite exactamente lo que
    da `X500Principal.getName()` (OID=#hex), y el test Java lo comprueba;
  - trae fast-xml-parser 5, xml-crypto y xmldom en producción para lo que aquí
    son ~400 líneas con tests independientes.
  Si algún día se quiere cambiar, `firmarXml(xml, p12, clave)` es la única
  función que la ruta usa: se reemplaza por dentro sin tocar nada más.
- **El XML sale ya canónico** (sin espacios, sin autocerradas, escape C14N). El
  firmador igual canonicaliza la entrada y envía esa forma, así lo firmado y lo
  enviado son idénticos.
- **Fecha**: Ecuador continental, UTC-5 fijo (sin depender del ICU del servidor).

## Qué está verificado y qué no

**En uso real**: desde el 27 de noviembre de 2026, el sistema factura en el ambiente de
**Producción** del SRI en un negocio real de Quito.

Verificado por tests (`npm run test:unit`, archivos `tests/unit/sri*.test.ts`):

- Clave de acceso: módulo 11, ida y vuelta, y regeneración exacta de una clave
  **real** autorizada por el SRI (factura de un emisor de terceros).
- XML: estructura, decimales, totales, escape, RUC Proveedor; **valida contra
  los XSD** `factura_V1.1.0.xsd` y `NotaCredito_V1.1.0.xsd` con xmllint
  (libxml2), en dos copias públicas del XSD (ver `tests/unit/fixtures/sri/FUENTES.txt`),
  y el XML firmado contra el XSD que incluye `ds:Signature`.
- Firma, por cuatro caminos independientes del firmador: xml-crypto
  (`checkSignature`), digests y RSA-SHA1 recalculados con node:crypto/OpenSSL,
  C14N de libxml2 (lxml) y **Java XMLDSig + `X500Principal`** (misma familia de
  librerías que el validador del SRI). Incluye .p12 de openssl legado
  (RC2/3DES) y moderno (AES/PBES2, MAC SHA-256), uno estilo Banco Central con
  dos key bags, clave errada y certificado vencido. El certificado incrustado
  es byte a byte el original.
- Envío: máquina de estados con respuestas SOAP simuladas (RECIBIDA, DEVUELTA
  43 y otras, AUTORIZADO con CDATA, EN PROCESO, 0 comprobantes, Fault, HTTP 500,
  timeout, caída).

Sin prueba automática (los tests no tienen red al SRI ni un certificado real). El uso en
Producción cubre el camino normal con el certificado de un solo negocio; estos puntos no se han
comprobado uno por uno:

- Que el SRI acepte la firma con certificados de **otras** entidades certificadoras. El formato
  del emisor de cada una se probó contra Java, no contra el SRI.
- Que el SRI acepte `<tarifa>` dentro de `totalImpuesto` de la factura (el XSD
  lo permite; muchos emisores no lo mandan).
- La tolerancia del SRI entre la suma del IVA por línea y el IVA total (se
  calcula el total sobre la suma de bases; con muchas líneas pueden diferir
  por centavos de la suma línea a línea).
- El catálogo `ERRORES_SRI`: sale de la ficha técnica; los textos exactos del
  SRI pueden variar.
- Lectura de .p12 reales de entidades distintas a la del negocio que lo usa en
  Producción (Banco Central / Security Data / ANF / Uanataca): solo con imitaciones.

## Checklist de la primera prueba real (ambiente de pruebas)

Antes:
1. En el portal del SRI (SRI en línea → Facturación electrónica), con el RUC
   del negocio: aceptar el acuerdo de medios electrónicos y **solicitar el
   ambiente de pruebas**. Sin eso el SRI devuelve error 27/28/37.
2. Tener el .p12 y su clave. En la pantalla de configuración, `leerCertificado`
   debe mostrar titular, el RUC del negocio, emisor y vigencia. Si dice "clave
   incorrecta", probar la clave a mano en otra herramienta antes de seguir.
3. `config.ambiente_sri = 1`, el establecimiento del RUC y un punto de emisión
   que ningún otro sistema use (ver `docs/PUESTA-EN-MARCHA.md` §7),
   `obligado_contabilidad` y `leyenda_regimen` según el RUC (ver "Qué pedir al
   dueño").

Prueba:
4. Emitir una factura a **cédula real** (no consumidor final), una línea con
   IVA 15 % y otra con 0 %, valor pequeño.
5. Guardar y revisar en local, antes de mirar la respuesta:
   - el XML firmado valida con `xmllint --schema tests/unit/fixtures/sri/xsd/factura_V1.1.0.xsd`;
   - `java tests/unit/fixtures/sri/java/VerificarFirma.java firmado.xml` imprime `OK`
     (comprueba la firma Y que el emisor del certificado real quede bien escrito).
6. Resultado esperado: `AUTORIZADO` en pocos segundos (o `EN_PROCESO` y luego
   `AUTORIZADO` al consultar). Si sale:
   - **39 firma inválida** → mirar `X509IssuerName` contra
     `openssl x509 -in cert.pem -noout -issuer -nameopt RFC2253` y el resultado
     del verificador Java; revisar que se eligió el certificado de firma.
   - **35 estructura** → `informacionAdicional` dice qué elemento; contrastar con el XSD.
   - **43** en la primera vez → esa clave ya existía: revisar secuenciales.
   - **52 diferencias** → revisar redondeos (ver "NO verificado").
7. Repetir **el mismo envío**: debe volver 43 y `emitir` terminar en
   `AUTORIZADO` (prueba de idempotencia).
8. Emitir una **nota de crédito** sobre esa factura y una factura a
   **consumidor final** (≤ $50).
9. Consultar la factura en el portal del SRI (pruebas) y comparar el RIDE.
10. Solo después: `ambiente_sri = 2` (producción). La clave cambia (dígito de
    ambiente), así que no hay choque con lo de pruebas.

## Qué pedir al dueño

- **Entidad certificadora** del .p12 (Banco Central, Security Data, ANF,
  Uanataca, otra) y si es archivo o token. Solo sirve archivo .p12/.pfx.
- **Régimen**: RIMPE emprendedor → leyenda `CONTRIBUYENTE RÉGIMEN RIMPE`;
  RIMPE negocio popular → `CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE` (ojo:
  una de las copias del XSD solo admite la primera; los negocios populares
  normalmente emiten notas de venta); régimen general → vacío.
- **Obligado a llevar contabilidad**: SI/NO (sale en el RUC).
- Si es **contribuyente especial** o **agente de retención** (número de resolución).
- Establecimiento y punto de emisión registrados para facturación electrónica.
