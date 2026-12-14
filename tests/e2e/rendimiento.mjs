// Mediciones en el navegador con el catálogo real cargado (correr DESPUÉS de ajustes.mjs, que importa
// Kohinor) + capturas finales de todas las pantallas. No es parte de `npm run test:e2e` (mide, no
// prueba reglas). Uso: node tests/e2e/rendimiento.mjs [http://127.0.0.1:3100] [--lento] [--capturas]
//   --lento     además repite con la CPU 4× más lenta (celular de gama media / PC modesta)
//   --capturas  guarda tests/e2e/capturas/final-<pantalla>-<ancho>.png (390×844 y 1366×768)
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require('/opt/npm-tools/node_modules/playwright'); }
const pg = require('pg');

const BASE = process.argv.find((a) => a.startsWith('http')) || 'http://127.0.0.1:3100';
const LENTO = process.argv.includes('--lento');
const CAPTURAS = process.argv.includes('--capturas');
const CAPT = new URL('./capturas/', import.meta.url).pathname;
mkdirSync(CAPT, { recursive: true });
const env = Object.fromEntries(readFileSync(new URL('../../dev/claves.env', import.meta.url), 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1).trim()]));
const db = new pg.Client({ host: '127.0.0.1', port: 54322, user: 'postgres', database: 'postgres' });
await db.connect();
const nProd = Number((await db.query('select count(*) n from productos')).rows[0].n);
const nCli = Number((await db.query('select count(*) n from clientes')).rows[0].n);
if (nProd < 5000) { console.error(`Hay ${nProd} productos: corra antes tests/e2e/ajustes.mjs (importa Kohinor).`); process.exit(1); }

const nav = await pw.chromium.launch({ args: ['--enable-precise-memory-info', '--js-flags=--expose-gc'] });
const informe = { productos: nProd, clientes: nCli, pasadas: {} };

/** Cuenta las peticiones a Supabase (REST/RPC/auth) y a /api. */
function contador(pag) {
  const lista = [];
  pag.on('request', (r) => {
    const u = r.url();
    if (u.includes('/rest/v1/') || u.includes('/auth/v1/') || u.includes('/api/')) lista.push(`${r.method()} ${u.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, (q) => (q.length > 60 ? q.slice(0, 60) + '…' : q))}`);
  });
  return { tomar: () => lista.splice(0, lista.length) };
}
const resumen = (l) => { const m = {}; for (const x of l) { const k = x.replace(/\?.*$/, ''); m[k] = (m[k] ?? 0) + 1; } return m; };

async function ingresar(ctx, email) {
  const pag = await ctx.newPage();
  await pag.goto(BASE + '/login');
  await pag.getByLabel('Correo').fill(email);
  await pag.locator('#clave').fill('facturador1234');
  await pag.getByRole('button', { name: 'Ingresar' }).click();
  await pag.waitForURL((u) => u.pathname !== '/login', { timeout: 30000 });
  return pag;
}
const esperarCatalogo = (pag) => pag.waitForFunction(() => document.body.innerText.includes('Catálogo al día'), null, { timeout: 180000 });
const memoria = (pag) => pag.evaluate(() => { try { globalThis.gc?.(); } catch { /* */ } return Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576); });
const filasDom = (pag) => pag.evaluate(() => Math.max(document.querySelectorAll('tr').length, document.querySelectorAll('li').length, document.querySelectorAll('[data-testid=resultado-producto]').length));

/** Tiempo desde que se escribe cada letra hasta que la lista se repinta (mediana y máximo). */
async function latenciaTecleo(pag, selector, texto, selFilas) {
  const t = [];
  await pag.locator(selector).fill('');
  for (let i = 1; i <= texto.length; i++) {
    const parcial = texto.slice(0, i);
    const ms = await pag.evaluate(async ({ selector, parcial, selFilas }) => {
      const el = document.querySelector(selector);
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const antes = document.querySelector(selFilas)?.textContent ?? '';
      const t0 = performance.now();
      set.call(el, parcial);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      void antes;
      return performance.now() - t0;
    }, { selector, parcial, selFilas });
    t.push(ms);
  }
  t.sort((a, b) => a - b);
  return { mediana_ms: Math.round(t[Math.floor(t.length / 2)]), max_ms: Math.round(t[t.length - 1]), letras: t.length };
}

async function pasada(nombre, cpu) {
  const ctx = await nav.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
  const r = {};
  // ------------------------------------------------ primera carga (base local vacía)
  const pag = await ctx.newPage();
  const cdp = await ctx.newCDPSession(pag);
  if (cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  const red = contador(pag);
  await pag.goto(BASE + '/login');
  await pag.getByLabel('Correo').fill('propietario@facturador.test');
  await pag.locator('#clave').fill('facturador1234');
  const t0 = Date.now();
  await pag.getByRole('button', { name: 'Ingresar' }).click();
  await esperarCatalogo(pag);
  r.primera_sincronizacion_s = (Date.now() - t0) / 1000;
  r.primera_sincronizacion_peticiones = resumen(red.tomar());
  r.indexeddb_mb = await pag.evaluate(async () => Math.round(((await navigator.storage.estimate()).usage ?? 0) / 104857.6) / 10);
  // ------------------------------------------------ abrir con caché caliente
  await pag.goto(BASE + '/vender');
  await pag.getByTestId('resultado-producto').first().waitFor({ timeout: 60000 });
  await esperarCatalogo(pag);
  await pag.waitForTimeout(1500);
  r.peticiones_abrir_con_cache = resumen(red.tomar());
  // ------------------------------------------------ búsqueda al teclear
  r.busqueda_vender = await latenciaTecleo(pag, '[data-testid=buscar-producto]', 'pastilla freno', '[data-testid=resultado-producto]');
  r.peticiones_al_teclear_vender = red.tomar().length;
  r.filas_dom_vender = await filasDom(pag);
  // ------------------------------------------------ una venta
  await pag.getByTestId('buscar-producto').fill('');
  await pag.getByTestId('resultado-producto').first().click();
  await pag.getByRole('button', { name: 'Consumidor final' }).first().click();
  red.tomar();
  await pag.getByTestId('cobrar').click();
  await pag.getByTestId('facturar').waitFor();
  await pag.getByText('Entiendo: no se podrá anular ni corregir').click().catch(() => undefined);
  const tv = Date.now();
  await pag.getByTestId('facturar').click();
  await pag.getByTestId('resultado').waitFor({ timeout: 60000 });
  r.venta_s = (Date.now() - tv) / 1000;
  await pag.waitForTimeout(1500);
  r.peticiones_una_venta = resumen(red.tomar());
  await pag.getByTestId('nueva-venta').click();
  // ------------------------------------------------ agregar a una cuenta abierta
  const cuenta = (await db.query(`select c.id from cuentas c where estado = 'abierta' order by id desc limit 1`)).rows[0];
  if (cuenta) {
    await pag.goto(`${BASE}/cuentas/${cuenta.id}`);
    await pag.getByTestId('buscar-articulo').waitFor({ timeout: 30000 });
    await pag.waitForTimeout(1500);
    red.tomar();
    const b = pag.getByTestId('buscar-articulo');
    await b.fill('EL-5002'); await pag.waitForTimeout(300); await b.press('Enter');
    await pag.getByTestId('aviso-agregar').filter({ hasText: /EL-5002|agreg/i }).waitFor({ timeout: 15000 }).catch(() => undefined);
    await pag.waitForTimeout(2500);
    r.peticiones_agregar_a_cuenta = resumen(red.tomar());
  }
  // ------------------------------------------------ cerrar el día
  await pag.goto(BASE + '/reportes/caja');
  await pag.waitForTimeout(500);
  red.tomar();
  await pag.reload();
  await esperarCatalogo(pag);
  await pag.waitForTimeout(2000);
  r.peticiones_cierre_de_caja = resumen(red.tomar());
  // ------------------------------------------------ abrir pantallas pesadas
  // (cada goto recarga la página: la sincronización de entrada se espera para no contarla como "al teclear")
  const abrir = async (ruta, listo) => { const t = Date.now(); await pag.goto(BASE + ruta); await listo(); const s = (Date.now() - t) / 1000; await pag.waitForTimeout(2000); return { s, peticiones: red.tomar().length, filas_dom: await filasDom(pag), memoria_mb: await memoria(pag) }; };
  r.abrir_inventario = await abrir('/inventario', () => pag.getByText(/artículos|productos/i).first().waitFor({ timeout: 60000 }).then(() => esperarCatalogo(pag)));
  r.busqueda_inventario = await latenciaTecleo(pag, 'input[aria-label="Buscar artículo"]', 'filtro aceite', 'main');
  r.peticiones_al_teclear_inventario = red.tomar().length;
  r.abrir_clientes = await abrir('/clientes', () => pag.getByTestId('buscar-cliente').waitFor().then(() => esperarCatalogo(pag)));
  r.busqueda_clientes = await latenciaTecleo(pag, '[data-testid=buscar-cliente]', 'maria', 'main');
  r.peticiones_al_teclear_clientes = red.tomar().length;
  r.abrir_precios = await abrir('/precios', () => pag.getByTestId('resumen-precios').waitFor({ timeout: 60000 }));
  r.precios_secciones = {};
  for (const s of ['Qué conviene empujar', 'Margen por categoría', 'Stock quieto', 'Costos por revisar']) {
    const t = Date.now();
    await pag.getByRole('radio', { name: s }).click();
    await pag.waitForTimeout(50);
    await pag.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
    r.precios_secciones[s] = { s: (Date.now() - t) / 1000, filas_dom: await filasDom(pag) };
  }
  r.abrir_reportes = await abrir('/reportes', () => pag.getByRole('tab').first().waitFor());
  r.memoria_tras_navegar_mb = await memoria(pag);
  await ctx.close();
  informe.pasadas[nombre] = r;
  console.log(nombre, JSON.stringify(r, null, 1));
}

await pasada('normal', 1);
if (LENTO) await pasada('cpu_4x', 4);

// ---------------------------------------------------------------- capturas finales
if (CAPTURAS) {
  const pantallas = (rol) => ({
    propietario: ['/vender', '/vender/historial', '/cuentas', '/inventario', '/inventario/conteo', '/compras', '/compras/nueva', '/precios', '/clientes', '/reportes', '/reportes/caja', '/ajustes'],
    cajero: ['/vender', '/cuentas', '/inventario', '/clientes', '/reportes/caja'],
    contadora: ['/reportes', '/compras', '/inventario'],
  })[rol];
  const det = {
    producto: (await db.query(`select p.id from productos p join compra_items ci on ci.producto_id = p.id group by p.id order by count(*) desc limit 1`)).rows[0]?.id,
    cliente: (await db.query('select id from clientes order by id limit 1')).rows[0]?.id,
    cuenta: (await db.query(`select id from cuentas order by (estado = 'abierta') desc, id desc limit 1`)).rows[0]?.id,
  };
  for (const [ancho, alto] of [[390, 844], [1366, 768]]) {
    for (const rol of ['propietario', 'cajero', 'contadora']) {
      const ctx = await nav.newContext({ viewport: { width: ancho, height: alto }, deviceScaleFactor: 1 });
      const pag = await ingresar(ctx, `${rol}@facturador.test`);
      await pag.waitForTimeout(6000); // primera sincronización (en 390 px el indicador no muestra el texto)
      const rutas = [...pantallas(rol)];
      if (rol === 'propietario') rutas.push(`/inventario/${det.producto}`, `/clientes/${det.cliente}`, `/cuentas/${det.cuenta}`, '/login-salida');
      for (const ruta of rutas) {
        if (ruta === '/login-salida') continue;
        await pag.goto(BASE + ruta);
        await pag.waitForTimeout(2500);
        const ancho_doc = await pag.evaluate(() => document.documentElement.scrollWidth);
        const nombre = `final-${rol}-${ruta.replace(/^\//, '').replace(/\//g, '-') || 'inicio'}-${ancho}.png`.replace(/-\d+-(\d+)\.png$/, '-detalle-$1.png');
        await pag.screenshot({ path: CAPT + nombre, fullPage: false });
        if (ancho_doc > ancho + 1) console.log(`  DESBORDE horizontal en ${ruta} (${rol}, ${ancho}): ${ancho_doc}px`);
      }
      await ctx.close();
    }
    const ctx = await nav.newContext({ viewport: { width: ancho, height: alto }, deviceScaleFactor: 1 });
    const pag = await ctx.newPage();
    await pag.goto(BASE + '/login'); await pag.waitForTimeout(1500);
    await pag.screenshot({ path: `${CAPT}final-login-${ancho}.png` });
    await ctx.close();
  }
  console.log('capturas en', CAPT);
}

writeFileSync(CAPT + 'rendimiento.json', JSON.stringify(informe, null, 1));
await db.end();
await nav.close();
