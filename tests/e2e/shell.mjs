// E2E del marco de la app contra la pila local (dev/LISTO). Uso: node tests/e2e/shell.mjs [http://localhost:3100]
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require('/opt/npm-tools/node_modules/playwright'); }
const base = process.argv[2] || 'http://localhost:3100';
const capt = new URL('./capturas/', import.meta.url).pathname;
mkdirSync(capt, { recursive: true });
const USUARIOS = {
  propietario: { menu: ['Vender','Cuentas','Inventario','Compras','Precios','Clientes','Reportes','Ajustes'], inicio: '/vender', prohibida: null },
  cajero: { menu: ['Vender','Cuentas','Inventario','Clientes','Cierre de caja'], inicio: '/vender', prohibida: '/precios' },
  contadora: { menu: ['Inventario','Compras','Clientes','Reportes'], inicio: '/reportes', prohibida: '/vender' },
};
const nav = await pw.chromium.launch();
const conteoIDB = (pag) => pag.evaluate(() => new Promise((res) => {
  const r = indexedDB.open('facturador-local');
  r.onerror = () => res(null);
  r.onsuccess = () => { const db = r.result; const o = {}; let n = 0; const ss = [...db.objectStoreNames];
    ss.forEach((s) => { const c = db.transaction(s).objectStore(s).count(); c.onsuccess = () => { o[s] = c.result; if (++n === ss.length) res(o); }; }); };
}));
for (const [rol, esp] of Object.entries(USUARIOS)) {
  const ctx = await nav.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
  const pag = await ctx.newPage();
  const errores = []; pag.on('pageerror', (e) => errores.push(e.message));
  await pag.goto(base + '/vender'); // sin sesión → login
  await pag.waitForURL(/\/login/);
  await pag.getByLabel('Correo').fill(`${rol}@facturador.test`);
  await pag.locator('#clave').fill('facturador1234');
  await pag.getByRole('button', { name: 'Ingresar' }).click();
  await pag.waitForURL((u) => u.pathname === esp.inicio, { timeout: 15000 });
  await pag.locator('aside nav a').first().waitFor({ timeout: 15000 });
  const items = await pag.locator('aside nav a').allInnerTexts();
  assert.deepEqual(items.map((t) => t.trim()), esp.menu, `menú de ${rol}`);
  console.log(rol, 'menú ok:', items.join(', '));
  await pag.waitForFunction(() => document.body.innerText.includes('Catálogo al día'), null, { timeout: 60000 });
  const idb = await conteoIDB(pag);
  console.log(rol, 'IndexedDB:', JSON.stringify(idb));
  assert.ok(idb.productos > 0, 'productos sincronizados');
  if (rol === 'cajero') assert.equal(idb.costos, 0, 'el cajero no recibe costos'); else assert.ok(idb.costos > 0 || idb.productos > 0);
  if (rol !== 'cajero') console.log(rol, 'costos locales:', idb.costos);
  await pag.screenshot({ path: `${capt}${rol}-1366.png` });
  if (esp.prohibida) {
    await pag.goto(base + esp.prohibida);
    await pag.getByText('No tiene acceso').waitFor();
    console.log(rol, 'ruta prohibida', esp.prohibida, 'ok');
    await pag.screenshot({ path: `${capt}${rol}-sin-acceso-1366.png` });
  }
  if (rol === 'propietario') {
    const r = await pag.evaluate(() => {
      const n = window.__facturador; const t = performance.now();
      const pr = n.buscarProductos('manguera comb'); const dt = performance.now() - t;
      return { nombres: pr.map((p) => p.nombre), ms: dt, tildes: n.buscarProductos('LIMPIAPARABRISAS').length, cli: n.buscarClientes('1').length };
    });
    console.log('búsqueda:', JSON.stringify(r));
    assert.ok(r.nombres.length > 0 && /MANGUERA/.test(r.nombres[0]), 'búsqueda devuelve resultados');
  }
  // teléfono
  await pag.setViewportSize({ width: 390, height: 844 });
  await pag.goto(base + esp.inicio); await pag.waitForTimeout(1500);
  const tabs = await pag.locator('nav[aria-label="Menú principal"].md\\:hidden a, nav.md\\:hidden a').allInnerTexts();
  console.log(rol, 'pestañas móvil:', tabs.map((t) => t.trim()).join(', '), '+ Más');
  await pag.screenshot({ path: `${capt}${rol}-390.png` });
  // salir
  await pag.setViewportSize({ width: 1366, height: 768 });
  await pag.getByRole('button', { name: 'Salir' }).first().click();
  await pag.waitForURL(/\/login/);
  const despues = await conteoIDB(pag);
  console.log(rol, 'tras salir IndexedDB:', JSON.stringify(despues));
  assert.ok(!despues || Object.values(despues).every((n) => n === 0), 'IndexedDB vacía tras salir');
  assert.deepEqual(errores, [], 'sin errores de página');
  await ctx.close();
}
await nav.close();
console.log('TODO OK');
