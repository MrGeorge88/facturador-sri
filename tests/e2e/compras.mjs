// E2E de /compras contra la pila local y la app en :3100. Uso: node tests/e2e/compras.mjs [http://127.0.0.1:3100]
// Crea sus propios artículos con códigos únicos; no asume cifras absolutas (otros agentes usan la misma base).
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require('/opt/npm-tools/node_modules/playwright'); }
const base = process.argv[2] || 'http://127.0.0.1:3100';
const capt = new URL('./capturas/', import.meta.url).pathname;
mkdirSync(capt, { recursive: true });
const env = Object.fromEntries(readFileSync(new URL('../../dev/claves.env', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1)]));
const API = env.NEXT_PUBLIC_SUPABASE_URL, ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

// ------------------------------------------------------------ API
async function token(rol) {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'content-type': 'application/json' }, body: JSON.stringify({ email: `${rol}@facturador.test`, password: 'facturador1234' }) });
  return (await r.json()).access_token;
}
const H = (t) => ({ apikey: ANON, authorization: `Bearer ${t}`, 'content-type': 'application/json' });
async function rpc(t, nombre, args) {
  const r = await fetch(`${API}/rest/v1/rpc/${nombre}`, { method: 'POST', headers: H(t), body: JSON.stringify(args) });
  const j = await r.json(); if (!r.ok) throw new Error(`${nombre}: ${j.message}`); return j;
}
async function get(t, ruta) { const r = await fetch(`${API}/rest/v1/${ruta}`, { headers: H(t) }); const j = await r.json(); if (!r.ok) throw new Error(`${ruta}: ${j.message}`); return j; }
const prod = async (t, codigo) => (await get(t, `productos?codigo=eq.${encodeURIComponent(codigo)}&select=*`))[0];
const costo = async (t, id) => (await get(t, `producto_costos?producto_id=eq.${id}&select=*`))[0];

// ------------------------------------------------------------ Datos de la prueba
const u = Date.now().toString(36).toUpperCase().slice(-6);
const num7 = String(Date.now()).slice(-7);
const RUC = `179${num7}001`;
const NOMBRE_PROV = `PROVEEDOR E2E ${u}`;
const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(new Date());
const [aa, mm, dd] = hoy.split('-');
function claveDe(sec, tipo = '01') {
  const cuerpo = `${dd}${mm}${aa}${tipo}${RUC}2001001${String(sec).padStart(9, '0')}${num7.slice(-8).padStart(8, '1')}1`;
  const pesos = [2, 3, 4, 5, 6, 7]; let s = 0;
  for (let i = cuerpo.length - 1, p = 0; i >= 0; i--, p++) s += Number(cuerpo[i]) * pesos[p % 6];
  let dv = 11 - (s % 11); if (dv === 11) dv = 0; if (dv === 10) dv = 1;
  return cuerpo + dv;
}
function facturaXml({ sec, lineas }) {
  const clave = claveDe(sec);
  const sub = lineas.reduce((s, l) => s + l.cant * l.pu - (l.desc ?? 0), 0);
  const iva = Math.round(sub * 15) / 100;
  const det = lineas.map((l) => `<detalle><codigoPrincipal>${l.cod}</codigoPrincipal><descripcion>${l.d}</descripcion><cantidad>${l.cant}.000000</cantidad><precioUnitario>${l.pu.toFixed(6)}</precioUnitario><descuento>${(l.desc ?? 0).toFixed(2)}</descuento><precioTotalSinImpuesto>${(l.cant * l.pu - (l.desc ?? 0)).toFixed(2)}</precioTotalSinImpuesto><impuestos><impuesto><codigo>2</codigo><codigoPorcentaje>4</codigoPorcentaje><tarifa>15</tarifa><baseImponible>${(l.cant * l.pu - (l.desc ?? 0)).toFixed(2)}</baseImponible><valor>${((l.cant * l.pu - (l.desc ?? 0)) * 0.15).toFixed(2)}</valor></impuesto></impuestos></detalle>`).join('');
  const xml = `<?xml version="1.0" encoding="UTF-8"?><factura id="comprobante" version="1.1.0"><infoTributaria><ambiente>2</ambiente><tipoEmision>1</tipoEmision><razonSocial>${NOMBRE_PROV}</razonSocial><ruc>${RUC}</ruc><claveAcceso>${clave}</claveAcceso><codDoc>01</codDoc><estab>001</estab><ptoEmi>001</ptoEmi><secuencial>${String(sec).padStart(9, '0')}</secuencial><dirMatriz>QUITO</dirMatriz></infoTributaria><infoFactura><fechaEmision>${dd}/${mm}/${aa}</fechaEmision><tipoIdentificacionComprador>04</tipoIdentificacionComprador><razonSocialComprador>PEREZ LOPEZ MARIA</razonSocialComprador><identificacionComprador>1711111110001</identificacionComprador><totalSinImpuestos>${sub.toFixed(2)}</totalSinImpuestos><totalDescuento>${lineas.reduce((s, l) => s + (l.desc ?? 0), 0).toFixed(2)}</totalDescuento><totalConImpuestos><totalImpuesto><codigo>2</codigo><codigoPorcentaje>4</codigoPorcentaje><baseImponible>${sub.toFixed(2)}</baseImponible><tarifa>15</tarifa><valor>${iva.toFixed(2)}</valor></totalImpuesto></totalConImpuestos><importeTotal>${(sub + iva).toFixed(2)}</importeTotal></infoFactura><detalles>${det}</detalles></factura>`;
  return { xml, clave, numero: `001-001-${String(sec).padStart(9, '0')}`, total: sub + iva };
}
const sec1 = Number(num7) % 900000 + 1000;

// ------------------------------------------------------------ Navegador
const nav = await pw.chromium.launch();
const errores = [];
async function sesion(rol, ancho = 1366, alto = 768) {
  const ctx = await nav.newContext({ viewport: { width: ancho, height: alto }, deviceScaleFactor: 1 });
  const pag = await ctx.newPage();
  pag.on('pageerror', (e) => errores.push(`[${rol}] ${e.message}`));
  pag.on('console', (m) => { const t = m.text(); if (m.type() === 'error' && !/Failed to load resource/.test(t)) errores.push(`[${rol}] ${t}`); });
  await pag.goto(`${base}/compras`); await pag.waitForURL(/login/);
  await pag.getByLabel('Correo').fill(`${rol}@facturador.test`); await pag.locator('#clave').fill('facturador1234');
  await pag.getByRole('button', { name: 'Ingresar' }).click();
  await pag.locator('aside nav a').first().waitFor({ timeout: 20000 });
  await pag.waitForFunction(() => document.body.innerText.includes('Catálogo al día'), null, { timeout: 60000 });
  return { ctx, pag };
}
const linea = (pag, cod) => pag.locator(`[data-testid="linea-revision"][data-codigo-proveedor="${cod}"]`);
const subir = (pag, xml, nombre = 'factura.xml') => pag.locator('#archivos-xml').setInputFiles({ name: nombre, mimeType: 'text/xml', buffer: Buffer.from(xml) });
const estadoEs = (pag, c, e) => pag.waitForFunction(([k, v]) => document.querySelector(`[data-codigo-proveedor="${k}"]`)?.getAttribute('data-estado') === v, [c, e], { timeout: 10000 }).catch(async () => { throw new Error(`línea ${c}: se esperaba ${e}, hay ${await pag.locator(`[data-codigo-proveedor="${c}"]`).getAttribute('data-estado')}`); });
const ok = (m) => console.log('  ok -', m);

// ------------------------------------------------------------ Preparación por API (propietario)
const T = await token('propietario');
const cod = { A: `T${u}-A`, B: `T${u}-B`, C: `T${u}-C` };
const ids = {};
ids.A = (await rpc(T, 'producto_guardar', { p: { codigo: cod.A, nombre: `FILTRO ACEITE E2E ${u}`, precio: 10, iva_pct: 15 } })).producto_id;
ids.B = (await rpc(T, 'producto_guardar', { p: { codigo: cod.B, nombre: `BUJIA E2E ${u}`, precio: 7, iva_pct: 15, alterno: `S${u}B=PROVEEDOR` } })).producto_id;
ids.C = (await rpc(T, 'producto_guardar', { p: { codigo: cod.C, nombre: `ACEITE CAJA E2E ${u}`, precio: 4, iva_pct: 15 } })).producto_id;
await rpc(T, 'costo_guardar', { p_producto_id: ids.A, p_costo: 4, p_confiable: true });
await rpc(T, 'costo_guardar', { p_producto_id: ids.B, p_costo: 5, p_confiable: true });
await rpc(T, 'costo_guardar', { p_producto_id: ids.C, p_costo: 2, p_confiable: true });
const stock0 = { A: 0, B: 0, C: 0 };

const f1 = facturaXml({ sec: sec1, lineas: [
  { cod: cod.A, d: 'FILTRO DE ACEITE', cant: 10, pu: 5.5, desc: 5 },        // neto 5.00 por unidad (descuento de línea)
  { cod: `S${u}B`, d: 'BUJIA ESPECIAL', cant: 4, pu: 6 },                    // solo por "alterno"
  { cod: `NUEVO${u}`, d: `ZXQ${u}WRT KIT ESPECIAL`, cant: 3, pu: 8 },        // desconocido
  { cod: cod.C, d: 'ACEITE 20W50 CAJA', cant: 2, pu: 24 },                   // viene por caja de 12
] });
console.log(`Proveedor ${NOMBRE_PROV} (RUC ${RUC}); factura ${f1.numero}`);

// ================================================================ 1. Subir XML y revisar
let { ctx: c1, pag } = await sesion('propietario');
await pag.goto(`${base}/compras/nueva`);
await pag.waitForFunction((cs) => cs.every((c) => window.__facturador?.buscarProductos(c)?.length), [cod.A, cod.B, cod.C], { timeout: 30000 });
await subir(pag, f1.xml, 'factura-e2e.xml');
await pag.getByTestId('revision-compra').waitFor();
assert.equal(await pag.locator('[data-testid="linea-revision"]').count(), 4);
await estadoEs(pag, cod.A, 'emparejado');
await estadoEs(pag, `S${u}B`, 'emparejado');
await estadoEs(pag, `NUEVO${u}`, 'sin');
await estadoEs(pag, cod.C, 'emparejado');
ok('4 líneas: 2 por código/alterno, 1 sin emparejar, 1 por caja');
assert.equal(await linea(pag, cod.A).getByLabel('Costo unitario sin IVA').inputValue(), '5', 'costo neto del descuento de línea');
assert.ok(await pag.getByTestId('total-cuadra').isVisible(), 'el total recalculado cuadra con la factura');
ok('costo neto de descuento = 5 y totales cuadran con el documento');
assert.equal(await pag.getByRole('button', { name: 'Ingresar a bodega' }).isDisabled(), true, 'bloqueado mientras falte una línea');
// Línea por caja: aviso y ayudante
const lc = linea(pag, cod.C);
await lc.getByTestId('aviso-costo').waitFor();
await lc.getByLabel('Unidades por caja').fill('12');
await lc.getByRole('button', { name: 'Viene por caja de 12' }).click();
await pag.waitForFunction((c) => { const l = document.querySelector(`[data-codigo-proveedor="${c}"]`); const v = [...l.querySelectorAll('input')].map((i) => i.value); return v.includes('24') && v.includes('2'); }, cod.C, { timeout: 8000 });
assert.equal(await lc.getByTestId('aviso-costo').count(), 0);
ok('ayudante "viene por caja de 12": costo 24 → 2 y cantidad 2 → 24');
// Crear producto nuevo para la desconocida
const ln = linea(pag, `NUEVO${u}`);
await ln.getByRole('button', { name: 'Crear producto nuevo' }).click();
const modal = pag.getByTestId('modal-nuevo-producto');
await modal.getByLabel('Código').fill(`T${u}-N`);
await pag.getByRole('button', { name: 'Crear artículo' }).click();
await pag.waitForFunction((c) => document.querySelector(`[data-codigo-proveedor="${c}"]`)?.getAttribute('data-estado') === 'emparejado', `NUEVO${u}`, { timeout: 15000 });
ok('producto nuevo creado desde la línea y emparejado');
await pag.screenshot({ path: `${capt}compras-revision-1366.png`, fullPage: true });
await pag.setViewportSize({ width: 390, height: 844 });
await pag.waitForTimeout(400);
await pag.screenshot({ path: `${capt}compras-revision-390.png`, fullPage: true });
await pag.setViewportSize({ width: 1366, height: 768 });
// Ingresar
await pag.getByRole('button', { name: 'Ingresar a bodega' }).click();
await pag.getByRole('alertdialog').waitFor();
const textoConf = await pag.getByRole('alertdialog').innerText();
assert.match(textoConf, /41 unidades en 4 artículos/, 'confirmación con unidades (10+4+3+24)');
await pag.getByRole('alertdialog').getByRole('button', { name: 'Ingresar a bodega' }).click();
await pag.getByTestId('resultado-compra').waitFor({ timeout: 20000 });
ok('compra ingresada');
// Verificación por la API
const pA = await prod(T, cod.A), pB = await prod(T, cod.B), pC = await prod(T, cod.C), pN = await prod(T, `T${u}-N`);
assert.equal(Number(pA.stock) - stock0.A, 10); assert.equal(Number(pB.stock) - stock0.B, 4);
assert.equal(Number(pC.stock) - stock0.C, 24); assert.equal(Number(pN.stock), 3);
const cA = await costo(T, pA.id), cB = await costo(T, pB.id), cC = await costo(T, pC.id), cN = await costo(T, pN.id);
assert.equal(Number(cA.costo_ultimo), 5); assert.equal(Number(cB.costo_ultimo), 6);
assert.equal(Number(cC.costo_ultimo), 2); assert.equal(Number(cN.costo_ultimo), 8);
assert.equal(cA.fuente, 'compra');
ok('API: stock +10/+4/+24/+3 y costo_ultimo 5/6/2/8');
const prov = (await get(T, `proveedores?ruc=eq.${RUC}&select=id`))[0];
const eqs = await get(T, `producto_equivalencias?proveedor_id=eq.${prov.id}&select=codigo_proveedor,producto_id`);
const mapa = Object.fromEntries(eqs.map((e) => [e.codigo_proveedor, e.producto_id]));
assert.equal(mapa[`S${u}B`], pB.id); assert.equal(mapa[`NUEVO${u}`], pN.id); assert.equal(mapa[cod.A], pA.id);
ok('API: equivalencias guardadas (alterno y artículo nuevo incluidos)');
// Alertas: B quedó con margen bajo (precio 7, costo 6)
const filaB = pag.locator(`[data-testid="fila-alerta"][data-codigo="${cod.B}"]`);
await filaB.waitFor();
assert.match(await pag.getByTestId('resultado-compra').innerText(), /Subió el costo de \d+ artículo/i);
await pag.screenshot({ path: `${capt}compras-alertas-1366.png`, fullPage: true });
await pag.setViewportSize({ width: 390, height: 844 }); await pag.waitForTimeout(300);
await pag.screenshot({ path: `${capt}compras-alertas-390.png`, fullPage: true });
await pag.setViewportSize({ width: 1366, height: 768 });
const precioAntes = Number((await prod(T, cod.B)).precio);
await filaB.getByRole('button', { name: 'Actualizar precio' }).click();
await filaB.getByTestId('precio-actualizado').waitFor();
const precioDespues = Number((await prod(T, cod.B)).precio);
assert.ok(precioDespues > precioAntes, `el precio subió (${precioAntes} → ${precioDespues})`);
ok(`"Actualizar precio": ${precioAntes} → ${precioDespues} (sin IVA)`);
// El catálogo local se actualizó (sincronizar)
await pag.waitForFunction(([c, v]) => Number(window.__facturador.buscarProductos(c)[0]?.precio) === v, [cod.B, precioDespues], { timeout: 15000 });
ok('catálogo local sincronizado con el precio nuevo');
// Compras: la lista muestra la factura
await pag.goto(`${base}/compras`);
await pag.getByTestId('lista-compras').getByText(NOMBRE_PROV).first().waitFor();
await pag.getByPlaceholder('Buscar por proveedor o número de factura').fill(f1.numero);
await pag.locator('[data-testid="lista-compras"] tbody tr').first().waitFor({ timeout: 8000 });
await pag.waitForFunction(() => document.querySelectorAll('[data-testid="lista-compras"] tbody tr').length === 1, null, { timeout: 8000 });
await pag.locator('[data-testid="lista-compras"] tbody tr').click();
await pag.getByTestId('detalle-compra').waitFor();
await pag.waitForFunction(() => !document.querySelector('[data-testid="detalle-compra"]')?.innerText.includes('Cargando'), null, { timeout: 8000 });
const det = await pag.getByTestId('detalle-compra').innerText();
assert.match(det, /Emparejado/); assert.match(det, /No es inventario|Emparejado/);
ok('lista con búsqueda por número y detalle de líneas');
await pag.keyboard.press('Escape');
await pag.screenshot({ path: `${capt}compras-lista-1366.png` });
await pag.setViewportSize({ width: 390, height: 844 }); await pag.waitForTimeout(300);
await pag.screenshot({ path: `${capt}compras-lista-390.png` });
await pag.setViewportSize({ width: 1366, height: 768 });

// ================================================================ 2. Segunda factura: emparejado automático y duplicado
await pag.goto(`${base}/compras/nueva`);
const f2 = facturaXml({ sec: sec1 + 1, lineas: [{ cod: `NUEVO${u}`, d: 'KIT ESPECIAL', cant: 1, pu: 8 }, { cod: `S${u}B`, d: 'BUJIA ESPECIAL', cant: 1, pu: 6 }] });
await pag.waitForFunction((c) => window.__facturador?.buscarProductos(c)?.length, `T${u}-N`, { timeout: 30000 });
await subir(pag, f2.xml);
await pag.getByTestId('revision-compra').waitFor();
for (const c of [`NUEVO${u}`, `S${u}B`]) {
  await pag.waitForFunction((k) => document.querySelector(`[data-codigo-proveedor="${k}"]`)?.getAttribute('data-estado') === 'emparejado', c, { timeout: 8000 });
}
assert.match(await linea(pag, `NUEVO${u}`).innerText(), /compras anteriores/);
ok('segunda factura del proveedor: líneas emparejadas por equivalencia guardada');
// Duplicado: la misma factura 1 otra vez
await pag.goto(`${base}/compras/nueva`);
await pag.waitForFunction((cs) => cs.every((c) => window.__facturador?.buscarProductos(c)?.length), [cod.A, cod.B, cod.C, `T${u}-N`], { timeout: 30000 });
await subir(pag, f1.xml);
await pag.getByTestId('revision-compra').waitFor();
await pag.getByTestId('aviso-duplicada').waitFor();
for (const c of [cod.A, `S${u}B`, `NUEVO${u}`, cod.C]) await estadoEs(pag, c, 'emparejado');
// En la factura repetida la caja vuelve a avisar; se deja así para llegar a la base.
for (const b of await pag.getByRole('button', { name: 'Está bien así' }).all()) await b.click();
await pag.getByRole('button', { name: 'Ingresar a bodega' }).click();
await pag.getByRole('alertdialog').getByRole('button', { name: 'Ingresar a bodega' }).click();
await pag.getByTestId('error-base').waitFor();
const msg = await pag.getByTestId('error-base').innerText();
assert.match(msg, /ya fue ingresada/);
assert.equal(Number((await prod(T, cod.A)).stock), 10, 'el duplicado no movió stock');
ok(`duplicado rechazado con el mensaje de la base: "${msg.slice(0, 60)}…"`);

// ================================================================ 3. A mano
await pag.goto(`${base}/compras/nueva`);
await pag.getByRole('radio', { name: 'A mano' }).click();
await pag.getByLabel('Buscar un proveedor ya registrado').fill(NOMBRE_PROV);
await pag.getByRole('button', { name: new RegExp(NOMBRE_PROV) }).click();
assert.equal(await pag.getByLabel('RUC del proveedor').inputValue(), RUC);
const numMano = `001-007-${String(sec1 + 7).padStart(9, '0')}`;
await pag.getByLabel('Número de factura').fill(numMano);
await pag.getByRole('button', { name: 'Seguir: agregar los artículos' }).click();
await pag.getByTestId('revision-compra').waitFor();
await pag.getByPlaceholder('Buscar el artículo por código o nombre').fill(cod.A);
await pag.getByTestId('resultados-producto').getByRole('button').first().click();
const lm = pag.locator('[data-testid="linea-revision"]').first();
await lm.getByLabel('Cantidad').fill('2'); await lm.getByLabel('Costo unitario sin IVA').fill('5');
await lm.getByLabel('Cantidad').blur();
await pag.getByRole('button', { name: 'Ingresar a bodega' }).click();
await pag.getByRole('alertdialog').getByRole('button', { name: 'Ingresar a bodega' }).click();
await pag.getByTestId('resultado-compra').waitFor({ timeout: 20000 });
assert.equal(Number((await prod(T, cod.A)).stock), 12);
const cm = (await get(T, `compras?numero_factura=eq.${numMano}&select=origen,total`))[0];
assert.equal(cm.origen, 'manual'); assert.equal(Number(cm.total), 11.5);
ok('compra a mano: stock +2, origen manual, total 11.50');

// ================================================================ 4. Reporte del SRI y clave
await pag.goto(`${base}/compras/nueva`);
await pag.getByRole('radio', { name: 'Reporte del SRI' }).click();
const f3 = facturaXml({ sec: sec1 + 3, lineas: [{ cod: cod.A, d: 'FILTRO DE ACEITE', cant: 2, pu: 5 }] });
const cab = 'RUC_EMISOR\tRAZON_SOCIAL_EMISOR\tTIPO_COMPROBANTE\tSERIE_COMPROBANTE\tCLAVE_ACCESO\tFECHA_AUTORIZACION\tFECHA_EMISION\tIDENTIFICACION_RECEPTOR\tVALOR_SIN_IMPUESTOS\tIVA\tIMPORTE_TOTAL\tNUMERO_DOCUMENTO_MODIFICADO';
const fila = (clave, tipo, serie, tot) => `${RUC}\t${NOMBRE_PROV} CÍA.\t${tipo}\t${serie}\t${clave}\t${dd}/${mm}/${aa} 10:00:00\t${dd}/${mm}/${aa}\t1711111110001\t${(tot / 1.15).toFixed(2)}\t${(tot - tot / 1.15).toFixed(2)}\t${tot.toFixed(2)}\t`;
const txt = [cab, fila(f1.clave, 'Factura', f1.numero, f1.total), fila(f3.clave, 'Factura', f3.numero, f3.total), fila(claveDe(sec1 + 5, '04'), 'Notas de Crédito', '001-001-000000009', 9.2), fila('123', 'Factura', 'x', 1)].join('\r\n');
await pag.locator('#archivo-reporte').setInputFiles({ name: 'recibidos.txt', mimeType: 'text/plain', buffer: Buffer.from(txt, 'latin1') });
await pag.getByTestId('pendientes-reporte').waitFor();
assert.match(await pag.getByTestId('pendientes-reporte').innerText(), /1 por ingresar · 1 ya ingresadas/);
assert.match(await pag.getByTestId('resumen-reporte').innerText(), /2 facturas.*1 notas de crédito.*1 líneas descartadas/);
ok('reporte TXT (latin-1) leído: 1 pendiente, 1 ya ingresada, 1 nota de crédito omitida, 1 línea inválida descartada');
// 4a. la ruta no está disponible
let visto = null;
await pag.route('**/api/sri/consultar', async (r) => { visto = { auth: r.request().headers()['authorization'], body: JSON.parse(r.request().postData() || '{}') }; await r.fulfill({ status: 503, body: 'no' }); });
await pag.getByRole('button', { name: /Traer 1 factura del SRI/ }).click();
await pag.getByTestId('sri-no-disponible').waitFor();
assert.match(await pag.getByTestId('sri-no-disponible').innerText(), /No se pudo consultar al SRI ahora; suba el XML que le envió el proveedor/);
assert.match(visto.auth, /^Bearer ey/); assert.deepEqual(visto.body.claves, [f3.clave]);
ok('ruta no disponible: mensaje amable; se envió Authorization Bearer y la clave pendiente');
// 4b. respuestas con error por factura
await pag.unroute('**/api/sri/consultar');
await pag.route('**/api/sri/consultar', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ resultados: [{ clave: f3.clave, estado: 'EN_PROCESO', mensaje: 'espere' }] }) }));
await pag.getByRole('button', { name: /Traer 1 factura del SRI/ }).click();
await pag.getByTestId('mensajes-sri').waitFor();
assert.match(await pag.getByTestId('mensajes-sri').innerText(), /todavía lo está procesando/);
ok('estado EN_PROCESO: se explica sin romper');
// 4c. respuesta buena → pasa por el mismo parser y la misma pantalla de revisión
await pag.unroute('**/api/sri/consultar');
await pag.route('**/api/sri/consultar', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ resultados: [{ clave: f3.clave, estado: 'AUTORIZADO', xml: f3.xml }] }) }));
await pag.getByRole('button', { name: /Traer 1 factura del SRI/ }).click();
await pag.getByTestId('revision-compra').waitFor();
assert.match(await pag.getByTestId('revision-compra').innerText(), /Traída del SRI/);
await estadoEs(pag, cod.A, 'emparejado');
ok('AUTORIZADO con XML: misma pantalla de revisión (origen SRI)');
await pag.unroute('**/api/sri/consultar');
// 4d. clave pegada
await pag.goto(`${base}/compras/nueva`);
await pag.getByRole('radio', { name: 'Reporte del SRI' }).click();
await pag.getByLabel('Clave de acceso').fill(f3.clave);
const dc = await pag.getByTestId('datos-clave').innerText();
assert.ok(dc.includes(f3.numero) && dc.includes(RUC), 'la clave llena número y RUC');
await pag.getByRole('button', { name: 'Llenar a mano con estos datos' }).click();
assert.equal(await pag.getByLabel('Número de factura').inputValue(), f3.numero);
assert.equal(await pag.getByLabel('RUC del proveedor').inputValue(), RUC);
assert.equal(await pag.getByLabel('Fecha de la factura').inputValue(), hoy);
ok('clave de 49 dígitos: llena RUC, número y fecha en la entrada a mano');
await c1.close();

// ================================================================ 5. Roles
const { ctx: cc, pag: pc } = await sesion('contadora');
await pc.goto(`${base}/compras`);
await pc.getByTestId('lista-compras').waitFor();
assert.equal(await pc.getByRole('link', { name: 'Ingresar compra' }).count(), 0, 'la contadora no ve el botón de ingreso');
await pc.goto(`${base}/compras/nueva`);
await pc.getByText('No tiene acceso').waitFor();
ok('contadora: ve la lista, sin botón de ingreso y /compras/nueva dice "No tiene acceso"');
await cc.close();
const { ctx: cj, pag: pj } = await sesion('cajero');
await pj.goto(`${base}/compras`);
await pj.getByText('No tiene acceso').waitFor();
ok('cajero: "No tiene acceso"');
await cj.close();

await nav.close();
assert.deepEqual(errores, [], 'sin errores de consola');
console.log('TODO OK');
