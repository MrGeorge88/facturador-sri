/**
 * Fabrica certificados y .p12 desechables para los tests de firma.
 * Las claves RSA se generan con node:crypto (rápido) y se arman con node-forge.
 * NADA de esto sirve para firmar de verdad: CA inventada, sin valor legal.
 */
import forge from 'node-forge';
import { generateKeyPairSync } from 'node:crypto';

export interface Par {
  clave: forge.pki.rsa.PrivateKey;
  cert: forge.pki.Certificate;
}

function claveRsa(): forge.pki.rsa.PrivateKey {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return forge.pki.privateKeyFromPem(privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()) as forge.pki.rsa.PrivateKey;
}

const publica = (k: forge.pki.rsa.PrivateKey) => forge.pki.setRsaPublicKey(k.n, k.e);

/** CA al estilo Banco Central (sujeto con los mismos atributos que la real, valores inventados). */
export function crearCA(): Par {
  const clave = claveRsa();
  const cert = forge.pki.createCertificate();
  cert.publicKey = publica(clave);
  cert.serialNumber = '0a1b2c3d';
  cert.validity.notBefore = new Date('2020-01-01T00:00:00Z');
  cert.validity.notAfter = new Date('2040-01-01T00:00:00Z');
  const dn = [
    { shortName: 'C', value: 'EC' },
    { shortName: 'O', value: 'BANCO CENTRAL DE PRUEBAS' },
    { shortName: 'OU', value: 'ENTIDAD DE CERTIFICACION DE INFORMACION-ECIBCE' },
    { shortName: 'L', value: 'QUITO' },
    { shortName: 'CN', value: 'AC BANCO CENTRAL DE PRUEBAS' },
  ];
  cert.setSubject(dn);
  cert.setIssuer(dn);
  cert.setExtensions([
    { name: 'basicConstraints', cA: true, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
  ]);
  cert.sign(clave, forge.md.sha256.create());
  return { clave, cert };
}

export interface OpcionesHoja {
  cn: string;
  serial: string; // hex
  desde?: Date;
  hasta?: Date;
  firma?: boolean; // keyUsage digitalSignature + nonRepudiation
  cifrado?: boolean; // keyUsage keyEncipherment
  ruc?: string;
}

export function crearHoja(ca: Par, o: OpcionesHoja): Par {
  const clave = claveRsa();
  const cert = forge.pki.createCertificate();
  cert.publicKey = publica(clave);
  cert.serialNumber = o.serial;
  cert.validity.notBefore = o.desde ?? new Date('2025-01-01T00:00:00Z');
  cert.validity.notAfter = o.hasta ?? new Date('2045-01-01T00:00:00Z');
  cert.setSubject([
    { shortName: 'C', value: 'EC' },
    { shortName: 'L', value: 'QUITO' },
    { shortName: 'CN', value: o.cn },
  ]);
  cert.setIssuer(ca.cert.subject.attributes);
  const ext: any[] = [{ name: 'basicConstraints', cA: false }];
  if (o.firma || o.cifrado) {
    ext.push({ name: 'keyUsage', digitalSignature: !!o.firma, nonRepudiation: !!o.firma, keyEncipherment: !!o.cifrado, critical: true });
  }
  if (o.ruc) {
    // Extensión privada estilo BCE: 1.3.6.1.4.1.37947.3.11 = RUC (UTF8String)
    const valor = forge.asn1.toDer(forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.UTF8, false, o.ruc)).getBytes();
    ext.push({ id: '1.3.6.1.4.1.37947.3.11', value: valor });
  }
  cert.setExtensions(ext);
  cert.sign(ca.clave, forge.md.sha256.create());
  return { clave, cert };
}

/** .p12 de un solo par (como Security Data / Uanataca), cifrado 3DES. */
export function p12Simple(par: Par, cadena: forge.pki.Certificate[], clave: string, nombre?: string): Buffer {
  const asn1 = forge.pkcs12.toPkcs12Asn1(par.clave, [par.cert, ...cadena], clave, {
    algorithm: '3des',
    ...(nombre ? { friendlyName: nombre } : {}), // forge falla si la clave existe con undefined
    generateLocalKeyId: true,
  });
  return Buffer.from(forge.asn1.toDer(asn1).getBytes(), 'binary');
}

/**
 * .p12 al estilo Banco Central: DOS key bags (cifrado y firma) con sus
 * certificados, más la CA. El de CIFRADO va primero para que un lector que
 * tome "la primera clave" se equivoque.
 */
export function p12BancoCentral(cifrado: Par, firma: Par, ca: Par, clave: string): Buffer {
  const a = forge.pkcs12.toPkcs12Asn1(cifrado.clave, [cifrado.cert, ca.cert], clave, {
    algorithm: '3des',
    friendlyName: 'MARIA PEREZ PRUEBA\'s Encryption Key',
    generateLocalKeyId: true,
  });
  const b = forge.pkcs12.toPkcs12Asn1(firma.clave, [firma.cert], clave, {
    algorithm: '3des',
    friendlyName: 'MARIA PEREZ PRUEBA\'s Signing Key',
    generateLocalKeyId: true,
  });
  return unirP12([a, b], clave);
}

/** Une los AuthenticatedSafe de varios PFX en uno y recalcula el MAC (HMAC-SHA1). */
function unirP12(pfxs: forge.asn1.Asn1[], clave: string): Buffer {
  const { asn1 } = forge;
  const contenidos: forge.asn1.Asn1[] = [];
  for (const pfx of pfxs) {
    const contentInfo = (pfx.value as forge.asn1.Asn1[])[1];
    const explicito = (contentInfo.value as forge.asn1.Asn1[])[1];
    const octetos = (explicito.value as forge.asn1.Asn1[])[0];
    const authSafe = asn1.fromDer(octetos.value as string);
    contenidos.push(...(authSafe.value as forge.asn1.Asn1[]));
  }
  const authSafeDer = asn1.toDer(asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, contenidos)).getBytes();
  const sal = forge.random.getBytesSync(8);
  const iter = 2048;
  const md = forge.md.sha1.create();
  const k = forge.pkcs12.generateKey(clave, forge.util.createBuffer(sal), 3, iter, 20, md);
  const hmac = forge.hmac.create();
  hmac.start(md, k);
  hmac.update(authSafeDer);
  const mac = hmac.getMac().getBytes();
  const U = asn1.Class.UNIVERSAL;
  const T = asn1.Type;
  const pfx = asn1.create(U, T.SEQUENCE, true, [
    asn1.create(U, T.INTEGER, false, asn1.integerToDer(3).getBytes()),
    asn1.create(U, T.SEQUENCE, true, [
      asn1.create(U, T.OID, false, asn1.oidToDer(forge.pki.oids.data).getBytes()),
      asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [asn1.create(U, T.OCTETSTRING, false, authSafeDer)]),
    ]),
    asn1.create(U, T.SEQUENCE, true, [
      asn1.create(U, T.SEQUENCE, true, [
        asn1.create(U, T.SEQUENCE, true, [
          asn1.create(U, T.OID, false, asn1.oidToDer(forge.pki.oids.sha1).getBytes()),
          asn1.create(U, T.NULL, false, ''),
        ]),
        asn1.create(U, T.OCTETSTRING, false, mac),
      ]),
      asn1.create(U, T.OCTETSTRING, false, sal),
      asn1.create(U, T.INTEGER, false, asn1.integerToDer(iter).getBytes()),
    ]),
  ]);
  return Buffer.from(asn1.toDer(pfx).getBytes(), 'binary');
}
