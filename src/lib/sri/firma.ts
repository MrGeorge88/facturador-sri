/**
 * Firma XAdES-BES "enveloped" de comprobantes, como la exige el SRI.
 *
 * Hecha a mano con node-forge (sin dependencias nuevas). Por qué no
 * `ec-sri-invoice-signer`: ver README.md de esta carpeta. En corto: con varios
 * key bags (Banco Central) empareja la clave con el PRIMER certificado del
 * archivo aunque no le corresponda, y trae fast-xml-parser 5 + xml-crypto +
 * xmldom solo para lo que aquí son ~300 líneas auditables.
 *
 * Estructura (la "clásica" que usan todas las implementaciones ecuatorianas):
 *
 *   <ds:Signature xmlns:ds xmlns:etsi Id="Signature…">
 *     <ds:SignedInfo Id="Signature-SignedInfo…">
 *       CanonicalizationMethod c14n-20010315 · SignatureMethod rsa-sha1
 *       Reference → #…SignedProperties  (Type …#SignedProperties)
 *       Reference → #Certificate…        (KeyInfo)
 *       Reference → #comprobante         (transform enveloped-signature)
 *     <ds:SignatureValue>
 *     <ds:KeyInfo Id="Certificate…"> X509Data + KeyValue/RSAKeyValue
 *     <ds:Object> etsi:QualifyingProperties / SignedProperties
 *         SigningTime · SigningCertificate (CertDigest sha1 + IssuerSerial)
 *         DataObjectFormat ("contenido comprobante", text/xml)
 *
 * EL detalle que rompe a todo el mundo: los digests de SignedProperties y de
 * KeyInfo, y la firma de SignedInfo, se calculan sobre su forma canónica
 * INCLUSIVA, que lleva copiadas las declaraciones xmlns:ds y xmlns:etsi
 * heredadas del <ds:Signature> (C14N 1.0 renderiza en el elemento raíz del
 * subárbol todos los espacios de nombres en alcance). Por eso las tres formas
 * canónicas se arman con esas dos declaraciones en la etiqueta de apertura.
 * Como todo el bloque se genera ya canónico (atributos en orden, sin
 * autocerradas, sin espacios), la forma canónica es esa cadena más las
 * declaraciones. Los tests lo verifican contra xml-crypto y libxml2.
 */

import forge from 'node-forge';
import { randomInt } from 'node:crypto';
import { canonicalizarDocumento } from './c14n';
import { ErrorSri, instanteEcuador } from './comun';

const NS_DS = 'http://www.w3.org/2000/09/xmldsig#';
const NS_ETSI = 'http://uri.etsi.org/01903/v1.3.2#';
const ALG_C14N = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
const ALG_RSA_SHA1 = 'http://www.w3.org/2000/09/xmldsig#rsa-sha1';
const ALG_SHA1 = 'http://www.w3.org/2000/09/xmldsig#sha1';
const ALG_ENVELOPED = 'http://www.w3.org/2000/09/xmldsig#enveloped-signature';
const TIPO_SIGNED_PROPS = 'http://uri.etsi.org/01903#SignedProperties';
const XMLNS_DS_ETSI = `xmlns:ds="${NS_DS}" xmlns:etsi="${NS_ETSI}"`;

const RAICES_FIRMABLES = ['factura', 'notaCredito', 'notaDebito', 'comprobanteRetencion', 'guiaRemision', 'liquidacionCompra'];

// ---------------------------------------------------------------------------
// Lectura del .p12
// ---------------------------------------------------------------------------

interface Par {
  clave: forge.pki.rsa.PrivateKey;
  cert: forge.pki.Certificate;
  nombreBag: string;
}

export interface CertificadoCargado {
  clave: forge.pki.rsa.PrivateKey;
  cert: forge.pki.Certificate;
  /** DER del certificado (bytes binarios en string de forge). */
  der: string;
  /** Todos los certificados del archivo (cadena). */
  cadena: forge.pki.Certificate[];
}

function aBinario(p12: Buffer | Uint8Array | ArrayBuffer | string): string {
  if (typeof p12 === 'string') {
    // base64 (como se guarda cifrado en sri_firma tras descifrar)
    return Buffer.from(p12, 'base64').toString('binary');
  }
  const buf = p12 instanceof ArrayBuffer ? Buffer.from(new Uint8Array(p12)) : Buffer.from(p12 as Uint8Array);
  return buf.toString('binary');
}

function usoDeClave(cert: forge.pki.Certificate): { firma: boolean; noRepudio: boolean; cifrado: boolean; esCA: boolean } {
  const ku = cert.getExtension('keyUsage') as any;
  const bc = cert.getExtension('basicConstraints') as any;
  return {
    firma: !!ku?.digitalSignature,
    noRepudio: !!ku?.nonRepudiation,
    cifrado: !!(ku?.keyEncipherment || ku?.dataEncipherment),
    esCA: !!bc?.cA,
  };
}

/**
 * Abre el .p12 y elige el par (clave privada, certificado) de FIRMA.
 *
 * - Empareja cada clave con SU certificado por módulo RSA (no por posición).
 * - Banco Central trae varios key bags (firma y cifrado): se prefiere el bag
 *   con friendlyName "Signing Key", luego el certificado con keyUsage
 *   digitalSignature/nonRepudiation, luego el vigente y el que vence más tarde.
 * - Security Data, ANF, Uanataca: un solo bag; cae solo.
 * - Cifrado: node-forge abre PKCS#12 con RC2-40/3DES (legado) y PBES2/AES con
 *   MAC SHA-256 (OpenSSL 3); ambos casos tienen test con archivos de openssl.
 */
export function cargarP12(p12: Buffer | Uint8Array | ArrayBuffer | string, clave: string): CertificadoCargado {
  let asn1: forge.asn1.Asn1;
  try {
    asn1 = forge.asn1.fromDer(aBinario(p12));
  } catch {
    throw new ErrorSri('El archivo no es un certificado .p12/.pfx válido.');
  }
  let pfx: forge.pkcs12.Pkcs12Pfx;
  try {
    pfx = forge.pkcs12.pkcs12FromAsn1(asn1, false, clave ?? '');
  } catch (e: any) {
    const m = String(e?.message ?? e);
    if (/password|MAC|decrypt|Too few bytes|Unparsed DER|Invalid|padding/i.test(m)) {
      throw new ErrorSri('La clave del certificado es incorrecta (o el archivo .p12 está dañado).');
    }
    throw new ErrorSri(`No se pudo abrir el certificado .p12: ${m}`);
  }

  const keyBags = [
    ...(pfx.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ?? []),
    ...(pfx.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? []),
  ];
  const certBags = pfx.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [];
  const certs = certBags.map((b) => b.cert).filter((c): c is forge.pki.Certificate => !!c);
  if (keyBags.length === 0) throw new ErrorSri('El archivo .p12 no contiene ninguna clave privada.');
  if (certs.length === 0) throw new ErrorSri('El archivo .p12 no contiene ningún certificado.');

  const pares: Par[] = [];
  for (const kb of keyBags) {
    const k = kb.key as forge.pki.rsa.PrivateKey | undefined;
    if (!k || !(k as any).n) continue;
    const cert = certs.find((c) => {
      const pub = c.publicKey as forge.pki.rsa.PublicKey;
      return !!(pub as any)?.n && pub.n.equals(k.n) && pub.e.equals(k.e);
    });
    if (cert) pares.push({ clave: k, cert, nombreBag: String(kb.attributes?.friendlyName?.[0] ?? '') });
  }
  if (pares.length === 0) {
    throw new ErrorSri('El archivo .p12 no contiene una clave privada RSA que corresponda a alguno de sus certificados.');
  }

  const ahora = Date.now();
  const puntaje = (p: Par) => {
    const u = usoDeClave(p.cert);
    let s = 0;
    if (/signing|firma/i.test(p.nombreBag)) s += 16;
    if (/encrypt|cifrado/i.test(p.nombreBag)) s -= 16;
    if (u.firma) s += 8;
    if (u.noRepudio) s += 4;
    if (u.cifrado && !u.firma) s -= 8;
    if (u.esCA) s -= 32;
    if (p.cert.validity.notBefore.getTime() <= ahora && ahora <= p.cert.validity.notAfter.getTime()) s += 2;
    return s;
  };
  pares.sort((a, b) => puntaje(b) - puntaje(a) || b.cert.validity.notAfter.getTime() - a.cert.validity.notAfter.getTime());
  const elegido = pares[0];
  const der = forge.asn1.toDer(forge.pki.certificateToAsn1(elegido.cert)).getBytes();
  autoverificarDer(der, elegido.cert, certs);
  return { clave: elegido.clave, cert: elegido.cert, der, cadena: certs };
}

/**
 * node-forge no guarda los bytes originales del certificado: los vuelve a
 * codificar. Para un certificado DER correcto (todos los de las CA) es
 * idéntico, pero si una CA codificó algo raro el certificado quedaría con la
 * firma de la CA rota y el SRI respondería "firma inválida". Si la CA emisora
 * viene en el .p12 (Banco Central y Security Data la incluyen), comprobamos
 * que su firma sigue validando sobre los bytes re-codificados.
 */
function autoverificarDer(der: string, cert: forge.pki.Certificate, cadena: forge.pki.Certificate[]): void {
  const emisor = cadena.find((c) => c !== cert && c.subject.hash === cert.issuer.hash);
  if (!emisor) return;
  let ok = false;
  try {
    const reparseado = forge.pki.certificateFromAsn1(forge.asn1.fromDer(der));
    ok = emisor.verify(reparseado);
  } catch {
    ok = false;
  }
  if (!ok) {
    throw new ErrorSri(
      'El certificado del .p12 no se pudo reproducir byte a byte (su firma de la CA no valida tras leerlo). ' +
        'Avise a soporte: hay que leer el certificado con otra herramienta.'
    );
  }
}

// ---------------------------------------------------------------------------
// Datos del certificado
// ---------------------------------------------------------------------------

/** Atributos que Java (X500Principal.getName(RFC2253)) escribe por nombre. El resto va como OID=#hex. */
const NOMBRES_RFC2253: Record<string, string> = {
  '2.5.4.3': 'CN',
  '2.5.4.6': 'C',
  '2.5.4.7': 'L',
  '2.5.4.8': 'ST',
  '2.5.4.10': 'O',
  '2.5.4.11': 'OU',
  '2.5.4.9': 'STREET',
  '0.9.2342.19200300.100.1.25': 'DC',
  '0.9.2342.19200300.100.1.1': 'UID',
};

function textoDeValor(v: forge.asn1.Asn1): string | null {
  // Etiquetas universales ASN.1: 12 UTF8String, 19 PrintableString, 20 T61String,
  // 22 IA5String, 26 VisibleString, 28 UniversalString, 30 BMPString.
  const bytes = v.value as string;
  if (typeof bytes !== 'string') return null;
  switch (v.type as number) {
    case 12:
      return forge.util.decodeUtf8(bytes);
    case 19:
    case 20:
    case 22:
    case 26:
      return bytes; // ASCII / latin-1 byte a byte
    case 30: {
      let s = '';
      for (let i = 0; i + 1 < bytes.length; i += 2) s += String.fromCharCode((bytes.charCodeAt(i) << 8) | bytes.charCodeAt(i + 1));
      return s;
    }
    case 28: {
      let s = '';
      for (let i = 0; i + 3 < bytes.length; i += 4) {
        s += String.fromCodePoint(
          ((bytes.charCodeAt(i) << 24) | (bytes.charCodeAt(i + 1) << 16) | (bytes.charCodeAt(i + 2) << 8) | bytes.charCodeAt(i + 3)) >>> 0
        );
      }
      return s;
    }
    default:
      return null;
  }
}

function escaparRfc2253(s: string): string {
  let r = s.replace(/[\\,+"<>;=]/g, (c) => `\\${c}`);
  if (r.startsWith('#') || r.startsWith(' ')) r = `\\${r}`;
  if (r.endsWith(' ') && !r.endsWith('\\ ')) r = `${r.slice(0, -1)}\\ `;
  return r;
}

/** Name (ASN.1) → cadena RFC 2253 tal como la produce java X500Principal.getName(). */
export function nombreRfc2253(nombre: forge.asn1.Asn1): string {
  const rdns = (nombre.value as forge.asn1.Asn1[]).map((set) =>
    (set.value as forge.asn1.Asn1[])
      .map((atv) => {
        const [oidNodo, valor] = atv.value as forge.asn1.Asn1[];
        const oid = forge.asn1.derToOid(oidNodo.value as string);
        const corto = NOMBRES_RFC2253[oid];
        const texto = corto ? textoDeValor(valor) : null;
        if (corto && texto != null) return `${corto}=${escaparRfc2253(texto)}`;
        return `${oid}=#${forge.util.bytesToHex(forge.asn1.toDer(valor).getBytes())}`;
      })
      .join('+')
  );
  // RFC 2253: del RDN más específico al más general (orden inverso al DER).
  return rdns.reverse().join(',');
}

function nodoEmisor(cert: forge.pki.Certificate): forge.asn1.Asn1 {
  const tbs = (cert as any).tbsCertificate as forge.asn1.Asn1 | undefined;
  const asn = tbs ?? (forge.pki as any).getTBSCertificate(cert);
  const hijos = asn.value as forge.asn1.Asn1[];
  const off = hijos[0].tagClass === forge.asn1.Class.CONTEXT_SPECIFIC ? 1 : 0;
  return hijos[off + 2];
}

export function emisorRfc2253(cert: forge.pki.Certificate): string {
  return nombreRfc2253(nodoEmisor(cert));
}

export function serialDecimal(cert: forge.pki.Certificate): string {
  // forge entrega el serial en hex (complemento a dos, con 00 inicial si hace falta).
  const hex = cert.serialNumber.replace(/^0+(?=.)/, '') || '0';
  return BigInt(`0x${hex}`).toString(10);
}

/** BigInteger de forge → base64 sin ceros a la izquierda (CryptoBinary de XMLDSig). */
function cryptoBinary(n: forge.jsbn.BigInteger): string {
  let hex = n.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  return forge.util.encode64(forge.util.hexToBytes(hex));
}

/** Busca un RUC (13 dígitos terminados en 001) en extensiones y sujeto del certificado. */
function buscarRuc(cert: forge.pki.Certificate): string | undefined {
  // Las CA ecuatorianas ponen el RUC en una extensión privada …3.11 bajo su
  // número de empresa (BCE 1.3.6.1.4.1.37947, Security Data 1.3.6.1.4.1.37746,
  // ANF 1.3.6.1.4.1.37442, …). Primero esas, luego cualquier texto.
  const exts = (cert.extensions ?? []) as any[];
  const candidatos: string[] = [];
  for (const e of exts) {
    const id = String(e.id ?? '');
    const crudo = String(e.value ?? '');
    let texto = crudo;
    try {
      const a = forge.asn1.fromDer(crudo);
      texto = textoDeValor(a) ?? crudo;
    } catch {
      /* valor no es DER: se usa crudo */
    }
    if (/^1\.3\.6\.1\.4\.1\.\d+\.3\.11$/.test(id)) candidatos.unshift(texto);
    else candidatos.push(texto);
  }
  for (const a of cert.subject.attributes) candidatos.push(String(a.value ?? ''));
  for (const c of candidatos) {
    const m = c.match(/(?<!\d)(\d{10}001)(?!\d)/);
    if (m) return m[1];
  }
  return undefined;
}

export interface InfoCertificado {
  titular: string;
  ruc?: string;
  emisor: string;
  /** Emisor en el formato que va en X509IssuerName. */
  emisorRfc2253: string;
  validoDesde: Date;
  validoHasta: Date;
  serial: string;
  vigente: boolean;
}

function fechaCorta(d: Date): string {
  const l = new Date(d.getTime() - 5 * 3600 * 1000);
  return `${String(l.getUTCDate()).padStart(2, '0')}/${String(l.getUTCMonth() + 1).padStart(2, '0')}/${l.getUTCFullYear()}`;
}

function info(c: CertificadoCargado, ahora: Date): InfoCertificado {
  const cert = c.cert;
  const cn = (cert.subject.getField('CN')?.value as string | undefined) ?? '';
  const emisorCn = (cert.issuer.getField('CN')?.value as string | undefined) ?? '';
  const emisorO = (cert.issuer.getField('O')?.value as string | undefined) ?? '';
  return {
    titular: cn || cert.subject.attributes.map((a) => a.value).join(' '),
    ruc: buscarRuc(cert),
    emisor: [emisorCn, emisorO].filter(Boolean).join(' · '),
    emisorRfc2253: emisorRfc2253(cert),
    validoDesde: cert.validity.notBefore,
    validoHasta: cert.validity.notAfter,
    serial: serialDecimal(cert),
    vigente: cert.validity.notBefore <= ahora && ahora <= cert.validity.notAfter,
  };
}

function exigirVigente(i: InfoCertificado, ahora: Date): void {
  if (ahora > i.validoHasta) {
    throw new ErrorSri(`El certificado de firma venció el ${fechaCorta(i.validoHasta)}. Hay que renovarlo con la entidad certificadora.`);
  }
  if (ahora < i.validoDesde) {
    throw new ErrorSri(`El certificado de firma todavía no es válido (rige desde el ${fechaCorta(i.validoDesde)}).`);
  }
}

/**
 * Para la pantalla de configuración: abre el .p12 y devuelve sus datos.
 * Lanza ErrorSri si la clave es incorrecta o el certificado está vencido.
 */
export function leerCertificado(
  p12: Buffer | Uint8Array | ArrayBuffer | string,
  clave: string,
  opciones: { ahora?: Date; permitirVencido?: boolean } = {}
): Omit<InfoCertificado, 'emisorRfc2253' | 'vigente'> & { emisorRfc2253: string; vigente: boolean } {
  const ahora = opciones.ahora ?? new Date();
  const i = info(cargarP12(p12, clave), ahora);
  if (!opciones.permitirVencido) exigirVigente(i, ahora);
  return i;
}

// ---------------------------------------------------------------------------
// Firma
// ---------------------------------------------------------------------------

const sha1b64 = (s: string) => {
  const md = forge.md.sha1.create();
  md.update(s, 'utf8');
  return forge.util.encode64(md.digest().getBytes());
};

/** Inserta las declaraciones heredadas del <ds:Signature> en la etiqueta de apertura (forma canónica inclusiva). */
function conNs(fragmento: string, etiqueta: string): string {
  const ini = `<${etiqueta}`;
  if (!fragmento.startsWith(ini + ' ') && !fragmento.startsWith(ini + '>')) throw new Error(`fragmento no empieza con ${ini}`);
  return `${ini} ${XMLNS_DS_ETSI}${fragmento.slice(ini.length)}`;
}

const id6 = () => String(randomInt(100000, 1000000));

export interface OpcionesFirma {
  /** Momento de la firma (tests). Por defecto, ahora. */
  fecha?: Date;
  /** Permite firmar con un certificado vencido (solo tests). */
  permitirVencido?: boolean;
}

/**
 * Firma el comprobante y devuelve el XML firmado (UTF-8, con declaración).
 * El comprobante se canonicaliza antes de firmar y se envía esa forma
 * canónica, así lo que el SRI digiere es exactamente lo que firmamos.
 */
export function firmarXml(
  xml: string,
  p12: Buffer | Uint8Array | ArrayBuffer | string,
  clave: string,
  opciones: OpcionesFirma = {}
): string {
  const ahora = opciones.fecha ?? new Date();
  if (/<(ds:)?Signature[\s>]/.test(xml)) throw new ErrorSri('El comprobante ya está firmado');
  const doc = canonicalizarDocumento(xml);
  if (!RAICES_FIRMABLES.includes(doc.raiz)) throw new ErrorSri(`No es un comprobante firmable: raíz <${doc.raiz}>`);
  if (doc.id !== 'comprobante') throw new ErrorSri('El comprobante debe tener id="comprobante" en su raíz');

  const c = cargarP12(p12, clave);
  const inf = info(c, ahora);
  if (!opciones.permitirVencido) exigirVigente(inf, ahora);

  const nSig = id6();
  const idSignature = `Signature${nSig}`;
  const idSignedInfo = `Signature-SignedInfo${id6()}`;
  const idSignedProps = `${idSignature}-SignedProperties${id6()}`;
  const idRefSignedProps = `SignedPropertiesID${id6()}`;
  const idCertificate = `Certificate${id6()}`;
  const idRefDoc = `Reference-ID-${id6()}`;
  const idSignatureValue = `SignatureValue${id6()}`;
  const idObject = `${idSignature}-Object${id6()}`;

  const certB64 = forge.util.encode64(c.der);
  const certDigest = (() => {
    const md = forge.md.sha1.create();
    md.update(c.der); // bytes binarios, no utf8
    return forge.util.encode64(md.digest().getBytes());
  })();
  const pub = c.cert.publicKey as forge.pki.rsa.PublicKey;

  // Escape de texto C14N para el nombre del emisor (puede traer "&" o "<").
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const signedProperties =
    `<etsi:SignedProperties Id="${idSignedProps}">` +
    '<etsi:SignedSignatureProperties>' +
    `<etsi:SigningTime>${instanteEcuador(ahora)}</etsi:SigningTime>` +
    '<etsi:SigningCertificate><etsi:Cert><etsi:CertDigest>' +
    `<ds:DigestMethod Algorithm="${ALG_SHA1}"></ds:DigestMethod>` +
    `<ds:DigestValue>${certDigest}</ds:DigestValue>` +
    '</etsi:CertDigest><etsi:IssuerSerial>' +
    `<ds:X509IssuerName>${esc(inf.emisorRfc2253)}</ds:X509IssuerName>` +
    `<ds:X509SerialNumber>${inf.serial}</ds:X509SerialNumber>` +
    '</etsi:IssuerSerial></etsi:Cert></etsi:SigningCertificate>' +
    '</etsi:SignedSignatureProperties>' +
    '<etsi:SignedDataObjectProperties>' +
    `<etsi:DataObjectFormat ObjectReference="#${idRefDoc}">` +
    '<etsi:Description>contenido comprobante</etsi:Description>' +
    '<etsi:MimeType>text/xml</etsi:MimeType>' +
    '</etsi:DataObjectFormat>' +
    '</etsi:SignedDataObjectProperties>' +
    '</etsi:SignedProperties>';

  const keyInfo =
    `<ds:KeyInfo Id="${idCertificate}">` +
    `<ds:X509Data><ds:X509Certificate>${certB64}</ds:X509Certificate></ds:X509Data>` +
    '<ds:KeyValue><ds:RSAKeyValue>' +
    `<ds:Modulus>${cryptoBinary(pub.n)}</ds:Modulus>` +
    `<ds:Exponent>${cryptoBinary(pub.e)}</ds:Exponent>` +
    '</ds:RSAKeyValue></ds:KeyValue>' +
    '</ds:KeyInfo>';

  const digestDoc = sha1b64(doc.canonico);
  const digestProps = sha1b64(conNs(signedProperties, 'etsi:SignedProperties'));
  const digestKeyInfo = sha1b64(conNs(keyInfo, 'ds:KeyInfo'));

  const ref = (atrs: string, transforms: string, digest: string) =>
    `<ds:Reference ${atrs}>${transforms}<ds:DigestMethod Algorithm="${ALG_SHA1}"></ds:DigestMethod>` +
    `<ds:DigestValue>${digest}</ds:DigestValue></ds:Reference>`;

  // Atributos en orden C14N: Id < Type < URI.
  const signedInfo =
    `<ds:SignedInfo Id="${idSignedInfo}">` +
    `<ds:CanonicalizationMethod Algorithm="${ALG_C14N}"></ds:CanonicalizationMethod>` +
    `<ds:SignatureMethod Algorithm="${ALG_RSA_SHA1}"></ds:SignatureMethod>` +
    ref(`Id="${idRefSignedProps}" Type="${TIPO_SIGNED_PROPS}" URI="#${idSignedProps}"`, '', digestProps) +
    ref(`URI="#${idCertificate}"`, '', digestKeyInfo) +
    ref(
      `Id="${idRefDoc}" URI="#comprobante"`,
      `<ds:Transforms><ds:Transform Algorithm="${ALG_ENVELOPED}"></ds:Transform></ds:Transforms>`,
      digestDoc
    ) +
    '</ds:SignedInfo>';

  const md = forge.md.sha1.create();
  md.update(conNs(signedInfo, 'ds:SignedInfo'), 'utf8');
  const signatureValue = forge.util.encode64(c.clave.sign(md));

  const signature =
    `<ds:Signature ${XMLNS_DS_ETSI} Id="${idSignature}">` +
    signedInfo +
    `<ds:SignatureValue Id="${idSignatureValue}">${signatureValue}</ds:SignatureValue>` +
    keyInfo +
    `<ds:Object Id="${idObject}">` +
    `<etsi:QualifyingProperties Target="#${idSignature}">` +
    signedProperties +
    '</etsi:QualifyingProperties>' +
    '</ds:Object>' +
    '</ds:Signature>';

  const cierre = `</${doc.raiz}>`;
  if (!doc.canonico.endsWith(cierre)) throw new Error('raíz canónica inesperada');
  return '<?xml version="1.0" encoding="UTF-8"?>' + doc.canonico.slice(0, -cierre.length) + signature + cierre;
}
