// E2E de integración: caja + SRI (con un SRI falso), idempotencia de la venta, conteo a ciegas y
// las correcciones de la revisión de seguridad que se ven en pantalla.
// Uso: node tests/e2e/integracion.mjs [http://127.0.0.1:3100]
// La app debe enviar al SRI falso de 127.0.0.1:3199: con `next start` arranque con
// SRI_URL_RECEPCION/SRI_URL_AUTORIZACION (scripts/e2e.sh lo hace); con `next dev` no hace falta nada
// más que esas mismas variables.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { iniciarSriFalso } from './sri-falso.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require('/opt/npm-tools/node_modules/playwright'); }
const forge = require('node-forge');
const pg = require('pg');

const BASE = process.argv[2] || 'http://127.0.0.1:3100';
const RAIZ = new URL('../../', import.meta.url).pathname;
const CAPT = new URL('./capturas/', import.meta.url).pathname;
mkdirSync(CAPT, { recursive: true });
const env = Object.fromEntries(readFileSync(RAIZ + 'dev/claves.env', 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1).trim()]));
const db = new pg.Client({ host: '127.0.0.1', port: 54322, user: 'postgres', database: 'postgres' });
await db.connect();
const uno = async (sql, p = []) => (await db.query(sql, p)).rows[0];
let n = 0;
const ok = (m) => { n++; console.log('  ok', m); };
const { sri, reiniciarSri, cerrar: cerrarSri } = await iniciarSriFalso();

async function token(email) {
  const r = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'facturador1234' }) });
  return (await r.json()).access_token;
}
async function rpc(tk, nombre, args) {
  const r = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/${nombre}`, { method: 'POST', headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, authorization: `Bearer ${tk}`, 'content-type': 'application/json' }, body: JSON.stringify(args) });
  const j = await r.json(); if (!r.ok) throw new Error(`${nombre}: ${j.message}`); return j;
}
function crearP12(clave) {
  const k = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
  const c = forge.pki.createCertificate();
  c.publicKey = k.publicKey; c.serialNumber = '0b' + Math.floor(Math.random() * 1e8).toString(16);
  c.validity.notBefore = new Date(Date.now() - 86400000); c.validity.notAfter = new Date(Date.now() + 400 * 86400000);
  const dn = [{ shortName: 'C', value: 'EC' }, { shortName: 'CN', value: 'FIRMA DESECHABLE E2E' }];
  c.setSubject(dn); c.setIssuer(dn);
  c.setExtensions([{ name: 'keyUsage', digitalSignature: true, nonRepudiation: true, critical: true }]);
  c.sign(k.privateKey, forge.md.sha256.create());
  return Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(k.privateKey, [c], clave, { algorithm: '3des' })).getBytes(), 'binary');
}

const nav = await pw.chromium.launch();
const errores = [];
async function sesion(email, { ancho = 1366, alto = 768, volver } = {}) {
  const ctx = await nav.newContext({ viewport: { width: ancho, height: alto }, deviceScaleFactor: 1 });
  const pag = await ctx.newPage();
  pag.on('pageerror', (e) => errores.push(`${email} pageerror: ${e.message}`));
  await pag.goto(BASE + (volver ? `/login?volver=${encodeURIComponent(volver)}` : '/login'));
  await pag.getByLabel('Correo').fill(email);
  await pag.locator('#clave').fill('facturador1234');
  await pag.getByRole('button', { name: 'Ingresar' }).click();
  await pag.waitForURL((u) => u.pathname !== '/login', { timeout: 30000 });
  await pag.waitForFunction(() => document.body.innerText.includes('Catálogo al día'), null, { timeout: 120000 });
  return { ctx, pag };
}
const foto = (pag, nombre) => pag.screenshot({ path: `${CAPT}integracion-${nombre}.png` });

const tkP = await token('propietario@facturador.test');
// Datos de prueba: dos productos con stock y precio bajo, un cliente con cédula.
const prods = (await db.query(`select id, codigo, precio from productos where activo and unidad = 'UND' and precio_oferta is null
                                 and precio between 1 and 8 and stock > 20 and iva_pct = 15 order by id limit 2`)).rows;
assert.equal(prods.length, 2, 'hay productos de prueba');
const cli = await uno(`select id, identificacion, nombre from clientes where tipo_id = 'cedula' and activo order by id limit 1`);
const ambienteOriginal = Number((await uno('select ambiente_sri from config where id = 1')).ambiente_sri);

async function venderEnCaja(pag, { codigos, conCliente = true }) {
  await pag.goto(BASE + '/vender');
  await pag.getByTestId('buscar-producto').waitFor();
  await pag.getByTestId('resultado-producto').first().waitFor({ timeout: 60000 }); // catálogo listo en la caja
  for (const c of codigos) {
    await pag.getByTestId('buscar-producto').fill(c);
    await pag.waitForTimeout(80);
    await pag.getByTestId('buscar-producto').press('Enter');
    await pag.waitForFunction((cod) => [...document.querySelectorAll('[data-testid=fila-venta]')].some((f) => f.innerText.includes(cod)), c, { timeout: 15000 })
      .catch(async (e) => { await pag.screenshot({ path: `${CAPT}integracion-depuracion.png` }); throw e; });
  }
  if (conCliente) {
    await pag.getByTestId('buscar-cliente').fill(cli.identificacion);
    await pag.getByTestId('resultado-cliente').first().click();
    await pag.getByTestId('cliente-elegido').waitFor();
  }
  await pag.getByTestId('cobrar').click();
  await pag.getByTestId('facturar').waitFor();
}

try {
  // ============================================================ firma desechable + producción
  console.log('Preparación');
  const { ctx: cP, pag: p } = await sesion('propietario@facturador.test');
  await p.getByTestId('modo-pruebas').waitFor();
  ok('en ambiente de pruebas se ve el aviso fijo "MODO PRUEBAS"');
  await p.goto(BASE + '/ajustes');
  await p.getByRole('tab', { name: 'Facturación electrónica' }).click();
  await p.getByTestId('estado-firma').waitFor();
  const archivo = join(mkdtempSync(join(tmpdir(), 'facturador-int-')), 'firma.p12');
  writeFileSync(archivo, crearP12('Desechable-1'));
  await p.locator('#archivo-p12').setInputFiles(archivo);
  await p.getByLabel('Clave de la firma').fill('Desechable-1');
  await p.getByRole('button', { name: 'Subir firma' }).click();
  await p.getByTestId('estado-firma').getByText('FIRMA DESECHABLE E2E').waitFor({ timeout: 20000 });
  ok('firma .p12 desechable subida desde Ajustes → Facturación');

  // ============================================================ venta autorizada en PRUEBAS: no válida
  console.log('Caja + SRI en ambiente de pruebas');
  reiniciarSri('autorizar');
  await venderEnCaja(p, { codigos: [prods[0].codigo] });
  await p.getByTestId('facturar').click();
  await p.getByTestId('resultado').waitFor({ timeout: 60000 });
  assert.equal(await p.getByTestId('estado-sri').getAttribute('data-estado'), 'autorizada');
  assert.match(await p.getByTestId('estado-sri').innerText(), /solo en el ambiente de PRUEBAS/i);
  assert.match(await p.getByTestId('ticket').innerText(), /AMBIENTE DE PRUEBAS — NO ES UNA FACTURA VÁLIDA/);
  const numPruebas = (await p.getByTestId('numero-venta').innerText()).trim();
  const vPruebas = await uno('select id, sri_estado, sri_ambiente, sri_enviado from ventas where numero = $1', [numPruebas]);
  assert.deepEqual([vPruebas.sri_estado, vPruebas.sri_ambiente, vPruebas.sri_enviado], ['autorizada', 1, true]);
  await foto(p, 'pruebas-ticket-1366');
  ok(`venta ${numPruebas} autorizada en PRUEBAS: la caja y el ticket dicen que no es una factura válida (rojo)`);
  await p.getByTestId('nueva-venta').click();

  // pasar a producción desde Ajustes
  await db.query('update config set ambiente_sri = 2 where id = 1');   // (la pantalla de Ajustes lo hace con confirmación; aquí se fija directo)
  await p.reload();
  await p.waitForFunction(() => document.body.innerText.includes('Catálogo al día'), null, { timeout: 60000 });
  assert.equal(await p.getByTestId('modo-pruebas').count(), 0);
  ok('en producción el aviso "MODO PRUEBAS" desaparece');

  // ============================================================ venta autorizada en producción (caja → ticket → historial)
  console.log('Caja + SRI en producción');
  reiniciarSri('autorizar');
  await venderEnCaja(p, { codigos: [prods[0].codigo, prods[1].codigo] });
  await p.getByTestId('facturar').click();
  await p.getByTestId('resultado').waitFor({ timeout: 60000 });
  assert.equal(await p.getByTestId('estado-sri').getAttribute('data-estado'), 'autorizada');
  assert.match(await p.getByTestId('estado-sri').innerText(), /Factura autorizada por el SRI/);
  const numOk = (await p.getByTestId('numero-venta').innerText()).trim();
  const vOk = await uno('select id, clave_acceso, sri_ambiente from ventas where numero = $1', [numOk]);
  assert.equal(vOk.sri_ambiente, 2);
  assert.equal(vOk.clave_acceso.charAt(23), '2');
  const ticket = await p.getByTestId('ticket').innerText();
  const grupos = vOk.clave_acceso.match(/.{1,4}/g).join(' ');
  assert.ok(ticket.includes('Clave de acceso') && ticket.includes(grupos), 'el ticket muestra la clave de acceso en grupos de 4');
  assert.ok(!/NO ES UNA FACTURA VÁLIDA/.test(ticket));
  assert.ok((await p.getByTestId('autorizacion').innerText()).includes(vOk.clave_acceso), 'número de autorización visible');
  assert.equal(sri.recepciones, 1);
  assert.ok(sri.ultimoXml.includes(`<claveAcceso>${vOk.clave_acceso}</claveAcceso>`) && sri.ultimoXml.includes('<ds:Signature'), 'al SRI llegó el XML firmado');
  assert.equal((sri.ultimoXml.match(/nombre="Email"/g) ?? []).length <= 1, true, 'el correo no va dos veces en infoAdicional');
  await foto(p, 'autorizada-ticket-1366');
  ok(`venta ${numOk} autorizada: ticket con clave de acceso ${vOk.clave_acceso.slice(0, 8)}… y número de autorización`);
  await p.getByTestId('nueva-venta').click();
  await p.goto(BASE + '/vender/historial');
  const filaOk = p.locator('tbody tr').filter({ hasText: numOk });
  await filaOk.waitFor();
  assert.match(await filaOk.innerText(), /Autorizada/);
  const filaPr = p.locator('tbody tr').filter({ hasText: numPruebas });
  assert.match(await filaPr.innerText(), /Solo PRUEBAS: no válida/);
  ok('el historial muestra "Autorizada" (producción) y "Solo PRUEBAS: no válida" (la de pruebas)');

  // nota de crédito autorizada
  await filaOk.click();
  await p.getByTestId('detalle-venta').waitFor();
  await p.getByTestId('nota-credito').click();
  await p.getByTestId('nc-linea').first().getByLabel('Devolver').fill('1');
  await p.getByTestId('form-nc').getByLabel(/Motivo de la nota/).fill('Integración: devolución');
  await p.getByTestId('pedir-nc').click();
  await p.getByRole('button', { name: 'Emitir nota de crédito' }).last().click();
  await p.getByTestId('aviso-detalle').waitFor({ timeout: 60000 });
  assert.match(await p.getByTestId('aviso-detalle').innerText(), /emitida y autorizada por el SRI/);
  const nc = await uno(`select n.sri_estado, n.clave_acceso, n.sri_ambiente from notas_credito n join ventas v on v.id = n.venta_id where v.numero = $1`, [numOk]);
  assert.deepEqual([nc.sri_estado, nc.sri_ambiente, nc.clave_acceso.slice(8, 10)], ['autorizada', 2, '04']);
  assert.ok(sri.ultimoXml.includes('<notaCredito') && sri.ultimoXml.includes(numOk.replace(/-/g, '-')), 'XML de nota de crédito con la factura modificada');
  ok('nota de crédito emitida desde el detalle y autorizada por el SRI');
  await p.keyboard.press('Escape');

  // ============================================================ rechazada: se ve el mensaje del SRI
  console.log('SRI rechaza');
  reiniciarSri('devuelta');
  await venderEnCaja(p, { codigos: [prods[1].codigo] });
  await p.getByTestId('facturar').click();
  await p.getByTestId('resultado').waitFor({ timeout: 60000 });
  assert.equal(await p.getByTestId('estado-sri').getAttribute('data-estado'), 'rechazada');
  assert.match(await p.getByTestId('mensaje-sri').innerText(), /ESTRUCTURA/i);
  assert.match(await p.getByTestId('estado-sri').innerText(), /todavía no es una factura válida/);
  const clsRech = await p.getByTestId('estado-sri').getAttribute('class');
  assert.ok(clsRech.includes('peligro'), 'en rojo');
  await foto(p, 'rechazada-1366');
  ok('rechazada (DEVUELTA 35): la caja muestra el mensaje del SRI, en rojo');
  await p.getByTestId('nueva-venta').click();

  // pendiente (sin firma) en rojo con "no es válida todavía"
  // ============================================================ idempotencia: se corta la respuesta y se reintenta
  console.log('Idempotencia (corte de red después de guardar)');
  reiniciarSri('autorizar');
  const antes = Number((await uno('select count(*)::int n from ventas')).n);
  let cortes = 0;
  await p.route('**/rest/v1/rpc/venta_crear', async (route) => {
    if (cortes === 0) {
      cortes++;
      await route.fetch();          // la base SÍ guarda la venta…
      await route.abort('failed');  // …pero la respuesta nunca llega al navegador
    } else {
      await route.continue();
    }
  });
  await venderEnCaja(p, { codigos: [prods[0].codigo] });
  await p.getByTestId('facturar').click();
  await p.getByTestId('error-cobro').waitFor({ timeout: 30000 });
  assert.equal(Number((await uno('select count(*)::int n from ventas')).n), antes + 1, 'la primera vez la base guardó la venta');
  await p.getByTestId('facturar').click();     // el cajero vuelve a pulsar Facturar
  await p.getByTestId('resultado').waitFor({ timeout: 60000 });
  const numIdem = (await p.getByTestId('numero-venta').innerText()).trim();
  assert.equal(Number((await uno('select count(*)::int n from ventas')).n), antes + 1, 'no se creó una segunda factura');
  const vIdem = await uno('select idem from ventas where numero = $1', [numIdem]);
  assert.ok(vIdem.idem, 'la venta guardó su clave de idempotencia');
  await p.getByText(/ya se había guardado antes de que se cortara la conexión/).waitFor();
  await p.unroute('**/rest/v1/rpc/venta_crear');
  ok(`corte después de guardar + reintento: una sola venta (${numIdem}) y el aviso lo explica`);
  await p.getByTestId('nueva-venta').click();
  // "Nueva venta" cambia la clave: la siguiente venta es otra
  await venderEnCaja(p, { codigos: [prods[0].codigo] });
  await p.getByTestId('facturar').click();
  await p.getByTestId('resultado').waitFor({ timeout: 60000 });
  assert.notEqual((await p.getByTestId('numero-venta').innerText()).trim(), numIdem);
  ok('después de "Nueva venta" la clave cambia y se factura una venta distinta');
  await p.getByTestId('nueva-venta').click();

  // ============================================================ revisión H5: pudo llegar al SRI → consultar antes de anular
  console.log('Consultar en el SRI antes de anular');
  reiniciarSri('caido');
  await venderEnCaja(p, { codigos: [prods[1].codigo] });
  await p.getByTestId('facturar').click();
  await p.getByTestId('resultado').waitFor({ timeout: 60000 });
  assert.equal(await p.getByTestId('estado-sri').getAttribute('data-estado'), 'pendiente');
  assert.ok((await p.getByTestId('estado-sri').getAttribute('class')).includes('peligro'), 'pendiente en rojo');
  const numCaido = (await p.getByTestId('numero-venta').innerText()).trim();
  await p.getByTestId('nueva-venta').click();
  const vCaido = await uno('select id, sri_enviado from ventas where numero = $1', [numCaido]);
  assert.equal(vCaido.sri_enviado, true);
  await p.goto(BASE + '/vender/historial');
  await p.locator('tbody tr').filter({ hasText: numCaido }).click();
  await p.getByTestId('detalle-venta').waitFor();
  await p.getByTestId('consultar-sri').waitFor();
  assert.equal(await p.getByTestId('reintentar-sri').count(), 0, 'no se reenvía sin consultar');
  // mientras no se sepa cómo quedó en el SRI, la pantalla no ofrece anular (y la base lo impide: seguridad2.test.mjs H4/H5)
  assert.equal(await p.getByTestId('anular').count(), 0, 'no ofrece anular antes de consultar');
  ok('venta que pudo llegar al SRI: primero "Consultar en el SRI" (no ofrece anular ni reenviar)');
  reiniciarSri('desconocido');
  await p.getByTestId('consultar-sri').click();
  await p.getByTestId('aviso-detalle').waitFor({ timeout: 30000 });
  assert.match(await p.getByTestId('aviso-detalle').innerText(), /no tiene este comprobante/);
  assert.equal((await uno('select sri_enviado from ventas where id = $1', [vCaido.id])).sri_enviado, false);
  await p.getByTestId('anular').click();
  await p.getByTestId('form-anular').getByLabel(/Motivo de la anulación/).fill('Integración: no llegó al SRI');
  await p.getByTestId('pedir-anular').click();
  await p.getByRole('button', { name: 'Anular venta' }).last().click();
  await p.getByTestId('anulada-motivo').waitFor({ timeout: 20000 });
  ok('"Consultar en el SRI": el SRI no la tiene → se puede anular');

  // ============================================================ Esc cierra la ventana aunque se pierda el foco (A7)
  await p.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
  await p.keyboard.press('Escape');
  await p.getByTestId('detalle-venta').waitFor({ state: 'detached', timeout: 5000 });
  ok('Esc cierra la ventana aunque el foco se haya perdido');

  // ============================================================ abono anulable (H7)
  console.log('Cuentas: anular un abono');
  const { cuenta_id } = await rpc(tkP, 'cuenta_abrir', { p_cliente_id: cli.id, p_nota: 'integración' }).catch(async () => {
    const c = await uno(`select id from cuentas where cliente_id = $1 and estado = 'abierta'`, [cli.id]); return { cuenta_id: c.id };
  });
  await rpc(tkP, 'cuenta_agregar', { p_cuenta_id: cuenta_id, p_producto_id: prods[0].id, p_cantidad: 1, p_precio_unit: Number(prods[0].precio) });
  const tot = await uno('select total from v_cuentas where id = $1', [cuenta_id]);
  await rpc(tkP, 'cuenta_abonar', { p_cuenta_id: cuenta_id, p_monto: Number(tot.total) - Number((await uno('select abonado from v_cuentas where id = $1', [cuenta_id])).abonado), p_metodo: 'efectivo' });
  await p.goto(`${BASE}/cuentas/${cuenta_id}`);
  await p.getByTestId('anular-abono').last().click();
  await p.getByTestId('form-anular-abono').getByLabel(/Motivo de la anulación del abono/).fill('Se devolvió el dinero');
  await p.getByTestId('form-anular-abono').getByRole('button', { name: 'Anular abono' }).click();
  await p.getByRole('alertdialog').getByRole('button', { name: 'Anular abono' }).click();
  await p.getByTestId('lista-abonos').getByText('Anulado').last().waitFor({ timeout: 15000 });
  const vc = await uno('select abonado, saldo, total from v_cuentas where id = $1', [cuenta_id]);
  assert.ok(Number(vc.saldo) > 0, 'el saldo vuelve a subir');
  ok('el propietario anula un abono desde la cuenta (queda "Anulado" con el motivo)');
  await cP.close();

  // ============================================================ cajero: sin crédito y conteo a ciegas real
  console.log('Cajero');
  const { ctx: cC, pag: c } = await sesion('cajero@facturador.test');
  await venderEnCaja(c, { codigos: [prods[0].codigo] });
  assert.equal(await c.getByRole('radio', { name: 'Crédito' }).count(), 0, 'el cajero no ve "Crédito"');
  ok('el cajero no ve la forma de pago "Crédito" (el propietario no lo permitió)');
  await c.getByRole('button', { name: 'Volver' }).click();
  // conteo a ciegas: el dueño lo abre, el cajero cuenta; por REST el cajero no recibe stock_sistema
  const { conteo_id } = await rpc(tkP, 'conteo_abrir', { p_nombre: 'Integración a ciegas', p_ciego: true, p_alcance: null });
  await c.goto(`${BASE}/inventario/conteo/${conteo_id}`);
  await c.getByText('Conteo a ciegas').waitFor();
  const tkC = await token('cajero@facturador.test');
  await rpc(tkC, 'conteo_registrar', { p_conteo_id: conteo_id, p_producto_id: prods[0].id, p_contado: 3 });
  const vista = await (await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/v_conteo_items?conteo_id=eq.${conteo_id}&select=producto_id,contado,stock_sistema`, { headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, authorization: `Bearer ${tkC}` } })).json();
  assert.equal(vista[0].stock_sistema, null);
  const tabla = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/conteo_items?conteo_id=eq.${conteo_id}&select=stock_sistema`, { headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, authorization: `Bearer ${tkC}` } });
  assert.notEqual(tabla.status, 200, 'la tabla no entrega stock_sistema al cajero');
  const vistaP = await (await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/v_conteo_items?conteo_id=eq.${conteo_id}&select=stock_sistema`, { headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, authorization: `Bearer ${tkP}` } })).json();
  assert.ok(vistaP[0].stock_sistema !== null, 'el propietario sí lo ve para revisar');
  ok('conteo a ciegas: el cajero no recibe stock_sistema por REST (vista: null; tabla: sin permiso); el dueño sí');
  await rpc(tkP, 'conteo_descartar', { p_conteo_id: conteo_id });
  await cC.close();

  // ============================================================ login: vuelve con la consulta; no sale del sitio (A7, H12)
  console.log('Login');
  const { ctx: c1, pag: l1 } = await sesion('propietario@facturador.test', { volver: `/precios?producto=${prods[0].id}` });
  assert.equal(new URL(l1.url()).pathname + new URL(l1.url()).search, `/precios?producto=${prods[0].id}`);
  ok('tras el login vuelve a /precios?producto=… con la consulta');
  // sesión que se queda sola: se cierra (H16)
  await l1.evaluate(() => localStorage.setItem('facturador:ultima-actividad', String(Date.now() - 30 * 3600_000)));
  await l1.reload();
  await l1.waitForURL(/\/login/, { timeout: 20000 });
  const idb = await l1.evaluate(() => new Promise((res) => { const r = indexedDB.open('facturador-local'); r.onsuccess = () => { const d = r.result; const t = d.transaction('clientes').objectStore('clientes').count(); t.onsuccess = () => res(t.result); }; r.onerror = () => res(-1); }));
  assert.equal(idb, 0, 'se borraron los datos locales');
  ok('sesión sin uso por más de las horas configuradas: se cierra sola y borra los datos del equipo');
  await c1.close();
  const { ctx: c2, pag: l2 } = await sesion('propietario@facturador.test', { volver: '/\\evil.example' });
  assert.equal(new URL(l2.url()).origin, new URL(BASE).origin);
  assert.equal(new URL(l2.url()).pathname, '/vender');
  ok('volver=/\\evil.example no sale del sitio');
  await c2.close();

  assert.deepEqual(errores, [], 'sin errores de página');
  console.log(`\nTODO OK · ${n} comprobaciones`);
} finally {
  await db.query('update config set ambiente_sri = $1 where id = 1', [ambienteOriginal]).catch(() => {});
  await db.query('delete from sri_firma where id = 1').catch(() => {});
  await db.end();
  await nav.close();
  await cerrarSri();
}
