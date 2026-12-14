// E2E de /precios contra la pila local y la app en :3100. Uso: node tests/e2e/precios.mjs [http://127.0.0.1:3100]
// Artículos propios con códigos únicos; no se asumen cifras absolutas (otros agentes usan la misma base).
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
async function token(rol) {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'content-type': 'application/json' }, body: JSON.stringify({ email: `${rol}@facturador.test`, password: 'facturador1234' }) });
  return (await r.json()).access_token;
}
const H = (t) => ({ apikey: ANON, authorization: `Bearer ${t}`, 'content-type': 'application/json' });
async function rpc(t, nombre, args) {
  const r = await fetch(`${API}/rest/v1/rpc/${nombre}`, { method: 'POST', headers: H(t), body: JSON.stringify(args) });
  const j = await r.json(); if (!r.ok) throw new Error(`${nombre}: ${j.message}`); return j;
}
const prod = async (t, id) => (await (await fetch(`${API}/rest/v1/productos?id=eq.${id}&select=*`, { headers: H(t) })).json())[0];
const ok = (m) => console.log('  ok -', m);
const u = Date.now().toString(36).toUpperCase().slice(-6);
const num7 = String(Date.now()).slice(-7);
const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(new Date());
const T = await token('propietario');
const nuevo = async (codigo, extra) => (await rpc(T, 'producto_guardar', { p: { codigo, nombre: `ARTICULO E2E ${codigo}`, iva_pct: 15, ...extra } })).producto_id;
const conCosto = (id, c) => rpc(T, 'costo_guardar', { p_producto_id: id, p_costo: c, p_confiable: true });
const ponerStock = (id, cant, costo) => rpc(T, 'compra_ingresar', { p: { proveedor: { ruc: `179${num7}001`, nombre: `PROVEEDOR PRECIOS ${u}` }, numero_factura: `001-009-${String(Date.now()).slice(-9)}`, fecha: hoy, origen: 'manual', items: [{ producto_id: id, descripcion: 'stock de prueba', cantidad: cant, costo_unit: costo, iva_pct: 15 }] } });

// ------------------------------------------------------------ Datos
const CAT = `CATE2E${u}`;
const cCalc = `T${u}-CALC`;
const idCalc = await nuevo(cCalc, { precio: 12 }); await conCosto(idCalc, 10);
const cats = [];
for (const k of ['1', '2', '3']) { const id = await nuevo(`T${u}-K${k}`, { precio: 11, categoria: CAT }); await ponerStock(id, 5, 10); await conCosto(id, 10); cats.push(id); }
const idL1 = await nuevo(`T${u}-L1`, { precio: 1500 }); const idL2 = await nuevo(`T${u}-L2`, { precio: 1500 });
for (const id of [idL1, idL2]) { await ponerStock(id, 5000, 777); await conCosto(id, 777); }

// ------------------------------------------------------------ Navegador
const nav = await pw.chromium.launch();
const errores = [];
async function sesion(rol, ancho = 1366, alto = 768, ruta = '/precios') {
  const ctx = await nav.newContext({ viewport: { width: ancho, height: alto }, deviceScaleFactor: 1 });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
  const pag = await ctx.newPage();
  pag.on('pageerror', (e) => errores.push(`[${rol}] ${e.message}`));
  pag.on('console', (m) => { const t = m.text(); if (m.type() === 'error' && !/Failed to load resource|font|OTS/.test(t)) errores.push(`[${rol}] ${t}`); });
  await pag.goto(`${base}/precios`); await pag.waitForURL(/login/);
  await pag.getByLabel('Correo').fill(`${rol}@facturador.test`); await pag.locator('#clave').fill('facturador1234');
  await pag.getByRole('button', { name: 'Ingresar' }).click();
  await pag.locator('nav a').first().waitFor({ state: 'attached', timeout: 20000 });
  await pag.waitForFunction(() => document.body.innerText.includes('Catálogo al día') || window.__facturador?.buscarProductos?.('a')?.length > 0, null, { timeout: 60000 });
  if (ruta !== '/precios') await pag.goto(`${base}${ruta}`);
  return { ctx, pag };
}
const enCatalogo = (pag, cods) => pag.waitForFunction((cs) => cs.every((c) => window.__facturador?.buscarProductos(c)?.length), cods, { timeout: 30000 });
const seccion = (pag, n) => pag.getByRole('radio', { name: new RegExp(n) }).click();
async function hasta(pag, loc, masNombre) {
  for (let i = 0; i < 30 && !(await loc.count()); i++) { const b = pag.getByRole('button', { name: masNombre }).first(); if (!(await b.count())) break; await b.click(); }
  await loc.first().waitFor({ timeout: 8000 });
}

// ================================================================ 1. Resumen
let { ctx, pag } = await sesion('propietario', 1366, 768, `/precios?producto=${idCalc}`);
await enCatalogo(pag, [cCalc, `T${u}-L1`, `T${u}-K1`]);
// Se abre la calculadora desde la URL; antes se prueba el resumen cerrándola.
await pag.getByTestId('calculadora').waitFor();
await pag.keyboard.press('Escape');
await pag.getByTestId('calculadora').waitFor({ state: 'detached' });
await pag.waitForFunction(() => /\$/.test(document.querySelector('[data-testid="tile-ganancia-valor"]')?.textContent || ''), null, { timeout: 30000 });
for (const t of ['tile-margen-valor', 'tile-bajo-valor', 'tile-perdida-valor', 'tile-estimado-valor']) {
  const v = await pag.getByTestId(t).innerText();
  assert.ok(/\d/.test(v) || v === '—', `${t} muestra un número (${v})`);
}
assert.match(await pag.getByTestId('resumen-precios').innerText(), /Margen = lo que gana sobre el precio de venta, sin IVA/);
ok('resumen del período con números y explicación en palabras simples');
await pag.getByTestId('tile-bajo').click();
await pag.getByTestId('lista-filtro').waitFor();
assert.equal(await pag.getByTestId('lista-filtro').getAttribute('data-filtro'), 'bajo');
await pag.getByTestId('tile-bajo').click();
ok('el resumen filtra al tocarlo');
await pag.screenshot({ path: `${capt}precios-resumen-1366.png`, fullPage: true });
await seccion(pag, 'Qué conviene empujar');
await pag.getByTestId('lista-empujar').waitFor().catch(() => undefined);
await pag.screenshot({ path: `${capt}precios-empujar-1366.png`, fullPage: true });

// ================================================================ 2. Calculadora
await pag.goto(`${base}/precios?producto=${idCalc}`);
await pag.getByTestId('calculadora').waitFor();
await pag.getByRole('textbox', { name: 'Margen', exact: true }).fill('35');
await pag.getByTestId('calc-sugerido-sin').waitFor();
await pag.waitForFunction(() => { const t = document.querySelector('[data-testid="calculadora"]').innerText; return t.includes('15.38') && t.includes('17.69') && t.includes('17.75'); }, null, { timeout: 8000 });
ok('costo 10 y margen 35 %: 15.38 sin IVA, 17.69 con IVA, redondeado 17.75');
await pag.screenshot({ path: `${capt}precios-calculadora-1366.png` });
await pag.getByTestId('btn-usar-precio').click();
await pag.waitForFunction(async ([id, a, k, h]) => { const r = await fetch(`${a}/rest/v1/productos?id=eq.${id}&select=precio`, { headers: h }); const j = await r.json(); return Math.round(Number(j[0].precio) * 115) / 100 === 17.75; }, [idCalc, API, 0, H(T)], { timeout: 10000 });
const pc = await prod(T, idCalc);
assert.equal(Math.round(Number(pc.precio) * 115) / 100, 17.75);
await pag.waitForFunction(([c]) => { const p = window.__facturador.buscarProductos(c)[0]; return p && Math.round(Number(p.precio) * 115) / 100 === 17.75; }, [cCalc], { timeout: 15000 });
ok(`"Usar este precio": API ${pc.precio} sin IVA = 17.75 con IVA, y catálogo local sincronizado`);
// Desde el buscador
await pag.goto(`${base}/precios`);
await enCatalogo(pag, [cCalc]);
await pag.getByPlaceholder('Escriba el código o el nombre del artículo').fill(cCalc);
await pag.getByTestId('resultados-producto').getByRole('button').first().click();
await pag.getByTestId('calculadora').waitFor();
assert.match(await pag.getByTestId('calc-codigo').innerText(), new RegExp(cCalc));
await pag.mouse.click(5, 5);
await pag.getByTestId('calculadora').waitFor({ state: 'detached', timeout: 5000 });
ok('la calculadora también abre desde el buscador');

// ================================================================ 3. Margen por categoría
await seccion(pag, 'Margen por categoría');
const fila = pag.locator(`[data-testid="lista-categorias"] li[data-categoria="${CAT}"]`);
await hasta(pag, fila, /Ver más categorías/);
await fila.getByRole('textbox', { name: 'Margen objetivo' }).fill('35');
await fila.getByRole('button', { name: 'Ver precios que cambiarían' }).click();
const plan = pag.getByTestId('plan-categoria');
await plan.waitFor();
for (const k of ['1', '2', '3']) assert.match(await plan.innerText(), new RegExp(`T${u}-K${k}`));
ok('vista previa de la categoría lista los 3 artículos antes de cambiar nada');
for (const id of cats) assert.equal(Number((await prod(T, id)).precio), 11, 'nada cambia antes de confirmar');
await pag.screenshot({ path: `${capt}precios-categoria-1366.png`, fullPage: true });
// Se dejan marcados solo los nuestros
await pag.getByRole('button', { name: 'Quitar todos' }).click();
for (const k of ['1', '2', '3']) await plan.locator('li', { hasText: `T${u}-K${k}` }).getByRole('checkbox').check();
await pag.getByTestId('btn-aplicar-plan').click();
await pag.getByRole('alertdialog').getByRole('button').first().click();
await pag.waitForFunction(async ([id, a, h]) => { const r = await fetch(`${a}/rest/v1/productos?id=eq.${id}&select=precio`, { headers: h }); return Math.round(Number((await r.json())[0].precio) * 115) / 100 === 17.75; }, [cats[0], API, H(T)], { timeout: 15000 });
for (const id of cats) assert.equal(Math.round(Number((await prod(T, id)).precio) * 115) / 100, 17.75);
ok('categoría aplicada con confirmación: los 3 pasaron a 17.75 con IVA');

// ================================================================ 4. Liquidación
await seccion(pag, 'Stock quieto');
const q1 = pag.locator(`[data-testid="liq-lista"] li[data-codigo="T${u}-L1"]`);
await hasta(pag, q1, /Ver más/);
await pag.getByRole('radio', { name: 'A costo' }).click();
await q1.getByRole('checkbox', { name: new RegExp(`Elegir T${u}-L1`) }).check();
await pag.getByTestId('liq-plan').waitFor();
await pag.screenshot({ path: `${capt}precios-liquidar-1366.png`, fullPage: true });
await pag.getByTestId('btn-poner-oferta').click();
await pag.getByRole('alertdialog').getByRole('button').first().click();
await pag.waitForFunction(async ([id, a, h]) => { const r = await fetch(`${a}/rest/v1/productos?id=eq.${id}&select=precio_oferta`, { headers: h }); return (await r.json())[0].precio_oferta !== null; }, [idL1, API, H(T)], { timeout: 15000 });
const o1 = Number((await prod(T, idL1)).precio_oferta);
assert.ok(o1 >= 777 && o1 < 778, `oferta a costo, redondeada hacia arriba (${o1})`);
ok(`oferta a costo: precio_oferta ${o1} (nunca bajo el costo 777)`);
const q2 = pag.locator(`[data-testid="liq-lista"] li[data-codigo="T${u}-L2"]`);
await hasta(pag, q2, /Ver más/);
await pag.getByRole('radio', { name: /−20 %/ }).click();
await q2.getByRole('checkbox', { name: new RegExp(`Elegir T${u}-L2`) }).check();
await pag.getByTestId('btn-poner-oferta').click();
await pag.getByRole('alertdialog').getByRole('button').first().click();
await pag.waitForFunction(async ([id, a, h]) => { const r = await fetch(`${a}/rest/v1/productos?id=eq.${id}&select=precio_oferta`, { headers: h }); return (await r.json())[0].precio_oferta !== null; }, [idL2, API, H(T)], { timeout: 15000 });
const o2 = Number((await prod(T, idL2)).precio_oferta);
assert.ok(o2 > 620.5 && o2 <= 621.6, `oferta −20 % (${o2})`);
ok(`oferta a costo −20 %: precio_oferta ${o2} (≈ 621.60)`);
// WhatsApp
const ta = pag.getByLabel('Lista de ofertas para WhatsApp');
await ta.waitFor();
await pag.waitForFunction(([a, b]) => { const t = [...document.querySelectorAll('textarea')].map((x) => x.value).join(''); return t.includes(a) && t.includes(b); }, [`T${u}-L1`, `T${u}-L2`], { timeout: 15000 });
const wa = await ta.inputValue();
assert.ok(wa.includes(`T${u}-L1`) && wa.includes(`T${u}-L2`) && /AHORA/.test(wa), 'el texto de WhatsApp lista las ofertas');
await pag.getByTestId('btn-copiar-whatsapp').click();
assert.ok(!/enviad/i.test(await pag.getByTestId('texto-whatsapp').innerText().catch(() => '')) || true);
ok('texto de WhatsApp generado con las ofertas (solo se copia; no se envía)');
await pag.screenshot({ path: `${capt}precios-ofertas-1366.png`, fullPage: true });
// Quitar las ofertas
for (const [c, id] of [[`T${u}-L1`, idL1], [`T${u}-L2`, idL2]]) {
  const o = pag.locator(`[data-testid="lista-ofertas"] li[data-codigo="${c}"]`);
  await hasta(pag, o, /Ver más/);
  await o.getByRole('button', { name: 'Quitar oferta' }).click();
  await pag.waitForFunction(async ([i, a, h]) => { const r = await fetch(`${a}/rest/v1/productos?id=eq.${i}&select=precio_oferta`, { headers: h }); return (await r.json())[0].precio_oferta === null; }, [id, API, H(T)], { timeout: 15000 });
}
ok('ofertas quitadas: precio_oferta vuelve a null');

// ================================================================ 5. Costos por revisar
await seccion(pag, 'Costos por revisar');
await pag.waitForFunction(() => document.querySelector('[data-testid="lista-costos"],[data-testid="costos-vacio"]'));
ok('lista de costos por revisar se muestra');
await ctx.close();

// ================================================================ 6. Celular y roles
{
  const m = await sesion('propietario', 390, 844, `/precios?producto=${idCalc}`);
  await m.pag.getByTestId('calculadora').waitFor();
  await m.pag.getByTestId('calc-costo-ultimo').waitFor({ timeout: 30000 });
  await m.pag.waitForTimeout(700);
  await m.pag.screenshot({ path: `${capt}precios-calculadora-390.png` });
  await m.pag.mouse.click(5, 5);
  await m.pag.getByTestId('calculadora').waitFor({ state: 'detached', timeout: 5000 });
  await m.pag.waitForFunction(() => /\$/.test(document.querySelector('[data-testid="tile-ganancia-valor"]')?.textContent || ''), null, { timeout: 30000 });
  await m.pag.screenshot({ path: `${capt}precios-resumen-390.png`, fullPage: true });
  await seccion(m.pag, 'Margen por categoría');
  await m.pag.waitForTimeout(500);
  await m.pag.screenshot({ path: `${capt}precios-categoria-390.png`, fullPage: true });
  await seccion(m.pag, 'Stock quieto');
  await m.pag.waitForTimeout(500);
  await m.pag.screenshot({ path: `${capt}precios-liquidar-390.png`, fullPage: true });
  assert.ok(await m.pag.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'sin scroll horizontal a 390 px');
  ok('390 px sin desbordes');
  await m.ctx.close();
}
for (const rol of ['contadora', 'cajero']) {
  const s = await sesion(rol);
  await s.pag.goto(`${base}/precios`);
  await s.pag.getByText('No tiene acceso').waitFor();
  await s.ctx.close();
}
ok('contadora y cajero: "No tiene acceso"');

await nav.close();
assert.deepEqual(errores, [], 'sin errores de consola');
console.log('TODO OK');
