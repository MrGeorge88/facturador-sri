// Pruebas de las rutas de servidor contra la pila local. Uso: node tests/e2e/api.mjs [http://127.0.0.1:3100]
// Deja la base como la encontró: borra los usuarios que crea y quita la firma de prueba.
// (Las ventas de prueba quedan: en esta base nada se borra.)
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { iniciarSriFalso } from './sri-falso.mjs';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const forge = require('node-forge');
const pg = require('pg');
const { createClient } = require('@supabase/supabase-js');

const BASE = process.argv[2] || 'http://127.0.0.1:3100';
const RAIZ = new URL('../../', import.meta.url).pathname;
const env = Object.fromEntries(readFileSync(RAIZ + 'dev/claves.env', 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1).trim()]));
const URL_SB = env.NEXT_PUBLIC_SUPABASE_URL;
const servicio = createClient(URL_SB, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const db = new pg.Client({ host: '127.0.0.1', port: 54322, user: 'postgres', database: 'postgres' });
await db.connect();

let pruebas = 0;
const ok = (msg) => { pruebas++; console.log('  ok', msg); };
const sufijo = Date.now().toString(36);
const creados = [];

// ------------------------------------------------------------------ utilidades
async function ingresar(email, clave = 'facturador1234') {
  const r = await fetch(`${URL_SB}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: clave }),
  });
  const j = await r.json();
  return r.ok ? j.access_token : null;
}
async function api(ruta, { metodo = 'GET', token, cuerpo, crudo } = {}) {
  const h = {};
  if (token) h.authorization = `Bearer ${token}`;
  let body;
  if (crudo) body = crudo; else if (cuerpo !== undefined && metodo !== 'GET') { h['content-type'] = 'application/json'; body = JSON.stringify(cuerpo); }
  const r = await fetch(BASE + ruta, { method: metodo, headers: h, body });
  const texto = await r.text();
  let json = null; try { json = JSON.parse(texto); } catch { /* */ }
  return { status: r.status, json, texto };
}
async function rpc(token, nombre, args) {
  const r = await fetch(`${URL_SB}/rest/v1/rpc/${nombre}`, {
    method: 'POST', headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(args),
  });
  const j = await r.json();
  assert.ok(r.ok, `rpc ${nombre}: ${JSON.stringify(j)}`);
  return j;
}
const nuevaVenta = (token, extra = {}) => rpc(token, 'venta_crear', { p: { items: [{ producto_id: 3, cantidad: 1, precio_unit: 8.9 }], pagos: [{ metodo: 'efectivo', monto: 10.24 }], consumidor_final: true, ...extra } });

function crearP12({ clave, dias = 365, hasta }) {
  const k = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
  const c = forge.pki.createCertificate();
  c.publicKey = k.publicKey;
  c.serialNumber = '01' + Math.floor(Math.random() * 1e8).toString(16);
  c.validity.notBefore = new Date(Date.now() - 400 * 86400000);
  c.validity.notAfter = hasta ?? new Date(Date.now() + dias * 86400000);
  const dn = [{ shortName: 'C', value: 'EC' }, { shortName: 'CN', value: 'TITULAR DE PRUEBA ' + sufijo }];
  c.setSubject(dn); c.setIssuer(dn);
  c.setExtensions([{ name: 'basicConstraints', cA: false }, { name: 'keyUsage', digitalSignature: true, nonRepudiation: true, critical: true }]);
  c.sign(k.privateKey, forge.md.sha256.create());
  const asn1 = forge.pkcs12.toPkcs12Asn1(k.privateKey, [c], clave, { algorithm: '3des', friendlyName: 'prueba' });
  return Buffer.from(forge.asn1.toDer(asn1).getBytes(), 'binary');
}

// Clave de acceso válida (módulo 11) para pruebas de /consultar.
function claveValida(n) {
  const base = '1411' + '2026' + '01' + '1711111110001' + '1' + '001102' + String(n).padStart(9, '0') + '12345678' + '1';
  let f = 2, s = 0;
  for (let i = base.length - 1; i >= 0; i--) { s += Number(base[i]) * f; f = f === 7 ? 2 : f + 1; }
  const dv = 11 - (s % 11);
  return base + (dv === 11 ? 0 : dv === 10 ? 1 : dv);
}

// ------------------------------------------------------------------ SRI falso (tests/e2e/sri-falso.mjs)
// Escucha en 127.0.0.1:3199 (o SRI_FALSO_PUERTO). Con `next dev` la ruta usa `_urls_prueba`; con
// `next start` (producción) ese campo se ignora y la app debe arrancar con SRI_URL_RECEPCION /
// SRI_URL_AUTORIZACION apuntando aquí (ver scripts/e2e.sh).
const { sri, urlsFalsas, reiniciarSri, cerrar: cerrarSri } = await iniciarSriFalso();
const srv = { close: cerrarSri };

try {
  // ================================================================== salud
  console.log('Salud');
  {
    const r = await api('/api/salud');
    assert.equal(r.status, 200); assert.equal(r.json.ok, true);
    assert.equal(r.json.SUPABASE_SERVICE_ROLE_KEY, true); assert.equal(r.json.SRI_FIRMA_SECRETO, true);
    assert.ok(!r.texto.includes(env.SUPABASE_SERVICE_ROLE_KEY) && !r.texto.includes(env.SRI_FIRMA_SECRETO), 'no revela valores');
    ok('/api/salud responde booleanos y ningún valor');
  }

  const tProp = await ingresar('propietario@facturador.test');
  const tCaj = await ingresar('cajero@facturador.test');
  const tCont = await ingresar('contadora@facturador.test');
  assert.ok(tProp && tCaj && tCont, 'tokens de prueba');

  // ================================================================== autenticación y roles
  console.log('Autenticación y roles');
  for (const [m, ruta] of [['GET', '/api/usuarios'], ['POST', '/api/usuarios'], ['PATCH', '/api/usuarios'], ['GET', '/api/sri/firma'], ['POST', '/api/sri/firma'], ['DELETE', '/api/sri/firma'], ['POST', '/api/sri/emitir'], ['POST', '/api/sri/consultar']]) {
    const sin = await api(ruta, { metodo: m, cuerpo: {} });
    assert.equal(sin.status, 401, `${m} ${ruta} sin token`);
    assert.ok(typeof sin.json?.error === 'string', 'error en español');
    const mal = await api(ruta, { metodo: m, token: 'abc.def.ghi', cuerpo: {} });
    assert.equal(mal.status, 401, `${m} ${ruta} token falso`);
  }
  ok('sin token o con token falso: 401 en todas las rutas');
  for (const [m, ruta] of [['GET', '/api/usuarios'], ['POST', '/api/usuarios'], ['PATCH', '/api/usuarios'], ['GET', '/api/sri/firma'], ['POST', '/api/sri/firma'], ['DELETE', '/api/sri/firma'], ['POST', '/api/sri/consultar']]) {
    const r = await api(ruta, { metodo: m, token: tCaj, cuerpo: {} });
    assert.equal(r.status, 403, `cajero ${m} ${ruta}`);
  }
  assert.equal((await api('/api/sri/emitir', { metodo: 'POST', token: tCont, cuerpo: { tipo: 'factura', id: 1 } })).status, 403);
  ok('cajero: 403 en rutas de propietario; contadora: 403 en emitir');

  // ================================================================== usuarios
  console.log('Usuarios');
  const email = `api-${sufijo}@facturador.test`;
  let idNuevo;
  {
    const base = { email, nombre: 'Prueba API', rol: 'cajero', clave: 'clave-larga-1' };
    assert.equal((await api('/api/usuarios', { metodo: 'POST', token: tProp, cuerpo: { ...base, clave: 'corta' } })).status, 400);
    assert.equal((await api('/api/usuarios', { metodo: 'POST', token: tProp, cuerpo: { ...base, rol: 'jefe' } })).status, 400);
    assert.equal((await api('/api/usuarios', { metodo: 'POST', token: tProp, cuerpo: { ...base, email: 'no-es-correo' } })).status, 400);
    ok('validaciones: clave < 8, rol inválido, correo inválido');
    const c = await api('/api/usuarios', { metodo: 'POST', token: tProp, cuerpo: base });
    assert.equal(c.status, 201, c.texto); idNuevo = c.json.id; creados.push(idNuevo);
    assert.equal((await api('/api/usuarios', { metodo: 'POST', token: tProp, cuerpo: base })).status, 409);
    ok('crear usuario (201) y correo repetido (409)');
    const { rows } = await db.query('select nombre, rol, activo from perfiles where id = $1', [idNuevo]);
    assert.deepEqual(rows[0], { nombre: 'Prueba API', rol: 'cajero', activo: true });
    const lista = await api('/api/usuarios', { token: tProp });
    const f = lista.json.usuarios.find((u) => u.id === idNuevo);
    assert.equal(f.email, email); assert.equal(f.rol, 'cajero'); assert.equal(f.activo, true);
    assert.ok(lista.json.usuarios.find((u) => u.es_usted)?.email === 'propietario@facturador.test');
    ok('lista con correo, nombre, rol, activo y último ingreso');

    const tNuevo = await ingresar(email, 'clave-larga-1');
    assert.ok(tNuevo, 'el usuario nuevo puede ingresar');
    assert.equal((await api('/api/usuarios', { token: tNuevo })).status, 403);
    // cambio de rol y de clave
    assert.equal((await api('/api/usuarios', { metodo: 'PATCH', token: tProp, cuerpo: { id: idNuevo, rol: 'contadora', nombre: 'Prueba API 2' } })).status, 200);
    assert.equal((await db.query('select rol, nombre from perfiles where id = $1', [idNuevo])).rows[0].rol, 'contadora');
    assert.equal((await api('/api/usuarios', { metodo: 'PATCH', token: tProp, cuerpo: { id: idNuevo, clave: 'corta' } })).status, 400);
    assert.equal((await api('/api/usuarios', { metodo: 'PATCH', token: tProp, cuerpo: { id: idNuevo, clave: 'otra-clave-22' } })).status, 200);
    assert.equal(await ingresar(email, 'clave-larga-1'), null, 'la clave vieja ya no sirve');
    const tNuevo2 = await ingresar(email, 'otra-clave-22');
    assert.ok(tNuevo2);
    ok('cambiar rol, nombre y clave');
    // desactivar: bloqueado aunque tenga token vivo, y no puede volver a ingresar
    assert.equal((await api('/api/usuarios', { metodo: 'PATCH', token: tProp, cuerpo: { id: idNuevo, activo: false } })).status, 200);
    assert.equal((await api('/api/sri/firma', { token: tNuevo2 })).status, 403);
    assert.equal(await ingresar(email, 'otra-clave-22'), null, 'desactivado no ingresa');
    assert.equal((await api('/api/usuarios', { metodo: 'PATCH', token: tProp, cuerpo: { id: idNuevo, activo: true } })).status, 200);
    assert.ok(await ingresar(email, 'otra-clave-22'), 'reactivado ingresa');
    ok('desactivar bloquea (token vivo y nuevo ingreso); reactivar restituye');
  }
  {
    const yo = (await api('/api/usuarios', { token: tProp })).json.usuarios.find((u) => u.es_usted).id;
    const a1 = await api('/api/usuarios', { metodo: 'PATCH', token: tProp, cuerpo: { id: yo, activo: false } });
    assert.equal(a1.status, 409); assert.match(a1.json.error, /desactivarse/);
    const a2 = await api('/api/usuarios', { metodo: 'PATCH', token: tProp, cuerpo: { id: yo, rol: 'cajero' } });
    assert.equal(a2.status, 409); assert.match(a2.json.error, /propietario/);
    assert.equal((await db.query('select rol, activo from perfiles where id = $1', [yo])).rows[0].rol, 'propietario');
    ok('no puede desactivarse ni quitarse el rol a sí mismo (único propietario sigue activo)');
    // con dos propietarios: el segundo puede dejar al primero, pero luego queda uno solo y ese no puede caer
    const e2 = `api2-${sufijo}@facturador.test`;
    const c2 = await api('/api/usuarios', { metodo: 'POST', token: tProp, cuerpo: { email: e2, nombre: 'Segundo dueño', rol: 'propietario', clave: 'clave-larga-1' } });
    assert.equal(c2.status, 201); creados.push(c2.json.id);
    const t2 = await ingresar(e2, 'clave-larga-1');
    assert.equal((await api('/api/usuarios', { token: t2 })).status, 200, 'segundo propietario administra');
    const quitar = await api('/api/usuarios', { metodo: 'PATCH', token: t2, cuerpo: { id: yo, activo: false } });
    assert.equal(quitar.status, 200);
    // el primero quedó desactivado: no puede actuar; el segundo es el último propietario activo
    assert.equal((await api('/api/usuarios', { token: tProp })).status, 403);
    const ultimo = await api('/api/usuarios', { metodo: 'PATCH', token: t2, cuerpo: { id: c2.json.id, rol: 'cajero' } });
    assert.equal(ultimo.status, 409);
    assert.equal((await api('/api/usuarios', { metodo: 'PATCH', token: t2, cuerpo: { id: yo, activo: true } })).status, 200);
    assert.ok(await ingresar('propietario@facturador.test'), 'el propietario original vuelve a ingresar');
    ok('último propietario activo no puede caer; el original se restituye');
  }

  // ================================================================== firma
  console.log('Firma electrónica');
  const tProp2 = await ingresar('propietario@facturador.test'); // sesión nueva tras reactivar
  const CLAVE_P12 = 'Clave$Secreta-9';
  const p12 = crearP12({ clave: CLAVE_P12 });
  await api('/api/sri/firma', { metodo: 'DELETE', token: tProp2 });
  assert.equal((await api('/api/sri/firma', { token: tProp2 })).json.cargada, false);
  {
    const mala = await api('/api/sri/firma', { metodo: 'POST', token: tProp2, cuerpo: { p12_base64: p12.toString('base64'), clave: 'equivocada' } });
    assert.equal(mala.status, 422); assert.match(mala.json.error, /clave/i);
    const venc = crearP12({ clave: CLAVE_P12, hasta: new Date(Date.now() - 5 * 86400000) });
    const v = await api('/api/sri/firma', { metodo: 'POST', token: tProp2, cuerpo: { p12_base64: venc.toString('base64'), clave: CLAVE_P12 } });
    assert.equal(v.status, 422); assert.match(v.json.error, /venci/i);
    const basura = await api('/api/sri/firma', { metodo: 'POST', token: tProp2, cuerpo: { p12_base64: Buffer.from('no soy un p12').toString('base64'), clave: 'x' } });
    assert.equal(basura.status, 422);
    assert.equal((await api('/api/sri/firma', { metodo: 'POST', token: tProp2, cuerpo: { clave: 'x' } })).status, 400);
    assert.equal((await db.query('select count(*)::int n from sri_firma where p12_cifrado is not null')).rows[0].n, 0, 'los rechazos no guardan nada');
    ok(`clave equivocada: "${mala.json.error}" · vencido: "${v.json.error}"`);
    // multipart
    const fd = new FormData();
    fd.append('p12', new Blob([p12]), 'firma.p12'); fd.append('clave', CLAVE_P12);
    const sub = await fetch(BASE + '/api/sri/firma', { method: 'POST', headers: { authorization: `Bearer ${tProp2}` }, body: fd });
    const sj = await sub.json();
    assert.equal(sub.status, 200, JSON.stringify(sj));
    assert.match(sj.titular, /TITULAR DE PRUEBA/); assert.ok(sj.dias_restantes >= 363 && sj.dias_restantes <= 366, 'días: ' + sj.dias_restantes);
    ok('subida multipart: ' + JSON.stringify({ titular: sj.titular, vence: sj.vence, dias: sj.dias_restantes }));
    const g = await api('/api/sri/firma', { token: tProp2 });
    assert.equal(g.json.cargada, true); assert.deepEqual(Object.keys(g.json).sort(), ['cargada', 'dias_restantes', 'subida_en', 'titular', 'vence']);
    assert.ok(!g.texto.includes(p12.toString('base64').slice(0, 30)) && !g.texto.includes(CLAVE_P12));
    const { rows } = await db.query('select p12_cifrado, clave_cifrada from sri_firma where id = 1');
    assert.equal(rows[0].p12_cifrado.split('.').length, 3, 'formato iv.tag.cifrado');
    assert.ok(!rows[0].p12_cifrado.includes(p12.toString('base64').slice(0, 40)), 'no es el p12 en base64');
    assert.ok(!Buffer.from(rows[0].p12_cifrado.split('.')[2], 'base64').includes(p12.subarray(0, 16)), 'el cifrado no contiene bytes del p12');
    assert.ok(!rows[0].clave_cifrada.includes(CLAVE_P12) && !Buffer.from(rows[0].clave_cifrada.split('.')[2], 'base64').includes(CLAVE_P12));
    // otro IV en cada cifrado
    await api('/api/sri/firma', { metodo: 'POST', token: tProp2, cuerpo: { p12_base64: p12.toString('base64'), clave: CLAVE_P12 } });
    const r2 = await db.query('select p12_cifrado from sri_firma where id = 1');
    assert.notEqual(r2.rows[0].p12_cifrado.split('.')[0], rows[0].p12_cifrado.split('.')[0], 'IV aleatorio');
    ok('GET no filtra el certificado; en la base está cifrado (AES-GCM, IV distinto cada vez)');
    // el cajero no puede leer la tabla por PostgREST
    const dir = await fetch(`${URL_SB}/rest/v1/sri_firma?select=*`, { headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, authorization: `Bearer ${tCaj}` } });
    const dirj = await dir.json();
    assert.ok(!dir.ok || (Array.isArray(dirj) && dirj.length === 0), 'cajero no ve sri_firma');
    ok('el cajero no ve la tabla sri_firma por la API de datos');
  }

  // ================================================================== emitir
  console.log('Emitir');
  // 1) sin firma
  await api('/api/sri/firma', { metodo: 'DELETE', token: tProp2 });
  const v1 = await nuevaVenta(tCaj);
  {
    const r = await api('/api/sri/emitir', { metodo: 'POST', token: tCaj, cuerpo: { tipo: 'factura', id: v1.venta_id } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { ok: false, sri_estado: 'pendiente', mensaje: 'Falta cargar la firma electrónica en Ajustes.' });
    assert.equal((await api('/api/sri/emitir', { metodo: 'POST', token: tCaj, cuerpo: { tipo: 'factura', id: 99999999 } })).status, 404);
    assert.equal((await api('/api/sri/emitir', { metodo: 'POST', token: tCaj, cuerpo: { tipo: 'otra', id: 1 } })).status, 400);
    ok('sin firma: pendiente con el mensaje de Ajustes; id inexistente 404; tipo inválido 400');
  }
  // 2) con firma, SRI inalcanzable
  reiniciarSri('caido');
  assert.equal((await api('/api/sri/firma', { metodo: 'POST', token: tProp2, cuerpo: { p12_base64: p12.toString('base64'), clave: CLAVE_P12 } })).status, 200);
  let clave1, xml1;
  {
    const t0 = Date.now();
    const r = await api('/api/sri/emitir', { metodo: 'POST', token: tCaj, cuerpo: { tipo: 'factura', id: v1.venta_id } });
    const ms = Date.now() - t0;
    assert.equal(r.status, 200, r.texto);
    assert.equal(r.json.ok, false); assert.equal(r.json.sri_estado, 'pendiente');
    assert.match(r.json.mensaje, /conexi|SRI/i);
    assert.match(r.json.clave_acceso, /^\d{49}$/);
    assert.ok(ms < 9500, `tardó ${ms} ms`);
    clave1 = r.json.clave_acceso;
    const fila = (await db.query('select clave_acceso, sri_estado, sri_mensaje from ventas where id = $1', [v1.venta_id])).rows[0];
    assert.equal(fila.clave_acceso, clave1); assert.equal(fila.sri_estado, 'pendiente');
    xml1 = (await db.query('select xml_firmado from venta_xml where venta_id = $1', [v1.venta_id])).rows[0]?.xml_firmado;
    assert.ok(xml1 && xml1.includes('<ds:Signature') && xml1.includes(clave1), 'XML firmado guardado');
    const r2 = await api('/api/sri/emitir', { metodo: 'POST', token: tCaj, cuerpo: { tipo: 'factura', id: v1.venta_id } });
    assert.equal(r2.json.clave_acceso, clave1, 'misma clave en el reintento');
    const xml2 = (await db.query('select xml_firmado from venta_xml where venta_id = $1', [v1.venta_id])).rows[0].xml_firmado;
    assert.equal(xml2, xml1, 'se reenvía el MISMO XML firmado');
    ok(`SRI inalcanzable (${ms} ms): pendiente "${r.json.mensaje.slice(0, 60)}…", clave estable, mismo XML`);
    // validación con las herramientas de la librería: XSD con firma y firma XAdES con xml-crypto
    const dir = mkdtempSync(join(tmpdir(), 'facturador-xml-'));
    writeFileSync(join(dir, 'f.xml'), xml1);
    const xsd = RAIZ + 'tests/unit/fixtures/sri/xsd/factura_V1.1.0.xsd';
    try {
      execFileSync('xmllint', ['--noout', '--schema', xsd, join(dir, 'f.xml')], { stdio: 'pipe' });
      ok('el XML firmado guardado valida contra factura_V1.1.0.xsd (xmllint)');
    } catch (e) { throw new Error('xmllint: ' + e.stderr?.toString().slice(0, 500)); }
    const { SignedXml } = require('xml-crypto');
    const { DOMParser } = require('@xmldom/xmldom');
    const doc = new DOMParser().parseFromString(xml1, 'text/xml');
    const sig = doc.getElementsByTagNameNS('http://www.w3.org/2000/09/xmldsig#', 'Signature')[0];
    const cert = forge.pki.certificateToPem(forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(p12.toString('binary')), CLAVE_P12).getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag][0].cert);
    const vf = new SignedXml({ publicCert: cert });
    vf.loadSignature(sig);
    assert.equal(vf.checkSignature(xml1), true, 'la firma XAdES verifica con xml-crypto');
    ok('la firma del XML guardado verifica con xml-crypto');
  }
  // 3) SRI falso: RECIBIDA -> AUTORIZADO, sobre la misma venta
  {
    reiniciarSri('autorizar');
    const r = await api('/api/sri/emitir', { metodo: 'POST', token: tCaj, cuerpo: { tipo: 'factura', id: v1.venta_id, _urls_prueba: urlsFalsas } });
    assert.equal(r.status, 200, r.texto);
    assert.equal(r.json.ok, true); assert.equal(r.json.sri_estado, 'autorizada'); assert.equal(r.json.clave_acceso, clave1);
    assert.equal(r.json.numero_autorizacion, clave1);
    assert.equal(sri.recepciones, 1); assert.equal(sri.xmls[0], xml1, 'al SRI llegó el XML firmado guardado');
    const fila = (await db.query('select sri_estado, sri_autorizada_en, sri_mensaje from ventas where id = $1', [v1.venta_id])).rows[0];
    assert.equal(fila.sri_estado, 'autorizada'); assert.ok(fila.sri_autorizada_en);
    const xa = (await db.query('select xml_autorizado from venta_xml where venta_id = $1', [v1.venta_id])).rows[0].xml_autorizado;
    assert.match(xa, /<estado>AUTORIZADO<\/estado>/);
    const antes = sri.recepciones + sri.autorizaciones;
    const r3 = await api('/api/sri/emitir', { metodo: 'POST', token: tCaj, cuerpo: { tipo: 'factura', id: v1.venta_id, _urls_prueba: urlsFalsas } });
    assert.equal(r3.json.sri_estado, 'autorizada'); assert.equal(r3.json.clave_acceso, clave1);
    assert.equal(sri.recepciones + sri.autorizaciones, antes, 'ya autorizada: no vuelve a llamar al SRI');
    ok('SRI falso: la misma venta pasa de pendiente a autorizada; segunda llamada idempotente sin tocar el SRI');
  }
  // 4) concurrencia: dos llamadas simultáneas, una clave y un solo XML guardado
  {
    reiniciarSri('autorizar');
    const v = await nuevaVenta(tCaj);
    const [a, b] = await Promise.all([1, 2].map(() => api('/api/sri/emitir', { metodo: 'POST', token: tCaj, cuerpo: { tipo: 'factura', id: v.venta_id, _urls_prueba: urlsFalsas } })));
    assert.equal(a.json.clave_acceso, b.json.clave_acceso, 'misma clave');
    assert.ok([a, b].every((x) => x.json.sri_estado === 'autorizada'));
    assert.ok(sri.xmls.every((x) => x === sri.xmls[0]), `todos los envíos llevan el mismo XML (${sri.xmls.length} envío/s)`);
    assert.equal((await db.query('select count(*)::int n from venta_xml where venta_id = $1', [v.venta_id])).rows[0].n, 1);
    ok(`dos llamadas simultáneas: misma clave, ${sri.xmls.length} envío/s idéntico/s al SRI`);
  }
  // 5) en proceso, no autorizado, devuelta
  {
    reiniciarSri('enproceso');
    const v = await nuevaVenta(tCaj);
    const t0 = Date.now();
    const r = await api('/api/sri/emitir', { metodo: 'POST', token: tCaj, cuerpo: { tipo: 'factura', id: v.venta_id, _urls_prueba: urlsFalsas } });
    const ms = Date.now() - t0;
    assert.equal(r.json.sri_estado, 'enviada'); assert.equal(r.json.ok, false); assert.ok(ms < 9500, `en proceso tardó ${ms} ms`);
    assert.equal((await db.query('select sri_estado from ventas where id = $1', [v.venta_id])).rows[0].sri_estado, 'enviada');
    ok(`SRI en proceso: enviada (${ms} ms, dentro del límite de 10 s)`);
    reiniciarSri('noautorizado');
    const r2 = await api('/api/sri/emitir', { metodo: 'POST', token: tCaj, cuerpo: { tipo: 'factura', id: v.venta_id, _urls_prueba: urlsFalsas } });
    assert.equal(r2.json.sri_estado, 'rechazada'); assert.match(r2.json.mensaje, /FIRMA INVALIDA/);
    ok('NO AUTORIZADO: rechazada con el mensaje del SRI');
    reiniciarSri('devuelta');
    const v2 = await nuevaVenta(tCaj);
    const r3 = await api('/api/sri/emitir', { metodo: 'POST', token: tCaj, cuerpo: { tipo: 'factura', id: v2.venta_id, _urls_prueba: urlsFalsas } });
    assert.equal(r3.json.sri_estado, 'rechazada'); assert.match(r3.json.mensaje, /35/);
    ok('DEVUELTA (35): rechazada con explicación');
    // una rechazada se puede corregir y reenviar con la misma clave
    reiniciarSri('autorizar');
    const r4 = await api('/api/sri/emitir', { metodo: 'POST', token: tCaj, cuerpo: { tipo: 'factura', id: v2.venta_id, _urls_prueba: urlsFalsas } });
    assert.equal(r4.json.sri_estado, 'autorizada'); assert.equal(r4.json.clave_acceso, r3.json.clave_acceso);
    ok('rechazada se reenvía con la misma clave y queda autorizada');
  }
  // 6) nota de crédito
  {
    reiniciarSri('autorizar');
    const { rows: cl } = await db.query("select id from clientes where tipo_id = 'cedula' order by id limit 1");
    const vc = await nuevaVenta(tProp2, { consumidor_final: undefined, cliente_id: cl[0].id });
    const it = (await db.query('select id from venta_items where venta_id = $1', [vc.venta_id])).rows[0];
    const rf = await api('/api/sri/emitir', { metodo: 'POST', token: tProp2, cuerpo: { tipo: 'factura', id: vc.venta_id, _urls_prueba: urlsFalsas } });
    assert.equal(rf.json.sri_estado, 'autorizada', rf.texto);
    const nc = await rpc(tProp2, 'nc_crear', { p: { venta_id: vc.venta_id, motivo: 'Devolución de prueba', items: [{ venta_item_id: it.id, cantidad: 1, devuelve_stock: true }] } });
    const rn = await api('/api/sri/emitir', { metodo: 'POST', token: tProp2, cuerpo: { tipo: 'nc', id: nc.nc_id, _urls_prueba: urlsFalsas } });
    assert.equal(rn.json.sri_estado, 'autorizada', rn.texto); 
    assert.equal(rn.json.clave_acceso.slice(8, 10), '04');
    assert.ok(sri.ultimoXml.includes('<notaCredito') && sri.ultimoXml.includes('<numDocModificado>'), 'XML de nota de crédito');
    assert.equal((await db.query('select sri_estado from notas_credito where id = $1', [nc.nc_id])).rows[0].sri_estado, 'autorizada');
    assert.equal((await db.query('select count(*)::int n from nc_xml where nc_id = $1', [nc.nc_id])).rows[0].n, 1);
    ok('factura a cédula + nota de crédito: ambas autorizadas, XML de NC guardado en nc_xml');
  }

  // ================================================================== consultar
  console.log('Consultar');
  {
    const c = (b) => api('/api/sri/consultar', { metodo: 'POST', token: tProp2, cuerpo: b });
    assert.equal((await c({})).status, 400);
    assert.equal((await c({ claves: [] })).status, 400);
    assert.equal((await c({ claves: ['123'] })).status, 400);
    const k = claveValida(7);
    assert.equal((await c({ claves: [k.slice(0, 48) + (k[48] === '3' ? '4' : '3')] })).status, 400, 'dígito verificador malo');
    assert.equal((await c({ claves: Array.from({ length: 11 }, (_, i) => claveValida(i + 1)) })).status, 400);
    ok('validación: vacío, formato, dígito verificador, más de 10');
    reiniciarSri('consulta');
    const r = await c({ claves: [claveValida(1), claveValida(2)], _urls_prueba: urlsFalsas });
    assert.equal(r.status, 200, r.texto);
    assert.deepEqual(r.json.resultados.map((x) => x.estado), ['AUTORIZADO', 'AUTORIZADO']);
    assert.match(r.json.resultados[0].xml, /<factura/); assert.equal(r.json.resultados[0].clave, claveValida(1));
    ok('consulta con SRI falso: AUTORIZADO con XML');
    reiniciarSri('consulta'); sri.demoraMs = 1500;
    const t0 = Date.now();
    const rb = await c({ claves: Array.from({ length: 10 }, (_, i) => claveValida(i + 10)), _urls_prueba: urlsFalsas });
    const ms = Date.now() - t0;
    const est = rb.json.resultados.map((x) => x.estado);
    assert.equal(est.length, 10); assert.equal(est[0], 'AUTORIZADO');
    const pend = rb.json.resultados.filter((x) => x.estado === 'PENDIENTE');
    assert.ok(pend.length >= 2 && pend.every((x) => x.mensaje === 'Vuelva a consultar'), 'el resto queda PENDIENTE');
    assert.ok(ms < 9500, `tardó ${ms} ms`);
    ok(`presupuesto: ${est.length - pend.length} consultadas y ${pend.length} PENDIENTE en ${ms} ms`);
    // sin SRI alcanzable: ERROR_RED por clave, sin colgarse
    reiniciarSri('caido');
    const t1 = Date.now();
    const rr = await c({ claves: [claveValida(99)] });
    assert.equal(rr.status, 200); assert.equal(rr.json.resultados[0].estado, 'ERROR_RED');
    ok(`SRI inalcanzable: ERROR_RED sin colgarse (${Date.now() - t1} ms)`);
  }

  console.log(`\nTodo bien: ${pruebas} comprobaciones.`);
} finally {
  // limpieza: usuarios creados y firma de prueba
  for (const id of creados) { try { await servicio.auth.admin.deleteUser(id); } catch { /* */ } }
  try { await db.query('delete from sri_firma where id = 1'); } catch { /* */ }
  await db.end();
  srv.close();
}
