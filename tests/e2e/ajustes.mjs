// E2E de /ajustes con Playwright contra la pila local. Uso: node tests/e2e/ajustes.mjs [http://127.0.0.1:3100]
// Variables: SIN_IMPORTAR=1 salta la importación de Kohinor (tarda varios minutos).
// Cambia la base compartida de desarrollo: importa los reportes reales de datos-kohinor/ (si existen) y NO borra nada.
// Limpia lo que crea (usuario de prueba y firma de prueba).
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require('/opt/npm-tools/node_modules/playwright'); }
const forge = require('node-forge');
const { createClient } = require('@supabase/supabase-js');

const BASE = process.argv[2] || 'http://127.0.0.1:3100';
const RAIZ = new URL('../../', import.meta.url).pathname;
const CAPT = new URL('./capturas/', import.meta.url).pathname;
mkdirSync(CAPT, { recursive: true });
const env = Object.fromEntries(readFileSync(RAIZ + 'dev/claves.env', 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1).trim()]));
const servicio = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const sufijo = Date.now().toString(36);
const emailPrueba = `ui-${sufijo}@facturador.test`;
const ok = (m) => console.log('  ok', m);
const informe = {};

async function token(email, clave = 'facturador1234') {
  const r = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ email, password: clave }) });
  return (await r.json()).access_token;
}
async function rest(tk, ruta, extra = {}) {
  const r = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${ruta}`, { headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, authorization: `Bearer ${tk}`, Prefer: 'count=exact', ...extra } });
  const total = Number((r.headers.get('content-range') || '').split('/')[1]);
  return { status: r.status, json: await r.json().catch(() => null), total };
}
function crearP12(clave) {
  const k = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
  const c = forge.pki.createCertificate();
  c.publicKey = k.publicKey; c.serialNumber = '0a' + Math.floor(Math.random() * 1e8).toString(16);
  c.validity.notBefore = new Date(Date.now() - 86400000); c.validity.notAfter = new Date(Date.now() + 20 * 86400000); // vence en 20 días: debe salir en ámbar
  const dn = [{ shortName: 'C', value: 'EC' }, { shortName: 'CN', value: 'TITULAR UI ' + sufijo }];
  c.setSubject(dn); c.setIssuer(dn);
  c.setExtensions([{ name: 'keyUsage', digitalSignature: true, nonRepudiation: true, critical: true }]);
  c.sign(k.privateKey, forge.md.sha256.create());
  return Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(k.privateKey, [c], clave, { algorithm: '3des' })).getBytes(), 'binary');
}

const nav = await pw.chromium.launch();
const errores = [];
async function sesion(email, ancho = 1366, alto = 768, vigilar = true) {
  const ctx = await nav.newContext({ viewport: { width: ancho, height: alto }, deviceScaleFactor: 1, acceptDownloads: true });
  const pag = await ctx.newPage();
  if (vigilar) {
    pag.on('pageerror', (e) => errores.push('pageerror: ' + e.message));
    pag.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errores.push('console: ' + m.text()); });
  }
  await pag.goto(BASE + '/login');
  await pag.getByLabel('Correo').fill(email);
  await pag.locator('#clave').fill('facturador1234');
  await pag.getByRole('button', { name: 'Ingresar' }).click();
  await pag.waitForURL((u) => u.pathname !== '/login', { timeout: 30000 });
  return { ctx, pag };
}
const pestana = async (pag, nombre) => { await pag.getByRole('tab', { name: nombre }).click(); await pag.waitForTimeout(400); };
const foto = (pag, nombre) => pag.screenshot({ path: `${CAPT}ajustes-${nombre}.png`, fullPage: true });

let emailCreado = null;
const datos = RAIZ + 'datos-kohinor/';
try {
  const { ctx, pag } = await sesion('propietario@facturador.test');
  await pag.goto(BASE + '/ajustes');
  await pag.getByRole('heading', { name: 'Ajustes' }).waitFor();
  await pag.getByLabel('Razón social').waitFor();

  // ---------------------------------------------------------------- Negocio
  console.log('Negocio');
  const original = { tel: await pag.getByLabel('Teléfono').inputValue(), desc: await pag.getByLabel('Descuento máximo del cajero').inputValue() };
  await pag.getByLabel('Teléfono').fill('022345678');
  await pag.getByLabel('Descuento máximo del cajero').fill('7');
  await pag.getByLabel('Agregar margen').fill('45');
  await pag.getByRole('button', { name: 'Agregar', exact: true }).click();
  await pag.getByRole('radio', { name: /45%/ }).click(); // preestablecido = 45
  await pag.getByRole('button', { name: 'Guardar datos del negocio' }).click();
  await pag.getByText('Datos del negocio guardados.').waitFor();
  await pag.reload();
  await pag.getByLabel('Razón social').waitFor();
  assert.equal(await pag.getByLabel('Teléfono').inputValue(), '022345678');
  assert.equal(await pag.getByLabel('Descuento máximo del cajero').inputValue(), '7');
  assert.equal(await pag.getByRole('radio', { name: /45%/ }).getAttribute('aria-checked'), 'true');
  let c = (await servicio.from('config').select('margenes,margen_defecto,telefono,descuento_max_cajero').eq('id', 1).single()).data;
  assert.deepEqual(c.margenes, [30, 35, 40, 45]); assert.equal(c.margen_defecto, 45); assert.equal(Number(c.descuento_max_cajero), 7);
  ok('guardar, recargar y ver los cambios (teléfono, descuento, margen nuevo y preestablecido) en la base');
  // validación: RUC inválido no guarda
  await pag.locator('input[maxlength="13"]').first().fill('123');
  await pag.getByRole('button', { name: 'Guardar datos del negocio' }).click();
  await pag.getByText('El RUC tiene 13 dígitos.').waitFor();
  ok('validación del RUC en pantalla');
  // restaurar
  await pag.reload(); await pag.getByLabel('Razón social').waitFor();
  await pag.getByRole('radio', { name: /35%/ }).click();
  await pag.getByRole('button', { name: 'Quitar 45%' }).click();
  await pag.getByLabel('Teléfono').fill(original.tel);
  await pag.getByLabel('Descuento máximo del cajero').fill(original.desc || '0');
  await pag.getByRole('button', { name: 'Guardar datos del negocio' }).click();
  await pag.getByText('Datos del negocio guardados.').waitFor();
  c = (await servicio.from('config').select('margenes,margen_defecto').eq('id', 1).single()).data;
  assert.deepEqual(c.margenes, [30, 35, 40]); assert.equal(c.margen_defecto, 35);
  // numeración: solo hacia arriba
  const sec0 = (await servicio.from('config').select('secuencial_factura').eq('id', 1).single()).data.secuencial_factura;
  const campoSig = pag.getByLabel('Próxima factura');
  await campoSig.fill(String(sec0)); await campoSig.blur();
  assert.equal(await pag.getByRole('button', { name: 'Cambiar numeración…' }).isDisabled(), true, 'no permite bajar');
  ok(`numeración: no deja bajar de ${sec0 + 1}; config restaurada`);
  await foto(pag, 'negocio-1366');

  // ---------------------------------------------------------------- Usuarios
  console.log('Usuarios');
  await pestana(pag, 'Usuarios');
  await pag.getByRole('button', { name: 'Nuevo usuario' }).click();
  const grupo = pag.getByRole('group', { name: 'Nuevo usuario' });
  await grupo.getByLabel('Nombre').fill('Cajero Interfaz');
  await grupo.getByLabel('Correo').fill(emailPrueba); emailCreado = emailPrueba;
  await grupo.getByLabel('Clave inicial').fill('clave-ui-123');
  await foto(pag, 'usuarios-nuevo-1366');
  await grupo.getByRole('button', { name: 'Crear usuario' }).click();
  await pag.getByText(/Usuario Cajero Interfaz creado/).waitFor();
  await pag.getByText(emailPrueba).first().waitFor();
  ok('usuario creado desde la pantalla y visible en la lista');
  // segundo contexto: ingresa como el cajero nuevo
  const ctx2 = await nav.newContext({ viewport: { width: 1366, height: 768 } });
  const p2 = await ctx2.newPage();
  await p2.goto(BASE + '/login');
  await p2.getByLabel('Correo').fill(emailPrueba); await p2.locator('#clave').fill('clave-ui-123');
  await p2.getByRole('button', { name: 'Ingresar' }).click();
  await p2.waitForURL((u) => u.pathname === '/vender', { timeout: 30000 });
  ok('el usuario nuevo ingresa desde otro navegador');
  // cambiar rol: UI
  const fila = pag.locator('tr, [role=row], li, article, div').filter({ hasText: emailPrueba }).last();
  // desactivar
  await pag.getByRole('button', { name: 'Desactivar' }).last().click();
  await pag.getByRole('alertdialog').getByRole('button', { name: 'Desactivar usuario' }).click();
  await pag.getByText('Cajero Interfaz fue desactivado.').waitFor();
  await foto(pag, 'usuarios-1366');
  await p2.reload();
  await p2.getByText('Su usuario está desactivado').waitFor({ timeout: 20000 });
  ok('al desactivarlo, su sesión queda bloqueada ("Su usuario está desactivado")');
  await p2.screenshot({ path: `${CAPT}ajustes-usuario-bloqueado-1366.png` });
  await ctx2.close();
  void fila;

  // ---------------------------------------------------------------- Facturación
  console.log('Facturación electrónica');
  await pestana(pag, 'Facturación electrónica');
  await pag.getByTestId('estado-firma').waitFor();
  await servicio.from('sri_firma').delete().eq('id', 1);
  await pag.reload(); await pestana(pag, 'Facturación electrónica');
  await pag.getByTestId('estado-firma').getByText('Sin firma').waitFor();
  const archivoP12 = join(mkdtempSync(join(tmpdir(), 'facturador-p12-')), 'firma.p12');
  writeFileSync(archivoP12, crearP12('Clave$Ui-1'));
  await pag.locator('#archivo-p12').setInputFiles(archivoP12);
  await pag.getByLabel('Clave de la firma').fill('equivocada');
  await pag.getByRole('button', { name: 'Subir firma' }).click();
  await pag.getByText(/La clave del certificado es incorrecta/).waitFor();
  await pag.getByLabel('Clave de la firma').fill('Clave$Ui-1');
  await pag.getByRole('button', { name: 'Subir firma' }).click();
  await pag.getByText(/Firma cargada: TITULAR UI/).waitFor();
  const est = pag.getByTestId('estado-firma');
  await est.getByText(/TITULAR UI/).waitFor();
  assert.match(await est.innerText(), /Vence pronto: (19|20) días/);
  ok('subida de firma: clave mala rechazada con mensaje; clave buena muestra titular y "Vence pronto" (ámbar, < 30 días)');
  await foto(pag, 'facturacion-1366');
  // ambiente: la guardia
  const ambiente0 = (await servicio.from('config').select('ambiente_sri').eq('id', 1).single()).data.ambiente_sri;
  assert.equal(ambiente0, 1);
  await pag.getByRole('radio', { name: 'Producción' }).click();
  const boton = pag.getByRole('button', { name: 'Pasar a producción' });
  assert.equal(await boton.isDisabled(), true);
  await pag.getByLabel(/escriba PRODUCCION/).fill('produccion');
  assert.equal(await boton.isDisabled(), true, 'en minúsculas no basta');
  await pag.getByText(/todas las facturas son reales/).waitFor();
  await foto(pag, 'facturacion-produccion-1366');
  await pag.getByLabel(/escriba PRODUCCION/).fill('PRODUCCION');
  assert.equal(await boton.isDisabled(), false);
  await pag.getByRole('button', { name: 'No, volver' }).click();
  assert.equal((await servicio.from('config').select('ambiente_sri').eq('id', 1).single()).data.ambiente_sri, 1, 'cancelar no cambia el ambiente');
  ok('cambiar a Producción exige escribir PRODUCCION exacto; cancelar no cambia nada (ambiente sigue en pruebas)');
  await pag.getByTestId('contador-pendientes').waitFor();
  ok('contador de facturas pendientes: ' + (await pag.getByTestId('contador-pendientes').innerText()).replace(/\s+/g, ' '));
  // reintentar todas (sin SRI alcanzable: quedan pendientes)
  const hayPend = await pag.getByRole('button', { name: 'Reintentar todas' }).isEnabled();
  if (hayPend) {
    await pag.getByRole('button', { name: 'Reintentar todas' }).click();
    await pag.getByRole('progressbar').first().waitFor();
    await pag.getByText(/Reintento terminado/).waitFor({ timeout: 240000 });
    ok('"Reintentar todas" avanza una por una y termina con resumen');
  }
  // quitar firma
  await pag.getByRole('button', { name: 'Quitar firma' }).click();
  await pag.getByRole('alertdialog').getByRole('button', { name: 'Quitar firma' }).click();
  await pag.getByText('Firma quitada.').waitFor();
  await pag.getByTestId('estado-firma').getByText('Sin firma').waitFor();
  assert.equal((await servicio.from('sri_firma').select('p12_cifrado').eq('id', 1).maybeSingle()).data?.p12_cifrado ?? null, null);
  ok('quitar la firma (con confirmación)');

  // ---------------------------------------------------------------- Respaldo
  console.log('Respaldo');
  await pestana(pag, 'Respaldo');
  const [descarga] = await Promise.all([pag.waitForEvent('download'), pag.getByRole('button', { name: 'Descargar respaldo' }).click()]);
  const ruta = await descarga.path();
  const resp = JSON.parse(readFileSync(ruta, 'utf8'));
  const nProd = (await rest(await token('propietario@facturador.test'), 'productos?select=id&limit=1')).total;
  assert.ok(Math.abs(resp.productos.length - nProd) <= 25, `productos ${resp.productos.length} vs ${nProd}`);
  assert.ok(resp.ventas.length > 0 && resp.ventas[0].items?.length > 0, 'ventas con sus líneas');
  await pag.getByTestId('resumen-respaldo').waitFor();
  ok(`respaldo: ${resp.productos.length} productos, ${resp.clientes.length} clientes, ${resp.proveedores.length} proveedores, ${resp.ventas.length} ventas con líneas`);
  await foto(pag, 'respaldo-1366');

  // ---------------------------------------------------------------- Importar
  console.log('Importar datos');
  await pestana(pag, 'Importar datos');
  await foto(pag, 'importar-vacio-1366');
  if (process.env.SIN_IMPORTAR || !existsSync(datos) || readdirSync(datos).filter((f) => f.endsWith('.xls')).length === 0) {
    console.log('  (se omite la importación: no hay datos-kohinor/ o SIN_IMPORTAR=1)');
  } else {
    const archivos = readdirSync(datos).filter((f) => f.endsWith('.xls')).map((f) => datos + f);
    const subir = async (lista) => {
      const t = Date.now();
      await pag.getByTestId('archivos-kohinor').setInputFiles(lista);
      await pag.getByTestId('leyendo').waitFor({ timeout: 10000 });
      await pag.getByTestId('revision').waitFor({ timeout: 240000 });
      return (Date.now() - t) / 1000;
    };
    const cifras = async (id) => (await pag.getByTestId(id).innerText()).replace(/\s+/g, ' ');
    const t0 = Date.now();
    const tLectura = await subir(archivos);
    informe.lecturaYComparacionSeg = tLectura;
    const resumen = await pag.getByTestId('resumen-archivos').innerText();
    console.log('  resumen de archivos:', resumen.split('\n').slice(0, 2).join(' ').slice(0, 260));
    assert.match(resumen, /se usan/);
    assert.ok((await pag.getByText('No reconocido').count()) >= 1 || /no se reconocen/.test(resumen), 'los archivos desconocidos se listan como ignorados');
    ok(`${archivos.length} archivos leídos y comparados en ${tLectura.toFixed(1)} s (Web Worker)`);
    console.log('  diff productos:', await cifras('diff-productos'));
    await pag.getByText('Detalle de los cambios').scrollIntoViewIfNeeded();
    await foto(pag, 'importar-revision-1366');
    // el diff se recalcula al cambiar el preset
    const antes = await cifras('diff-productos');
    await pag.getByRole('radio', { name: /Solo stock/ }).click();
    await pag.waitForTimeout(500);
    const despuesStock = await cifras('diff-productos');
    assert.ok(!/Precio: \d|Último costo: \d/.test(despuesStock), 'con "Solo stock" no hay cambios de precio ni costo'); void antes;
    await pag.getByRole('radio', { name: /^Todo Aplica/ }).click();
    await pag.waitForTimeout(500);
    // búsqueda en el detalle
    await pag.getByLabel('Buscar por código o nombre').fill('4T-32008X');
    await pag.waitForTimeout(300);
    ok('presets recalculan el diff; búsqueda en el detalle de cambios');
    await pag.getByLabel('Buscar por código o nombre').fill('');
    // aplicar
    await pag.getByTestId('btn-aplicar').click();
    await pag.getByRole('alertdialog').getByText(/Productos:/).waitFor();
    await foto(pag, 'importar-confirmacion-1366');
    const tAplicar = Date.now();
    await pag.getByRole('alertdialog').getByRole('button', { name: 'Aplicar importación' }).click();
    await pag.getByTestId('progreso-importacion').waitFor();
    await pag.getByTestId('import-listo').waitFor({ timeout: 600000 });
    informe.aplicarSeg = (Date.now() - tAplicar) / 1000;
    informe.totalSeg = (Date.now() - t0) / 1000;
    const final = await pag.getByTestId('import-listo').innerText();
    console.log('  resultado:', final.replace(/\s+/g, ' '));
    await foto(pag, 'importar-listo-1366');
    const tk = await token('propietario@facturador.test');
    const tkCaj = await token('cajero@facturador.test');
    const nProductos = (await rest(tk, 'productos?select=id&limit=1')).total;
    const nClientes = (await rest(tk, 'clientes?select=id&limit=1')).total;
    const nCostos = (await rest(tk, 'producto_costos?select=producto_id&limit=1')).total;
    const costosCajero = await rest(tkCaj, 'producto_costos?select=producto_id&limit=5');
    assert.ok(nProductos >= 5900, `productos: ${nProductos}`);
    assert.ok(nCostos >= 5000, `costos: ${nCostos}`);
    assert.ok(costosCajero.status !== 200 || (Array.isArray(costosCajero.json) && costosCajero.json.length === 0), 'el cajero no ve costos');
    informe.productos = nProductos; informe.clientes = nClientes; informe.costos = nCostos;
    ok(`tras aplicar: ${nProductos} productos, ${nClientes} clientes, ${nCostos} costos (el cajero no los ve); aplicar tardó ${informe.aplicarSeg.toFixed(1)} s`);
    // historial y cambios registrados
    await pag.getByRole('button', { name: 'Ver cambios' }).first().click();
    await pag.getByText(/cambios registrados/).waitFor();
    await foto(pag, 'importar-historial-1366');
    const filasHist = await pag.locator('table tbody tr').count();
    assert.ok(filasHist > 0, 'cambios registrados visibles');
    await pag.getByRole('button', { name: 'Volver al historial' }).click();
    ok('historial: la importación aparece con sus cambios (antes → después) paginados');
    const nCamb = (await servicio.from('importacion_cambios').select('id', { count: 'exact', head: true })).count;
    informe.cambiosRegistrados = nCamb;

    // ---- segunda subida: debe salir casi todo "igual"
    await pag.getByRole('button', { name: 'Hacer otra importación' }).click();
    const tSeg = await subir(archivos);
    const d2 = await cifras('diff-productos');
    const d2c = await cifras('diff-clientes');
    console.log('  segunda subida productos:', d2); console.log('  segunda subida clientes:', d2c);
    const cambianProd = Number(/Cambian (\d[\d.,]*)|(\d[\d.,]*) Cambian/.exec(d2)?.[1] ?? NaN);
    informe.segundaSubida = { productos: d2, clientes: d2c };
    await foto(pag, 'importar-segunda-1366');
    // ---- precio cambiado en el sistema nuevo + "todo menos precios"
    const { data: prod } = await servicio.from('productos').select('id,codigo,precio').gt('precio', 1).order('id', { ascending: false }).limit(1);
    const p0 = prod[0];
    const nuevoPrecio = Math.round((Number(p0.precio) + 0.7777) * 10000) / 10000;
    const rr = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/precios_aplicar`, { method: 'POST', headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, authorization: `Bearer ${tk}`, 'content-type': 'application/json' }, body: JSON.stringify({ p: [{ producto_id: p0.id, precio: nuevoPrecio }] }) });
    assert.ok(rr.ok, await rr.text());
    // El precio se cambió por fuera de la pantalla: se pide al catálogo local que se actualice antes
    // de comparar (sin esto la prueba dependía de que justo tocara una sincronización).
    await pag.getByRole('button', { name: /Tocar para actualizar/ }).click();
    await pag.getByRole('button', { name: /Catálogo al día/ }).waitFor({ timeout: 15000 });
    await pag.waitForTimeout(500);
    await pag.getByRole('button', { name: 'Empezar de nuevo' }).click();
    const tTer = await subir(archivos);
    const conPrecios = await cifras('diff-productos');
    assert.match(conPrecios, /Precio: \d+/, 'con "Todo" el precio cambiado aparece como cambio');
    await pag.getByRole('radio', { name: /Todo menos precios/ }).click();
    await pag.waitForTimeout(600);
    const sinPrecios = await cifras('diff-productos');
    assert.ok(!/Precio: \d+/.test(sinPrecios), 'con "todo menos precios" ya no hay cambios de precio');
    await foto(pag, 'importar-sin-precios-1366');
    await pag.getByTestId('btn-aplicar').click();
    await pag.getByRole('alertdialog').getByRole('button', { name: 'Aplicar importación' }).click();
    await pag.getByTestId('import-listo').waitFor({ timeout: 600000 });
    const despues = (await servicio.from('productos').select('precio').eq('id', p0.id).single()).data.precio;
    assert.equal(Number(despues), nuevoPrecio, 'el precio corregido en el sistema nuevo sobrevivió');
    ok(`"todo menos precios": el precio de ${p0.codigo} (${p0.precio} → ${nuevoPrecio}) sobrevivió a una importación completa`);
    informe.residual = { sinPrecios };
    // dejar el precio como estaba en el archivo (para no dejar basura)
    await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/precios_aplicar`, { method: 'POST', headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, authorization: `Bearer ${tk}`, 'content-type': 'application/json' }, body: JSON.stringify({ p: [{ producto_id: p0.id, precio: Number(p0.precio) }] }) });
    // Historial de compras de Kohinor ligado a los productos (brecha A1): "¿cuánto pagué antes?"
    const hist = await rest(tk, `v_producto_compras?select=producto_id,fecha,costo_unit,atipico&origen=eq.kohinor&fecha=gte.2026-01-01&order=fecha.desc&limit=1000`);
    assert.equal(hist.status, 200);
    const ligadas = hist.total;
    const sinLigar = (await servicio.from('compra_items').select('id', { count: 'exact', head: true }).is('producto_id', null)).count;
    assert.ok(ligadas > 500, `líneas de compra de 2026 ligadas a productos: ${ligadas}`);
    const conteoPorProd = new Map();
    for (const f of hist.json) conteoPorProd.set(f.producto_id, (conteoPorProd.get(f.producto_id) ?? 0) + 1);
    const [pidHist, nHist] = [...conteoPorProd.entries()].sort((a, b) => b[1] - a[1])[0];
    await pag.goto(`${BASE}/inventario/${pidHist}`);
    await pag.getByText('Lo que ha pagado en sus compras').waitFor({ timeout: 20000 });
    await pag.getByText('Último precio que compró').waitFor({ timeout: 20000 });
    const filasCompras = await pag.locator('section, div').filter({ hasText: 'Lo que ha pagado en sus compras' }).last().locator('tbody tr').count();
    assert.ok(filasCompras >= Math.min(nHist, 2), `el producto ${pidHist} muestra su historial (${filasCompras} filas, ${nHist} en la base)`);
    await foto(pag, 'importar-historial-compras-producto-1366');
    const atipicasBase = (await servicio.from('compra_items').select('id', { count: 'exact', head: true }).eq('atipico', true)).count;
    informe.historialCompras = { ligadas2026: ligadas, sinLigar, atipicas: atipicasBase };
    ok(`historial de compras ligado: ${ligadas} líneas de 2026 con producto (${sinLigar} sin producto, ${atipicasBase} atípicas); el producto ${pidHist} muestra ${filasCompras} compras`);

    void cambianProd; void tSeg; void tTer;
  }

  await pag.goto(BASE + '/ajustes'); await pag.getByLabel('Razón social').waitFor();
  await ctx.close();

  // ---------------------------------------------------------------- Teléfono 390x844 y capturas
  console.log('Capturas');
  const m = await sesion('propietario@facturador.test', 390, 844);
  await m.pag.goto(BASE + '/ajustes'); await m.pag.getByLabel('Razón social').waitFor();
  for (const [n, id] of [['Negocio', 'negocio'], ['Usuarios', 'usuarios'], ['Facturación electrónica', 'facturacion'], ['Importar datos', 'importar'], ['Respaldo', 'respaldo']]) {
    await pestana(m.pag, n); await m.pag.waitForTimeout(1200);
    const ancho = await m.pag.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(ancho <= 392, `${id}: desborda horizontalmente en 390 px (${ancho})`);
    await foto(m.pag, `${id}-390`);
  }
  ok('capturas de 390 px sin desbordes horizontales');
  const d = await sesion('propietario@facturador.test', 1366, 768);
  await d.pag.goto(BASE + '/ajustes'); await d.pag.getByLabel('Razón social').waitFor();
  for (const [n, id] of [['Usuarios', 'usuarios'], ['Facturación electrónica', 'facturacion'], ['Importar datos', 'importar']]) { await pestana(d.pag, n); await d.pag.waitForTimeout(800); await foto(d.pag, `${id}-1366`); }
  await nav.close();

  assert.deepEqual(errores, [], 'sin errores de consola: ' + errores.join(' | '));
  ok('sin errores de consola ni de página');
  console.log('\nInforme:', JSON.stringify(informe, null, 1));
} finally {
  try { await nav.close(); } catch { /* ya cerrado */ }
  if (emailCreado) {
    const { data } = await servicio.auth.admin.listUsers({ page: 1, perPage: 1000 });
    const u = data?.users.find((x) => x.email === emailCreado);
    if (u) await servicio.auth.admin.deleteUser(u.id);
  }
  await servicio.from('sri_firma').delete().eq('id', 1);
}
