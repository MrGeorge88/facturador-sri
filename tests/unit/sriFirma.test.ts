/**
 * Firma XAdES-BES: se firma con src/lib/sri/firma.ts (node-forge) y se
 * verifica por caminos INDEPENDIENTES del firmador:
 *   1. xml-crypto (SignedXml.checkSignature): verificador XMLDSig completo.
 *   2. A mano: C14N de xml-crypto + SHA-1 y RSA-SHA1 de node:crypto (OpenSSL).
 *   3. Opcional, si hay Python+lxml: C14N de libxml2.
 *   4. Opcional, si hay Java: javax.xml.crypto.dsig + X500Principal (la misma
 *      familia que usa el validador del SRI). Ver fixtures/sri/java/.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, verify, X509Certificate } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DOMParser } from '@xmldom/xmldom';
import { C14nCanonicalization, SignedXml } from 'xml-crypto';
import { construirFacturaXml, construirNotaCreditoXml, firmarXml, leerCertificado } from '../../src/lib/sri';
import { facturaMixta, notaCredito } from './fixtures/sri/datos';
import { crearCA, crearHoja, p12BancoCentral, p12Simple } from './fixtures/sri/p12';

const DS = 'http://www.w3.org/2000/09/xmldsig#';
const ETSI = 'http://uri.etsi.org/01903/v1.3.2#';
const FIX = join(__dirname, 'fixtures', 'sri');
const P12_LEGADO = readFileSync(join(FIX, 'p12', 'legado-rc2-3des.p12'));
const P12_AES = readFileSync(join(FIX, 'p12', 'moderno-aes.p12'));
const CLAVE = 'prueba123';
const FECHA = new Date('2026-12-01T15:00:00Z');

const sha1 = (s: string) => createHash('sha1').update(s, 'utf8').digest('base64');
const pem = (b64: string) => `-----BEGIN CERTIFICATE-----\n${b64.match(/.{1,64}/g)!.join('\n')}\n-----END CERTIFICATE-----\n`;

function porId(raiz: any, id: string): any {
  const pila = [raiz];
  while (pila.length) {
    const n = pila.pop();
    if (n.nodeType === 1 && (n.getAttribute('Id') === id || n.getAttribute('id') === id)) return n;
    for (let c = n.firstChild; c; c = c.nextSibling) pila.push(c);
  }
  return null;
}

/** Espacios de nombres en alcance heredados de los ancestros (lo que C14N inclusiva copia al elemento). */
function nsAncestros(nodo: any): { prefix: string; namespaceURI: string }[] {
  const res = new Map<string, string>();
  for (let p = nodo.parentNode; p && p.nodeType === 1; p = p.parentNode) {
    for (let i = 0; i < p.attributes.length; i++) {
      const a = p.attributes[i];
      if (a.name.startsWith('xmlns:') && !res.has(a.localName)) res.set(a.localName, a.value);
    }
  }
  return [...res].map(([prefix, namespaceURI]) => ({ prefix, namespaceURI }));
}

const c14n = (n: any) => new C14nCanonicalization().process(n, { ancestorNamespaces: nsAncestros(n) }) as string;

/** Verificación manual: devuelve la lista de problemas (vacía = todo bien). */
function verificarAMano(xmlFirmado: string): string[] {
  const problemas: string[] = [];
  const doc = new DOMParser().parseFromString(xmlFirmado, 'text/xml');
  const sig = doc.getElementsByTagNameNS(DS, 'Signature')[0] as any;
  const signedInfo = sig.getElementsByTagNameNS(DS, 'SignedInfo')[0];
  const refs = signedInfo.getElementsByTagNameNS(DS, 'Reference');
  if (refs.length !== 3) problemas.push(`referencias=${refs.length}`);
  for (let i = 0; i < refs.length; i++) {
    const r = refs[i];
    const uri = r.getAttribute('URI').slice(1);
    const esperado = r.getElementsByTagNameNS(DS, 'DigestValue')[0].textContent;
    let canon: string;
    if (uri === 'comprobante') {
      // enveloped-signature: el documento sin el nodo Signature
      const copia = new DOMParser().parseFromString(xmlFirmado, 'text/xml');
      const s2 = copia.getElementsByTagNameNS(DS, 'Signature')[0] as any;
      s2.parentNode.removeChild(s2);
      canon = c14n(copia.documentElement);
    } else {
      const nodo = porId(doc.documentElement, uri);
      if (!nodo) {
        problemas.push(`no existe #${uri}`);
        continue;
      }
      canon = c14n(nodo);
    }
    if (sha1(canon) !== esperado) problemas.push(`digest de #${uri}`);
  }
  const b64 = doc.getElementsByTagNameNS(DS, 'X509Certificate')[0].textContent!;
  const valor = Buffer.from(sig.getElementsByTagNameNS(DS, 'SignatureValue')[0].textContent, 'base64');
  const ok = verify('RSA-SHA1', Buffer.from(c14n(signedInfo), 'utf8'), new X509Certificate(pem(b64)).publicKey, valor);
  if (!ok) problemas.push('SignatureValue');
  return problemas;
}

function verificarConXmlCrypto(xmlFirmado: string): boolean {
  const doc = new DOMParser().parseFromString(xmlFirmado, 'text/xml');
  const b64 = doc.getElementsByTagNameNS(DS, 'X509Certificate')[0].textContent!;
  const sx = new SignedXml({ publicCert: pem(b64) });
  sx.loadSignature(doc.getElementsByTagNameNS(DS, 'Signature')[0] as any);
  try {
    return sx.checkSignature(xmlFirmado);
  } catch {
    return false;
  }
}

const hayLxml = spawnSync('python3', ['-I', '-c', 'import lxml.etree'], { encoding: 'utf8' }).status === 0;
const hayJava = spawnSync('java', ['-version'], { encoding: 'utf8' }).status === 0;

function guardarTmp(xml: string): string {
  const f = join(mkdtempSync(join(tmpdir(), 'sri-firma-')), 'firmado.xml');
  writeFileSync(f, xml);
  return f;
}

test('firma con .p12 legado (RC2-40 + 3DES, MAC SHA-1) y moderno (AES-256 PBES2, MAC SHA-256)', () => {
  const xml = construirFacturaXml(facturaMixta());
  for (const p12 of [P12_LEGADO, P12_AES]) {
    const firmado = firmarXml(xml, p12, CLAVE, { fecha: FECHA });
    assert.deepEqual(verificarAMano(firmado), []);
    assert.equal(verificarConXmlCrypto(firmado), true);
  }
});

test('estructura de la firma: la que espera el SRI', () => {
  const firmado = firmarXml(construirFacturaXml(facturaMixta()), P12_LEGADO, CLAVE, { fecha: FECHA });
  const doc = new DOMParser().parseFromString(firmado, 'text/xml');
  const raiz = doc.documentElement as any;
  assert.equal(raiz.lastChild.localName, 'Signature', 'la firma es el último hijo de <factura>');
  assert.equal(raiz.lastChild.namespaceURI, DS);
  const sig = raiz.lastChild;
  assert.match(sig.getAttribute('Id'), /^Signature\d+$/);
  assert.equal(sig.getAttribute('xmlns:etsi'), ETSI);
  const si = sig.getElementsByTagNameNS(DS, 'SignedInfo')[0];
  assert.equal(si.getElementsByTagNameNS(DS, 'CanonicalizationMethod')[0].getAttribute('Algorithm'), 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315');
  assert.equal(si.getElementsByTagNameNS(DS, 'SignatureMethod')[0].getAttribute('Algorithm'), 'http://www.w3.org/2000/09/xmldsig#rsa-sha1');
  const refs = si.getElementsByTagNameNS(DS, 'Reference');
  assert.equal(refs[0].getAttribute('Type'), 'http://uri.etsi.org/01903#SignedProperties');
  assert.match(refs[1].getAttribute('URI'), /^#Certificate\d+$/);
  assert.equal(refs[2].getAttribute('URI'), '#comprobante');
  assert.equal(refs[2].getElementsByTagNameNS(DS, 'Transform')[0].getAttribute('Algorithm'), 'http://www.w3.org/2000/09/xmldsig#enveloped-signature');
  for (let i = 0; i < 3; i++) assert.equal(refs[i].getElementsByTagNameNS(DS, 'DigestMethod')[0].getAttribute('Algorithm'), 'http://www.w3.org/2000/09/xmldsig#sha1');
  const ki = sig.getElementsByTagNameNS(DS, 'KeyInfo')[0];
  assert.ok(ki.getElementsByTagNameNS(DS, 'X509Certificate')[0].textContent.length > 100);
  assert.ok(ki.getElementsByTagNameNS(DS, 'Modulus')[0].textContent.length > 100);
  assert.equal(ki.getElementsByTagNameNS(DS, 'Exponent')[0].textContent, 'AQAB');
  const sp = sig.getElementsByTagNameNS(ETSI, 'SignedProperties')[0];
  assert.equal(sp.getElementsByTagNameNS(ETSI, 'SigningTime')[0].textContent, '2026-12-01T10:00:00-05:00');
  assert.equal(sp.getElementsByTagNameNS(ETSI, 'Description')[0].textContent, 'contenido comprobante');
  assert.equal(sp.getElementsByTagNameNS(ETSI, 'MimeType')[0].textContent, 'text/xml');
  assert.equal(
    sp.getElementsByTagNameNS(ETSI, 'DataObjectFormat')[0].getAttribute('ObjectReference'),
    `#${refs[2].getAttribute('Id')}`
  );
  // IssuerSerial: RFC 2253 como Java (atributos sin nombre en RFC 2253 → OID=#hex), serial decimal.
  assert.equal(
    sp.getElementsByTagNameNS(DS, 'X509IssuerName')[0].textContent,
    'CN=AC PRUEBAS\\, NO VALIDA,1.2.840.113549.1.9.1=#16127072756562617340656a656d706c6f2e6563,' +
      '2.5.4.97=#0c1356415445432d31373930303030303030303031,OU=ENTIDAD DE CERTIFICACION DE INFORMACION,O=ENTIDAD PRUEBAS S.A.,C=EC'
  );
  assert.equal(sp.getElementsByTagNameNS(DS, 'X509SerialNumber')[0].textContent, BigInt('0xF1E2D3C4B5A69788').toString());
  // CertDigest = SHA-1 del certificado ORIGINAL (el que emitió openssl): forge no lo alteró.
  const original = new X509Certificate(readFileSync(join(FIX, 'p12', 'hoja.crt')));
  const b64 = ki.getElementsByTagNameNS(DS, 'X509Certificate')[0].textContent;
  assert.equal(b64, original.raw.toString('base64'), 'X509Certificate byte a byte igual al original');
  const certDigest = sp.getElementsByTagNameNS(ETSI, 'CertDigest')[0].getElementsByTagNameNS(DS, 'DigestValue')[0].textContent;
  assert.equal(certDigest, createHash('sha1').update(original.raw).digest('base64'));
});

test('el digest de SignedProperties y KeyInfo lleva los xmlns heredados (el bug clásico)', () => {
  const firmado = firmarXml(construirFacturaXml(facturaMixta()), P12_LEGADO, CLAVE, { fecha: FECHA });
  const doc = new DOMParser().parseFromString(firmado, 'text/xml');
  const sp = doc.getElementsByTagNameNS(ETSI, 'SignedProperties')[0] as any;
  const canon = c14n(sp);
  assert.ok(canon.startsWith(`<etsi:SignedProperties xmlns:ds="${DS}" xmlns:etsi="${ETSI}" Id=`), canon.slice(0, 160));
  const ref = (doc.getElementsByTagNameNS(DS, 'Reference')[0] as any).getElementsByTagNameNS(DS, 'DigestValue')[0].textContent;
  assert.equal(sha1(canon), ref);
  // Y el digest "ingenuo" (sin heredar) NO coincide: si alguien rompe esto, falla aquí.
  const ingenuo = new C14nCanonicalization().process(sp, { ancestorNamespaces: [] }) as string;
  assert.notEqual(sha1(ingenuo), ref);
});

test('alterar el comprobante después de firmar rompe la verificación', () => {
  const firmado = firmarXml(construirFacturaXml(facturaMixta()), P12_LEGADO, CLAVE, { fecha: FECHA });
  const alterado = firmado.replace('<importeTotal>39.59</importeTotal>', '<importeTotal>3.59</importeTotal>');
  assert.notEqual(alterado, firmado);
  assert.deepEqual(verificarAMano(alterado), ['digest de #comprobante']);
  assert.equal(verificarConXmlCrypto(alterado), false);
  const firmaAlterada = firmado.replace(/<etsi:Description>contenido comprobante/, '<etsi:Description>otro');
  assert.ok(verificarAMano(firmaAlterada).some((p) => /SignedProperties/.test(p)));
});

test('nota de crédito y XML con sangrías: se canonicaliza y la firma valida', () => {
  const nc = firmarXml(construirNotaCreditoXml(notaCredito()), P12_AES, CLAVE, { fecha: FECHA });
  assert.deepEqual(verificarAMano(nc), []);
  assert.equal(verificarConXmlCrypto(nc), true);
  const conSangria = construirFacturaXml(facturaMixta()).replace(/<detalle>/g, '\n    <detalle>').replace('<infoTributaria>', '\r\n  <infoTributaria>');
  const firmado = firmarXml(conSangria, P12_AES, CLAVE, { fecha: FECHA });
  assert.deepEqual(verificarAMano(firmado), []);
  assert.equal(verificarConXmlCrypto(firmado), true);
  assert.throws(() => firmarXml(firmado, P12_AES, CLAVE), /ya está firmado/);
});

test('.p12 estilo Banco Central con dos key bags: se elige la clave de FIRMA y su certificado', () => {
  const ca = crearCA();
  const cifrado = crearHoja(ca, { cn: 'MARIA PEREZ PRUEBA', serial: '01aa', cifrado: true });
  const firma = crearHoja(ca, { cn: 'MARIA PEREZ PRUEBA', serial: '01bb', firma: true, ruc: '1711111110001' });
  const p12 = p12BancoCentral(cifrado, firma, ca, 'bce-clave');
  const info = leerCertificado(p12, 'bce-clave', { ahora: FECHA });
  assert.equal(info.serial, String(0x01bb));
  assert.equal(info.titular, 'MARIA PEREZ PRUEBA');
  assert.equal(info.ruc, '1711111110001');
  assert.equal(info.emisorRfc2253, 'CN=AC BANCO CENTRAL DE PRUEBAS,L=QUITO,OU=ENTIDAD DE CERTIFICACION DE INFORMACION-ECIBCE,O=BANCO CENTRAL DE PRUEBAS,C=EC');
  const firmado = firmarXml(construirFacturaXml(facturaMixta()), p12, 'bce-clave', { fecha: FECHA });
  assert.deepEqual(verificarAMano(firmado), []);
  assert.equal(verificarConXmlCrypto(firmado), true);
  const doc = new DOMParser().parseFromString(firmado, 'text/xml');
  assert.equal(doc.getElementsByTagNameNS(DS, 'X509SerialNumber')[0].textContent, String(0x01bb));
});

test('.p12 de un solo bag (Security Data / ANF / Uanataca)', () => {
  const ca = crearCA();
  const hoja = crearHoja(ca, { cn: 'MARIA PEREZ', serial: '7f', firma: true });
  const p12 = p12Simple(hoja, [ca.cert], 'x');
  const firmado = firmarXml(construirFacturaXml(facturaMixta()), p12, 'x', { fecha: FECHA });
  assert.deepEqual(verificarAMano(firmado), []);
});

test('clave equivocada, archivo basura y certificado vencido: errores claros en español', () => {
  assert.throws(() => leerCertificado(P12_LEGADO, 'otra'), /La clave del certificado es incorrecta/);
  assert.throws(() => leerCertificado(P12_AES, 'otra'), /La clave del certificado es incorrecta/);
  assert.throws(() => leerCertificado(Buffer.from('no soy un p12'), 'x'), /no es un certificado \.p12\/\.pfx válido/);
  const ca = crearCA();
  const viejo = crearHoja(ca, { cn: 'VENCIDO', serial: '02', firma: true, desde: new Date('2022-01-01'), hasta: new Date('2024-06-30T12:00:00Z') });
  const p12 = p12Simple(viejo, [ca.cert], 'x');
  assert.throws(() => leerCertificado(p12, 'x', { ahora: FECHA }), /El certificado de firma venció el 30\/06\/2024/);
  assert.throws(() => firmarXml(construirFacturaXml(facturaMixta()), p12, 'x', { fecha: FECHA }), /venció/);
  assert.equal(leerCertificado(p12, 'x', { ahora: FECHA, permitirVencido: true }).vigente, false);
  const leido = leerCertificado(P12_LEGADO, CLAVE, { ahora: FECHA });
  assert.equal(leido.titular, 'MARIA PEREZ PRUEBA');
  assert.equal(leido.ruc, '1711111110001');
  assert.equal(leido.vigente, true);
});

test('C14N de libxml2 (lxml) da los mismos digests', { skip: !hayLxml && 'python3+lxml no disponible' }, () => {
  const firmado = firmarXml(construirFacturaXml(facturaMixta()), P12_LEGADO, CLAVE, { fecha: FECHA });
  const f = guardarTmp(firmado);
  const py = `
import sys, hashlib, base64
from lxml import etree
DS='${DS}'
doc=etree.parse(sys.argv[1]); root=doc.getroot()
sig=root.find('{%s}Signature'%DS)
out=[]
for ref in sig.find('{%s}SignedInfo'%DS).findall('{%s}Reference'%DS):
    uri=ref.get('URI')[1:]
    if uri=='comprobante':
        root2=etree.fromstring(etree.tostring(root)); root2.remove(root2.find('{%s}Signature'%DS)); node=root2
    else:
        node=root.xpath('//*[@Id=$i]', i=uri)[0]
    c=etree.tostring(node, method='c14n')
    ok=base64.b64encode(hashlib.sha1(c).digest()).decode()==ref.find('{%s}DigestValue'%DS).text
    out.append(uri.split('-')[0]+':'+('ok' if ok else 'MAL'))
print(' '.join(out))
`;
  const r = spawnSync('python3', ['-I', '-c', py, f], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /MAL/, r.stdout);
  assert.equal(r.stdout.trim().split(' ').length, 3);
});

test('Java XMLDSig + X500Principal (como el validador del SRI) acepta la firma', { skip: !hayJava && 'java no disponible', timeout: 120_000 }, () => {
  const java = join(FIX, 'java', 'VerificarFirma.java');
  const ca = crearCA();
  const bce = p12BancoCentral(
    crearHoja(ca, { cn: 'X', serial: '0a', cifrado: true }),
    crearHoja(ca, { cn: 'X', serial: '0b', firma: true }),
    ca,
    'k'
  );
  const casos: [string, string][] = [
    ['legado (emisor con email y organizationIdentifier)', firmarXml(construirFacturaXml(facturaMixta()), P12_LEGADO, CLAVE, { fecha: FECHA })],
    ['nota de crédito AES', firmarXml(construirNotaCreditoXml(notaCredito()), P12_AES, CLAVE, { fecha: FECHA })],
    ['banco central 2 bags', firmarXml(construirFacturaXml(facturaMixta()), bce, 'k', { fecha: FECHA })],
  ];
  for (const [nombre, xml] of casos) {
    const r = spawnSync('java', [java, guardarTmp(xml)], { encoding: 'utf8' });
    assert.equal(r.stdout.trim(), 'OK', `${nombre}: ${r.stdout} ${r.stderr.split('\n').filter((l) => !/JAVA_TOOL_OPTIONS/.test(l)).join('\n')}`);
  }
  // Control negativo: Java detecta una alteración.
  const malo = casos[0][1].replace('<importeTotal>39.59</importeTotal>', '<importeTotal>3.59</importeTotal>');
  const r = spawnSync('java', [java, guardarTmp(malo)], { encoding: 'utf8' });
  assert.match(r.stdout, /FALLA/);
});

test('XSD oficial con ds:Signature acepta el XML firmado', { skip: spawnSync('xmllint', ['--version']).status !== 0 && 'sin xmllint' }, () => {
  const firmado = firmarXml(construirFacturaXml(facturaMixta()), P12_LEGADO, CLAVE, { fecha: FECHA });
  const r = spawnSync('xmllint', ['--noout', '--nonet', '--schema', join(FIX, 'xsd', 'factura_V1.1.0.xsd'), guardarTmp(firmado)], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});
